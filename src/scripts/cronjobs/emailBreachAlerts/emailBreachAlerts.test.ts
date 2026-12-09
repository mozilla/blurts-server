/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * @vitest-environment node
 */

import type { Logger } from "winston";
import { vi, describe, it, beforeEach, expect } from "vitest";
import * as Sentry from "@sentry/node";
import { mockLogger } from "../../../test/helpers/mockLogger";
import { mockMessage } from "../../../test/helpers/pubsub";
import { CANARY_SENT_MONITOR, breachMessageHandler } from "./emailBreachAlerts";
import { seeds } from "../../../test/db";
import { createRandomHibpListing as mockBreach } from "../../../apiMocks/mockData";
import { HibpLikeDbBreach } from "../../../utils/hibp";
import { type BreachDataService } from "../../../services/BreachDataService";
import { getSha1 } from "../../../utils/fxa";
import type { BreachNotificationSubscriber } from "../../../db/models/BreachNotificationSubscriber";
import { personaAddress } from "../../../app/functions/server/synthetic/personas";

const mockSubscriber = seeds.breachNotificationSubscriber;

const defaultBreachName = "ExampleBreach";

const validMsgPayload = {
  breachName: defaultBreachName,
  hashPrefix: "AA",
  hashSuffixes: ["11"],
};

const validBreachDefaults: Partial<HibpLikeDbBreach> = {
  Name: defaultBreachName,
  IsFabricated: false,
  IsSpamList: false,
  IsVerified: true,
  Domain: "http://example.com",
};

vi.mock("@sentry/node", async (importOriginal) => {
  const actual: typeof Sentry = await importOriginal();
  return {
    ...actual,
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    captureCheckIn: vi.fn(),
    setTag: vi.fn(),
  };
});

vi.mock("../../../app/functions/cronjobs/unsubscribeLinks", () => ({
  getBreachAlertsUnsubscribeLink: vi
    .fn()
    .mockResolvedValue("http://example.com/unsubscribe?token=123"),
}));

vi.mock("../../../db/tables/email_subscriptions", () => ({
  getEmailSubscriptionByListId: vi.fn().mockResolvedValue(undefined),
}));

