/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Moves one breach's messages from the dead letter subscription back onto the breach topic,
 * so the consumer processes them again. See README.md for when and how to run it.
 *
 * Safety rules, each covered by core.test.ts:
 *   - A message is acked only after the publish that carries it has returned its id.
 *   - Any other message (another breach, bad payload, or one this run already replayed that
 *     failed again) is held under lease until the run ends, then released untouched. Holding
 *     keeps later pulls from returning it, so the run can tell when its breach is drained.
 *   - Anything that throws stops the run. Unacked messages go back to the queue on their own.
 * The I/O lives in index.ts; everything here is injected so it can be tested.
 */

export type PulledMessage = {
  ackId: string;
  messageId: string;
  data: Uint8Array;
  /** When Pub/Sub dead lettered it (the dead letter topic's publish time). */
  publishTime: Date;
};

export type ReplayDeps = {
  pull: (maxMessages: number) => Promise<PulledMessage[]>;
  extendLease: (ackIds: string[], seconds: number) => Promise<void>;
  /** Makes leased messages deliverable again right away (ack deadline 0). */
  release: (ackIds: string[]) => Promise<void>;
  /** One publish request; resolves with one id per message, or throws. */
  publish: (data: Uint8Array[]) => Promise<string[]>;
  ack: (ackIds: string[]) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** Milliseconds since the epoch; used to renew held leases. */
  now: () => number;
  /** True once the operator asked to stop (Ctrl-C); checked between batches. */
  stopRequested: () => boolean;
  log: (message: string) => void;
};

export type ReplayOptions = {
  /** Only messages naming this breach are replayed. */
  breachName: string;
  /** Messages dead-lettered at or after this time failed again after this run replayed them. */
  startedAt: Date;
  batchSize: number;
  /** Stop after replaying this many (dry run: inspecting this many). Undefined drains. */
  limit?: number;
  pauseMs: number;
  dryRun: boolean;
};

export type StopReason = "empty" | "limit" | "operator" | "publish_mismatch";

export type ReplayReport = {
  stopReason: StopReason;
  /** Published and acked. Always 0 in a dry run. */
  replayed: number;
  /** Messages for --breach that passed every check (dry run: would be replayed). */
  matched: number;
  /** Messages for other breaches, left in the queue. Expected, not an error. */
  otherBreaches: Record<string, number>;
  /** Messages for --breach left in the queue, by reason. Someone should look. */
  needsAttention: Record<string, number>;
};

export type Verdict =
  | { kind: "replay" }
  | { kind: "other_breach"; breachName: string }
  | { kind: "needs_attention"; reason: string };

/**
 * Lease for every pulled message: Pub/Sub's maximum, and no shorter than the
 * publish client's 600s retry budget. Outliving it only causes duplicates.
 */
export const LEASE_SECONDS = 600;
/** Renew held leases this often, well inside LEASE_SECONDS. */
export const HOLD_RENEW_MS = 300_000;
/** Pub/Sub's cap on messages per pull and per publish request. */
export const MAX_BATCH = 1000;
/** Empty pulls in a row before we call the subscription drained. */
export const EMPTY_PULLS_TO_STOP = 3;

/** Decides what to do with one dead lettered message. */
export function classify(
  message: PulledMessage,
  options: Pick<ReplayOptions, "breachName" | "startedAt">,
): Verdict {
  const name = breachNameOf(message.data);
  if (name === null) {
    return {
      kind: "needs_attention",
      reason: "payload is not JSON with a breachName",
    };
  }
  if (name !== options.breachName) {
    return { kind: "other_breach", breachName: name };
  }
  const publishedAt = message.publishTime.getTime();
  // Without a real time, the loop guard can't work.
  if (!Number.isFinite(publishedAt) || publishedAt <= 0) {
    return {
      kind: "needs_attention",
      reason: "publishTime is missing or invalid",
    };
  }
  if (publishedAt >= options.startedAt.getTime()) {
    return {
      kind: "needs_attention",
      reason: "failed again after this run replayed it",
    };
  }
  return { kind: "replay" };
}

/** Reads breachName from a HIBP notify payload, or null if it has none. */
export function breachNameOf(data: Uint8Array): string | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(data).toString("utf8"));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "breachName" in parsed &&
      typeof parsed.breachName === "string"
    ) {
      return parsed.breachName;
    }
    return null;
  } catch {
    return null;
  }
}

