/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { v1 } from "@google-cloud/pubsub";
import * as grpc from "@grpc/grpc-js";
import {
  MAX_BATCH,
  replayDeadLetters,
  type PulledMessage,
  type ReplayDeps,
} from "./core";

const HELP = `Replay dead-lettered breach alerts onto the breach topic.

Usage:
  npm run ops:replay-dead-letters -- \\
    --project moz-fx-monitor-prod \\
    --subscription monitor-prod-hibp-breaches-dlt-sub \\
    --topic monitor-prod-hibp-breaches \\
    --breach LifeStance [--limit 100] [--dry-run]

Required:
  --project       GCP project holding the subscription and topic
  --subscription  dead-letter subscription to drain
  --topic         topic the consumer reads from
  --breach        breach to replay; other breaches stay in the queue, counted

Optional:
  --limit N       stop after replaying N (dry run: inspecting N). Default: all
  --batch N       messages per pull and publish, 1 to ${MAX_BATCH} (default ${MAX_BATCH})
  --pause-ms N    wait after each publish (default 5000, about 100 msg/s;
                  2000 gives about 235 msg/s)
  --dry-run       count the queue by breach, publish and ack nothing
  --help          show this text

Messages it doesn't replay stay leased until the run ends, then go back untouched.
Exit code 0: drained or hit --limit, nothing in needsAttention.
1: needsAttention, Ctrl-C, a publish mismatch, or an error. 2: bad flags.
Ctrl-C finishes the current batch, then stops. Read README.md before a prod run.
`;

/** modifyAckDeadline and acknowledge take at most this many ids per request. */
const IDS_PER_REQUEST = 1000;
/** Lease requests in flight at once, so renewing a big held set stays fast. */
const LEASE_CONCURRENCY = 10;
/** A second SIGINT sooner than this is the same Ctrl-C, forwarded. */
const SIGINT_REPEAT_MS = 2000;
/** gRPC DEADLINE_EXCEEDED: how an empty long poll can end. */
const DEADLINE_EXCEEDED = 4;

