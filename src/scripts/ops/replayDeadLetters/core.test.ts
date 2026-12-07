/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { describe, it, expect, vi } from "vitest";
import {
  breachNameOf,
  classify,
  replayDeadLetters,
  LEASE_SECONDS,
  HOLD_RENEW_MS,
  EMPTY_PULLS_TO_STOP,
  type PulledMessage,
  type ReplayDeps,
  type ReplayOptions,
} from "./core";

const STARTED_AT = new Date("2026-12-04T15:00:00Z");
const BEFORE = new Date("2026-12-02T21:00:00Z");

function message(
  id: number,
  breachName = "LifeStance",
  publishTime = BEFORE,
): PulledMessage {
  return {
    ackId: `ack-${id}`,
    messageId: `msg-${id}`,
    data: Buffer.from(
      JSON.stringify({ breachName, hashPrefix: "abcdef", hashSuffixes: ["1"] }),
    ),
    publishTime,
  };
}

function unreadable(id: number): PulledMessage {
  return { ...message(id), data: Buffer.from("x") };
}

/**
 * A fake dead-letter subscription. Pulled messages never come back, which is
 * what a held lease guarantees in Pub/Sub.
 */
function fakeDeps(queue: PulledMessage[], overrides: Partial<ReplayDeps> = {}) {
  const pending = [...queue];
  const base = {
    pull: vi.fn(async (max: number) => pending.splice(0, max)),
    extendLease: vi.fn(async (_ackIds: string[], _seconds: number) => {}),
    release: vi.fn(async (_ackIds: string[]) => {}),
    publish: vi.fn(async (data: Uint8Array[]) =>
      data.map((_, i) => `pub-${i}`),
    ),
    ack: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
    now: vi.fn(() => 0),
    stopRequested: vi.fn(() => false),
    log: vi.fn((_message: string) => {}),
  } satisfies ReplayDeps;
  // Overrides are always vi.fn() too, so the mock types still hold.
  return { ...base, ...overrides } as typeof base;
}

const OPTIONS: ReplayOptions = {
  breachName: "LifeStance",
  startedAt: STARTED_AT,
  batchSize: 2,
  pauseMs: 10,
  dryRun: false,
};

describe("breachNameOf", () => {
  it("reads breachName from the payload", () => {
    expect(breachNameOf(message(1).data)).toBe("LifeStance");
  });

  it("returns null for invalid JSON", () => {
    expect(breachNameOf(Buffer.from("not json"))).toBeNull();
  });

  it("returns null when breachName is missing or not a string", () => {
    expect(breachNameOf(Buffer.from("{}"))).toBeNull();
    expect(breachNameOf(Buffer.from('{"breachName":1}'))).toBeNull();
    expect(breachNameOf(Buffer.from("null"))).toBeNull();
  });
});

describe("classify", () => {
  it("replays the expected breach dead-lettered before the run", () => {
    expect(classify(message(1), OPTIONS)).toEqual({ kind: "replay" });
  });

  it("skips another breach", () => {
    expect(classify(message(1, "Other"), OPTIONS)).toEqual({
      kind: "other_breach",
      breachName: "Other",
    });
  });

  it("flags an unreadable payload", () => {
    expect(classify(unreadable(1), OPTIONS)).toEqual({
      kind: "needs_attention",
      reason: "payload is not JSON with a breachName",
    });
  });

  it("flags a missing or invalid publishTime", () => {
    for (const publishTime of [new Date(0), new Date(Number.NaN)]) {
      expect(classify(message(1, "LifeStance", publishTime), OPTIONS)).toEqual({
        kind: "needs_attention",
        reason: "publishTime is missing or invalid",
      });
    }
  });

  it("flags a message dead-lettered at or after the run started", () => {
    expect(classify(message(1, "LifeStance", STARTED_AT), OPTIONS)).toEqual({
      kind: "needs_attention",
      reason: "failed again after this run replayed it",
    });
  });
});

