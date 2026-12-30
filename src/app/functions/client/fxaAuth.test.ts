/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { signIn, signOut } from "next-auth/react";
import * as Sentry from "@sentry/nextjs";
import { signInToFxa, signOutOfFxa } from "./fxaAuth";

vi.mock("next-auth/react", () => ({ signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("location", { href: "https://example.com/", assign });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("allows one auth call per page, until the back/forward cache restores it", () => {
  vi.mocked(signIn).mockResolvedValue(undefined);

  signInToFxa("fxa");
  signInToFxa("fxa");
  signOutOfFxa();
  expect(signIn).toHaveBeenCalledOnce();
  expect(signOut).not.toHaveBeenCalled();

  window.dispatchEvent(
    new PageTransitionEvent("pageshow", { persisted: true }),
  );
  signInToFxa("fxa");
  expect(signIn).toHaveBeenCalledTimes(2);
});

it("falls back on a sign-in network failure without reporting it", async () => {
  vi.mocked(signIn).mockRejectedValue(new TypeError("NetworkError"));

  signInToFxa("fxa", { callbackUrl: "/user/dashboard" });

  await vi.waitFor(() =>
    expect(assign).toHaveBeenCalledWith(
      "/api/auth/signin?callbackUrl=%2Fuser%2Fdashboard",
    ),
  );
  expect(Sentry.captureException).not.toHaveBeenCalled();
});

it("reports a sign-out failure that is not a network error", async () => {
  const bug = new SyntaxError("Unexpected token '<'");
  vi.mocked(signOut).mockRejectedValue(bug);

  signOutOfFxa();

  await vi.waitFor(() =>
    expect(assign).toHaveBeenCalledWith(
      "/api/auth/signout?callbackUrl=https%3A%2F%2Fexample.com%2F",
    ),
  );
  expect(Sentry.captureException).toHaveBeenCalledWith(bug);
});
