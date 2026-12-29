/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @vitest-environment node

import { describe, it, expect } from "vitest";
import { getSha1 } from "../../../../utils/fxa";
import { SYNTHETIC_BREACHES } from "./breaches";
import {
  PERSONAS,
  getPersona,
  getPersonaEmails,
  isPersonaHash,
  personaAddress,
} from "./personas";

const catalogNames = new Set(SYNTHETIC_BREACHES.map((b) => b.Name));
const allAddresses = PERSONAS.flatMap((persona) =>
  getPersonaEmails(persona).map(({ address }) => address),
);

function breachNamesOf(slug: string): string[] {
  return getPersonaEmails(getPersona(personaAddress(slug))!).flatMap(
    ({ breachNames }) => breachNames,
  );
}

describe("PERSONAS", () => {
  it("has one persona per design state, plus canary", () => {
    expect(PERSONAS.map(({ slug }) => slug)).toEqual([
      "nothing",
      "none",
      "one",
      "some",
      "too-many",
      "done",
      "incorrect",
      "canary",
    ]);
  });

  // The JSON cast hides typos from tsc
  it("only uses known keys and values", () => {
    const personaKeys = [
      "slug",
      "envs",
      "primary",
      "secondaries",
      "seedResolutions",
      "expectError",
    ];
    const emailKeys = ["address", "breachNames", "verified"];
    for (const persona of PERSONAS) {
      expect(personaKeys).toEqual(expect.arrayContaining(Object.keys(persona)));
      expect(["dev", "stage", "prod"]).toEqual(
        expect.arrayContaining(persona.envs),
      );
      expect([undefined, "no-monitor-account", "unavailable"]).toContain(
        persona.expectError,
      );
      for (const personaEmail of getPersonaEmails(persona)) {
        expect(emailKeys).toEqual(
          expect.arrayContaining(Object.keys(personaEmail)),
        );
        expect([undefined, false]).toContain(personaEmail.verified);
      }
    }
  });

  it("numbers each persona's emails", () => {
    for (const { slug, primary, secondaries } of PERSONAS) {
      expect(primary.address).toBe(personaAddress(slug));
      secondaries.forEach(({ address }, index) => {
        expect(address).toBe(personaAddress(`${slug}-${index + 2}`));
      });
    }
  });

  it("seeds every breach of done", () => {
    const done = getPersona(personaAddress("done"))!;
    expect(new Set(done.seedResolutions)).toEqual(
      new Set(breachNamesOf("done")),
    );
  });

  it("only references breaches in the catalog", () => {
    for (const persona of PERSONAS) {
      const referenced = [
        ...getPersonaEmails(persona).flatMap(({ breachNames }) => breachNames),
        ...(persona.seedResolutions ?? []),
      ];
      for (const name of referenced) {
        expect(catalogNames).toContain(name);
      }
    }
  });

  it("only seeds breaches that hit the persona", () => {
    for (const persona of PERSONAS) {
      const hits = breachNamesOf(persona.slug);
      for (const name of persona.seedResolutions ?? []) {
        expect(hits).toContain(name);
      }
    }
  });

  it("never reuses an email", () => {
    const lowered = allAddresses.map((address) => address.toLowerCase());
    expect(new Set(lowered).size).toBe(lowered.length);
  });

  it("gives too-many all 50 bulk breaches", () => {
    expect(new Set(breachNamesOf("too-many")).size).toBe(50);
  });

  it("gives none no breaches", () => {
    expect(breachNamesOf("none")).toEqual([]);
  });
});

describe("getPersona", () => {
  it("finds a persona by any of its emails", () => {
    expect(getPersona(personaAddress("some"))?.slug).toBe("some");
    expect(getPersona(personaAddress("some-3"))?.slug).toBe("some");
  });

  it("ignores casing", () => {
    expect(getPersona("Monitor-Personas+ONE@Mozilla.com")?.slug).toBe("one");
  });

  it("returns undefined for other emails", () => {
    expect(getPersona("someone@example.com")).toBeUndefined();
    expect(getPersona("monitor-personas+unknown@mozilla.com")).toBeUndefined();
    expect(getPersona("monitor-personas@mozilla.com")).toBeUndefined();
  });
});

describe("isPersonaHash", () => {
  it("matches the app's hash of every persona email", () => {
    for (const address of allAddresses) {
      expect(isPersonaHash(getSha1(address.toLowerCase()))).toBe(true);
    }
  });

  it("expects a lowercase digest", () => {
    const hash = getSha1(personaAddress("canary")).toUpperCase();
    expect(isPersonaHash(hash)).toBe(false);
  });

  it("rejects other hashes", () => {
    expect(isPersonaHash(getSha1("someone@example.com"))).toBe(false);
  });
});
