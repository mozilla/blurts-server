# Synthetic Breaches

- Status: Accepted
- Deciders: Monitor team
- Date: 2026-11-30

Technical Story: [MNTOR-5426](https://mozilla-hub.atlassian.net/browse/MNTOR-5426), [MNTOR-5425](https://mozilla-hub.atlassian.net/browse/MNTOR-5425), [MNTOR-5323](https://mozilla-hub.atlassian.net/browse/MNTOR-5323)

## Context and Problem Statement

The Firefox frontend team and the Marketplace service are writing code against `/api/firefox/v1`, but can't control what it returns, so they can't exercise every branch for their integration.

We also never test the real breach alert email path end to end; IIM-306 broke it unnoticed.

We need breaches that only test accounts ("personas") ever see, on dev, stage and prod, with no admin dashboard and little upkeep when the breach schema changes.

The personas and how to use them: [docs/synthetic-personas.md](../synthetic-personas.md).

## Decision Drivers

- Synthetic breaches must never reach real users, public pages, the sitemap or Remote Settings
- Works on dev, stage and prod
- Low upkeep when `HibpLikeDbBreach` changes
- As little source change as possible

## Considered Options

- A typed catalog in code
- Rows in the `breaches` table
- Extending `qa_customs`

## Decision Outcome

Chosen option: "A typed catalog in code", because it's the only option nothing public can read.

1. Storage: a typed TS catalog in `src/app/functions/server/synthetic/`, never in Postgres or Redis. Public pages, the sitemap and Remote Settings (which reads HIBP directly) can't see it.
2. Creation: a code fixture. Adding a breach or persona takes a PR.
3. Gate: the `SyntheticBreaches` flag, never enabled globally, with its allowlist set to the persona emails. We serve synthetic data only if the flag is on for the user AND the user is in the persona catalog. The flag gates the Firefox API only. The alert email path sends synthetic breaches to persona emails and ignores the flag, so the canary needs no allowlist entry.
4. Inbox: one Google Group, with `+<slug>` addresses for each persona's emails, such as `+some` and `+some-2`.
5. Reset: self-serve `DELETE /api/firefox/v1/user/breaches/resolutions`, personas only.
6. Prod: enabled, behind the same gate.

### Positive Consequences

- No synthetic data path into public pages by construction
- A schema change fails `tsc` in the catalog's factory, not at runtime
- The same fixture drives the personas and their unit tests

### Negative Consequences

- Adding a persona or breach needs a deploy
- Firefox looks breach ids up in Remote Settings, where synthetic breaches have no records, so Firefox may not render them
- Negative Ids have no `breaches` row, so the alert email path must skip `email_notifications`, whose `breach_id` references `breaches.id`

## Pros and Cons of the Options

### A typed catalog in code

- Good, because nothing public reads it
- Good, because `tsc` checks it
- Bad, because changes need a deploy. This has been considered acceptable.

### Rows in the `breaches` table

- Good, because every existing read path would serve them with no code
- Bad, because those same paths leak them: `/breaches`, the detail pages and `src/app/sitemap.ts` read the table unfiltered
- Bad, because the HIBP sync owns the table

### Extending `qa_customs`

- Good, because it already holds fake breaches per email
- Bad, because it's admin only and non-prod only
- Bad, because the Firefox API never reads it, so it needs the same new seam anyway
