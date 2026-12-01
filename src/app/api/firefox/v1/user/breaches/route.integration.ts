/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  afterAll,
} from "vitest";
import { NextRequest } from "next/server";
import MockRedis from "ioredis-mock";
import createDbConnection from "../../../../../../db/connect";
import { seeds } from "../../../../../../test/db";
import { FXA_MONITOR_SCOPE } from "../../../../../../constants";

// Only FxA, HIBP and Redis are fake; Postgres is real
vi.mock("../../../../../../utils/fxa", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../../utils/fxa")>()),
  introspectToken: vi.fn(),
}));

vi.mock("../../../../../../utils/hibp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../../utils/hibp")>()),
  searchHibpRange: vi.fn(),
}));

// Real metrics, spied for its labels
vi.mock("../../../../../../utils/metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../../utils/metrics")>()),
  incSyntheticBreachServed: vi.fn(),
}));

const redis = new MockRedis();
vi.mock("../../../../../../db/redis/client", () => ({
  redisClient: () => redis,
  REDIS_ALL_BREACHES_KEY: "breaches",
  BREACHES_EXPIRY_SECONDS: 43200,
}));

vi.mock("../../../../../functions/server/logging", () => ({
  logger: { error: vi.fn(), info: vi.fn(), debug: vi.fn(), warn: vi.fn() },
}));

import { introspectToken, getSha1 } from "../../../../../../utils/fxa";
import { searchHibpRange } from "../../../../../../utils/hibp";
import { incSyntheticBreachServed } from "../../../../../../utils/metrics";
import { personaAddress } from "../../../../../functions/server/synthetic/personas";
import { GET } from "./route";

const conn = createDbConnection();

const FXA_UID = "integration-test-fxa-uid";
const PRIMARY = "Primary@Example.com";
const SECONDARY = "secondary@example.com";
const UNVERIFIED = "unverified@example.com";

/** A breach every filter lets through */
function breachSeed(name: string, addedDate: string) {
  return seeds.breaches({
    name,
    domain: `${name.toLowerCase()}.com`,
    added_date: new Date(addedDate),
    data_classes: ["passwords", "email-addresses"],
    is_verified: true,
    is_fabricated: false,
    is_sensitive: false,
    is_retired: false,
    is_spam_list: false,
  });
}

/**
 * Seeds a subscriber, their emails, breaches and the
 * FirefoxApi flag. Returns the subscriber id.
 */
async function seedUser(flagAllowList: string[]) {
  const breaches = await conn("breaches")
    .insert([
      breachSeed("Adobe", "2020-01-01"),
      breachSeed("LinkedIn", "2026-01-01"),
      { ...breachSeed("Sensitive", "2025-01-01"), is_sensitive: true },
    ])
    .returning(["id", "name"]);
  const ids = Object.fromEntries(breaches.map((b) => [b.name, b.id]));

  const [subscriber] = await conn("subscribers")
    .insert(
      seeds.subscribers({
        fxa_uid: FXA_UID,
        primary_email: PRIMARY,
        primary_verified: true,
        // Stored as the website's resolve route writes it
        breach_resolution: {
          useBreachId: true,
          [PRIMARY]: { [ids.Adobe]: { resolutionsChecked: ["passwords"] } },
        },
      }),
    )
    .returning("*");

  await conn("email_addresses").insert([
    seeds.emails(subscriber.id, { email: SECONDARY, verified: true }),
    seeds.emails(subscriber.id, { email: UNVERIFIED, verified: false }),
  ]);

  await conn("feature_flag_events").insert({
    name: "FirefoxApi",
    is_enabled: false,
    allow_list: flagAllowList,
    created_by_subscriber_id: subscriber.id,
  });
  return subscriber.id;
}

/** Signs up "some" with both flags on */
async function seedSomePersona(flags: string[]) {
  const primary = personaAddress("some");
  const [subscriber] = await conn("subscribers")
    .insert(
      seeds.subscribers({
        fxa_uid: FXA_UID,
        primary_email: primary,
        primary_verified: true,
        // Alpha seeded resolved, by its negative Id
        breach_resolution: {
          useBreachId: true,
          [primary]: { [-1]: { resolutionsChecked: ["passwords"] } },
        },
      }),
    )
    .returning("*");

  await conn("email_addresses").insert([
    seeds.emails(subscriber.id, {
      email: personaAddress("some-2"),
      verified: true,
    }),
    seeds.emails(subscriber.id, {
      email: personaAddress("some-3"),
      verified: false,
    }),
  ]);

  await conn("feature_flag_events").insert(
    flags.map((name) => ({
      name,
      is_enabled: false,
      allow_list: [primary],
      created_by_subscriber_id: subscriber.id,
    })),
  );
}

