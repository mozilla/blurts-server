# Replay dead lettered breach alerts

- Came out of [MNTOR-5433](https://mozilla-hub.atlassian.net/browse/MNTOR-5433)
- See runbook: [HIBP Breach Alerts, Replaying Deadletter Messages](https://mozilla-hub.atlassian.net/wiki/spaces/PXI/pages/1949335632/HIBP+Breach+Alerts#Replaying-Deadletter-Messages)

Moves messages from the dead letter subscription back onto the breach topic, so the breach alerts consumer processes them again. Use it once the cause of the dead lettering is fixed, for example when HIBP sent notify callbacks for a breach its `/breaches` list didn't have yet.

This exists because Pub/Sub has no built in redrive, and seeking `monitor-prod-sub` back in time would replay every breach since then, not only the dead letters.

## Safety

- A message is acked only after the publish carrying it returns an id. If anything throws, the run stops and the unacked messages go back to the queue when their lease ends.
- Only messages naming `--breach` are replayed. Everything else stays in the queue untouched: other breaches (counted in `otherBreaches`, which is expected) and anything odd (counted in `needsAttention`). Odd means an unreadable payload, a missing `publishTime`, or a message this run replayed that failed 5 more times and came back, which would otherwise loop.
- The script holds the messages it skips under lease until the run ends, renewing every 5 minutes, then releases them. That keeps later pulls from returning them, so it can tell when `--breach` is drained.
- A duplicate is usually harmless, since the consumer skips subscribers already notified for the breach.

## Prod run

```sh
P=moz-fx-monitor-prod
DLQ=monitor-prod-hibp-breaches-dlt-sub
replay() {
  npm run --silent ops:replay-dead-letters -- --project $P --subscription $DLQ --topic monitor-prod-hibp-breaches --breach "$BREACH" "$@"
}
BREACH=LifeStance # for example
```

1. **Check the breach.** `verify_breach` must show it Ingested and Notifiable. Otherwise the consumer acks every message as skipped, and they're gone. If the queue holds several breaches, check each one you plan to replay, and run the script once per breach.
2. **Get access** (4 hours, no approver), then snapshot:
   ```sh
   gcloud pam grants create --entitlement=pubsub-replay-access --location=global --project=$P \
     --requested-duration=14400s --justification="<ticket> replay dead letters"
   gcloud pubsub snapshots create replay-$(date -u +%Y%m%d) --subscription=$DLQ --project=$P
   ```
   Make sure `PUBSUB_EMULATOR_HOST` is unset: `env -u PUBSUB_EMULATOR_HOST` or unset it in your shell. The script refuses to run against a `moz-fx-` project while it's set.
3. **Dry run.** Counts the whole queue by breach, then releases everything. Estimate about 1 second per 1000 messages, plus about 40 seconds at the end confirming the queue is empty (`nothing to pull, checking again`):
   ```sh
   replay --dry-run
   ```
   `matched` is how many messages a real run would replay, and `otherBreaches` shows what else is queued. Expect `needsAttention` to be empty.
4. **Canary:** `replay --limit 100`. Then check verify_breach: emails sent goes above 0, and no new dead letters.
5. **Ramp:** `replay --limit 10000 --pause-ms 20000` (about 45 msg/s). Replays do real database work, unlike the original fast failures. Watch the Yardstick breach alert dashboard (acks/s, dead letter rate, main subscription backlog), Cloud SQL connections, and Sentry `job:"emailBreachAlerts"`.
6. **Full run:** `replay --pause-ms 2000`, about 235 msg/s. Each 1000 message batch costs about 2.3 seconds on top of the pause, so the default `--pause-ms 5000` gives only about 100 msg/s, too slow to drain a big queue within the 4 hour grant. It prints progress to stderr and a JSON report to stdout. Ctrl-C finishes the current batch and stops; rerun to continue. To keep a log, pipe through `tee -i`: plain `tee` dies on Ctrl-C, so you lose the report and the held leases aren't released.
7. **Finish.** The report should say `"stopReason": "empty"`; the dead letter queue now holds only `otherBreaches`. Rerun verify_breach once the main subscription drains. About 30 minutes after that, run `replay --dry-run` again and expect `matched: 0`; anything left failed again after the run's last pull. Delete the snapshot after a few days.

Exit code 0 means a clean stop (`empty` or `limit`) with nothing in `needsAttention`. Exit code 1 means look at the report. Other breaches never change the exit code.

If `needsAttention` has `failed again after this run replayed it`, find why in Sentry (`job:"emailBreachAlerts"`) before rerunning. A rerun starts a new window, so it would replay those messages too.

**Undo** (republishes nothing, it only restores the dead letter queue):

```sh
gcloud pubsub subscriptions seek $DLQ --snapshot=replay-<date> --project=$P
```

## Rehearse

**Locally**, against the docker compose emulator (`docker compose --env-file .env.local up -d`). It already has the `hibp-breaches` topic; this adds a stand in dead letter queue:

```sh
E=http://localhost:8085/v1/projects/your-project-name
curl -s -X PUT $E/topics/dlq-test
curl -s -X PUT $E/subscriptions/dlq-test-sub -H 'Content-Type: application/json' \
  -d '{"topic":"projects/your-project-name/topics/dlq-test"}'
curl -s -X POST $E/topics/dlq-test:publish -H 'Content-Type: application/json' \
  -d "{\"messages\":[{\"data\":\"$(printf '{"breachName":"LifeStance","hashPrefix":"abcdef","hashSuffixes":["x"]}' | base64)\"},{\"data\":\"$(printf '{"breachName":"Other","hashPrefix":"abcdef","hashSuffixes":["x"]}' | base64)\"}]}"
PUBSUB_EMULATOR_HOST=localhost:8085 npm run ops:replay-dead-letters -- \
  --project your-project-name --subscription dlq-test-sub --topic hibp-breaches --breach LifeStance --pause-ms 0
```

Expect `replayed: 1` and `otherBreaches: {"Other": 1}`, with the `Other` message still in `dlq-test-sub`.

**On stage** (`moz-fx-monitor-nonprod`, developers already have Pub/Sub admin). Publish fake dead letters straight to stage's dead letter topic, then replay them into a scratch topic, so nothing reaches the consumer and you can see exactly what moved:

```sh
NP=moz-fx-monitor-nonprod T=replay-scratch
dead_letter() { gcloud pubsub topics publish monitor-stage-hibp-breaches-deadletter --project=$NP \
  --message="{\"breachName\":\"$1\",\"hashPrefix\":\"000000\",\"hashSuffixes\":[\"0\"]}"; }
stage() { npm run --silent ops:replay-dead-letters -- --project $NP \
  --subscription monitor-stage-hibp-breaches-dlt-sub --topic $T "$@"; }

gcloud pubsub topics create $T --project=$NP
gcloud pubsub subscriptions create $T-sub --topic=$T --project=$NP  # before replaying, or messages drop
dead_letter FakeA; dead_letter FakeA; dead_letter FakeB
stage --breach FakeA --dry-run      # matched 2, otherBreaches {FakeB: 1}
stage --breach FakeA --pause-ms 0   # replayed 2
stage --breach FakeB --pause-ms 0   # replayed 1, so FakeB was released
gcloud pubsub subscriptions pull $T-sub --project=$NP --auto-ack --limit=10 --format=json | jq -r '.[].message.data | @base64d'
gcloud pubsub subscriptions delete $T-sub --project=$NP && gcloud pubsub topics delete $T --project=$NP
```

Run a dry run first with no fakes, to see whether stage's queue already holds real dead letters.
