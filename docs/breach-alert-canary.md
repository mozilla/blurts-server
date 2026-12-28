# Breach alert canary

To help automate the investigation of real issues in our software or infrastructure, every 6 hours a Kubernetes CronJob in stage and prod runs `npm run cron:breach-alert-canary`. This POSTs one synthetic breach to `/api/v1/hibp/notify`, which then takes the real path

> Pub/Sub, the email consumer and SES.

The job and the consumer each log a line, which log-based metrics count, and a Yardstick (Grafana) alert fires when the consumer's line stops. This is being done because of [IIM-306](https://mozilla-hub.atlassian.net/browse/IIM-306). _Note that this does not prove the email reached the inbox._

```mermaid
sequenceDiagram
    participant C as Canary cron
    participant N as /api/v1/hibp/notify
    participant P as Pub/Sub
    participant E as Email consumer
    participant L as Logs and Yardstick
    C->>N: POST MonitorSyntheticCanary, canary's hash
    N->>P: publish
    N-->>C: 200
    C->>L: breach_alert_canary_notify {status}
    P->>E: message
    E->>E: email monitor-personas+canary@mozilla.com
    E->>L: breach_alert_canary_sent
```

`run` in [`breachAlertCanary.ts`](../src/scripts/cronjobs/breachAlertCanary/breachAlertCanary.ts) authenticates with the first token in `HIBP_NOTIFY_TOKEN`. The consumer only emails personas for `MonitorSynthetic*` names, and never records the send, so `canary` gets the email every run. For more information, see "Synthetic breaches" in [the breach pipeline doc](architecture/flows/breach-pipeline.md).

## Setup

- The CronJob's schedule and env vars live in `webservices-infra`, `monitor/k8s/monitor-www`. It sets `BREACH_ALERT_CANARY_URL` to the in-cluster service, `http://monitor-api-endpoint:8080/api/v1/hibp/notify`. This skips the Gateway and its `X-Fastly-Request` check. Unset, the job posts to `SERVER_URL`.
- Log-based metrics count both log lines. They live in `webservices-infra`, `monitor/tf/<env>/metrics.tf`, added with the CronJob. They match the exact log messages in [`logMessages.ts`](../src/scripts/cronjobs/breachAlertCanary/logMessages.ts), so renaming either one breaks the alert.
- The Yardstick alert fires when stage or prod has no `breach_alert_canary_sent` for 7 hours (one run plus a margin). Its no data state is Alerting, because a log-based metric writes nothing when the line stops. Don't change it to OK. It links to this doc. A panel shows both metrics, with notify split by `status`.
- The `canary` account must exist in each environment. See [synthetic personas](synthetic-personas.md).

## When it alerts

First, check the notify panel, or search the logs for `breach_alert_canary_notify`. No line means the job didn't run, or it threw, and the error is in Sentry. Otherwise, its `status`:

- `2xx`: the route queued it. Go to "Break after the route" below.
- `401`: the job's token isn't in the route's `HIBP_NOTIFY_TOKEN`.
- `400` or `500`: the route rejected or failed to read the body.
- `429`: the Pub/Sub publish failed. The route logs `error_queuing_hibp_breach` with the gRPC `code` and `details`, and reports to Sentry.
- Anything else, such as `403` or `404`: the request didn't reach the route. Check `BREACH_ALERT_CANARY_URL`.
- A thrown error (refused, 30s timeout): the service is down or unreachable from the job.

### Break after the route

The notify status was `2xx`, but the consumer didn't log `breach_alert_canary_sent`.

1. Sentry "Synthetic breach emailed nobody": `skipped` above zero usually means a gotcha below.
2. Sentry "Unknown synthetic breach": the catalog lost `MonitorSyntheticCanary`.
3. Is the consumer running, and is the subscription backing up or dead-lettering?
4. Consumer logs for SES send errors.

## Potential Gotchas

- `canary` must sign in once a year. Recipient lookup skips subscribers whose `fxa_session_expiry` is over a year old.
- One-click unsubscribe on a canary email turns off its alerts (`all_emails_to_primary` null). Sign in as `canary` and turn them back on.

## Run it locally

With `npm run dev` and the Pub/Sub emulator up, and a local `canary` subscriber:

```bash
npm run dev:cron:breach-alert-canary        # logs status 200
SMTP_URL= npm run dev:cron:breach-alerts    # logs the email and breach_alert_canary_sent
```
