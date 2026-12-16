#!/usr/bin/env node
// Recreate Executor v1's setup in an Executor v2 organization, from export-v1.mjs's JSON.
//
//   EXECUTOR_HOST=https://executor-v2.brandnewops.com node v2/move/move.mjs v1-setup.json
//
// Uses the `executor` v2 CLI (EXECUTOR_BIN, default "executor"), signed in with
// `executor login --host $EXECUTOR_HOST` as an organization admin with "All apps" access.
//
// Safe to run again: an app whose source is unchanged is left alone, a changed one is
// redeployed, and existing OAuth clients are kept. It never writes credential values; at the
// end it prints what people must connect or enter by hand.
//
// Flags: --dry-run (print the plan, change nothing), --out <dir> (keep generated sources).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CURATED, REPLACED, SKIP_CLIENT } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appsDir = join(here, "..", "apps");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const outIndex = args.indexOf("--out");
const exportFile = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--out");
if (!exportFile) throw new Error("Usage: move.mjs <v1-setup.json> [--dry-run] [--out <dir>]");
const v1 = JSON.parse(readFileSync(exportFile, "utf8"));
const host = process.env.EXECUTOR_HOST;
if (!host) throw new Error("Set EXECUTOR_HOST to the v2 origin.");
const bin = process.env.EXECUTOR_BIN ?? "executor";
const buildRoot = outIndex >= 0 ? args[outIndex + 1] : mkdtempSync(join(tmpdir(), "executor-move-"));

const log = (...parts) => console.error(...parts);

// ---------------------------------------------------------------------------------------------
// v2 CLI
// ---------------------------------------------------------------------------------------------

