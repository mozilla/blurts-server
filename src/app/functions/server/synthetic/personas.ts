/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Test accounts, one per design state. See ADR 0009

import { createHash } from "crypto";
import { SYNTHETIC_BREACH_PREFIX as P } from "./breaches";

export type PersonaEmail = {
  address: string;
  breachNames: string[];
  /** Left unverified, so the API ignores it */
  verified?: false;
};

type PersonaEnv = "dev" | "stage" | "prod";

export type Persona = {
  slug: string;
  /** Where its accounts exist */
  envs: PersonaEnv[];
  primary: PersonaEmail;
  secondaries: PersonaEmail[];
  /** Resolved after a reset */
  seedResolutions?: string[];
  /** Every call returns this error */
  expectError?: "no-monitor-account" | "unavailable";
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
  // Never signed up for Monitor
  {
    slug: "nothing",
    envs: ["dev", "stage"],
    primary: email("nothing"),
    secondaries: [],
    expectError: "no-monitor-account",
  },
  {
    slug: "none",
    envs: ["dev", "stage", "prod"],
    primary: email("none"),
    secondaries: [],
  },
  {
    slug: "one",
    envs: ["dev", "stage", "prod"],
    primary: email("one", [`${P}Alpha`]),
    secondaries: [],
  },
  {
    slug: "some",
    envs: ["dev", "stage", "prod"],
    primary: email("some", [`${P}Alpha`, `${P}Charlie`]),
    secondaries: [
      email("some-2", [`${P}Bravo`, `${P}Charlie`]),
      { ...email("some-3", [`${P}Delta`]), verified: false },
    ],
    seedResolutions: [`${P}Alpha`],
  },
  {
    slug: "too-many",
    envs: ["dev", "stage"],
    primary: email("too-many", bulkNames(1, 25)),
    secondaries: [email("too-many-2", bulkNames(26, 50))],
  },
  {
    slug: "done",
    envs: ["dev", "stage"],
    primary: email("done", [`${P}Alpha`, `${P}Charlie`]),
    secondaries: [email("done-2", [`${P}Bravo`, `${P}Charlie`])],
    seedResolutions: [`${P}Alpha`, `${P}Bravo`, `${P}Charlie`],
  },
  // Left off the FirefoxApi allowlist
  {
    slug: "incorrect",
    envs: ["dev", "stage"],
    primary: email("incorrect"),
    secondaries: [],
    expectError: "unavailable",
  },
  {
    slug: "canary",
    envs: ["stage", "prod"],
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

// fxa.ts getSha1 imports config, so inline
const personaHashes = new Set<string>();
for (const address of personaByEmail.keys()) {
  personaHashes.add(createHash("sha1").update(address).digest("hex"));
}

/** Persona owning this email, any casing */
export function getPersona(email: string): Persona | undefined {
  return personaByEmail.get(email.toLowerCase());
}

/** Expects a lowercase SHA-1 hex digest */
export function isPersonaHash(sha1: string): boolean {
  return personaHashes.has(sha1);
}
