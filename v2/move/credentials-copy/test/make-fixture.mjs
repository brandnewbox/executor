// Test only. Adds FAKE v1 rows to a copy of an empty v1.6.11 data dir, encrypted the way v1's
// encrypted-secrets plugin does it, so copy-credentials.mjs can be tried without real data.
// Usage: bun make-fixture.mjs <data dir with data.db and secret.key>
import { Database } from "bun:sqlite";
import { createCipheriv, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const key = scryptSync(readFileSync(join(dir, "secret.key"), "utf8").trim(), "executor-encrypted-secrets/v1", 32);
const db = new Database(join(dir, "data.db"));
const now = Date.now();
const tenant = "fixture-tenant";

const encrypt = (plaintext) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
};
const store = (owner, value, corrupt = false) => {
  const id = `${owner === "org" ? "oauth:org:" : ""}${randomUUID()}`;
  let payload = encrypt(value);
  if (corrupt) payload = payload.slice(0, -4) + "AAAA";
  db.query(
    "insert into plugin_storage (plugin_id, collection, key, data, created_at, updated_at, row_id, tenant, owner, subject) values ('encryptedSecrets','secrets',?,?,?,?,?,?,?,?)",
  ).run(id, JSON.stringify(payload), now, now, randomUUID(), tenant, owner, owner === "org" ? "" : "user-1");
  return id;
};
const connection = (owner, integration, name, template, value, corrupt) =>
  db
    .query(
      "insert into connection (integration, name, template, provider, item_ids, created_at, updated_at, row_id, tenant, owner, subject) values (?,?,?,'encrypted',?,?,?,?,?,?,?)",
    )
    .run(integration, name, template, JSON.stringify({ token: store(owner, value, corrupt) }), now, now, randomUUID(), tenant, owner, owner === "org" ? "" : "user-1");
const client = (slug, clientId, origin, secret) =>
  db
    .query(
      "insert into oauth_client (slug, authorization_url, token_url, grant, client_id, client_secret_item_id, origin_kind, created_at, row_id, tenant, owner, subject) values (?,?,?,'authorization_code',?,?,?,?,?,?,'org','')",
    )
    .run(slug, "https://example.test/a", "https://example.test/t", clientId, secret ? store("org", secret) : null, origin, now, randomUUID(), tenant);

connection("org", "digitalocean_com", "atlas", "apikey-0", "fake-do-atlas");
connection("org", "digitalocean_com", "bnb", "apikey-0", "fake-do-bnb");
connection("org", "digitalocean_com", "broken", "apikey-0", "fake-do-broken", true);
connection("org", "sendgrid_com", "bnb", "apikey-0", "SG.fake-sendgrid");
connection("user", "github_com", "mine", "oauth2", "fake-user-token");
client("rancher-auth", "executor", "manual", "fake-rancher-secret");
client("slack-mcp", "2534570132.11933055608167", "manual", "fake-slack-secret");
client("merchtable-slack", "172198553680.12706851231924", "manual", "fake-merchtable-secret");
client("dcr-app-circleci-com", "01a0fe4d-fake", "dynamic_client_registration", null);
db.close();
console.log("fixture written");