/** Reads and validates the CLI flags; exits 2 on bad input. */
function parse() {
  const { values } = parseArgs({
    options: {
      project: { type: "string" },
      subscription: { type: "string" },
      topic: { type: "string" },
      breach: { type: "string" },
      limit: { type: "string" },
      batch: { type: "string", default: String(MAX_BATCH) },
      "pause-ms": { type: "string", default: "5000" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  const { project, subscription, topic, breach } = values;
  if (!project || !subscription || !topic || !breach) {
    fail("--project, --subscription, --topic and --breach are required");
  }
  const limit =
    values.limit === undefined ? undefined : toCount("--limit", values.limit);
  const dryRun = values["dry-run"];
  return {
    project,
    subscription,
    topic,
    breach,
    limit,
    dryRun,
    batchSize: toCount("--batch", values.batch),
    pauseMs: toCount("--pause-ms", values["pause-ms"], 0),
  };
}

/** Parses a whole number flag at least `min`, or exits 2. */
function toCount(flag: string, raw: string, min = 1): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    fail(`${flag} must be a whole number >= ${min}`);
  }
  return n;
}

/** Prints the problem and the help text, then exits 2. */
function fail(message: string): never {
  process.stderr.write(`${message}\n\n${HELP}`);
  process.exit(2);
}

/** Emulator settings, refusing a leaked emulator host for a real project. */
function clientOptions(project: string) {
  const emulator = process.env.PUBSUB_EMULATOR_HOST;
  if (!emulator) {
    return {};
  }
  if (project.startsWith("moz-fx-")) {
    fail(
      `PUBSUB_EMULATOR_HOST=${emulator} is set but --project is ${project}. Unset it (check .env.local and your shell).`,
    );
  }
  const [servicePath, port] = emulator.split(":");
  return {
    servicePath,
    port: Number(port),
    sslCreds: grpc.credentials.createInsecure(),
  };
}

/** Splits `items` into arrays of at most `size`. */
function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Converts a protobuf Timestamp to a Date; missing parts count as 0. */
function toDate(
  ts: { seconds?: unknown; nanos?: number | null } | null | undefined,
): Date {
  return new Date(Number(ts?.seconds ?? 0) * 1000 + (ts?.nanos ?? 0) / 1e6);
}

/** Wires the Pub/Sub clients into the replay loop and prints its report. */
async function main() {
  const args = parse();
  const options = clientOptions(args.project);
  const subscriber = new v1.SubscriberClient(options);
  const publisher = new v1.PublisherClient(options);
  const subscription = `projects/${args.project}/subscriptions/${args.subscription}`;
  const topic = `projects/${args.project}/topics/${args.topic}`;

  let stop = false;
  let stopAt = 0;
  process.on("SIGINT", () => {
    // npm forwards the terminal's SIGINT, so one Ctrl-C arrives twice.
    if (stop && Date.now() - stopAt > SIGINT_REPEAT_MS) {
      process.exit(130);
    }
    if (stop) {
      return;
    }
    stop = true;
    stopAt = Date.now();
    process.stderr.write(
      "\nStopping after this batch. Ctrl-C again to quit now.\n",
    );
  });

  const modifyDeadline = async (ackIds: string[], seconds: number) => {
    const requests = chunks(ackIds, IDS_PER_REQUEST);
    for (const group of chunks(requests, LEASE_CONCURRENCY)) {
      await Promise.all(
        group.map((ids) =>
          subscriber.modifyAckDeadline({
            subscription,
            ackIds: ids,
            ackDeadlineSeconds: seconds,
          }),
        ),
      );
    }
  };

  const deps: ReplayDeps = {
    pull: async (maxMessages) => {
      let response;
      try {
        [response] = await subscriber.pull({ subscription, maxMessages });
      } catch (error) {
        if ((error as { code?: unknown }).code === DEADLINE_EXCEEDED) {
          return [];
        }
        throw error;
      }
      return (response.receivedMessages ?? []).map(
        (received): PulledMessage => {
          const { ackId } = received;
          const messageId = received.message?.messageId;
          if (!ackId || !messageId) {
            throw new Error("Pub/Sub returned a message without ids");
          }
          return {
            ackId,
            messageId,
            data: toBytes(received.message?.data),
            publishTime: toDate(received.message?.publishTime),
          };
        },
      );
    },
    extendLease: modifyDeadline,
    release: (ackIds) => modifyDeadline(ackIds, 0),
    publish: async (data) => {
      const [response] = await publisher.publish({
        topic,
        messages: data.map((d) => ({ data: d })),
      });
      return response.messageIds ?? [];
    },
    ack: async (ackIds) => {
      for (const ids of chunks(ackIds, IDS_PER_REQUEST)) {
        await subscriber.acknowledge({ subscription, ackIds: ids });
      }
    },
    sleep: (ms) => sleep(ms),
    now: () => Date.now(),
    stopRequested: () => stop,
    log: (message) =>
      process.stderr.write(`${new Date().toISOString()} ${message}\n`),
  };

  const startedAt = new Date();
  deps.log(
    `${args.dryRun ? "DRY RUN " : ""}${subscription} -> ${topic}, breach ${args.breach}, started ${startedAt.toISOString()}`,
  );
  const report = await replayDeadLetters(deps, {
    ...args,
    breachName: args.breach,
    startedAt,
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  await Promise.all([subscriber.close(), publisher.close()]);
  const clean = report.stopReason === "empty" || report.stopReason === "limit";
  const attention = Object.keys(report.needsAttention).length > 0;
  process.exit(clean && !attention ? 0 : 1);
}

/** Returns message data as bytes; gRPC may hand back base64 text. */
function toBytes(data: Uint8Array | string | null | undefined): Uint8Array {
  if (data === null || data === undefined) {
    return new Uint8Array();
  }
  return typeof data === "string" ? Buffer.from(data, "base64") : data;
}

main().catch((error: unknown) => {
  // Anything unacked returns to the queue once its lease ends.
  process.stderr.write(
    `Replay stopped on an error. Unacked messages are safe in the subscription.\n${
      error instanceof Error ? (error.stack ?? error.message) : String(error)
    }\n`,
  );
  process.exit(1);
});