function increment(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Runs the replay loop until its breach is drained, the limit is hit, or something is off. */
export async function replayDeadLetters(
  deps: ReplayDeps,
  options: ReplayOptions,
): Promise<ReplayReport> {
  if (
    !Number.isInteger(options.batchSize) ||
    options.batchSize < 1 ||
    options.batchSize > MAX_BATCH
  ) {
    throw new Error(`batchSize must be 1 to ${MAX_BATCH}`);
  }
  const report: ReplayReport = {
    stopReason: "empty",
    replayed: 0,
    matched: 0,
    otherBreaches: {},
    needsAttention: {},
  };
  // messageId -> latest ackId. Keyed by messageId so a redelivery isn't counted twice.
  const held = new Map<string, string>();
  let lastRenew = deps.now();
  let inspected = 0;
  let emptyPulls = 0;

  // Pulled messages already carry a full lease, so holding just records them.
  const hold = (messages: PulledMessage[]) => {
    for (const m of messages) {
      held.set(m.messageId, m.ackId);
    }
  };

  const progress = () => {
    const skipped = held.size - (options.dryRun ? report.matched : 0);
    return options.dryRun
      ? `dry run: inspected ${inspected}, would replay ${report.matched}`
      : `replayed ${report.replayed}, left in queue ${skipped}`;
  };

  try {
    while (true) {
      if (deps.stopRequested()) {
        report.stopReason = "operator";
        break;
      }
      const done = options.dryRun ? inspected : report.replayed;
      const remaining =
        options.limit === undefined ? options.batchSize : options.limit - done;
      if (remaining <= 0) {
        report.stopReason = "limit";
        break;
      }
      if (held.size > 0 && deps.now() - lastRenew >= HOLD_RENEW_MS) {
        await deps.extendLease([...held.values()], LEASE_SECONDS);
        lastRenew = deps.now();
      }

      const pulled = await deps.pull(Math.min(options.batchSize, remaining));
      if (pulled.length === 0) {
        // Pull can come back empty while messages remain, so ask again.
        emptyPulls += 1;
        if (emptyPulls >= EMPTY_PULLS_TO_STOP) {
          report.stopReason = "empty";
          break;
        }
        deps.log(
          `nothing to pull, checking again (${emptyPulls} of ${EMPTY_PULLS_TO_STOP})`,
        );
        continue;
      }
      emptyPulls = 0;
      await deps.extendLease(
        pulled.map((m) => m.ackId),
        LEASE_SECONDS,
      );

      // A lapsed hold can come back; refresh its ackId but don't count it again.
      const batch: PulledMessage[] = [];
      const redelivered: PulledMessage[] = [];
      for (const m of pulled) {
        (held.has(m.messageId) ? redelivered : batch).push(m);
      }
      hold(redelivered);

      const toReplay: PulledMessage[] = [];
      const toHold: PulledMessage[] = [];
      for (const message of batch) {
        inspected += 1;
        const verdict = classify(message, options);
        if (verdict.kind === "replay") {
          report.matched += 1;
          (options.dryRun ? toHold : toReplay).push(message);
          continue;
        }
        toHold.push(message);
        if (verdict.kind === "other_breach") {
          if (report.otherBreaches[verdict.breachName] === undefined) {
            deps.log(
              `skipping breach ${verdict.breachName}, leaving it in the queue`,
            );
          }
          increment(report.otherBreaches, verdict.breachName);
        } else {
          deps.log(
            `warning: leaving ${message.messageId} in the queue: ${verdict.reason}`,
          );
          increment(report.needsAttention, verdict.reason);
        }
      }
      hold(toHold);

      if (toReplay.length > 0) {
        const publishedIds = await deps.publish(toReplay.map((m) => m.data));
        if (publishedIds.length !== toReplay.length) {
          // Unknown which ones landed. Leave all unacked; the consumer skips repeats.
          report.stopReason = "publish_mismatch";
          break;
        }
        await deps.ack(toReplay.map((m) => m.ackId));
        report.replayed += toReplay.length;
      }
      deps.log(progress());
      if (toReplay.length > 0 && options.pauseMs > 0) {
        await deps.sleep(options.pauseMs);
      }
    }
  } finally {
    if (held.size > 0) {
      try {
        await deps.release([...held.values()]);
      } catch (error) {
        // Not fatal: the leases lapse within LEASE_SECONDS.
        deps.log(`couldn't release held messages: ${String(error)}`);
      }
    }
  }
  return report;
}
