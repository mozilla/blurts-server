# Monitor Bug Prioritization

Summary of the
[Monitor bugs prioritization framework](https://mozilla-hub.atlassian.net/wiki/spaces/PXI/pages/983007340/Monitor+bugs+prioritization+framework).
If this file and the doc disagree, the doc wins. This applies to bugs only, not
stories, feature requests, or spikes.

## Dimensions

**User impact:**

- **Centrality:** Does it hit the core value proposition or an ancillary
  one? The doc's example: running a data broker scan (core) vs. viewing the
  "how it works" page (ancillary).
- **Frequency:** Is it common or rare, given what we know about how often the
  feature is used?
- **Reach:** All browsers or some? Mobile, desktop, or both? Which locales?
- **Severity:** Function or only looks? Does it put users at risk? How
  annoying is it? Can users find a workaround? Does it make users more likely
  to make an error?

**Business impact:** legal sensitivity; a core product goal such as
retention; press or brand risk; engineering productivity; ability to see the
business; telemetry; experiment efficacy or results.

## Priority levels

Monitor ties the top two levels to where the bug was found, not only to how
bad it is.

| Priority | Typical examples                                                                                               | What happens                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Highest  | Major usability problem. Users likely struggle or need help. User data could be at risk. Degrades brand trust. | Found in production. Follows the incident process and needs an emergency release.        |
| High     | Same severity as Highest.                                                                                      | Found in the pre-release branch, not production. Blocks the release. Does not roll over. |
| Medium   | Users can complete the task but with frustration or confusion. High-visibility cosmetic issues.                | Not a release blocker. Fixed if time allows. Rolls over between releases.                |
| Low      | Minor usability problem. Mild frustration, but users can complete the task.                                    | Opportunistic fix. Unlikely to make the next release. Rolls over.                        |
| Lowest   | Cosmetic. Users complete the task easily.                                                                      | Fixed only if time permits.                                                              |

A stale ticket that truly fits Highest or High is a red flag. By definition
it should have been fixed before a release went out. Call it out at the top
of the report instead of just re-prioritizing it.

## Core vs ancillary journeys

The framework doc does not list these, so they are defined here. When
unsure, treat a journey as core and choose `review` over
`close-inactive`.

Core:

- Signing up, signing in, and deleting an account
- Adding or removing a monitored email address
- Breach alert emails being sent and received
- Seeing breaches and exposures on the dashboard
- Running a data broker scan and seeing its results
- Subscribing to, or cancelling, Monitor Plus

Ancillary:

- Marketing and informational pages (for example "how it works", FAQ)
- Settings other than monitored emails and alert preferences
- Dashboard cosmetics, filters, and stats that do not hide exposures
- Survey, CSAT, and experiment UI