function cli(...cliArgs) {
  const stdout = execFileSync(bin, cliArgs, {
    encoding: "utf8",
    env: { ...process.env, EXECUTOR_HOST: host, EXECUTOR_NO_UPDATE_CHECK: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

/** Calls a tool of the built-in Executor app and returns its value, or throws its error. */
function tool(path, input = {}) {
  const result = cli("call", path, "--input", JSON.stringify(input));
  const value = result.execution?.value;
  if (!result.execution?.ok || !value?.ok) {
    throw new Error(`${path}: ${JSON.stringify(value?.error ?? result.execution ?? result).slice(0, 600)}`);
  }
  return value.value;
}

// ---------------------------------------------------------------------------------------------
// What v1 has
// ---------------------------------------------------------------------------------------------

const integrations = v1.integrations;
const orgConnections = v1.connections.filter((connection) => connection.owner === "org");
const memberConnections = v1.members.flatMap((member) =>
  member.connections.filter((c) => c.owner === "user").map((c) => ({ ...c, email: member.email })),
);
const scopesOf = (slug) => ({
  app: orgConnections.some((c) => c.integration === slug),
  user: memberConnections.some((c) => c.integration === slug) || !orgConnections.some((c) => c.integration === slug),
});

/** v1 policies as per-tool rules: pattern `<integration>.<owner>.<connection>.<tool>`. */
function policyRules(slug) {
  const rules = { approve: [], require_approval: [], block: [] };
  for (const policy of v1.policies) {
    const [integration, , , ...toolParts] = policy.pattern.split(".");
    if (integration !== slug && integration !== "*") continue;
    rules[policy.action]?.push(toolParts.join(".") || "*");
  }
  return rules;
}

// ---------------------------------------------------------------------------------------------
// Generated app for a v1 remote MCP integration
// ---------------------------------------------------------------------------------------------

function mcpApp(integration, frameworkVersion) {
  const url = integration.config.endpoint;
  const templates = integration.config.authenticationTemplate ?? [];
  const oauth = templates.some((t) => t.kind === "oauth2");
  const apiKey = templates.find((t) => t.kind === "apikey" && t.placements?.[0]?.carrier === "header");
  const scopes = scopesOf(integration.slug);
  const rules = policyRules(integration.slug);
  const glob = (patterns) => patterns.map((p) => new RegExp(`^${p.split("*").map(escape).join(".*")}$`).source);
  function escape(text) {
    return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }

  const methods = [];
  if (oauth) methods.push(`    oauth: oauth2({ discover: url }),`);
  if (apiKey) {
    methods.push(`    apiKey: secrets({
      label: ${JSON.stringify(apiKey.label ?? "API key")},
      fields: object({ key: string({ minLength: 1 }) }),
    }),`);
  }
  if (methods.length === 0) methods.push(`    // v1 used no sign-in.`);
  const header = apiKey?.placements[0];

  const provider = `// Generated by v2/move/move.mjs from v1's "${integration.slug}" integration. Edit the generator, not this file.
import { defineProvider, object, oauth2, secrets, string } from "apps"
import { mcpHealth } from "apps/mcp"

export const url = ${JSON.stringify(url)}

/** The headers that send an account's credential to the server. */
export const headers = (account: { method: string; fields: Record<string, string> }): Record<string, string> =>
  ${
    header
      ? `account.method === "apiKey"
    ? { ${JSON.stringify(header.name)}: ${JSON.stringify(header.prefix ?? "")} + account.fields.key }
    : `
      : ""
  }{ Authorization: "Bearer " + account.fields.access_token }

export const provider = defineProvider({
  name: ${JSON.stringify(integration.slug)},
  hosts: [${JSON.stringify(new URL(url).host)}],
  auth: {
${methods.join("\n")}
  },
  // Check an account by connecting to the server with it and listing its tools.
  health: (check) => mcpHealth(check, { url, headers: headers(check.account as never) }),
})
`;

  const requirements = [];
  const lists = [];
  if (scopes.app) {
    requirements.push(`app: { accounts: { shared: provider.many() } }`);
    lists.push(`...(app?.accounts.shared ?? [])`);
  }
  if (scopes.user) {
    requirements.push(`user: { accounts: { service: provider.many() } }`);
    lists.push(`...(user?.accounts.service ?? [])`);
  }
  const contextNames = [scopes.app && "app", scopes.user && "user", "signal", "cache"].filter(Boolean).join(", ");

  const index = `// Generated by v2/move/move.mjs from v1's "${integration.slug}" integration. Edit the generator, not this file.
import { defineApp, accountRouter, renameTools, toolAnnotations, withApprovals } from "apps"
import { mcpRouter } from "apps/mcp"
import { always, never } from "apps/operations/approval"
import { headers, provider, url } from "./provider.ts"

// From v1's tool policies for ${integration.slug}.
const APPROVE: RegExp[] = [${glob(rules.approve).map((s) => `/${s}/`).join(", ")}]
const REQUIRE_APPROVAL: RegExp[] = [${glob(rules.require_approval).map((s) => `/${s}/`).join(", ")}]
const BLOCK: RegExp[] = [${glob(rules.block).map((s) => `/${s}/`).join(", ")}]
const matches = (patterns: RegExp[], name: string) => patterns.some((pattern) => pattern.test(name))

// ${[scopes.app && "Shared accounts an app manager links for everyone (v1 organization connections)", scopes.user && "each member's own accounts"].filter(Boolean).join("; ")}.
export default defineApp({ ${requirements.join(", ")} }, async ({ ${contextNames} }) => ({
  tools: await accountRouter([${lists.join(", ")}], async (account) =>
    renameTools(
      withApprovals(
        await mcpRouter({ url, account, cache, headers: headers(account as never), signal }),
        (tool) =>
          matches(APPROVE, tool.name) ? never()
          : matches(REQUIRE_APPROVAL, tool.name) ? always()
          // Ask before running tools the server marks destructive.
          : toolAnnotations(tool)?.destructiveHint === true ? always()
          : undefined,
      ),
      (name) => (matches(BLOCK, name) ? undefined : name),
    ), { signal }),
}))
`;

  const packageJson = {
    name: `@brandnewbox/${integration.slug.replace(/_/g, "-")}`,
    description: integration.description,
    private: true,
    type: "module",
    dependencies: { apps: frameworkVersion, "@modelcontextprotocol/sdk": "1.32.1" },
  };
  return {
    "package.json": `${JSON.stringify(packageJson, null, 2)}\n`,
    "provider.ts": provider,
    "index.ts": index,
  };
}

// ---------------------------------------------------------------------------------------------
// Source helpers
// ---------------------------------------------------------------------------------------------

function filesIn(dir) {
  const files = {};
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(dir, path)] = readFileSync(path, "utf8");
    }
  };
  walk(dir);
  return files;
}

function writeFiles(dir, files) {
  rmSync(dir, { recursive: true, force: true });
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

const digest = (files) =>
  createHash("sha256")
    .update(JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))))
    .digest("hex");

/** Pins package.json's `apps` dependency to the host's framework version. */
function pinFramework(files, version) {
  const pkg = JSON.parse(files["package.json"]);
  pkg.dependencies = { ...pkg.dependencies, apps: version };
  return { ...files, "package.json": `${JSON.stringify(pkg, null, 2)}\n` };
}

// ---------------------------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------------------------

const framework = dryRun ? { version: "<host framework>" } : cli("apps", "framework");
const desired = [];
const warnings = [];

for (const integration of integrations) {
  const curated = CURATED[integration.slug];
  if (REPLACED[integration.slug]) {
    warnings.push(`${integration.slug}: not moved; replaced in v2 by ${REPLACED[integration.slug]}.`);
  } else if (curated) {
    let files = filesIn(join(appsDir, curated.dir));
    if (integration.slug === "rancher_kubernetes") {
      const text = integration.config?.specUrl ?? "";
      const hash = createHash("sha256").update(text).digest("hex");
      if (hash !== files["spec.source.sha256"].trim()) {
        warnings.push(
          "rancher_kubernetes: v1's OpenAPI document changed since v2/apps/rancher-kubernetes/spec.json was made. Convert it again (README).",
        );
      }
    }
    desired.push({ slug: integration.slug, name: curated.name, files, curated });
  } else if (integration.kind === "mcp" && integration.config?.transport === "remote") {
    desired.push({ slug: integration.slug, name: integration.slug, files: mcpApp(integration, framework.version) });
  } else {
    warnings.push(`${integration.slug} (${integration.kind}): no plan; add it to v2/move/plan.mjs.`);
  }
}

