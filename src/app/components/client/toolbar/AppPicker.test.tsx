/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { composeStory } from "@storybook/react";
import Meta, { AppPickerDefault } from "./AppPicker.stories";
import { axe } from "vitest-axe";
import { gaEvent } from "../../../functions/client/gaEvent";

vi.mock("../../../hooks/useTelemetry");

vi.mock("../../../functions/client/gaEvent", () => ({
  gaEvent: vi.fn(),
}));

it("passes the axe accessibility test suite", async () => {
  const ComposedAppPicker = composeStory(AppPickerDefault, Meta);
  const { container } = render(<ComposedAppPicker />);
  expect(await axe(container)).toHaveNoViolations();
}, 10_000);

it("opens and closes the app picker", async () => {
  const user = userEvent.setup();
  const ComposedDashboard = composeStory(AppPickerDefault, Meta);
  const { container } = render(<ComposedDashboard />);
  expect(
    screen.queryByRole("menu", {
      name: "\u2068Mozilla\u2069 apps and services",
    }),
  ).not.toBeInTheDocument();

  const appPickerTrigger = screen.getByRole("button", {
    name: "\u2068Mozilla\u2069 apps and services",
  });

  await user.click(appPickerTrigger);
  expect(
    screen.getByRole("menu", { name: "\u2068Mozilla\u2069 apps and services" }),
  ).toBeInTheDocument();

  await user.click(container);
  expect(
    screen.queryByRole("menu", {
      name: "\u2068Mozilla\u2069 apps and services",
    }),
  ).not.toBeInTheDocument();
});

it("fires a GA event when an app link is clicked", async () => {
  const user = userEvent.setup();
  const ComposedAppPicker = composeStory(AppPickerDefault, Meta);
  render(<ComposedAppPicker />);

  const trigger = screen.getByRole("button", {
    name: "\u2068Mozilla\u2069 apps and services",
  });
  await user.click(trigger);

  const vpnLink = screen.getByRole("menuitem", { name: /vpn/i });
  await user.click(vpnLink);

  expect(gaEvent).toHaveBeenCalledWith({
    category: "bento",
    action: "bento-app-link-click",
    label: "vpn",
  });
});

it("fires a GA event when the 'By Mozilla' link is clicked", async () => {
  const user = userEvent.setup();
  const ComposedAppPicker = composeStory(AppPickerDefault, Meta);
  render(<ComposedAppPicker />);

  const trigger = screen.getByRole("button", {
    name: "\u2068Mozilla\u2069 apps and services",
  });
  await user.click(trigger);

  const mozillaLink = screen.getByRole("menuitem", {
    name: "Made by \u2068Mozilla\u2069",
  });
  await user.click(mozillaLink);

  expect(gaEvent).toHaveBeenCalledWith({
    category: "bento",
    action: "bento-app-link-click",
    label: "Mozilla",
  });
});

it("activates a link with Enter or Space via keyboard navigation", async () => {
  const user = userEvent.setup();
  const ComposedAppPicker = composeStory(AppPickerDefault, Meta);
  render(<ComposedAppPicker />);

  const trigger = screen.getByRole("button", {
    name: "\u2068Mozilla\u2069 apps and services",
  });
  trigger.focus();

  // Opening the menu via the keyboard auto-focuses the first item (VPN).
  // (Opening it with a mouse click focuses the menu container instead.)
  await user.keyboard("{ArrowDown}");
  const vpnLink = screen.getByRole("menuitem", { name: /vpn/i });
  expect(vpnLink).toHaveFocus();

  // press Enter
  await user.keyboard("{Enter}");
  expect(gaEvent).toHaveBeenCalledWith({
    category: "bento",
    action: "bento-app-link-click",
    label: "vpn",
  });

  trigger.focus();
  await user.keyboard("{ArrowDown}");

  // VPN is auto-focused; press Space to activate it
  await user.keyboard(" ");
  expect(gaEvent).toHaveBeenCalledWith({
    category: "bento",
    action: "bento-app-link-click",
    label: "vpn",
  });
});
