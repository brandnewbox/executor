// Copies the shared API-key values and chosen OAuth client secrets from Executor v1 to v2.
// See ../credentials-copy.md for the reasons and README.md for how to run it.
//
// Runs with Bun inside the cluster. It reads v1's SQLite store and master key from v1's
// volume (mounted read-only), decrypts in memory, and writes to v2 through v2's HTTP API.
//
// Rules for this file: it never prints, logs or writes a credential value, nor anything
// made from one (length, hash, prefix). Output is names, counts, statuses and error tags.
//
// Environment:
//   MODE            "dry-run" (default) or "apply"
//   ALLOW           apply only: comma list of item names ("digitalocean:atlas",
//                   "sendgrid:bnb", "client:rancher-auth") or "all"
//   V1_DATA_DIR     v1's data dir (read-only), default /v1-data
//   SCRATCH_DIR     a memory-backed dir for the database copy, default /scratch
//   V2_URL          v2's origin as seen from here, default http://executor-v2.executor-v2.svc
//   V2_HOST         Host header to send (v2's public host); empty sends none
//   V2_ORG          v2 organization ID or slug, default "executor"
//   V2_TOKEN_FILE   file with a v2 personal access token, default /v2-token/token
//   CLIENT_SLUGS    v1 OAuth client slugs whose secret to copy,
//                   default "rancher-auth,slack-mcp,merchtable-slack"

