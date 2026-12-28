/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * @vitest-environment node
 */

import { vi, describe, it, expect, beforeEach } from "vitest";
import { logger } from "../../../app/functions/server/logging";
import { run } from "./breachAlertCanary";
import { CANARY_NOTIFY_LOG } from "./logMessages";

vi.mock("../../../app/functions/server/logging", () => ({
  logger: { info: vi.fn() },
}));

const URL = "http://monitor-api-endpoint:8080/api/v1/hibp/notify";
// sha1("monitor-personas+canary@mozilla.com")
const CANARY_SHA1 = "90850D17400AA999B87CF832043D63801F0DB278";

function setup(response: () => Promise<Response>) {
  const fetchFn = vi.fn<typeof fetch>(response);
  const go = () => run({ url: URL, token: "secret", fetch: fetchFn });
  return { fetchFn, go };
}

describe("breach alert canary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("posts the canary breach for the canary persona", async () => {
    const { fetchFn, go } = setup(async () => new Response(null));
    await go();

    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(URL);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer secret",
    );
    expect(JSON.parse(init?.body as string)).toEqual({
      breachName: "MonitorSyntheticCanary",
      hashPrefix: CANARY_SHA1.slice(0, 6),
      hashSuffixes: [CANARY_SHA1.slice(6)],
    });
  });

  it.each([200, 401, 403, 429, 500])(
    "logs status %i without throwing",
    async (status) => {
      const { go } = setup(async () => new Response(null, { status }));
      await expect(go()).resolves.toBeUndefined();

      expect(vi.mocked(logger.info)).toHaveBeenCalledWith(CANARY_NOTIFY_LOG, {
        status,
      });
    },
  );

  it("rethrows when fetch fails, without a status log", async () => {
    const failure = new TypeError("fetch failed");
    const { fetchFn, go } = setup(async () => {
      throw failure;
    });

    await expect(go()).rejects.toBe(failure);
    expect(fetchFn.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    expect(vi.mocked(logger.info)).not.toHaveBeenCalled();
  });
});
