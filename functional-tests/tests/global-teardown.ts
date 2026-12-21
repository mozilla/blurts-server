/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Browser } from "@playwright/test";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { test as teardown } from "../fixtures/authenticatedTest";
import { getTestUserSessionFilePath } from "../utils/user";
import { getBaseTestEnvUrl } from "../utils/environment";
import { getFxaCiHeaders, setupFxaCiRoutes } from "../utils/fxa";
import { projects } from "../playwright.config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function removeTestStorage() {
  const dir = path.resolve(__dirname, "../functional-test-cache");

  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { force: true, recursive: true });
    console.info("Deleted cache directory after running tests");
  }
}

async function deleteTestUserAccounts(browser: Browser) {
  for (const project of projects) {
    const storageState = getTestUserSessionFilePath(project.name);
    const context = await browser.newContext({
      storageState,
      extraHTTPHeaders: getFxaCiHeaders(),
    });
    const page = await context.newPage();
    await setupFxaCiRoutes(page);

    await page.goto(`${getBaseTestEnvUrl()}/user/settings/manage-account`);

    // Stage can redirect slowly. Wait for the menu button before clicking so
    // we don't race an in-flight navigation.
    const userMenuButton = page.getByRole("button", { name: "Open user menu" });
    await userMenuButton.waitFor({ state: "visible" });
    await userMenuButton.click();
    const manageAccountLink = page.getByRole("menuitem", {
      name: "Manage your \u2068Mozilla account\u2069",
      exact: false,
    });
    const manageFxaAccountUrl = await manageAccountLink.getAttribute("href");
    // Close the user menu
    await manageAccountLink.press("Escape");

    await page.getByRole("button", { name: "Delete account" }).click();
    const deleteDialog = page.getByRole("dialog", {
      name: "Your \u2068Monitor\u2069 account will be permanently deleted",
    });
    const deleteButtonConfirm = deleteDialog.getByRole("button", {
      name: "Delete account",
    });
    await deleteButtonConfirm.click();
    // After deletion the app redirects to the localized home page. Match the
    // /en prefix instead of an exact URL so a trailing path or query does not
    // abort the wait.
    await page.waitForURL(`${getBaseTestEnvUrl()}/en**`);

    await page.goto(manageFxaAccountUrl!);
    await page.getByRole("link", { name: "Delete Account" }).click();
    const acknowledgementLocator = page.getByTestId("checkbox-container");
    await acknowledgementLocator.first().waitFor();
    const consequenceAcknowledgements = await acknowledgementLocator.all();
    for (const acknowledgement of consequenceAcknowledgements) {
      await acknowledgement.click();
    }
    await page.getByRole("button", { name: "Continue" }).click();

    await page
      .getByLabel("Enter password")
      .fill(process.env.E2E_TEST_ACCOUNT_BASE_PASSWORD as string);
    await page.getByRole("button", { name: "Delete" }).click();

    await context.close();
  }
}

teardown("Delete test user accounts", async ({ browser }) => {
  // Going through both the Monitor and the FxA delete flow for
  // every account takes relatively long:
  teardown.slow();
  await deleteTestUserAccounts(browser);
  removeTestStorage();
});
