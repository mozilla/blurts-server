/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * @vitest-environment node
 */

import { vi, describe, it, expect } from "vitest";
import type * as Sentry from "@sentry/node";
import { run } from "./breachAlertCanary";

const URL = "http://monitor-api-endpoint:8080/api/v1/hibp/notify";
// sha1("monitor-personas+canary@mozilla.com")
const CANARY_SHA1 = "90850D17400AA999B87CF832043D63801F0DB278";

function setup(response: () => Promise<Response>) {
  const fetchFn = vi.fn<typeof fetch>(response);
  const sentry = {
    captureCheckIn: vi.fn().mockReturnValue("check-in-id"),
  } as unknown as typeof Sentry;
  const go = () => run({ url: URL, token: "secret", fetch: fetchFn, sentry });
  return { fetchFn, captureCheckIn: vi.mocked(sentry.captureCheckIn), go };
}

describe("breach alert canary", () => {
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

  it.each([
    [200, "ok"],
    [401, "error"],
    [403, "error"],
    [429, "error"],
    [500, "error"],
  ])("on a %i, checks in %s", async (status, result) => {
    const { captureCheckIn, go } = setup(
      async () => new Response(null, { status }),
    );
    await go();

    expect(captureCheckIn.mock.calls).toEqual([
      [{ monitorSlug: "breach-alert-canary-notify", status: "in_progress" }],
      [
        {
          checkInId: "check-in-id",
          monitorSlug: "breach-alert-canary-notify",
          status: result,
        },
      ],
    ]);
  });

  it("checks in error and rethrows when fetch fails", async () => {
    const failure = new TypeError("fetch failed");
    const { fetchFn, captureCheckIn, go } = setup(async () => {
      throw failure;
    });

    await expect(go()).rejects.toBe(failure);
    expect(fetchFn.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    expect(captureCheckIn).toHaveBeenLastCalledWith({
      checkInId: "check-in-id",
      monitorSlug: "breach-alert-canary-notify",
      status: "error",
    });
  });
});
