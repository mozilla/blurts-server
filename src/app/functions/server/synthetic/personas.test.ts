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
  isPersonaEmail,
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

  it("uses the slug address as primary", () => {
    for (const persona of PERSONAS) {
      expect(persona.primary.address).toBe(personaAddress(persona.slug));
    }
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

describe("isPersonaEmail", () => {
  it("matches persona emails only", () => {
    expect(isPersonaEmail(personaAddress("done-2"))).toBe(true);
    expect(isPersonaEmail("someone@example.com")).toBe(false);
  });
});

describe("isPersonaHash", () => {
  it("matches the app's hash of every persona email", () => {
    for (const address of allAddresses) {
      expect(isPersonaHash(getSha1(address.toLowerCase()))).toBe(true);
    }
  });

  it("ignores hash casing", () => {
    const hash = getSha1(personaAddress("canary")).toUpperCase();
    expect(isPersonaHash(hash)).toBe(true);
  });

  it("rejects other hashes", () => {
    expect(isPersonaHash(getSha1("someone@example.com"))).toBe(false);
  });
});