describe("replayDeadLetters", () => {
  it("publishes then acks every batch until the queue is empty", async () => {
    const deps = fakeDeps([message(1), message(2), message(3)]);
    const report = await replayDeadLetters(deps, OPTIONS);

    expect(report).toEqual({
      stopReason: "empty",
      replayed: 3,
      matched: 3,
      otherBreaches: {},
      needsAttention: {},
    });
    expect(deps.publish).toHaveBeenCalledTimes(2);
    expect(deps.ack).toHaveBeenNthCalledWith(1, ["ack-1", "ack-2"]);
    expect(deps.ack).toHaveBeenNthCalledWith(2, ["ack-3"]);
    expect(deps.extendLease).toHaveBeenCalledWith(
      ["ack-1", "ack-2"],
      LEASE_SECONDS,
    );
    expect(deps.sleep).toHaveBeenCalledWith(10);
    expect(deps.release).not.toHaveBeenCalled();
  });

  it("publishes the original payload bytes", async () => {
    const original = message(1);
    const deps = fakeDeps([original]);
    await replayDeadLetters(deps, OPTIONS);
    expect(deps.publish).toHaveBeenCalledWith([original.data]);
  });

  it("acks only after the publish resolves", async () => {
    const order: string[] = [];
    const deps = fakeDeps([message(1)], {
      publish: vi.fn(async () => {
        order.push("publish");
        return ["pub-0"];
      }),
      ack: vi.fn(async () => {
        order.push("ack");
      }),
    });
    await replayDeadLetters(deps, OPTIONS);
    expect(order).toEqual(["publish", "ack"]);
  });

  it("never acks when the publish throws", async () => {
    const deps = fakeDeps([message(1)], {
      publish: vi.fn(async () => {
        throw new Error("unavailable");
      }),
    });
    await expect(replayDeadLetters(deps, OPTIONS)).rejects.toThrow(
      "unavailable",
    );
    expect(deps.ack).not.toHaveBeenCalled();
  });

  it("throws when the ack fails after a publish", async () => {
    const deps = fakeDeps([message(1)], {
      ack: vi.fn(async () => {
        throw new Error("ack failed");
      }),
    });
    await expect(replayDeadLetters(deps, OPTIONS)).rejects.toThrow(
      "ack failed",
    );
    expect(deps.publish).toHaveBeenCalledTimes(1);
  });

  it("stops without acking when the publish returns too few ids", async () => {
    const deps = fakeDeps([message(1), message(2)], {
      publish: vi.fn(async () => ["pub-0"]),
    });
    const report = await replayDeadLetters(deps, OPTIONS);
    expect(report.stopReason).toBe("publish_mismatch");
    expect(report.replayed).toBe(0);
    expect(deps.ack).not.toHaveBeenCalled();
  });

  describe("other breaches", () => {
    it("replays only --breach and leaves the rest in the queue, counted", async () => {
      const deps = fakeDeps([
        message(1),
        message(2, "Bar"),
        message(3),
        message(4, "Baz"),
        message(5, "Bar"),
      ]);
      const report = await replayDeadLetters(deps, OPTIONS);

      expect(report).toEqual({
        stopReason: "empty",
        replayed: 2,
        matched: 2,
        otherBreaches: { Bar: 2, Baz: 1 },
        needsAttention: {},
      });
      expect(deps.publish).toHaveBeenNthCalledWith(1, [message(1).data]);
      expect(deps.publish).toHaveBeenNthCalledWith(2, [message(3).data]);
      expect(deps.ack.mock.calls.flat(2)).toEqual(["ack-1", "ack-3"]);
      expect(deps.extendLease).toHaveBeenCalledWith(
        ["ack-1", "ack-2"],
        LEASE_SECONDS,
      );
      expect(deps.release).toHaveBeenCalledWith(["ack-2", "ack-4", "ack-5"]);
    });

    it("logs each other breach once", async () => {
      const deps = fakeDeps([message(1, "Bar"), message(2, "Bar")]);
      await replayDeadLetters(deps, OPTIONS);
      const skips = deps.log.mock.calls.filter(([line]) =>
        String(line).startsWith("skipping breach"),
      );
      expect(skips).toEqual([["skipping breach Bar, leaving it in the queue"]]);
    });

    it("doesn't pause after a batch with nothing to replay", async () => {
      const deps = fakeDeps([message(1, "Bar"), message(2, "Bar")]);
      await replayDeadLetters(deps, OPTIONS);
      expect(deps.publish).not.toHaveBeenCalled();
      expect(deps.sleep).not.toHaveBeenCalled();
    });
  });

  it("leaves messages that need attention in the queue, counted and logged", async () => {
    const deps = fakeDeps([
      message(1),
      unreadable(2),
      message(3, "LifeStance", new Date("2026-12-04T16:00:00Z")),
    ]);
    const report = await replayDeadLetters(deps, OPTIONS);

    expect(report).toMatchObject({
      stopReason: "empty",
      replayed: 1,
      needsAttention: {
        "payload is not JSON with a breachName": 1,
        "failed again after this run replayed it": 1,
      },
    });
    expect(deps.log).toHaveBeenCalledWith(
      "warning: leaving msg-2 in the queue: payload is not JSON with a breachName",
    );
    expect(deps.release).toHaveBeenCalledWith(["ack-2", "ack-3"]);
  });

  it("renews held leases before they lapse", async () => {
    let clock = 0;
    const deps = fakeDeps([message(1, "Bar"), message(2), message(3)], {
      now: vi.fn(() => clock),
      sleep: vi.fn(async () => {
        clock += HOLD_RENEW_MS;
      }),
    });
    await replayDeadLetters(deps, { ...OPTIONS, batchSize: 1 });
    expect(deps.extendLease).toHaveBeenCalledWith(["ack-1"], LEASE_SECONDS);
    const renewals = deps.extendLease.mock.calls.filter(
      ([ids, seconds]) =>
        seconds === LEASE_SECONDS && ids.length === 1 && ids[0] === "ack-1",
    );
    expect(renewals.length).toBeGreaterThanOrEqual(2);
  });

  it("doesn't count a held message twice when its lease lapses", async () => {
    const redelivered = { ...message(1, "Bar"), ackId: "ack-1b" };
    const pull = vi
      .fn()
      .mockResolvedValueOnce([message(1, "Bar")])
      .mockResolvedValueOnce([redelivered])
      .mockResolvedValue([]);
    const deps = fakeDeps([], { pull });
    const report = await replayDeadLetters(deps, OPTIONS);
    expect(report.otherBreaches).toEqual({ Bar: 1 });
    expect(deps.release).toHaveBeenCalledWith(["ack-1b"]);
  });

  it("stops and releases holds when renewing them fails", async () => {
    const deps = fakeDeps([message(1, "Bar")], {
      // First lease (at pull) works; the renewal on the next loop throws.
      extendLease: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("renew failed")),
      now: vi.fn().mockReturnValueOnce(0).mockReturnValue(HOLD_RENEW_MS),
    });
    await expect(replayDeadLetters(deps, OPTIONS)).rejects.toThrow(
      "renew failed",
    );
    expect(deps.release).toHaveBeenCalledWith(["ack-1"]);
  });

  it("releases holds but acks nothing on a publish mismatch", async () => {
    const deps = fakeDeps([message(1, "Bar"), message(2)], {
      publish: vi.fn(async () => []),
    });
    const report = await replayDeadLetters(deps, OPTIONS);
    expect(report.stopReason).toBe("publish_mismatch");
    expect(deps.ack).not.toHaveBeenCalled();
    expect(deps.release).toHaveBeenCalledWith(["ack-1"]);
  });

  it("neither publishes nor acks when the batch lease fails", async () => {
    const deps = fakeDeps([message(1)], {
      extendLease: vi.fn(async () => {
        throw new Error("lease failed");
      }),
    });
    await expect(replayDeadLetters(deps, OPTIONS)).rejects.toThrow(
      "lease failed",
    );
    expect(deps.publish).not.toHaveBeenCalled();
    expect(deps.ack).not.toHaveBeenCalled();
  });

  it("logs, rather than throws, when releasing held messages fails", async () => {
    const deps = fakeDeps([message(1, "Bar")], {
      release: vi.fn(async () => {
        throw new Error("release failed");
      }),
    });
    const report = await replayDeadLetters(deps, OPTIONS);
    expect(report.otherBreaches).toEqual({ Bar: 1 });
    expect(deps.log).toHaveBeenCalledWith(
      "couldn't release held messages: Error: release failed",
    );
  });

  it("releases held messages when the run throws", async () => {
    const pull = vi
      .fn()
      .mockResolvedValueOnce([message(1, "Bar")])
      .mockRejectedValueOnce(new Error("pull failed"));
    const deps = fakeDeps([], { pull });
    await expect(replayDeadLetters(deps, OPTIONS)).rejects.toThrow(
      "pull failed",
    );
    expect(deps.release).toHaveBeenCalledWith(["ack-1"]);
  });

  it("counts the limit in replayed messages, not skipped ones", async () => {
    const deps = fakeDeps([
      message(1, "Bar"),
      message(2),
      message(3, "Bar"),
      message(4),
      message(5),
    ]);
    const report = await replayDeadLetters(deps, { ...OPTIONS, limit: 2 });
    expect(report).toMatchObject({
      stopReason: "limit",
      replayed: 2,
      otherBreaches: { Bar: 2 },
    });
  });

  it("never pulls more than the limit has left", async () => {
    const deps = fakeDeps([message(1), message(2), message(3)]);
    await replayDeadLetters(deps, { ...OPTIONS, limit: 3 });
    expect(deps.pull).toHaveBeenNthCalledWith(1, 2);
    expect(deps.pull).toHaveBeenNthCalledWith(2, 1);
    expect(deps.pull).toHaveBeenCalledTimes(2);
  });

  it("stops between batches when the operator asks", async () => {
    const stopRequested = vi
      .fn()
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    const deps = fakeDeps([message(1), message(2), message(3)], {
      stopRequested,
    });
    const report = await replayDeadLetters(deps, OPTIONS);
    expect(report.stopReason).toBe("operator");
    expect(report.replayed).toBe(2);
  });

  it("keeps pulling after an empty pull while messages remain", async () => {
    const pull = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([message(1)])
      .mockResolvedValue([]);
    const deps = fakeDeps([], { pull });
    const report = await replayDeadLetters(deps, OPTIONS);
    expect(report).toMatchObject({ stopReason: "empty", replayed: 1 });
    expect(pull).toHaveBeenCalledTimes(2 + EMPTY_PULLS_TO_STOP);
    expect(deps.log).toHaveBeenCalledWith(
      `nothing to pull, checking again (1 of ${EMPTY_PULLS_TO_STOP})`,
    );
  });

  it("skips the pause when pauseMs is 0", async () => {
    const deps = fakeDeps([message(1)]);
    await replayDeadLetters(deps, { ...OPTIONS, pauseMs: 0 });
    expect(deps.sleep).not.toHaveBeenCalled();
  });

  it("rejects a batch size Pub/Sub can't serve", async () => {
    const deps = fakeDeps([]);
    for (const batchSize of [0, 1001, 1.5]) {
      await expect(
        replayDeadLetters(deps, { ...OPTIONS, batchSize }),
      ).rejects.toThrow("batchSize must be 1 to 1000");
    }
    expect(deps.pull).not.toHaveBeenCalled();
  });

  describe("dry run", () => {
    it("counts the queue, never publishes or acks, and releases everything", async () => {
      const deps = fakeDeps([message(1), message(2, "Bar"), unreadable(3)]);
      const report = await replayDeadLetters(deps, {
        ...OPTIONS,
        dryRun: true,
      });

      expect(report).toEqual({
        stopReason: "empty",
        replayed: 0,
        matched: 1,
        otherBreaches: { Bar: 1 },
        needsAttention: { "payload is not JSON with a breachName": 1 },
      });
      expect(deps.publish).not.toHaveBeenCalled();
      expect(deps.ack).not.toHaveBeenCalled();
      expect(deps.release).toHaveBeenCalledTimes(1);
      expect(deps.release).toHaveBeenCalledWith(["ack-1", "ack-2", "ack-3"]);
      expect(deps.log).toHaveBeenCalledWith(
        "dry run: inspected 2, would replay 1",
      );
    });

    it("counts the limit in inspected messages", async () => {
      const deps = fakeDeps([message(1, "Bar"), message(2), message(3)]);
      const report = await replayDeadLetters(deps, {
        ...OPTIONS,
        dryRun: true,
        limit: 2,
      });
      expect(report).toMatchObject({ stopReason: "limit", matched: 1 });
      expect(deps.pull).toHaveBeenCalledTimes(1);
    });
  });
});