/** HIBP lists these breach names, per email */
function mockHibp(namesByEmail: Record<string, string[]>) {
  vi.mocked(searchHibpRange).mockImplementation(async (sha1) => {
    for (const [email, names] of Object.entries(namesByEmail)) {
      if (getSha1(email.toLowerCase()) === sha1) return names;
    }
    return [];
  });
}

function authedRequest() {
  return new NextRequest("http://localhost/api/firefox/v1/user/breaches", {
    headers: { authorization: "Bearer fxa-access-token" },
  });
}

beforeEach(async () => {
  // E2E "local" reads headers(), needing a request
  vi.stubEnv("E2E_TEST_ENV", "ci");
  await redis.flushall();
  vi.mocked(introspectToken).mockResolvedValue({
    active: true,
    sub: FXA_UID,
    scope: FXA_MONITOR_SCOPE,
    client_id: "integration-client",
    token_type: "access_token",
  });
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  await conn.raw("TRUNCATE TABLE subscribers, breaches CASCADE");
});

afterAll(async () => {
  await conn.destroy();
});

describe("GET /api/firefox/v1/user/breaches (integration)", () => {
  it("returns each email's breaches and resolutions from Postgres", async () => {
    await seedUser([PRIMARY]);
    mockHibp({
      [PRIMARY]: ["Adobe", "Sensitive"],
      [SECONDARY]: ["Adobe", "LinkedIn"],
      [UNVERIFIED]: ["LinkedIn"],
    });

    const res = await GET(authedRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        id: "LinkedIn",
        breachedAccounts: [{ email: SECONDARY, resolvedDataClasses: [] }],
      },
      {
        id: "Adobe",
        breachedAccounts: [
          { email: PRIMARY, resolvedDataClasses: ["passwords"] },
          { email: SECONDARY, resolvedDataClasses: [] },
        ],
      },
    ]);
    // The unverified email is never looked up
    expect(searchHibpRange).toHaveBeenCalledTimes(2);
  });

  it("returns 503 when the user is not on the flag's allow list", async () => {
    await seedUser(["someone-else@example.com"]);

    const res = await GET(authedRequest());

    expect(res.status).toBe(503);
    expect(searchHibpRange).not.toHaveBeenCalled();
  });

  it("serves a persona from the synthetic catalog", async () => {
    await seedSomePersona(["FirefoxApi", "SyntheticBreaches"]);

    const res = await GET(authedRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        id: "MonitorSyntheticCharlie",
        breachedAccounts: [
          {
            email: personaAddress("some"),
            resolvedDataClasses: [],
          },
          {
            email: personaAddress("some-2"),
            resolvedDataClasses: [],
          },
        ],
      },
      {
        id: "MonitorSyntheticBravo",
        breachedAccounts: [
          {
            email: personaAddress("some-2"),
            resolvedDataClasses: [],
          },
        ],
      },
      {
        id: "MonitorSyntheticAlpha",
        breachedAccounts: [
          {
            email: personaAddress("some"),
            resolvedDataClasses: ["passwords"],
          },
        ],
      },
    ]);
    expect(searchHibpRange).not.toHaveBeenCalled();
    expect(incSyntheticBreachServed).toHaveBeenCalledWith("some");
  });

  it("uses HIBP for a persona without SyntheticBreaches", async () => {
    await seedSomePersona(["FirefoxApi"]);
    mockHibp({});

    const res = await GET(authedRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    expect(searchHibpRange).toHaveBeenCalledTimes(2);
  });

  it("uses HIBP for a non-persona on SyntheticBreaches", async () => {
    const subscriberId = await seedUser([PRIMARY]);
    await conn("feature_flag_events").insert({
      name: "SyntheticBreaches",
      is_enabled: false,
      allow_list: [PRIMARY],
      created_by_subscriber_id: subscriberId,
    });
    mockHibp({ [PRIMARY]: ["Adobe"] });

    const res = await GET(authedRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        id: "Adobe",
        breachedAccounts: [
          { email: PRIMARY, resolvedDataClasses: ["passwords"] },
        ],
      },
    ]);
    expect(incSyntheticBreachServed).not.toHaveBeenCalled();
  });
});
