/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Message, PubSub } from "@google-cloud/pubsub";
import type { Logger } from "winston";
import { type HibpLikeDbBreach } from "../../../utils/hibp";
import { sendEmail as sendEmailFn } from "../../../utils/email";
import * as Sentry from "@sentry/node";
import { getBreachNotificationSubscribersByHashes } from "../../../db/models/BreachNotificationSubscriber";
import {
  addEmailNotification,
  markEmailAsNotified,
  isSubscriberNotifiedForBreach,
} from "../../../db/tables/email_notifications";
import { getCronjobL10n } from "../../../app/functions/l10n/cronjobs";
import { renderEmail } from "../../../emails/renderEmail";
import { BreachAlertEmail } from "../../../emails/templates/breachAlert/BreachAlertEmail";
import { getBreachAlertsUnsubscribeLink } from "../../../app/functions/cronjobs/unsubscribeLinks";
import { MessageSummary, SubscriptionHandler } from "./subscriptionHandler";
import * as grpc from "@grpc/grpc-js";
import { type BreachDataService } from "../../../services/BreachDataService";
import { UTM_CAMPAIGN_ID_BREACH_ALERT } from "../../../constants";
import {
  SYNTHETIC_BREACHES,
  isSyntheticBreachName,
} from "../../../app/functions/server/synthetic/breaches";
import {
  getPersona,
  isPersonaHash,
} from "../../../app/functions/server/synthetic/personas";

type BreachNotifiableResponse = {
  shouldNotify: boolean;
  reasons?: Array<string>;
};

type BreachMessagePayload = {
  breachName: string;
  hashPrefix: string;
  hashSuffixes: string[];
};

/** Minimal external dependencies re-exported here for type inference */
export const SubscribersRepo = {
  findByHashes: getBreachNotificationSubscribersByHashes,
};
export const NotificationsRepo = {
  addEmailNotification,
  markEmailAsNotified,
  isSubscriberNotifiedForBreach: isSubscriberNotifiedForBreach,
};

// Synthetic Ids have no breaches row
const noopNotificationsRepo: typeof NotificationsRepo = {
  addEmailNotification: async () => undefined,
  markEmailAsNotified: async () => [],
  isSubscriberNotifiedForBreach: async () => false,
};

// Sentry Crons monitor for canary sends
export const CANARY_SENT_MONITOR = "breach-alert-canary-sent";

/**
 * Validates breach payload conforms to expected schema
 */
function validateBreachPayload(
  obj: unknown,
): asserts obj is BreachMessagePayload {
  if (
    typeof obj === "object" &&
    obj !== null &&
    "breachName" in obj &&
    typeof obj.breachName === "string" &&
    "hashPrefix" in obj &&
    typeof obj.hashPrefix === "string" &&
    "hashSuffixes" in obj &&
    Array.isArray(obj.hashSuffixes) &&
    obj.hashSuffixes.length > 0 &&
    obj.hashSuffixes.every((s: unknown) => typeof s === "string")
  ) {
    return;
  }
  throw new Error("Invalid payload received from HIBP");
}

/**
 * Returns true if breach passes rules to be included in
 * breach notification emails, false otherwise.
 */
function breachIsNotifiable(
  breach: HibpLikeDbBreach,
): BreachNotifiableResponse {
  const doNotNotifyRules = {
    isNotVerified: !breach.IsVerified,
    domainEmpty: breach.Domain === "",
    isFabricated: breach.IsFabricated,
    isSpam: breach.IsSpamList,
  };
  const shouldNotify = Object.values(doNotNotifyRules).every(
    (condition) => condition === false,
  );
  if (shouldNotify) {
    return { shouldNotify };
  }
  const reasons = Object.entries(doNotNotifyRules)
    .filter(([, condition]) => condition === true)
    .map(([reason]) => reason);
  return {
    shouldNotify,
    reasons,
  };
}

/**
 * Message handler function for email alerts.
 * Validates and hydrates breach data, searches
 * for relevant monitor users, and sends email
 * notifying them that their data was breached.
 *
 * @param message PubSub Message
 * @param logger Logger instance
 * @param breachService breach data provider
 * @param subs DB Repository for subscribers
 * @param notifications DB Repository for email_notifications
 * @param sendEmail send email method
 * @param sentry optional initialized Sentry object
 * @returns Promise<MessageSummary>
 */
