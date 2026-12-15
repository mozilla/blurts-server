/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Canary alert log messages. See docs/breach-alert-canary.md
// Infra metrics match exactly; renaming breaks alerting

/** Job: notify route answered, with status */
export const CANARY_NOTIFY_LOG = "breach_alert_canary_notify";

/** Consumer: emailed canary; the alert counts this */
export const CANARY_SENT_LOG = "breach_alert_canary_sent";
