/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Test accounts, one per design state. See ADR 0009

import { createHash } from "crypto";
import personas from "./personas.json";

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

// JSON, so Bruno can read it too
export const PERSONAS = personas as readonly Persona[];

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
