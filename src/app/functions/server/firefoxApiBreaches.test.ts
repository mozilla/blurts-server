/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @vitest-environment node

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EmailAddressRow, SubscriberRow } from "knex/types/tables";

vi.mock("./getBreaches", () => ({
  getBreaches: vi.fn(),
}));

vi.mock("../../../db/tables/emailAddresses", () => ({
  getUserEmails: vi.fn(),
}));

vi.mock("../../../db/tables/featureFlags", () => ({
  getEnabledFeatureFlags: vi.fn(),
}));

vi.mock("./logging", () => ({
  logger: { warn: vi.fn() },
}));

vi.mock("../../../utils/metrics", () => ({
  incSyntheticBreachServed: vi.fn(),
}));

// Keep the real getFilteredBreaches
vi.mock("../../../utils/hibp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../utils/hibp")>()),
  searchHibpRange: vi.fn(),
}));

import { getBreaches } from "./getBreaches";
import { getUserEmails } from "../../../db/tables/emailAddresses";
import {
  getEnabledFeatureFlags,
  type FeatureFlagName,
} from "../../../db/tables/featureFlags";
import { incSyntheticBreachServed } from "../../../utils/metrics";
import { logger } from "./logging";
import { searchHibpRange, type HibpLikeDbBreach } from "../../../utils/hibp";
import { getAffectingBreaches } from "./firefoxApiBreaches";
import { PERSONAS, personaAddress } from "./synthetic/personas";

const REAL_BREACH = {
  Id: 1,
  Name: "Adobe",
  Domain: "adobe.com",
  AddedDate: new Date("2026-01-01"),
  DataClasses: ["passwords", "email-addresses"],
  IsVerified: true,
  IsFabricated: false,
  IsSensitive: false,
  IsRetired: false,
  IsSpamList: false,
} as HibpLikeDbBreach;

function makeSubscriber(primary: string): SubscriberRow {
  return {
    id: 7,
    primary_email: primary,
    primary_verified: true,
    breach_resolution: null,
  } as SubscriberRow;
}

/** Secondary emails, all verified */
function mockSecondaries(...addresses: string[]) {
  vi.mocked(getUserEmails).mockResolvedValue(
    addresses.map((email) => ({ email, verified: true })) as EmailAddressRow[],
  );
}

function mockFlags(...flags: FeatureFlagName[]) {
  vi.mocked(getEnabledFeatureFlags).mockResolvedValue(flags);
}

/** Every persona email signed up, as in rollout */
function signUp(slug: string): SubscriberRow {
  const persona = PERSONAS.find((p) => p.slug === slug)!;
  vi.mocked(getUserEmails).mockResolvedValue(
    persona.secondaries.map(({ address, verified = true }) => ({
      email: address,
      verified,
    })) as EmailAddressRow[],
  );
  return makeSubscriber(persona.primary.address);
}

/** Breach name to the emails it lists */
async function served(subscriber: SubscriberRow, domain?: string) {
  const affecting = await getAffectingBreaches(subscriber, domain);
  return affecting.map(({ breach, emails }) => [breach.Name, emails]);
}

const p = personaAddress;

beforeEach(() => {
  vi.clearAllMocks();
  mockSecondaries();
  mockFlags("FirefoxApi", "SyntheticBreaches");
  vi.mocked(getBreaches).mockResolvedValue([REAL_BREACH]);
  vi.mocked(searchHibpRange).mockResolvedValue(["Adobe"]);
});

describe("getAffectingBreaches for personas", () => {
  it.each([
    ["nothing", []],
    ["none", []],
    ["one", [["MonitorSyntheticAlpha", [p("one")]]]],
    [
      "some",
      [
        ["MonitorSyntheticCharlie", [p("some"), p("some-2")]],
        ["MonitorSyntheticBravo", [p("some-2")]],
        ["MonitorSyntheticAlpha", [p("some")]],
      ],
    ],
    [
      "done",
      [
        ["MonitorSyntheticCharlie", [p("done"), p("done-2")]],
        ["MonitorSyntheticBravo", [p("done-2")]],
        ["MonitorSyntheticAlpha", [p("done")]],
      ],
    ],
    ["incorrect", []],
    ["canary", [["MonitorSyntheticCanary", [p("canary")]]]],
  ])("serves %s its catalog breaches", async (slug, expected) => {
    expect(await served(signUp(slug))).toEqual(expected);
    expect(incSyntheticBreachServed).toHaveBeenCalledWith(slug);
  });

  it("serves too-many 50 breaches, newest first", async () => {
    const result = await served(signUp("too-many"));

    expect(result).toHaveLength(50);
    expect(result[0]).toEqual(["MonitorSyntheticBulk50", [p("too-many-2")]]);
    expect(result[49]).toEqual(["MonitorSyntheticBulk01", [p("too-many")]]);
  });

  it("never calls HIBP or the breach table", async () => {
    await served(signUp("some"));

    expect(searchHibpRange).not.toHaveBeenCalled();
    expect(getBreaches).not.toHaveBeenCalled();
  });

  it("checks the flag for the primary email", async () => {
    await served(signUp("one"));

    expect(getEnabledFeatureFlags).toHaveBeenCalledWith({ email: p("one") });
  });

  it("matches the primary in any casing", async () => {
    const subscriber = makeSubscriber(p("one").toUpperCase());

    expect(await served(subscriber)).toEqual([
      ["MonitorSyntheticAlpha", [subscriber.primary_email]],
    ]);
  });

  it("serves nothing for a non-persona secondary", async () => {
    mockSecondaries("real@example.com");

    expect(await served(makeSubscriber(p("one")))).toEqual([
      ["MonitorSyntheticAlpha", [p("one")]],
    ]);
    expect(searchHibpRange).not.toHaveBeenCalled();
  });

  it("ignores another persona's email", async () => {
    mockSecondaries(p("some-2"));

    expect(await served(makeSubscriber(p("one")))).toEqual([
      ["MonitorSyntheticAlpha", [p("one")]],
    ]);
  });

  it("applies the domain filter", async () => {
    expect(await served(signUp("some"), "example.org")).toEqual([
      ["MonitorSyntheticBravo", [p("some-2")]],
    ]);
  });
});

describe("getAffectingBreaches falls through to HIBP", () => {
  it("when the flag is off for a persona", async () => {
    mockFlags("FirefoxApi");

    expect(await served(signUp("one"))).toEqual([["Adobe", [p("one")]]]);
    expect(searchHibpRange).toHaveBeenCalled();
    expect(incSyntheticBreachServed).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("synthetic_breach_flag_off", {
      persona: "one",
    });
  });

  it("for a non-persona with the flag on", async () => {
    expect(await served(makeSubscriber("real@example.com"))).toEqual([
      ["Adobe", ["real@example.com"]],
    ]);
    expect(incSyntheticBreachServed).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("without a flag query for a non-persona", async () => {
    await served(makeSubscriber("real@example.com"));

    expect(getEnabledFeatureFlags).not.toHaveBeenCalled();
  });

  it("when only a secondary is a persona email", async () => {
    mockSecondaries(p("one"));

    expect(await served(makeSubscriber("real@example.com"))).toEqual([
      ["Adobe", ["real@example.com", p("one")]],
    ]);
    expect(getEnabledFeatureFlags).not.toHaveBeenCalled();
  });
});
