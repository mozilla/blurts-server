/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @vitest-environment node

import { describe, it, expect } from "vitest";
import { getFilteredBreaches } from "../../../../utils/hibp";
import { isServable } from "../firefoxApiBreaches";
import {
  SYNTHETIC_BREACHES,
  SYNTHETIC_BREACH_PREFIX,
  isSyntheticBreachName,
  syntheticBreach,
} from "./breaches";

const names = SYNTHETIC_BREACHES.map((breach) => breach.Name);

describe("SYNTHETIC_BREACHES", () => {
  it("has the four named, canary and 50 bulk breaches", () => {
    expect(names).toEqual(
      expect.arrayContaining([
        "MonitorSyntheticAlpha",
        "MonitorSyntheticBravo",
        "MonitorSyntheticCharlie",
        "MonitorSyntheticDelta",
        "MonitorSyntheticCanary",
        "MonitorSyntheticBulk01",
        "MonitorSyntheticBulk50",
      ]),
    );
    expect(names.filter((name) => name.includes("Bulk"))).toHaveLength(50);
    expect(names).toHaveLength(55);
  });

  it("prefixes every name", () => {
    for (const name of names) {
      expect(name.startsWith(SYNTHETIC_BREACH_PREFIX)).toBe(true);
    }
  });

  it("uses negative, unique Ids", () => {
    const ids = SYNTHETIC_BREACHES.map((breach) => breach.Id);
    expect(ids.every((id) => id < 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses unique names and AddedDates", () => {
    const dates = SYNTHETIC_BREACHES.map((b) => b.AddedDate.getTime());
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it("gets newer as the Id drops", () => {
    const byName = (name: string) =>
      SYNTHETIC_BREACHES.find((breach) => breach.Name === name)!;
    const alpha = byName("MonitorSyntheticAlpha");
    const bravo = byName("MonitorSyntheticBravo");
    const bulk50 = byName("MonitorSyntheticBulk50");
    expect(bravo.AddedDate.getTime()).toBeGreaterThan(
      alpha.AddedDate.getTime(),
    );
    expect(bulk50.AddedDate.getTime()).toBeGreaterThan(
      bravo.AddedDate.getTime(),
    );
  });

  it("passes the breach filters", () => {
    expect(getFilteredBreaches([...SYNTHETIC_BREACHES])).toHaveLength(
      SYNTHETIC_BREACHES.length,
    );
  });

  it("is servable by the Firefox API", () => {
    expect(SYNTHETIC_BREACHES.every(isServable)).toBe(true);
  });

  it("uses only IANA reserved domains", () => {
    for (const breach of SYNTHETIC_BREACHES) {
      expect(["example.com", "example.org", "example.net"]).toContain(
        breach.Domain,
      );
    }
  });
});

describe("syntheticBreach", () => {
  it("applies overrides over the defaults", () => {
    const breach = syntheticBreach({
      Id: -9,
      Name: "MonitorSyntheticTest",
      IsSensitive: true,
    });
    expect(breach.Title).toBe("MonitorSyntheticTest");
    expect(breach.IsSensitive).toBe(true);
    expect(breach.IsVerified).toBe(true);
  });
});

describe("isSyntheticBreachName", () => {
  it("matches the prefix, case-insensitively", () => {
    expect(isSyntheticBreachName("MonitorSyntheticAlpha")).toBe(true);
    expect(isSyntheticBreachName("monitorsyntheticalpha")).toBe(true);
    expect(isSyntheticBreachName("MonitorSyntheticUnknown")).toBe(true);
    expect(isSyntheticBreachName("MonitorSynthetic")).toBe(true);
  });

  it("rejects real breach names", () => {
    expect(isSyntheticBreachName("Adobe")).toBe(false);
    expect(isSyntheticBreachName("")).toBe(false);
    expect(isSyntheticBreachName("XMonitorSynthetic")).toBe(false);
  });
});