export async function breachMessageHandler(
  message: Message,
  logger: Logger,
  breachService: BreachDataService,
  subs: typeof SubscribersRepo,
  notifications: typeof NotificationsRepo,
  sendEmail: typeof sendEmailFn,
  sentry?: typeof Sentry,
): Promise<MessageSummary> {
  // Validate payload and throw if schema does not match expected
  const data = JSON.parse(message.data.toString());
  validateBreachPayload(data);

  // Hydrate breach data
  // Ensure that the breach data exists in the db,
  // and it matches our rules for email notifications
  sentry?.setTag("breachName", data.breachName);
  // MonitorSynthetic prefix, any case
  const isSynthetic = isSyntheticBreachName(data.breachName);
  // Synthetic: catalog only, never HIBP sync
  const breachAlert = isSynthetic
    ? SYNTHETIC_BREACHES.find(({ Name }) => Name === data.breachName)
    : await breachService.getBreach(data.breachName);
  // Looks synthetic, not in catalog (typo?)
  if (isSynthetic && !breachAlert) {
    // Ack, since a redelivery fails too
    logger.warn("synthetic_breach_unknown", { breachName: data.breachName });
    sentry?.captureMessage("Unknown synthetic breach", {
      level: "warning",
      extra: { breachName: data.breachName },
    });
    return {
      success: true,
      notified: 0,
      skipped: data.hashSuffixes.length,
      errors: 0,
    };
  }
  if (!breachAlert) {
    throw new Error(
      `HIBP breach notification: couldn't find the breach to notify about: [${data.breachName}].`,
    );
  }
  const { shouldNotify, reasons } = breachIsNotifiable(breachAlert);
  // Return early if breach does not match conditions
  // required for email notification (not an error state)
  if (shouldNotify === false) {
    logger.info("Breach alert email was not sent.", {
      name: breachAlert.Name,
      reasons,
    });
    return {
      success: true,
      notified: 0,
      skipped: data.hashSuffixes.length,
      errors: 0,
    };
  }

  // Build list of hashes and pull any matching email
  // addresses from our user database
  const reqHashPrefix = data.hashPrefix.toLowerCase();
  const allHashes = data.hashSuffixes.map(
    (suffix) => reqHashPrefix + suffix.toLowerCase(),
  );
  // Pass 1: synthetic keeps persona hashes only
  const hashes = isSynthetic ? allHashes.filter(isPersonaHash) : allHashes;
  // Invariant: found == notified + skipped + errors
  const found = hashes.length > 0 ? await subs.findByHashes(hashes) : [];
  // Pass 2: drop non-persona accounts
  const recipients = isSynthetic
    ? found.filter((recipient) => getPersona(recipient.primary_email))
    : found;
  // Unexpected, so tell Sentry
  const droppedHashes = allHashes.length - hashes.length;
  const droppedRecipients = found.length - recipients.length;
  if (droppedHashes > 0 || droppedRecipients > 0) {
    const counts = { droppedHashes, droppedRecipients };
    logger.warn("synthetic_breach_non_persona_dropped", {
      breachName: breachAlert.Name,
      ...counts,
    });
    sentry?.captureMessage("Synthetic breach dropped non-personas", {
      level: "warning",
      extra: { breachName: breachAlert.Name, ...counts },
    });
  }
  const notificationsRepo = isSynthetic ? noopNotificationsRepo : notifications;

  logger.info("notification", {
    breachAlertName: breachAlert.Name,
    length: found.length,
  });

  let errorRecipients = 0;
  // Pass 2 drops count as skipped
  let skipped = droppedRecipients;
  let notified = 0;
  for (const recipient of recipients) {
    // Skip if user does not want to be notified
    // (this is the case if this value is null)
    if (recipient.all_emails_to_primary === null) {
      logger.info("Instant breach alerts disabled, skipping subscriber", {
        subscriber_id: recipient.subscriber_id,
      });
      skipped += 1;
      continue;
    }
    // Skip if user has been notified already for this breach
    // (regardless of which email address specifically)
    // TODO: MNTOR-5807
    const alreadyNotifiedOnce =
      await notificationsRepo.isSubscriberNotifiedForBreach(
        breachAlert.Id,
        recipient.subscriber_id,
      );
    if (alreadyNotifiedOnce) {
      logger.info("Subscriber already notified, skipping", {
        subscriber_id: recipient.subscriber_id,
      });
      skipped += 1;
      continue;
    }
    // At this point, we do want to send an email notification
    try {
      await notificationsRepo.addEmailNotification({
        breachId: breachAlert.Id,
        subscriberId: recipient.subscriber_id,
        notified: false,
        email: recipient.notification_email,
        notificationType: "incident",
      });

      const l10n = getCronjobL10n(recipient);
      const subject = l10n.getString("email-breach-alert-all-subject");
      const { footer: unsubscribeLink, oneClick: oneClickUnsubscribeUrl } =
        await getBreachAlertsUnsubscribeLink({ id: recipient.subscriber_id });
      await sendEmail(
        recipient.notification_email,
        subject,
        await renderEmail(
          <BreachAlertEmail
            l10n={l10n}
            breach={breachAlert}
            breachedEmail={recipient.breached_email}
            utmCampaignId={UTM_CAMPAIGN_ID_BREACH_ALERT}
            subscriber={recipient}
            unsubscribeLink={unsubscribeLink}
          />,
        ),
        {
          emailType: "breach-alert",
          oneClickUnsubscribe: { url: oneClickUnsubscribeUrl },
        },
      );
      await notificationsRepo.markEmailAsNotified(
        recipient.subscriber_id,
        breachAlert.Id,
        recipient.notification_email,
      );
      notified += 1;
      if (
        isSynthetic &&
        getPersona(recipient.primary_email)?.slug === "canary"
      ) {
        sentry?.captureCheckIn({
          monitorSlug: CANARY_SENT_MONITOR,
          status: "ok",
        });
      }
    } catch (error) {
      logger.error("Failed to notify user of breach: ", error);
      sentry?.captureException(error, {
        contexts: {
          breachAlert: {
            breach_id: breachAlert.Id,
          },
        },
      });
      errorRecipients += 1;
    }
  }
  // The canary's heartbeat stops; say why
  if (isSynthetic && notified === 0) {
    const counts = { found: found.length, skipped, errors: errorRecipients };
    logger.warn("synthetic_breach_notified_nobody", {
      breachName: breachAlert.Name,
      ...counts,
    });
    sentry?.captureMessage("Synthetic breach emailed nobody", {
      level: "warning",
      extra: { breachName: breachAlert.Name, ...counts },
    });
  }
  const success = errorRecipients === 0;
  const output = {
    success,
    errors: errorRecipients,
    notified,
    skipped,
  };
  logger.info("Notification summary", output);
  return output;
}