import { Database } from "bun:sqlite";
import { createDecipheriv, scryptSync } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const env = process.env;
const MODE = env.MODE ?? "dry-run";
const V1_DATA_DIR = env.V1_DATA_DIR ?? "/v1-data";
const SCRATCH_DIR = env.SCRATCH_DIR ?? "/scratch";
const V2_URL = (env.V2_URL ?? "http://executor-v2.executor-v2.svc").replace(/\/$/, "");
const V2_HOST = env.V2_HOST ?? "";
const V2_ORG = env.V2_ORG ?? "executor"; // must match the token's organization (slug or ID)
const V2_TOKEN_FILE = env.V2_TOKEN_FILE ?? "/v2-token/token";
const CLIENT_SLUGS = (env.CLIENT_SLUGS ?? "rancher-auth,slack-mcp,merchtable-slack")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const ALLOW = new Set(
  (env.ALLOW ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

// v1 integration -> v2 app (by slug), account requirement, auth method and secret field.
const ACCOUNT_TARGETS = {
  digitalocean_com: { item: "digitalocean", app: "digitalocean", requirement: "digitalocean", method: "token", field: "token" },
  sendgrid_com: { item: "sendgrid", app: "sendgrid", requirement: "sendgrid", method: "apiKey", field: "token" },
};

const out = (line = "") => console.log(line);
const fail = (line) => {
  console.log(`STOP: ${line}`);
  process.exit(2);
};

if (MODE !== "dry-run" && MODE !== "apply") fail(`MODE must be dry-run or apply, not ${MODE}`);
if (MODE === "apply" && ALLOW.size === 0) fail("apply needs ALLOW (item names or all)");
const allowed = (name) => ALLOW.has("all") || ALLOW.has(name);

out(`mode: ${MODE}`);

// ---------------------------------------------------------------------------------------------
// v1: copy the database, check its tables, read the key
// ---------------------------------------------------------------------------------------------

for (const suffix of ["", "-wal"]) {
  const from = join(V1_DATA_DIR, `data.db${suffix}`);
  if (existsSync(from)) copyFileSync(from, join(SCRATCH_DIR, `data.db${suffix}`));
  else if (suffix === "") fail(`no ${from}`);
}
const db = new Database(join(SCRATCH_DIR, "data.db"));
const integrity = db.query("pragma quick_check").all().map((r) => Object.values(r)[0]);
out(`v1 database: copied to memory and opened; quick_check ${integrity.join(", ")}`);
if (integrity.length !== 1 || integrity[0] !== "ok") fail("the database copy is not consistent; run again");

const EXPECTED = {
  connection: ["integration", "name", "template", "provider", "item_ids", "refresh_item_id", "oauth_client", "owner", "subject", "tenant"],
  oauth_client: ["slug", "client_id", "client_secret_item_id", "origin_kind", "owner", "tenant"],
  plugin_storage: ["plugin_id", "collection", "key", "data", "owner", "tenant"],
};
let tablesOk = true;
for (const [table, columns] of Object.entries(EXPECTED)) {
  const have = new Set(db.query(`select name from pragma_table_info('${table}')`).all().map((r) => r.name));
  const missing = columns.filter((c) => !have.has(c));
  if (have.size === 0) {
    out(`table check: ${table} MISSING`);
    tablesOk = false;
  } else if (missing.length > 0) {
    out(`table check: ${table} lacks columns ${missing.join(", ")}`);
    tablesOk = false;
  } else out(`table check: ${table} ok`);
}
if (!tablesOk) fail("v1 tables do not match v1.6.11; nothing read");

for (const r of db
  .query("select plugin_id, collection, typeof(data) as t, count(*) as n from plugin_storage group by 1, 2, 3 order by 1, 2")
  .all())
  out(`v1 plugin_storage: ${r.plugin_id}/${r.collection} ${r.t} ${r.n}`);
for (const r of db.query("select typeof(item_ids) as t, count(*) as n from connection group by 1").all())
  out(`v1 connection.item_ids stored as ${r.t}: ${r.n}`);

const tenants = db.query("select distinct tenant from connection").all().map((r) => r.tenant);
out(`v1 tenants: ${tenants.length}`);
if (tenants.length !== 1) fail("expected exactly one v1 tenant");

let key;
{
  const fromEnv = env.EXECUTOR_SECRET_KEY?.trim();
  const keyPath = join(V1_DATA_DIR, "secret.key");
  if (fromEnv) {
    key = scryptSync(fromEnv, "executor-encrypted-secrets/v1", 32);
    out("v1 key: from EXECUTOR_SECRET_KEY");
  } else if (existsSync(keyPath)) {
    key = scryptSync(readFileSync(keyPath, "utf8").trim(), "executor-encrypted-secrets/v1", 32);
    out("v1 key: from secret.key");
  } else fail("no v1 key (no EXECUTOR_SECRET_KEY, no secret.key)");
}

/** A stored JSON or text column as a string: v1's libSQL may store text columns as blobs. */
const asText = (v) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : typeof v === "string" ? v : null);
/** Parses a JSON column, also when it was stored double-encoded (a JSON string of JSON). */
function parseJson(v) {
  let x = asText(v);
  if (x === null) return { problem: `column type ${v === null ? "null" : typeof v}` };
  for (let i = 0; i < 2 && typeof x === "string"; i++) {
    try {
      x = JSON.parse(x);
    } catch {
      return i === 0 ? { problem: "column is not JSON" } : { value: x };
    }
  }
  return { value: x };
}

/** Decrypts one v1 value by its item id. Returns { value } or { problem }. Never logs. */
function readValue(itemId) {
  const rows = db
    .query(
      "select owner, data from plugin_storage where plugin_id = 'encryptedSecrets' and collection = 'secrets' and key = ?",
    )
    .all(itemId);
  if (rows.length === 0) {
    const anyPlugin = db.query("select count(*) as n from plugin_storage where key = ?").get(itemId).n;
    return { problem: anyPlugin ? `stored under another plugin or collection (${anyPlugin} rows)` : "no stored value" };
  }
  const row = rows.find((r) => r.owner === "org") ?? (rows.length === 1 ? rows[0] : null);
  if (!row) return { problem: `${rows.length} stored values, none org-owned` };
  try {
    const parsed = parseJson(row.data);
    if (parsed.problem) return { problem: `stored value: ${parsed.problem}` };
    const payload = parsed.value;
    if (typeof payload !== "string") return { problem: `stored value is a JSON ${Array.isArray(payload) ? "array" : typeof payload}` };
    const parts = payload.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") return { problem: "unknown payload format" };
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    const value = Buffer.concat([decipher.update(Buffer.from(parts[3], "base64")), decipher.final()]).toString("utf8");
    if (value.length === 0) return { problem: "empty value" };
    return { value };
  } catch {
    return { problem: "decrypt failed" };
  }
}

// ---------------------------------------------------------------------------------------------
// v1: what to copy
// ---------------------------------------------------------------------------------------------

const allConnections = db.query("select owner, integration, template, provider from connection").all();
out(
  `v1 connections: ${allConnections.length} (org ${allConnections.filter((c) => c.owner === "org").length}, ` +
    `user ${allConnections.filter((c) => c.owner !== "org").length})`,
);

const accounts = [];
for (const row of db
  .query(
    "select integration, name, template, provider, item_ids from connection where owner = 'org' and integration in (" +
      Object.keys(ACCOUNT_TARGETS)
        .map((i) => `'${i}'`)
        .join(",") +
      ") order by integration, name",
  )
  .all()) {
  const target = ACCOUNT_TARGETS[row.integration];
  const item = { kind: "account", name: `${target.item}:${row.name}`, v1Name: row.name, target };
  const parsedIds = parseJson(row.item_ids);
  const ids = parsedIds.value && typeof parsedIds.value === "object" && !Array.isArray(parsedIds.value) ? parsedIds.value : {};
  const vars = Object.keys(ids);
  if (parsedIds.problem) item.problem = `item_ids: ${parsedIds.problem}`;
  else if (vars.length === 0) item.problem = `item_ids is ${Array.isArray(parsedIds.value) ? "an array" : typeof parsedIds.value} with no inputs`;
  else if (row.provider !== "encrypted") item.problem = `provider ${row.provider}, not encrypted`;
  else if (!row.template.startsWith("apikey")) item.problem = `template ${row.template}, not an API key`;
  else if (vars.length !== 1) item.problem = `${vars.length} inputs (${vars.join(", ")}), expected 1`;
  else {
    const read = readValue(ids[vars[0]]);
    item.value = read.value;
    item.problem = read.problem;
    item.v1Input = vars[0];
  }
  accounts.push(item);
}

const clients = [];
const allClients = db.query("select owner, slug, origin_kind, client_secret_item_id from oauth_client").all();
out(
  `v1 OAuth clients: ${allClients.length} (org ${allClients.filter((c) => c.owner === "org").length}, ` +
    `with stored secret ${allClients.filter((c) => c.client_secret_item_id).length})`,
);
for (const slug of CLIENT_SLUGS) {
  const rows = db
    .query("select slug, client_id, origin_kind, client_secret_item_id from oauth_client where owner = 'org' and slug = ?")
    .all(slug);
  const item = { kind: "client", name: `client:${slug}`, slug };
  if (rows.length !== 1) item.problem = `${rows.length} v1 rows`;
  else {
    const row = rows[0];
    item.clientId = row.client_id;
    if (row.origin_kind && row.origin_kind !== "manual") item.problem = `origin ${row.origin_kind}, not manual`;
    else if (!row.client_secret_item_id) item.problem = "no stored secret in v1";
    else {
      const read = readValue(row.client_secret_item_id);
      item.value = read.value;
      item.problem = read.problem;
    }
  }
  clients.push(item);
}

const items = [...accounts, ...clients];
const decrypted = items.filter((i) => i.value !== undefined).length;
out(`v1 items: ${items.length} (accounts ${accounts.length}, clients ${clients.length}); decrypt ok ${decrypted}, not ok ${items.length - decrypted}`);
db.close();

// In a dry run nothing below needs a value.
if (MODE === "dry-run") for (const i of items) delete i.value;

// ---------------------------------------------------------------------------------------------
// v2
// ---------------------------------------------------------------------------------------------

const baseHeaders = { accept: "application/json", "x-forwarded-proto": "https", ...(V2_HOST ? { host: V2_HOST } : {}) };
const token = existsSync(V2_TOKEN_FILE) ? readFileSync(V2_TOKEN_FILE, "utf8").trim() : "";

/** Calls v2. Returns { status, json }. Never logs a body; on error only its `_tag` is used. */
async function v2(method, path, body) {
  const headers = { ...baseHeaders, ...(token ? { authorization: `Bearer ${token}` } : {}) };
  if (body !== undefined) headers["content-type"] = "application/json";
  let response;
  try {
    response = await fetch(`${V2_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return { status: 0, json: null };
  }
  let json = null;
  try {
    json = await response.json();
  } catch {}
  return { status: response.status, json };
}
const tagOf = (r) => (typeof r.json?._tag === "string" && /^[A-Za-z]+$/.test(r.json._tag) ? r.json._tag : "no tag");

const health = await v2("GET", "/health");
out(`v2 in-cluster ${V2_URL} (Host ${V2_HOST || "default"}): /health ${health.status} ${health.json?.status ?? ""}`);
if (health.status !== 200) fail("v2 does not answer on its in-cluster address");
if (!token) {
  if (MODE === "apply") fail(`no v2 token at ${V2_TOKEN_FILE}`);
  out("v2 token: none mounted; stopping after the v1 part");
  for (const i of items) out(`  ${i.name}: ${i.problem ?? "decrypt ok"}`);
  process.exit(0);
}

const context = await v2("GET", "/api/context", undefined);
if (context.status !== 200) fail(`v2 /api/context ${context.status} ${tagOf(context)}`);
out(`v2 auth: ok, org ${context.json.slug} (${context.json.organization}), role ${context.json.role}`);
if (V2_ORG !== context.json.slug && V2_ORG !== context.json.organization) fail(`token is for org ${context.json.slug}, not ${V2_ORG}`);
const org = encodeURIComponent(context.json.organization);

const inventory = await v2("GET", `/api/organizations/${org}/inventory`);
if (inventory.status !== 200) fail(`v2 inventory ${inventory.status} ${tagOf(inventory)}`);
const appsBySlug = new Map(inventory.json.apps.map((a) => [a.slug, a]));

const existing = new Map(); // app slug -> [{ requirement, account }]
for (const target of Object.values(ACCOUNT_TARGETS)) {
  const app = appsBySlug.get(target.app);
  if (!app) {
    out(`v2 app ${target.app}: MISSING`);
    continue;
  }
  const list = await v2("GET", `/api/organizations/${org}/apps/${app.id}/accounts/app`);
  if (list.status !== 200) fail(`v2 app accounts of ${target.app}: ${list.status} ${tagOf(list)}`);
  const linked = list.json.filter((l) => l.requirement === target.requirement);
  existing.set(target.app, linked);
  out(`v2 app ${target.app}: ${app.id}, linked accounts ${linked.length}${linked.length ? ` (${linked.map((l) => l.account.label).join(", ")})` : ""}`);
}

const clientList = await v2("GET", `/api/organizations/${org}/oauth-clients`);
if (clientList.status !== 200) fail(`v2 oauth-clients ${clientList.status} ${tagOf(clientList)}`);
out(`v2 OAuth clients: ${clientList.json.clients.length}; redirect URL ${clientList.json.redirectUri ?? "unknown"}`);

// ---------------------------------------------------------------------------------------------
// Plan, and apply
// ---------------------------------------------------------------------------------------------

out("");
out("plan:");
const counts = { create: 0, replace: 0, setSecret: 0, replaceSecret: 0, skip: 0, applied: 0, failed: 0, unhealthy: 0 };
for (const item of items) {
  if (item.problem) {
    counts.skip++;
    out(`  ${item.name}: SKIP (${item.problem})`);
    continue;
  }
  if (item.kind === "account") {
    const app = appsBySlug.get(item.target.app);
    if (!app) {
      counts.skip++;
      out(`  ${item.name}: SKIP (no v2 app ${item.target.app})`);
      continue;
    }
    const match = (existing.get(item.target.app) ?? []).filter((l) => l.account.label === item.v1Name);
    if (match.length > 1) {
      counts.skip++;
      out(`  ${item.name}: SKIP (${match.length} v2 accounts labelled ${item.v1Name})`);
      continue;
    }
    item.replace = match[0]?.account.id;
    item.replace ? counts.replace++ : counts.create++;
    const action = item.replace
      ? `replace credentials of ${item.replace}`
      : `create account "${item.v1Name}" and link it`;
    out(`  ${item.name}: decrypt ok; would ${action} (app ${item.target.app}, requirement ${item.target.requirement}, method ${item.target.method}, v1 input ${item.v1Input} -> field ${item.target.field})`);
    if (MODE === "apply" && allowed(item.name)) await applyAccount(item, app);
  } else {
    const match = clientList.json.clients.filter((c) => c.client.clientId === item.clientId);
    if (match.length !== 1) {
      counts.skip++;
      out(`  ${item.name}: SKIP (${match.length} v2 clients with that client ID)`);
      continue;
    }
    const { client, access } = match[0];
    item.v2 = { id: client.id, revision: access.revision };
    client.hasSecret ? counts.replaceSecret++ : counts.setSecret++;
    out(`  ${item.name}: decrypt ok; would ${client.hasSecret ? "replace" : "set"} the secret of v2 client ${client.id} (source ${client.source}, can manage ${access.canManage})`);
    if (MODE === "apply" && allowed(item.name)) await applyClient(item);
  }
}

async function applyAccount(item, app) {
  const connect = await v2(
    "POST",
    `/api/organizations/${org}/apps/${app.id}/accounts/app/${encodeURIComponent(item.target.requirement)}/connections`,
    item.replace ? { account: item.replace } : {},
  );
  if (connect.status !== 200 && connect.status !== 201) {
    counts.failed++;
    return out(`    applied: FAILED at connect, ${connect.status} ${tagOf(connect)}`);
  }
  const submit = await v2("POST", `/api/organizations/${org}/connections/${connect.json.id}/submit`, {
    method: item.target.method,
    label: item.v1Name,
    fields: { [item.target.field]: item.value },
  });
  if (submit.status !== 200) {
    counts.failed++;
    const kind = typeof submit.json?.kind === "string" ? ` ${submit.json.kind}` : "";
    return out(`    applied: FAILED at submit, ${submit.status} ${tagOf(submit)}${kind}`);
  }
  counts.applied++;
  const list = await v2("GET", `/api/organizations/${org}/apps/${app.id}/accounts/app`);
  const link = list.json?.find?.((l) => l.account.id === submit.json.id);
  const health = await v2("POST", `/api/organizations/${org}/accounts/${submit.json.id}/health`, {});
  const check =
    health.status === 200
      ? (health.json?.apps?.find((a) => a.app === app.id)?.check?.status ?? "not checkable")
      : `check call ${health.status} ${tagOf(health)}`;
  if (check !== "healthy" && check !== "not checkable") counts.unhealthy++;
  out(`    applied: ${submit.json.id}, linked ${link ? "yes" : "no"}, health ${check}`);
}

async function applyClient(item) {
  const patch = await v2("PATCH", `/api/organizations/${org}/oauth-clients/${encodeURIComponent(item.v2.id)}`, {
    clientSecret: item.value,
    revision: item.v2.revision,
  });
  if (patch.status !== 200) {
    counts.failed++;
    return out(`    applied: FAILED, ${patch.status} ${tagOf(patch)}`);
  }
  counts.applied++;
  out("    applied: secret stored");
}

out("");
out(
  `summary: accounts create ${counts.create}, replace ${counts.replace}; client secrets set ${counts.setSecret}, ` +
    `replace ${counts.replaceSecret}; skipped ${counts.skip}` +
    (MODE === "apply"
      ? `; applied ${counts.applied}, failed ${counts.failed}, accounts with a failed check ${counts.unhealthy}`
      : "; nothing written (dry run)"),
);
