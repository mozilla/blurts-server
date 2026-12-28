/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { signIn, signOut } from "next-auth/react";
import * as Sentry from "@sentry/nextjs";

// next-auth's signIn and signOut fetch, then navigate. So when a user clicks
// twice, the first call's navigation cancels the second call's fetches. The
// second call then rejects with a network TypeError, which reached Sentry as
// an unhandled rejection (MNTOR-3923). So, we allow only one auth call per page.
let authCallStarted = false;

// If the user comes back with the Back button, the browser may restore this
// page from its back/forward cache, including authCallSarted. So, reset it
// back to false to let them sign in again.
if (typeof window !== "undefined") {
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      authCallStarted = false;
    }
  });
}

export function signInToFxa(...args: Parameters<typeof signIn>): void {
  const callbackUrl = args[1]?.callbackUrl ?? window.location.href;
  runOnce(
    () => signIn(...args),
    `/api/auth/signin?${new URLSearchParams({ callbackUrl })}`,
  );
}

export function signOutOfFxa(...args: Parameters<typeof signOut>): void {
  const callbackUrl = args[0]?.callbackUrl ?? window.location.href;
  runOnce(
    () => signOut(...args),
    `/api/auth/signout?${new URLSearchParams({ callbackUrl })}`,
  );
}

/**
 * If the call fails, we send the browser to next-auth's own page. That page
 * uses a plain form POST, so a real outage shows the browser's error page
 * with a retry button, instead of a button that does nothing.
 */
function runOnce(authCall: () => Promise<unknown>, fallbackUrl: string) {
  if (authCallStarted) {
    return;
  }
  authCallStarted = true;
  authCall().catch((error: unknown) => {
    // A TypeError is a network failure. Anything else is a bug.
    if (!(error instanceof TypeError)) {
      Sentry.captureException(error);
    }
    window.location.assign(fallbackUrl);
  });
}