const clients = v1.oauthClients.filter((client) => !SKIP_CLIENT(client));

/** The authorization server a v1 client signs in at: the MCP server's, or its own. */
async function issuerOf(client) {
  if (client.resource) {
    const probe = await fetch(client.resource, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: "{}",
    }).catch(() => undefined);
    const metadataUrl = probe?.headers.get("www-authenticate")?.match(/resource_metadata="([^"]+)"/)?.[1];
    if (metadataUrl) {
      const metadata = await (await fetch(metadataUrl)).json();
      if (metadata.authorization_servers?.[0]) return metadata.authorization_servers[0];
    }
  }
  return client.authorizationUrl.replace(/\/(oauth\/)?(v2_user\/)?authorize$/, "").replace(/\/oauth\/v2.*$/, "");
}

// ---------------------------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------------------------

const report = { apps: [], oauthClients: [], manual: [], warnings };

if (dryRun) {
  for (const app of desired) report.apps.push({ name: app.name, from: app.slug, action: "create or update", files: Object.keys(app.files) });
  for (const client of clients) report.oauthClients.push({ from: client.slug, issuer: await issuerOf(client), clientId: client.clientId });
  if (outIndex >= 0) for (const app of desired) writeFiles(join(buildRoot, app.slug), app.files);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

const context = tool("tools.executor.context.get");
const organization = context.organization?.slug ?? context.organization?.id ?? context.organization;
const existing = tool("tools.executor.appManagement.list");

for (const app of desired) {
  const files = pinFramework(app.files, framework.version);
  const dir = join(buildRoot, app.slug);
  writeFiles(dir, files);
  let current = existing.find((candidate) => candidate.name === app.name);
  let action;
  if (!current) {
    current = cli("apps", "create", "--name", app.name, "--files", dir);
    cli("apps", "deploy", "--app", current.id, "--files", dir);
    action = "created";
  } else {
    const live = mkdtempSync(join(tmpdir(), "executor-live-"));
    cli("apps", "source", "--app", current.id, "--out", live);
    const same = digest(filesIn(live)) === digest(files);
    rmSync(live, { recursive: true, force: true });
    if (same && current.activeVersion) action = "unchanged";
    else {
      cli("apps", "deploy", "--app", current.id, "--files", dir);
      action = "updated";
    }
  }
  report.apps.push({ name: app.name, slug: current.slug, id: current.id, from: app.slug, action });
  log(`${action}: ${app.name}`);
}

const registered = tool("tools.executor.oauthClients.list");
const registeredList = Array.isArray(registered) ? registered : (registered.clients ?? registered.items ?? []);
for (const client of clients) {
  const issuer = await issuerOf(client);
  const known = registeredList.find((entry) => {
    const c = entry.client ?? entry;
    return c.issuer === issuer && c.clientId === client.clientId;
  });
  let action = "kept";
  if (!known) {
    tool("tools.executor.oauthClients.register", {
      body: { issuer, clientId: client.clientId, audience: { kind: client.owner === "org" ? "everyone" : "private" } },
    });
    action = "registered without secret";
  }
  const hasSecret = (known?.client ?? known)?.hasSecret;
  report.oauthClients.push({ from: client.slug, issuer, clientId: client.clientId, action });
  if (!hasSecret) {
    report.manual.push(
      `OAuth client ${client.slug} (${issuer}, ${client.clientId}): enter its client secret in Settings → OAuth clients. v1 kept it encrypted; it is not copied.`,
    );
  }
}

// What people redo: every v1 connection holds a credential that is not copied.
const appByV1 = Object.fromEntries(report.apps.map((app) => [app.from, app]));
for (const connection of orgConnections) {
  const app = appByV1[connection.integration];
  if (!app) continue;
  report.manual.push(
    `${app.name}: an app manager connects the shared account "${connection.name}" (v1 org connection, ${connection.template}) under Apps → ${app.name} → Accounts → App accounts.`,
  );
}
for (const member of v1.members) {
  const own = member.connections.filter((c) => c.owner === "user" && appByV1[c.integration]);
  if (own.length === 0) continue;
  report.manual.push(
    `${member.email} signs in again under Apps → <app> → Accounts → Your accounts: ${own.map((c) => `${appByV1[c.integration].name} ("${c.name}")`).join(", ")}.`,
  );
}
const unmoved = [...new Set(memberConnections.filter((c) => !appByV1[c.integration]).map((c) => c.integration))];
for (const slug of unmoved) warnings.push(`${slug}: a member's own v1 integration, not visible to the export's admin; set it up by hand.`);

report.organization = organization;
console.log(JSON.stringify(report, null, 2));
if (outIndex < 0) rmSync(buildRoot, { recursive: true, force: true });
