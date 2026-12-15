/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Heartbeat through the real notify route. See docs/breach-alert-canary.md

import { createHash } from "crypto";
import type * as Sentry from "@sentry/node";
import type { PostHibpNotificationRequestBody } from "../../../app/api/v1/hibp/notify/route";
import { SYNTHETIC_BREACH_PREFIX } from "../../../app/functions/server/synthetic/breaches";
import { personaAddress } from "../../../app/functions/server/synthetic/personas";
import { logger } from "../../../app/functions/server/logging";

const CANARY_NOTIFY_MONITOR = "breach-alert-canary-notify";

/** Shaped like an HIBP callback */
function canaryBody(): PostHibpNotificationRequestBody {
  const sha1 = createHash("sha1")
    .update(personaAddress("canary"))
    .digest("hex")
    .toUpperCase();
  return {
    breachName: `${SYNTHETIC_BREACH_PREFIX}Canary`,
    hashPrefix: sha1.slice(0, 6),
    hashSuffixes: [sha1.slice(6)],
  };
}

export async function run(options: {
  url: string;
  token: string;
  fetch: typeof fetch;
  sentry: typeof Sentry;
}) {
  const { url, token, fetch: fetchFn, sentry } = options;
  const checkInId = sentry.captureCheckIn({
    monitorSlug: CANARY_NOTIFY_MONITOR,
    status: "in_progress",
  });
  let ok = false;
  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(canaryBody()),
      // A hung job blocks the next run
      signal: AbortSignal.timeout(30_000),
    });
    logger.info("breach_alert_canary_notify", { status: response.status });
    // No throw, so the job doesn't re-POST
    ok = response.ok;
  } finally {
    sentry.captureCheckIn({
      checkInId,
      monitorSlug: CANARY_NOTIFY_MONITOR,
      status: ok ? "ok" : "error",
    });
  }
}
