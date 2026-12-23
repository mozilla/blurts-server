/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @vitest-environment node

import { it, expect } from "vitest";
import { renderEmail } from "./renderEmail";
import { SignupReportEmail } from "./templates/signupReport/SignupReportEmail";
import { getL10n } from "../app/functions/l10n/storybookAndTests";

it("renders an email template to an HTML string", async () => {
  const html = await renderEmail(
    <SignupReportEmail
      l10n={getL10n("en")}
      breaches={[]}
      breachedEmailAddress="example@example.com"
    />,
  );

  expect(html).toMatch(/^<!doctype html>/i);
  expect(html).toContain("So far, no breaches were found.");
});
