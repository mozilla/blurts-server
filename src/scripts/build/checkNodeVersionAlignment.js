/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { readFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * This script checks that every place we set a Node version matches `.nvmrc`.
 *
 * `.nvmrc` is the source of truth. The GitHub Actions workflows and Netlify
 * read it directly. The files below can't, so they hold their own copy, and
 * this script keeps them in line.
 *
 * I've opted to avoid adding e.g. YAML parsers, and just assume specific line
 * formatting, to write the simplest thing that works in the least amount of
 * time.
 *
 * It is run in `.github/workflows/lint.yaml`.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
/**
 * @param {string} path - File path
 * @returns {Promise<string>} File content
 */
const load = (path) => readFile(resolve(__dirname, "../../../", path), "utf-8");

/**
 * @param {string} message - What went wrong.
 * @returns {never}
 */
const fail = (message) => {
  console.error(`Error: ${message}`);
  process.exit(1);
};

/**
 * @param {string} version - The full version string
 * @returns {string} The minor version
 */
const getMinorOnly = (version) => {
  const versionParts = version.split(".");
  return `${versionParts[0]}.${versionParts[1]}`;
};

const nvmrcVersion = (await load(".nvmrc")).trim();
const packageJson = JSON.parse(await load("package.json"));

const dockerFileNodeVersion =
  (
    (await load("Dockerfile"))
      .split("\n")
      .find((line) => line.startsWith("FROM node:")) ?? ""
  )
    .split("FROM node:")[1]
    ?.split("-alpine")[0] ?? "missing";

// Assumes a line like: node_version: "20.20.x"
const blenderNodeVersion =
  (
    (await load(".blender/blender.yml"))
      .split("\n")
      .find((line) => line.startsWith("node_version:")) ?? ""
  )
    .split("node_version:")[1]
    ?.trim()
    .replaceAll('"', "")
    .replaceAll("'", "") ?? "missing";

/**
 * @param {string} source - The file to check.
 * @param {string} version - The version found in that file.
 */
const checkVersion = (source, version) => {
  if (getMinorOnly(version) !== getMinorOnly(nvmrcVersion)) {
    fail(
      `version [${version}] in ${source} does not match .nvmrc ([${nvmrcVersion}]).`,
    );
  }
};

checkVersion("the Dockerfile", dockerFileNodeVersion);
checkVersion(".blender/blender.yml", blenderNodeVersion);

// `engines` is a range, so only check that it allows the .nvmrc major version.
const enginesMajor = packageJson.engines.node.match(/\d+/)?.[0];
if (enginesMajor !== nvmrcVersion.split(".")[0]) {
  fail(
    `the package.json engines range [${packageJson.engines.node}] does not match the .nvmrc major version ([${nvmrcVersion}]).`,
  );
}

// Workflows should read .nvmrc, not pin their own version.
const ghaWorkflowPaths = await readdir(
  resolve(__dirname, "../../../.github/workflows"),
);
for (const workflowFileName of ghaWorkflowPaths) {
  const contents = await load(`.github/workflows/${workflowFileName}`);
  if (contents.split("\n").some((line) => line.includes("node-version:"))) {
    fail(
      `.github/workflows/${workflowFileName} pins node-version. Use "node-version-file: .nvmrc" instead.`,
    );
  }
}

console.log(
  `Node version consistently set to [${getMinorOnly(nvmrcVersion)}] everywhere!`,
);
