/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @vitest-environment node

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { parse } from "yaml";

// Keeps bruno/ in step with openapi.yml.

const root = join(__dirname, "../../../../..");
const brunoDir = join(root, "bruno");
const readYaml = (path: string) => parse(readFileSync(path, "utf8"));

function yamlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return yamlFiles(path);
    return entry.name.endsWith(".yml") ? [path] : [];
  });
}

const spec = readYaml(join(root, "openapi.yml"));
const operations: Array<{ id: string; method: string; path: string }> =
  Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, { operationId: string }>).map(
      ([method, op]) => ({
        id: op.operationId,
        method: method.toUpperCase(),
        path,
      }),
    ),
  );

const requests = yamlFiles(join(brunoDir, "breaches"))
  .filter((file) => !file.endsWith("folder.yml"))
  .map((file) => {
    const { http, docs } = readYaml(file);
    return {
      file: relative(brunoDir, file),
      method: http.method as string,
      path: (http.url as string).replace("{{baseUrl}}", "").split("?")[0],
      docs: (docs ?? "") as string,
    };
  });

describe("Bruno collection", () => {
  // Each test lists what is wrong, so a failure names it.
  it("has a request for every operation in openapi.yml", () => {
    const missing = operations
      .filter(
        (op) =>
          !requests.some((r) => r.method === op.method && r.path === op.path),
      )
      .map((op) => `${op.id}: add a request under bruno/breaches/`);
    expect(missing).toEqual([]);
  });

  it("has no request outside openapi.yml", () => {
    const extra = requests
      .filter(
        (r) =>
          !operations.some(
            (op) => op.method === r.method && op.path === r.path,
          ),
      )
      .map((r) => `${r.file}: remove it, or add it to openapi.yml`);
    expect(extra).toEqual([]);
  });

  it("links each request to its operationId", () => {
    const unlinked = requests
      .filter((r) => {
        const op = operations.find(
          (o) => o.method === r.method && o.path === r.path,
        );
        return op && !r.docs.includes(op.id);
      })
      .map((r) => r.file);
    expect(unlinked).toEqual([]);
  });

  const envs = yamlFiles(join(brunoDir, "environments")).map((file) =>
    readYaml(file),
  );

  it("points base environments at openapi.yml servers", () => {
    const servers = spec.servers.map((s: { url: string }) => s.url);
    const wrong = envs
      .filter((env) => !env.extends)
      .filter(
        (env) =>
          !servers.includes(
            env.variables.find((v: { name: string }) => v.name === "baseUrl")
              ?.value,
          ),
      )
      .map((env) => env.name);
    expect(wrong).toEqual([]);
  });

  it("only extends environments that exist", () => {
    const names = envs.map((env) => env.name);
    const broken = envs
      .filter((env) => env.extends && !names.includes(env.extends))
      .map((env) => `${env.name} extends ${env.extends}`);
    expect(broken).toEqual([]);
  });

  // opencollection.yml derives the .env key from the name
  it("names environments <server>-<account> with a matching token key", () => {
    const wrong = envs
      .filter((env) => {
        const match = /^(local|dev|stage|prod)-([a-z-]+)$/.exec(env.name);
        if (!match) return true;
        const fxaEnv = match[1] === "prod" ? "PROD" : "STAGE";
        const account = match[2].toUpperCase().replaceAll("-", "_");
        const token = env.variables.find(
          (v: { name: string }) => v.name === "fxaToken",
        )?.value;
        return token !== `{{process.env.FXA_TOKEN_${fxaEnv}_${account}}}`;
      })
      .map((env) => env.name);
    expect(wrong).toEqual([]);
  });

  // The app treats a missing folder auth as none
  it("inherits auth in every folder", () => {
    const folders = yamlFiles(brunoDir).filter((f) => f.endsWith("folder.yml"));
    expect(folders.length).toBeGreaterThan(0);
    const noAuth = folders
      .filter((f) => readYaml(f).request?.auth !== "inherit")
      .map((f) => relative(brunoDir, f));
    expect(noAuth).toEqual([]);
  });
});
