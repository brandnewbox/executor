#!/usr/bin/env node
// Read Executor v1's setup with GET requests only, and write it as JSON without secret values.
//
//   EXECUTOR_V1_URL=https://executor.brandnewops.com \
//   EXECUTOR_V1_TOKEN_FILE=token.json \
//   node v2/move/export-v1.mjs > v1-setup.json
//
// EXECUTOR_V1_TOKEN_FILE holds the device-login response ({"access_token": ...}) of an
// organization admin; see v2/move/README.md. The token is never printed.
//
// What the v1 API returns here holds no secret values: integration configs, OAuth client IDs
// (not secrets), connection names and owners, policies. As a second guard, every key that looks
// like a secret is dropped before writing.

import { readFileSync } from "node:fs";

const base = (process.env.EXECUTOR_V1_URL ?? "https://executor.brandnewops.com").replace(/\/+$/, "");
const tokenFile = process.env.EXECUTOR_V1_TOKEN_FILE;
if (!tokenFile) throw new Error("Set EXECUTOR_V1_TOKEN_FILE to the device-login token file.");
const token = JSON.parse(readFileSync(tokenFile, "utf8")).access_token;

async function get(path) {
  const response = await fetch(`${base}/api${path}`, {
    method: "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
  });
  if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status}`);
  return response.json();
}

const SECRET_KEY = /secret|password|token(?!Url)|apikey|api_key|privatekey|credential/i;
const scrub = (value) =>
  Array.isArray(value)
    ? value.map(scrub)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => !SECRET_KEY.test(key) || /^(tokenUrl|tokenEndpointAuthMethod)$/.test(key))
            .map(([key, entry]) => [key, scrub(entry)]),
        )
      : value;

const me = await get("/account/me");
const integrations = await get("/integrations");
const detailed = [];
for (const summary of integrations) {
  if (summary.kind === "built-in") continue;
  const entry = { ...summary };
  if (summary.kind === "openapi") entry.config = await get(`/openapi/integrations/${summary.slug}/config`);
  if (summary.kind === "mcp") entry.config = (await get(`/mcp/servers/${summary.slug}`)).config;
  detailed.push(entry);
}

const users = await get("/admin/users/with-connections");

const setup = {
  exportedAt: new Date().toISOString(),
  source: base,
  organization: me.organization,
  integrations: detailed,
  oauthClients: await get("/oauth/clients"),
  policies: await get("/policies"),
  // The caller's view: org connections and the caller's own.
  connections: await get("/connections"),
  // Every member's own connections (names only), for the list of sign-ins people redo.
  members: users.users.map((user) => ({
    email: user.email,
    name: user.displayName,
    connections: user.connections.map(({ owner, integration, name }) => ({ owner, integration, name })),
  })),
  // Where v1 can keep credential values ("encrypted" = its own store, "onepassword" = 1Password).
  valueProviders: await get("/providers"),
  // The 1Password accounts and vaults v1 is set up with (names only).
  vaultSetup: await get("/onepassword/config").catch(() => null),
};

process.stdout.write(`${JSON.stringify(scrub(setup), null, 2)}\n`);
