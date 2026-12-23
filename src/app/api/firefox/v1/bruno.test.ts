/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @vitest-environment node

import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { parse } from "yaml";
import type { EmailAddressRow, SubscriberRow } from "knex/types/tables";

vi.mock("../../../../db/tables/emailAddresses", () => ({
  getUserEmails: vi.fn(),
}));

vi.mock("../../../../db/tables/featureFlags", () => ({
  getEnabledFeatureFlags: vi.fn().mockResolvedValue(["SyntheticBreaches"]),
}));

vi.mock("../../../functions/server/getBreaches", () => ({
  getBreaches: vi.fn(),
}));

import { getUserEmails } from "../../../../db/tables/emailAddresses";
import { getFirefoxUserBreaches } from "../../../functions/server/getFirefoxUserBreaches";
import { SYNTHETIC_BREACHES } from "../../../functions/server/synthetic/breaches";
import {
  PERSONAS,
  getPersonaEmails,
  type Persona,
} from "../../../functions/server/synthetic/personas";
import { errorResponse } from "../../utils/firefoxApiError";

// Keeps bruno/ matching openapi.yml and PERSONAS.

const root = join(__dirname, "../../../../..");
const workspaceDir = join(root, "bruno");
const brunoDir = join(workspaceDir, "collections/firefox-api");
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

// Skip canary, our monitoring inbox
const brunoPersonas = PERSONAS.filter(({ slug }) => slug !== "canary");

/** The API's response right after a reset */
async function expectedResponse(persona: Persona) {
  if (persona.expectError) {
    const { status } = errorResponse(persona.expectError, "");
    return { status, code: persona.expectError };
  }

  vi.mocked(getUserEmails).mockResolvedValue(
    persona.secondaries.map(({ address, verified = true }) => ({
      email: address,
      verified,
    })) as EmailAddressRow[],
  );
  const seeds = Object.fromEntries(
    SYNTHETIC_BREACHES.filter(({ Name }) =>
      persona.seedResolutions?.includes(Name),
    ).map(({ Id, DataClasses }) => [Id, { resolutionsChecked: DataClasses }]),
  );
  const body = await getFirefoxUserBreaches({
    primary_email: persona.primary.address,
    primary_verified: true,
    breach_resolution: Object.fromEntries(
      getPersonaEmails(persona).map(({ address }) => [address, seeds]),
    ),
  } as unknown as SubscriberRow);
  return { status: 200, body };
}

describe("Bruno collection", () => {
  // Each test lists what is wrong, so a failure names it.
  it("has a request for every operation in openapi.yml", () => {
    const missing = operations
      .filter(
        (op) =>
          !requests.some((r) => r.method === op.method && r.path === op.path),
      )
      .map((op) => `${op.id}: add a request under breaches/`);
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

  type Environment = {
    name: string;
    variables: Array<{ name: string; value: string }>;
  };
  const readEnvs = (dir: string) =>
    yamlFiles(join(dir, "environments")).map((file) => ({
      fileName: basename(file, ".yml"),
      env: readYaml(file) as Environment,
    }));
  const valueOf = (env: Environment, name: string) =>
    env.variables.find((v) => v.name === name)?.value;

  // The CLI finds environments by file name
  it("names each environment after its file", () => {
    const wrong = [...readEnvs(brunoDir), ...readEnvs(workspaceDir)]
      .filter(({ fileName, env }) => env.name !== fileName)
      .map(({ fileName }) => fileName);
    expect(wrong).toEqual([]);
  });

  it("has one environment per openapi.yml server", () => {
    const servers = readEnvs(brunoDir);
    expect(servers.map(({ fileName }) => fileName).sort()).toEqual([
      "dev",
      "local",
      "prod",
      "stage",
    ]);
    // Descriptions start with e.g. "Production", "Stage"
    const wrong = servers
      .filter(({ fileName, env }) => {
        const server = spec.servers.find((s: { description: string }) =>
          s.description.toLowerCase().startsWith(fileName),
        );
        return valueOf(env, "baseUrl") !== server?.url;
      })
      .map(({ fileName }) => fileName);
    expect(wrong).toEqual([]);
  });

  // opencollection.yml picks the token from this
  it("sets each account to its own name", () => {
    const accounts = readEnvs(workspaceDir);
    const wrong = accounts
      .filter(({ fileName, env }) => valueOf(env, "account") !== fileName)
      .map(({ fileName }) => fileName);
    expect(wrong).toEqual([]);
  });

  it("has an account for me and each persona", () => {
    const accounts = readEnvs(workspaceDir).map(({ fileName }) => fileName);
    const expected = ["me", ...brunoPersonas.map(({ slug }) => slug)];
    expect(accounts.sort()).toEqual(expected.sort());
  });

  // Regenerate: npx vitest run <this file> -u
  it("has an up to date personas.json", async () => {
    const responses: Record<string, unknown> = {};
    for (const persona of brunoPersonas) {
      responses[persona.slug] = {
        envs: persona.envs,
        ...(await expectedResponse(persona)),
      };
    }
    const json = `${JSON.stringify(responses, null, 2)}\n`;
    await expect(json).toMatchFileSnapshot(join(brunoDir, "personas.json"));
  });

  it("lists the collection in the workspace", () => {
    const { collections } = readYaml(join(workspaceDir, "workspace.yml"));
    expect(
      collections.map((c: { path: string }) => join(workspaceDir, c.path)),
    ).toEqual([brunoDir]);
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
