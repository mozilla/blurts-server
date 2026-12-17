/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { it, expect } from "vitest";
import { composeStory } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import Meta, { BreachAlertEmailDefaultStory } from "./BreachAlertEmail.stories";
import { createRandomHibpListing } from "../../../apiMocks/mockData";

it("lists compromised data", async () => {
  const ComposedEmail = composeStory(BreachAlertEmailDefaultStory, Meta);
  render(
    <ComposedEmail
      breach={createRandomHibpListing({
        DataClasses: ["email-addresses", "passwords"],
      })}
    />,
  );

  const datapointListing = await screen.findByText(
    "Email addresses and Passwords",
  );
  expect(datapointListing).toBeInTheDocument();
});

it("shows the 'Breach details' section title", async () => {
  const ComposedEmail = composeStory(BreachAlertEmailDefaultStory, Meta);
  render(<ComposedEmail breach={createRandomHibpListing()} />);

  expect(await screen.findByText("Breach details")).toBeInTheDocument();
});

it("shows the 'Resolve breach on dashboard' button", async () => {
  const ComposedEmail = composeStory(BreachAlertEmailDefaultStory, Meta);
  render(<ComposedEmail />);

  const goToDashboardButton = await screen.findByRole("link", {
    name: "Resolve breach on dashboard",
  });
  expect(goToDashboardButton).toBeInTheDocument();
});

it("uses `product-email` as the utm_medium everywhere", async () => {
  const ComposedEmail = composeStory(BreachAlertEmailDefaultStory, Meta);
  render(<ComposedEmail />);

  const links = await screen.findAllByRole("link");
  const linkHrefs = links
    .map((link) => link.getAttribute("href"))
    .filter((attr) => attr !== null);
  const utmMediums = linkHrefs
    .map((linkHref) => new URL(linkHref).searchParams.get("utm_medium"))
    .filter((param) => param !== null);

  expect(utmMediums.length).toBeGreaterThan(0);
  expect(utmMediums).toStrictEqual(
    Array(utmMediums.length).fill("product-email"),
  );
});
