/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cron entrypoint: one canary POST per run

import * as Sentry from "@sentry/node";
import { config } from "../../../config";
import { run } from "./breachAlertCanary";

Sentry.init({
  environment: config.appEnv,
  dsn: config.sentryDsn,
  tracesSampleRate: 1.0,
});

Sentry.setTag("job", "breachAlertCanary");

try {
  await run({
    url:
      config.breachAlertCanaryUrl || `${config.serverUrl}/api/v1/hibp/notify`,
    token: config.hibpNotifyToken.split(",")[0].trim(),
    fetch,
  });
} catch (error) {
  // Refused or timed out
  Sentry.captureException(error);
  process.exitCode = 1;
} finally {
  // Flush before the process exits
  await Sentry.flush(2000);
}