describe("breachMessageHandler", () => {
  let logger: Logger;
  const captureExceptionSpy = vi.mocked(Sentry.captureException);
  const setTagSpy = vi.mocked(Sentry.setTag);
  const breachSpy = vi.fn();

  beforeEach(() => {
    logger = mockLogger() as unknown as Logger;
  });

  it("succeeds and notifies only eligible recipients", async () => {
    // All types of notifications, 1 disabled
    const recipients = [false, true, null].map((override) =>
      mockSubscriber({ all_emails_to_primary: override }),
    );
    breachSpy.mockResolvedValueOnce(mockBreach(validBreachDefaults));
    // Set up mocked injected dependencies
    const subs = { findByHashes: vi.fn().mockResolvedValue(recipients) };
    const notifications = {
      isSubscriberNotifiedForBreach: vi.fn().mockResolvedValue(false),
      addEmailNotification: vi.fn().mockResolvedValue(undefined),
      markEmailAsNotified: vi.fn().mockResolvedValue(undefined),
    };
    const sendEmail = vi.fn().mockResolvedValue(undefined);

    const message = mockMessage(validMsgPayload);

    const res = await breachMessageHandler(
      message,
      logger,
      { getBreach: breachSpy } as unknown as BreachDataService,
      subs,
      notifications,
      sendEmail,
      Sentry,
    );

    expect(res).toEqual({ success: true, errors: 0, notified: 2, skipped: 1 });
    expect(vi.mocked(Sentry.captureMessage)).not.toHaveBeenCalled();
    expect(vi.mocked(Sentry.captureCheckIn)).not.toHaveBeenCalled();
    expect(subs.findByHashes).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(notifications.addEmailNotification).toHaveBeenCalledTimes(2);
    expect(notifications.markEmailAsNotified).toHaveBeenCalledTimes(2);
  });

  it.each([
    mockBreach({ Name: defaultBreachName, IsVerified: false }),
    mockBreach({ Name: defaultBreachName, IsFabricated: true }),
    mockBreach({ Name: defaultBreachName, IsSpamList: true }),
    mockBreach({ Name: defaultBreachName, Domain: "" }),
  ])("skips if breach is not notifiable", async (breach) => {
    breachSpy.mockResolvedValueOnce(breach);
    const subs = { findByHashes: vi.fn() };
    // Doesn't really matter here as it shouldn't reach this far
    const notifications = {
      isSubscriberNotifiedForBreach: vi.fn().mockResolvedValue(false),
      addEmailNotification: vi.fn().mockResolvedValue(undefined),
      markEmailAsNotified: vi.fn().mockResolvedValue(undefined),
    };
    const sendEmail = vi.fn();

    const message = mockMessage(validMsgPayload);

    const res = await breachMessageHandler(
      message,
      logger,
      { getBreach: breachSpy } as unknown as BreachDataService,
      subs,
      notifications,
      sendEmail,
    );

    // skipped equals number of suffixes in payload (estimate here is ok,
    // maybe not all suffixes will map to a user)
    expect(res).toEqual({ success: true, errors: 0, notified: 0, skipped: 1 });
    expect(subs.findByHashes).not.toHaveBeenCalled();
    Object.values(notifications).forEach((fn) => {
      expect(fn).not.toHaveBeenCalled();
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("skips recipients already notified", async () => {
    breachSpy.mockResolvedValueOnce(mockBreach(validBreachDefaults));
    const subs = {
      findByHashes: vi
        .fn()
        .mockResolvedValue([mockSubscriber({ all_emails_to_primary: true })]),
    };
    const notifications = {
      // Already notified
      isSubscriberNotifiedForBreach: vi.fn().mockResolvedValue(true),
      addEmailNotification: vi.fn(),
      markEmailAsNotified: vi.fn(),
    };
    const sendEmail = vi.fn();

    const message = mockMessage(validMsgPayload);

    const res = await breachMessageHandler(
      message,
      logger,
      { getBreach: breachSpy } as unknown as BreachDataService,
      subs,
      notifications,
      sendEmail,
    );

    expect(res).toEqual({ success: true, errors: 0, notified: 0, skipped: 1 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(notifications.addEmailNotification).not.toHaveBeenCalled();
  });
  it("throws if breach is not in database", async () => {
    breachSpy.mockResolvedValueOnce(undefined);
    const subs = {
      findByHashes: vi
        .fn()
        .mockResolvedValue([mockSubscriber({ all_emails_to_primary: true })]),
    };
    const notifications = {
      // Already notified
      isSubscriberNotifiedForBreach: vi.fn().mockResolvedValue(true),
      addEmailNotification: vi.fn(),
      markEmailAsNotified: vi.fn(),
    };
    const sendEmail = vi.fn();

    const message = mockMessage(validMsgPayload);

    await expect(async () =>
      breachMessageHandler(
        message,
        logger,
        { getBreach: breachSpy } as unknown as BreachDataService,
        subs,
        notifications,
        sendEmail,
      ),
    ).rejects.toThrow(
      "HIBP breach notification: couldn't find the breach to notify about",
    );
  });

  it("returns success:false and captures the exception when sending fails", async () => {
    breachSpy.mockResolvedValueOnce(mockBreach(validBreachDefaults));
    const subs = {
      findByHashes: vi
        .fn()
        .mockResolvedValue([mockSubscriber({ all_emails_to_primary: true })]),
    };
    const notifications = {
      isSubscriberNotifiedForBreach: vi.fn().mockResolvedValue(false),
      addEmailNotification: vi.fn().mockResolvedValue(undefined),
      markEmailAsNotified: vi.fn(),
    };
    const sendEmail = vi.fn().mockRejectedValue(new Error("I'm sorry Dave"));

    const message = mockMessage(validMsgPayload);

    const res = await breachMessageHandler(
      message,
      logger,
      { getBreach: breachSpy } as unknown as BreachDataService,
      subs,
      notifications,
      sendEmail,
      Sentry,
    );

    expect(res.success).toBe(false);
    expect(res.errors).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
    expect(captureExceptionSpy).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        contexts: {
          breachAlert: { breach_id: expect.anything() },
        },
      }),
    );
  });

  it.each([
    { breachName: "Name" },
    { breachName: "Name", hashPrefix: "AA" },
    { breachName: "Name", hashSuffix: ["11"] },
    { hashPrefix: "AA", hashSuffix: ["11"] },
    { hashPrefix: "AA", hashSuffix: ["11"] },
    { breachName: "Name", hashPrefix: "AA", hashSuffix: "11" },
  ])("throws on invalid payload", async (payload) => {
    const invalid = mockMessage(payload);
    breachSpy.mockResolvedValueOnce(mockBreach(validBreachDefaults));
    await expect(
      breachMessageHandler(
        invalid,
        logger,
        { getBreach: breachSpy } as unknown as BreachDataService,
        { findByHashes: vi.fn().mockResolvedValue([mockSubscriber()]) },
        {
          isSubscriberNotifiedForBreach: vi.fn().mockResolvedValue(false),
          addEmailNotification: vi.fn().mockResolvedValue(undefined),
          markEmailAsNotified: vi.fn(),
        },
        vi.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toThrow("Invalid payload");
  });

  it("sets the Sentry tag with breachName", async () => {
    breachSpy.mockResolvedValueOnce(mockBreach(validBreachDefaults));
    const subs = { findByHashes: vi.fn().mockResolvedValue([]) };
    const notifications = {
      isSubscriberNotifiedForBreach: vi.fn(),
      addEmailNotification: vi.fn(),
      markEmailAsNotified: vi.fn(),
    };
    const sendEmail = vi.fn();
    const msg = mockMessage(validMsgPayload);

    await breachMessageHandler(
      msg,
      logger,
      { getBreach: breachSpy } as unknown as BreachDataService,
      subs,
      notifications,
      sendEmail,
      Sentry,
    );

    expect(setTagSpy).toHaveBeenCalledWith("breachName", defaultBreachName);
  });
});

describe("breachMessageHandler with synthetic breaches", () => {
  const captureMessageSpy = vi.mocked(Sentry.captureMessage);
  const captureCheckInSpy = vi.mocked(Sentry.captureCheckIn);
  const canary = personaAddress("canary");
  const realEmail = "someone@example.com";

  function payload(breachName: string, emails: string[]) {
    const hashes = emails.map((email) => getSha1(email).toUpperCase());
    return mockMessage({
      breachName,
      hashPrefix: hashes[0].slice(0, 6),
      hashSuffixes: hashes.map((hash) => hash.slice(6)),
    });
  }

  function personaRecipient(email: string) {
    return mockSubscriber({
      all_emails_to_primary: false,
      primary_email: email,
      breached_email: email,
      notification_email: email,
    });
  }

  function run(
    message: ReturnType<typeof mockMessage>,
    recipients: BreachNotificationSubscriber[] = [],
  ) {
    const getBreach = vi.fn();
    const subs = { findByHashes: vi.fn().mockResolvedValue(recipients) };
    const notifications = {
      isSubscriberNotifiedForBreach: vi.fn(),
      addEmailNotification: vi.fn(),
      markEmailAsNotified: vi.fn(),
    };
    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const logger = mockLogger() as unknown as Logger;
    const result = breachMessageHandler(
      message,
      logger,
      { getBreach } as unknown as BreachDataService,
      subs,
      notifications,
      sendEmail,
      Sentry,
    );
    return { result, getBreach, subs, notifications, sendEmail, logger };
  }

  it("sends to the canary without HIBP or notification rows", async () => {
    const { result, getBreach, notifications, sendEmail } = run(
      payload("MonitorSyntheticCanary", [canary]),
      [personaRecipient(canary)],
    );

    expect(await result).toEqual({
      success: true,
      errors: 0,
      notified: 1,
      skipped: 0,
    });
    expect(getBreach).not.toHaveBeenCalled();
    Object.values(notifications).forEach((fn) => {
      expect(fn).not.toHaveBeenCalled();
    });
    expect(sendEmail).toHaveBeenCalledWith(
      canary,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(captureCheckInSpy).toHaveBeenCalledWith({
      monitorSlug: CANARY_SENT_MONITOR,
      status: "ok",
    });
    expect(captureMessageSpy).not.toHaveBeenCalled();
  });

  it("sends to other personas without a canary check-in", async () => {
    const one = personaAddress("one");
    const { result, sendEmail } = run(payload("MonitorSyntheticAlpha", [one]), [
      personaRecipient(one),
    ]);

    expect((await result).notified).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(captureCheckInSpy).not.toHaveBeenCalled();
  });

  it("drops non-persona hashes before the lookup", async () => {
    const { result, subs, sendEmail } = run(
      payload("MonitorSyntheticAlpha", [realEmail]),
    );

    expect(await result).toEqual({
      success: true,
      errors: 0,
      notified: 0,
      skipped: 0,
    });
    expect(subs.findByHashes).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(captureMessageSpy).toHaveBeenCalledWith(
      "Synthetic breach dropped non-personas",
      {
        level: "warning",
        extra: {
          breachName: "MonitorSyntheticAlpha",
          droppedHashes: 1,
          droppedRecipients: 0,
        },
      },
    );
  });

  it("looks up only the persona hashes", async () => {
    const { result, subs } = run(
      payload("MonitorSyntheticCanary", [canary, realEmail]),
    );
    await result;

    expect(subs.findByHashes).toHaveBeenCalledWith([getSha1(canary)]);
  });

  it.each([
    { all_emails_to_primary: true, notification_email: realEmail },
    {
      all_emails_to_primary: false,
      notification_email: personaAddress("some-2"),
    },
  ])(
    "drops a persona address on a real account (all_emails_to_primary: $all_emails_to_primary)",
    async (overrides) => {
      const recipient = mockSubscriber({
        primary_email: realEmail,
        breached_email: personaAddress("some-2"),
        ...overrides,
      });
      const { result, sendEmail } = run(
        payload("MonitorSyntheticBravo", [personaAddress("some-2")]),
        [recipient],
      );

      expect(await result).toEqual({
        success: true,
        errors: 0,
        notified: 0,
        skipped: 1,
      });
      expect(sendEmail).not.toHaveBeenCalled();
      expect(captureMessageSpy).toHaveBeenCalledWith(
        "Synthetic breach dropped non-personas",
        expect.objectContaining({
          extra: expect.objectContaining({ droppedRecipients: 1 }),
        }),
      );
    },
  );

  it("acks an unknown synthetic name without HIBP", async () => {
    const { result, getBreach, subs } = run(
      payload("MonitorSyntheticTypo", [canary]),
    );

    expect(await result).toEqual({
      success: true,
      errors: 0,
      notified: 0,
      skipped: 1,
    });
    expect(getBreach).not.toHaveBeenCalled();
    expect(subs.findByHashes).not.toHaveBeenCalled();
    expect(captureMessageSpy).toHaveBeenCalledWith("Unknown synthetic breach", {
      level: "warning",
      extra: { breachName: "MonitorSyntheticTypo" },
    });
  });

  it("skips the check-in when the canary send fails", async () => {
    const { result, sendEmail } = run(
      payload("MonitorSyntheticCanary", [canary]),
      [personaRecipient(canary)],
    );
    sendEmail.mockRejectedValue(new Error("SES down"));

    expect(await result).toEqual({
      success: false,
      errors: 1,
      notified: 0,
      skipped: 0,
    });
    expect(captureCheckInSpy).not.toHaveBeenCalled();
  });

  it("warns when a persona hash finds nobody", async () => {
    const { result } = run(payload("MonitorSyntheticCanary", [canary]));

    expect((await result).notified).toBe(0);
    expect(captureCheckInSpy).not.toHaveBeenCalled();
    expect(captureMessageSpy).toHaveBeenCalledWith(
      "Synthetic breach emailed nobody",
      {
        level: "warning",
        extra: {
          breachName: "MonitorSyntheticCanary",
          found: 0,
          skipped: 0,
          errors: 0,
        },
      },
    );
  });

  it("keeps found equal to notified + skipped + errors", async () => {
    const some2 = personaAddress("some-2");
    const realAccount = mockSubscriber({
      all_emails_to_primary: true,
      primary_email: realEmail,
      breached_email: some2,
      notification_email: realEmail,
    });
    const { result, sendEmail, logger } = run(
      payload("MonitorSyntheticBravo", [some2]),
      [personaRecipient(some2), realAccount],
    );

    expect(await result).toEqual({
      success: true,
      errors: 0,
      notified: 1,
      skipped: 1,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith("notification", {
      breachAlertName: "MonitorSyntheticBravo",
      length: 2,
    });
  });
});
