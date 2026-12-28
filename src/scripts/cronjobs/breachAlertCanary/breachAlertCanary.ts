/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Heartbeat through the real notify route. See docs/breach-alert-canary.md

import { createHash } from "crypto";
import type { PostHibpNotificationRequestBody } from "../../../app/api/v1/hibp/notify/route";
import { SYNTHETIC_BREACH_PREFIX } from "../../../app/functions/server/synthetic/breaches";
import { personaAddress } from "../../../app/functions/server/synthetic/personas";
import { logger } from "../../../app/functions/server/logging";
import { CANARY_NOTIFY_LOG } from "./logMessages";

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
}) {
  const { url, token, fetch: fetchFn } = options;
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
  logger.info(CANARY_NOTIFY_LOG, { status: response.status });
  // No throw, so the job doesn't re-POST
}