type BreachMessageFnOpts =
  Parameters<typeof breachMessageHandler> extends [Message, ...infer Rest]
    ? Rest
    : never;

type EmailBreachAlertsJobConfig = {
  gcp: {
    projectId: string;
    subscription: string;
  };
  messageFnOpts: BreachMessageFnOpts;
  jobLogger: Logger;
  Sentry: typeof Sentry;
};

// Main entry for breach alerts email consumer
// Initializes required pubsub client and kicks off subscription handler
// This can be covered by integration tests but only in node
// (not jsdom) environment, due to pubsub requiring setImmediate etc.
// TODO: [MNTOR-1880]
/* c8 ignore start */
export function runJob(config: EmailBreachAlertsJobConfig) {
  const localConfig = process.env.PUBSUB_EMULATOR_HOST
    ? {
        apiEndpoint: process.env.PUBSUB_EMULATOR_HOST,
        sslCreds: grpc.credentials.createInsecure(),
      }
    : {};
  const pubsub = new PubSub({
    projectId: config.gcp.projectId,
    ...localConfig,
  });
  const subscription = pubsub.subscription(config.gcp.subscription, {
    flowControl: {
      // Maximum messages that may be in progress at once
      maxMessages: 10,
    },
  });
  const messageFn = async (message: Message) => {
    return await Sentry.withIsolationScope(async () => {
      try {
        return await breachMessageHandler(message, ...config.messageFnOpts);
      } catch (error) {
        Sentry.captureException(error);
        throw error; // preserve the existing nack-on-throw behavior
      }
    });
  };
  // Initialize the handler, which subscribes to events emitted
  // by the pubsub subscription (streaming pull). It runs until
  // it receives a signal (autoscaled on queue size).
  return new SubscriptionHandler({
    subscription,
    messageFn,
    logger: config.jobLogger,
    process: process,
  });
}
/* c8 ignore end */
