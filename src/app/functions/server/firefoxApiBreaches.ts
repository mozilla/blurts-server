/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { BreachResolutionChecked, SubscriberRow } from "knex/types/tables";
import { getBreaches } from "./getBreaches";
import { getUserEmails } from "../../../db/tables/emailAddresses";
import {
  getFilteredBreaches,
  searchHibpRange,
  type HibpLikeDbBreach,
} from "../../../utils/hibp";
import { getSha1 } from "../../../utils/fxa";
import { getEnabledFeatureFlags } from "../../../db/tables/featureFlags";
import { logger } from "./logging";
import { incSyntheticBreachServed } from "../../../utils/metrics";
import { SYNTHETIC_BREACHES } from "./synthetic/breaches";
import {
  getPersona,
  getPersonaEmails,
  type Persona,
} from "./synthetic/personas";

/** The only data classes the Firefox API serves */
const SERVED_DATA_CLASSES = ["passwords", "email-addresses"] as const;

/** Served data classes this breach leaked */
export function getServedDataClasses(breach: HibpLikeDbBreach) {
  return SERVED_DATA_CLASSES.filter((dataClass) =>
    breach.DataClasses.includes(dataClass),
  );
}

/** Breach id to resolutions, for one email */
export type BreachResolutions = Record<number, BreachResolutionChecked>;

/** Email to its breach resolutions */
type ResolutionsByEmail = Record<string, BreachResolutions>;

/**
 * This user's resolutions, keyed by email.
 * The column is null until they resolve anything.
 */
export function getResolutionsByEmail(
  subscriber: SubscriberRow,
): ResolutionsByEmail {
  // Cast drops the useBreachId flag from the type
  return (subscriber.breach_resolution ?? {}) as ResolutionsByEmail;
}

/** A servable breach and the emails it affected */
type AffectingBreach = {
  breach: HibpLikeDbBreach;
  emails: string[];
};

/** Primary and secondary emails, verified only */
async function getVerifiedEmails(subscriber: SubscriberRow): Promise<string[]> {
  const verified: string[] = [];
  if (subscriber.primary_verified) {
    verified.push(subscriber.primary_email);
  }
  for (const secondary of await getUserEmails(subscriber.id)) {
    if (secondary.verified) {
      verified.push(secondary.email);
    }
  }

  // Case-insensitive dedupe
  const seen = new Set<string>();
  return verified.filter((email) => {
    const key = email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Breaches the Firefox API may return */
export function isServable(breach: HibpLikeDbBreach): boolean {
  return !breach.IsSensitive && getServedDataClasses(breach).length > 0;
}

/** Persona, if this user gets synthetic data */
export async function getServedPersona(
  subscriber: SubscriberRow,
): Promise<Persona | undefined> {
  // In memory first; flag query for personas only
  const persona = getPersona(subscriber.primary_email);
  if (!persona) return undefined;
  const flags = await getEnabledFeatureFlags({
    email: subscriber.primary_email,
  });
  if (!flags.includes("SyntheticBreaches")) {
    // Else a persona silently gets HIBP
    logger.warn("synthetic_breach_flag_off", { persona: persona.slug });
    return undefined;
  }
  return persona;
}

/** Breach names for one email */
async function findBreachNames(
  email: string,
  persona: Persona | undefined,
): Promise<string[]> {
  if (!persona) {
    return searchHibpRange(getSha1(email.toLowerCase()));
  }
  const key = email.toLowerCase();
  return (
    getPersonaEmails(persona).find(
      ({ address }) => address.toLowerCase() === key,
    )?.breachNames ?? []
  );
}

/**
 * Servable breaches affecting this user, newest first.
 * Personas with SyntheticBreaches skip HIBP.
 * Throws UpstreamUnavailableError if HIBP fails.
 */
export async function getAffectingBreaches(
  subscriber: SubscriberRow,
  domain?: string,
): Promise<AffectingBreach[]> {
  const emails = await getVerifiedEmails(subscriber);
  const persona = await getServedPersona(subscriber);

  // Parallel; one failure fails them all
  const lookups = await Promise.all(
    emails.map(async (email) => ({
      email,
      breachNames: await findBreachNames(email, persona),
    })),
  );

  const breaches = persona ? [...SYNTHETIC_BREACHES] : await getBreaches();
  if (persona) {
    incSyntheticBreachServed(persona.slug);
  }

  const candidates = getFilteredBreaches(breaches)
    .filter(isServable)
    .filter((breach) => domain === undefined || breach.Domain === domain)
    .sort((a, b) => b.AddedDate.getTime() - a.AddedDate.getTime());

  return candidates
    .map((breach) => ({
      breach,
      emails: lookups
        .filter(({ breachNames }) => breachNames.includes(breach.Name))
        .map(({ email }) => email),
    }))
    .filter(({ emails }) => emails.length > 0);
}
