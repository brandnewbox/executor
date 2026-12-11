// BNB's DigitalOcean app: the catalog app (@executor.sh/digitalocean) with two changes.
// 1. Hide the OpenAPI tools whose responses carry passwords, URIs, keys or tokens.
// 2. Add hand-written database tools whose `output` schema is an allow-list: the host drops
//    every field the schema does not name (passwords, uri, private_connection, users, ...).
import {
  accountRouter,
  decodeJson,
  defineApp,
  defineProvider,
  oauth2,
  object,
  query,
  renameTools,
  router,
  secrets,
  string,
  withApprovals,
} from "apps";
import { always } from "apps/operations/approval";
import { liveOpenapiRouter } from "apps/openapi";
import { icons } from "./icon.js";
import { options } from "./openapi.js";
import { SafeCluster, SafeClusterList } from "./clusters.js";

const Me = object({ account: object({ uuid: string(), email: string() }) });
const API = "https://api.digitalocean.com";

const digitalocean = defineProvider({
  name: "DigitalOcean",
  hosts: ["api.digitalocean.com", "cloud.digitalocean.com"],
  auth: {
    token: secrets({
      label: "Personal access token",
      fields: object({ token: string({ minLength: 1 }) }),
    }),
    oauth: oauth2({
      authorizationUrl: "https://cloud.digitalocean.com/v1/oauth/authorize",
      tokenUrl: "https://cloud.digitalocean.com/v1/oauth/token",
      tokenEndpointAuthMethod: "client_secret_post",
      scopes: ["api:read", "api:write"],
    }),
  },
  async health({ account, fetch, signal }) {
    const token = account.method === "oauth" ? account.fields.access_token : account.fields.token;
    const response = await fetch("https://api.digitalocean.com/v2/account", {
      signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    const me = await decodeJson(response, Me);
    return { accountInfo: { externalId: me.account.uuid, username: me.account.email } };
  },
});

// Generated tool names (group = first tag, leaf = operationId) whose responses hold secrets.
const HIDDEN = new Set([
  "databases.listClusters", "databases.getCluster", "databases.createCluster",
  "databases.listReplicas", "databases.getReplica", "databases.createReplica",
  "databases.listUsers", "databases.getUser", "databases.addUser", "databases.resetAuth",
  "databases.listConnectionPools", "databases.getConnectionPool", "databases.addConnectionPool",
  "databases.getClusterMetricsCredentials",
  "kubernetes.getKubeconfig", "kubernetes.getCredentials",
  "spacesKeys.spacesKeyList", "spacesKeys.spacesKeyGet", "spacesKeys.spacesKeyCreate",
  "apps.list", "apps.get",
]);

type Account = Parameters<Parameters<typeof accountRouter>[1]>[0];
const bearer = (account: any) =>
  `Bearer ${account.method === "oauth" ? account.fields.access_token : account.fields.token}`;

const safeDatabases = (account: Account) =>
  router({
    listClusters: query(
      {
        description: "List database clusters. Connection host/port/user only; no passwords or URIs.",
        input: object({}),
        output: SafeClusterList,
      },
      async ({ fetch, signal }) => {
        const response = await fetch(`${API}/v2/databases`, {
          signal,
          headers: { Authorization: bearer(account) },
        });
        return (await response.json()) as never; // the host trims it to SafeClusterList
      },
    ),
    getCluster: query(
      {
        description: "Get one database cluster. Connection host/port/user only; no passwords or URIs.",
        input: object({ database_cluster_uuid: string() }),
        output: object({ database: SafeCluster }),
      },
      async ({ fetch, signal }, { database_cluster_uuid }) => {
        const response = await fetch(
          `${API}/v2/databases/${encodeURIComponent(database_cluster_uuid)}`,
          { signal, headers: { Authorization: bearer(account) } },
        );
        return (await response.json()) as never;
      },
    ),
  });

// One shared account per DigitalOcean team (v1's organization connections), linked by an
// app manager for everyone.
export default defineApp(
  { app: { accounts: { digitalocean: digitalocean.many() } }, icons },
  async ({ app, cache, fetch, signal }) => {
    const accounts = app?.accounts.digitalocean ?? [];
    return {
      tools: router(
        {
          // Full API minus the HIDDEN tools; mutations still need approval.
          api: await accountRouter(
            accounts,
            (account) =>
              renameTools(
                withApprovals(liveOpenapiRouter({ ...options, cache, fetch, signal, account }), (tool) =>
                  tool.kind === "mutation" ? always() : undefined,
                ),
                (name) => (HIDDEN.has(name) ? undefined : name),
              ),
            { signal },
          ),
          // Allow-listed replacements.
          databases: await accountRouter(accounts, (account) => safeDatabases(account), { signal }),
        },
        {
          title: "DigitalOcean",
          description:
            "Droplets, Kubernetes, databases, Spaces, domains, networking, App Platform and the rest of the DigitalOcean API. Database tools never return passwords or connection URIs.",
          icons,
        },
      ),
    };
  },
);
