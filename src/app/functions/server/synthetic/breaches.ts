/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Persona-only fake breaches. See ADR 0009

import type { HibpLikeDbBreach } from "../../../../utils/hibp";
import { BreachDataTypes } from "../../universal/breach";

export const SYNTHETIC_BREACH_PREFIX = "MonitorSynthetic";

/** Fixed, so the sort is stable */
const BASE_DATE_MS = Date.UTC(2026, 0, 1);
const HOUR_MS = 60 * 60 * 1000;

const { Email, Passwords } = BreachDataTypes;

/** Passes every breach filter */
export function syntheticBreach(
  overrides: Pick<HibpLikeDbBreach, "Id" | "Name"> & Partial<HibpLikeDbBreach>,
): HibpLikeDbBreach {
  const date = new Date(BASE_DATE_MS - overrides.Id * HOUR_MS);
  // Full literal, so schema changes fail tsc
  return {
    Title: overrides.Name,
    Domain: "example.com",
    BreachDate: date,
    // Unique per Id, newer as Id drops
    AddedDate: date,
    ModifiedDate: date,
    PwnCount: 1,
    Description: "A synthetic breach for testing. It isn't real.",
    LogoPath: "",
    DataClasses: [Email],
    IsVerified: true,
    IsFabricated: false,
    IsSensitive: false,
    IsRetired: false,
    IsSpamList: false,
    IsMalware: false,
    FaviconUrl: null,
    ...overrides,
  };
}

/** The "Too many" breaches, Bulk01 to Bulk50 */
function bulkBreaches(count: number): HibpLikeDbBreach[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    return syntheticBreach({
      Id: -100 - n,
      Name: `${SYNTHETIC_BREACH_PREFIX}Bulk${String(n).padStart(2, "0")}`,
      Domain: "example.org",
    });
  });
}

export const SYNTHETIC_BREACHES: readonly HibpLikeDbBreach[] = [
  syntheticBreach({
    Id: -1,
    Name: `${SYNTHETIC_BREACH_PREFIX}Alpha`,
    Domain: "example.com",
    DataClasses: [Email, Passwords],
  }),
  syntheticBreach({
    Id: -2,
    Name: `${SYNTHETIC_BREACH_PREFIX}Bravo`,
    Domain: "example.org",
    DataClasses: [Email],
  }),
  syntheticBreach({
    Id: -3,
    Name: `${SYNTHETIC_BREACH_PREFIX}Charlie`,
    Domain: "example.net",
    DataClasses: [Passwords],
  }),
  syntheticBreach({
    Id: -4,
    Name: `${SYNTHETIC_BREACH_PREFIX}Delta`,
    Domain: "example.com",
    DataClasses: [Email, Passwords],
  }),
  syntheticBreach({
    Id: -5,
    Name: `${SYNTHETIC_BREACH_PREFIX}Canary`,
    Domain: "example.net",
    DataClasses: [Email],
  }),
  ...bulkBreaches(50),
];

/** Prefix match, so unknown names skip HIBP */
export function isSyntheticBreachName(name: string): boolean {
  return name.toLowerCase().startsWith(SYNTHETIC_BREACH_PREFIX.toLowerCase());
}
