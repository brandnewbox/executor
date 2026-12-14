// How each part of the v1 setup becomes v2. move.mjs reads this with the v1 export.

// v1 integrations that become a hand-written app from v2/apps/<dir>. Each lists the account
// requirement and scope the app declares, so the move can tell people what to connect.
export const CURATED = {
  digitalocean_com: {
    dir: "digitalocean",
    name: "DigitalOcean",
    requirement: "digitalocean",
    scope: "app",
    note: "Hides the 21 tools that return passwords, URIs, keys or tokens; databases.listClusters and databases.getCluster return an allow-listed shape.",
  },
  rancher_kubernetes: {
    dir: "rancher-kubernetes",
    name: "Rancher Kubernetes",
    requirement: "rancher",
    scope: "user",
    note: "Signs in through rancher-auth; register its client first (manual step).",
  },
  sendgrid_com: {
    dir: "sendgrid",
    name: "SendGrid",
    requirement: "sendgrid",
    scope: "app",
  },
};

// v1 integrations whose generated app was replaced in v2 after the move (2026-12-14): by v2's
// own "From an MCP server" import, by a catalog app, or by an app a member made. The move skips
// them, so a rerun neither recreates the generated app nor overwrites the replacement (apps are
// matched by name). Value: what serves it in v2 now (the app's slug).
export const REPLACED = {
  bnb_mcp: "bnb-mcp (Add app → From an MCP server)",
  integra: "integra (Add app → From an MCP server)",
  slack_com: "slack (catalog Slack, patched: v2/apps/slack)",
  circleci_mcp: "circleci (a member's app, CircleCI API token)",
  sentry_io: "sentry (catalog)",
  everhour: "everhour (catalog)",
  github_com: "github (catalog)",
};

// Every other v1 remote MCP integration becomes a generated app (move.mjs, mcpApp) that
// proxies the same server, so agents keep the same upstream tools. Today that is stripe_com.

// v1 OAuth clients registered by hand ("manual"). v1 dynamic registrations (origin
// dynamic_client_registration) are not moved: v2 registers its own client at sign-in.
// A client whose clientId is a v1 URL (a client ID metadata document on v1's host) is not
// moved either: v2 publishes its own document when EXECUTOR_OAUTH_CLIENT_METADATA_URL is set,
// or registers dynamically.
export const SKIP_CLIENT = (client) =>
  client.origin?.kind !== "manual" || /^https?:\/\//.test(client.clientId);
