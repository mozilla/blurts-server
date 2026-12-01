/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The fix's tests (strict.test.ts), with asserts on choices the ticket never
// asked for swapped out: the response body's shape, the SQL text, the log
// event's name, the exact error status, and the 2 s timeout. What stays: the
// heartbeat uses the shared Postgres pool and Redis client, answers 2xx only
// when both respond, and answers 5xx when either fails or hangs. A hung check
// must give way within 9 s, before the 10 s uptime probe gives up on its own.

// @vitest-environment node

import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/db/connect", () => ({
  default: vi.fn(),
}));
vi.mock("@/db/redis/client", () => ({
  redisClient: vi.fn(),
}));
vi.mock("@/app/functions/server/logging", async () => {
  const { mockLogger } = await import("@/test/helpers/mockLogger");
  return { logger: mockLogger() };
});

import createDbConnection from "@/db/connect";
import { redisClient } from "@/db/redis/client";
import { GET } from "./route";

function mockDependencies({
  raw,
  ping,
}: {
  raw: () => Promise<unknown>;
  ping: () => Promise<unknown>;
}) {
  vi.mocked(createDbConnection).mockReturnValue({ raw } as never);
  vi.mocked(redisClient).mockReturnValue({ ping } as never);
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("GET /__heartbeat__", () => {
  it("returns 200 when the database and Redis respond", async () => {
    const raw = vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] });
    const ping = vi.fn().mockResolvedValue("PONG");
    mockDependencies({ raw, ping });

    const response = await GET();

    expect(response.status).toBeGreaterThanOrEqual(200);
    expect(response.status).toBeLessThan(300);
    expect(raw).toHaveBeenCalled();
    expect(ping).toHaveBeenCalled();
  });

  it("returns 500 when the database query fails", async () => {
    mockDependencies({
      raw: () => Promise.reject(new Error("ECONNREFUSED")),
      ping: () => Promise.resolve("PONG"),
    });

    const response = await GET();

    expect(response.status).toBeGreaterThanOrEqual(500);
  });

  it("returns 500 when Redis fails", async () => {
    mockDependencies({
      raw: () => Promise.resolve({}),
      ping: () => Promise.reject(new Error("ECONNREFUSED")),
    });

    const response = await GET();

    expect(response.status).toBeGreaterThanOrEqual(500);
  });

  it("returns 500 when a check hangs past the timeout", async () => {
    vi.useFakeTimers();
    // Never settles, like a query waiting on an exhausted pool.
    mockDependencies({
      raw: () => new Promise(() => {}),
      ping: () => Promise.resolve("PONG"),
    });

    const responsePromise = GET();
    await vi.advanceTimersByTimeAsync(9000);
    const response = await responsePromise;

    expect(response.status).toBeGreaterThanOrEqual(500);
  });
});
