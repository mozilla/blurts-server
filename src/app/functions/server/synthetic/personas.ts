/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Test accounts, one per design state. See ADR 0009

import { createHash } from "crypto";
import { SYNTHETIC_BREACH_PREFIX as P } from "./breaches";

export type PersonaEmail = {
  address: string;
  breachNames: string[];
};

export type Persona = {
  slug: string;
  primary: PersonaEmail;
  secondaries: PersonaEmail[];
  /** Resolved after a reset */
  seedResolutions?: string[];
};

/** monitor-personas+<local>@mozilla.com */
export function personaAddress(local: string): string {
  return `monitor-personas+${local}@mozilla.com`;
}

function bulkNames(from: number, to: number): string[] {
  return Array.from(
    { length: to - from + 1 },
    (_, index) => `${P}Bulk${String(from + index).padStart(2, "0")}`,
  );
}

function email(local: string, breachNames: string[] = []): PersonaEmail {
  return { address: personaAddress(local), breachNames };
}

export const PERSONAS: readonly Persona[] = [
  { slug: "nothing", primary: email("nothing"), secondaries: [] },
  { slug: "none", primary: email("none"), secondaries: [] },
  { slug: "one", primary: email("one", [`${P}Alpha`]), secondaries: [] },
  {
    slug: "some",
    primary: email("some", [`${P}Alpha`, `${P}Charlie`]),
    secondaries: [
      email("some-2", [`${P}Bravo`, `${P}Charlie`]),
      // Left unverified, so the API ignores it
      email("some-3", [`${P}Delta`]),
    ],
    seedResolutions: [`${P}Alpha`],
  },
  {
    slug: "too-many",
    primary: email("too-many", bulkNames(1, 25)),
    secondaries: [email("too-many-2", bulkNames(26, 50))],
  },
  {
    slug: "done",
    primary: email("done", [`${P}Alpha`, `${P}Charlie`]),
    secondaries: [email("done-2", [`${P}Bravo`, `${P}Charlie`])],
    seedResolutions: [`${P}Alpha`, `${P}Bravo`, `${P}Charlie`],
  },
  // Left off the FirefoxApi allowlist, so 503
  { slug: "incorrect", primary: email("incorrect"), secondaries: [] },
  {
    slug: "canary",
    primary: email("canary", [`${P}Canary`]),
    secondaries: [],
  },
];

/** Every email of a persona */
export function getPersonaEmails(persona: Persona): PersonaEmail[] {
  return [persona.primary, ...persona.secondaries];
}

const personaByEmail = new Map(
  PERSONAS.flatMap((persona) =>
    getPersonaEmails(persona).map(
      ({ address }) => [address.toLowerCase(), persona] as const,
    ),
  ),
);

const personaHashes = new Set(
  [...personaByEmail.keys()].map((address) =>
    createHash("sha1").update(address).digest("hex"),
  ),
);

/** Persona owning this email, any casing */
export function getPersona(email: string): Persona | undefined {
  return personaByEmail.get(email.toLowerCase());
}

export function isPersonaEmail(email: string): boolean {
  return getPersona(email) !== undefined;
}

/** SHA-1 of a lowercased persona email */
export function isPersonaHash(sha1: string): boolean {
  return personaHashes.has(sha1.toLowerCase());
}
