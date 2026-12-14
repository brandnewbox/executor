// Rancher Kubernetes: v1's rancher_kubernetes integration as a v2 app.
// spec.json is v1's OpenAPI document (YAML in v1, converted; spec.source.sha256 is the hash of
// that YAML text, which v2/move/move.mjs checks against the v1 export). v2 only: spec.json adds
// deleteResource, deleteCoreResource, createNamespace and deleteNamespace (mutations, so they ask
// for approval like every other change).
// Sign-in goes through rancher-auth (brandnewbox/executor rancher-auth/), which hands out
// rolling Rancher API tokens. Register its client in v2 once (see v2/move/README.md).
import { accountRouter, defineApp, defineProvider, oauth2, router, withApprovals } from "apps";
import { always } from "apps/operations/approval";
import { liveOpenapiRouter } from "apps/openapi";
import spec from "./spec.json" with { type: "json" };

const RANCHER_AUTH = "https://executor.brandnewops.com/rancher-auth";

const rancher = defineProvider({
  name: "Rancher",
  hosts: ["rancher2.brandnewops.com"],
  auth: {
    oauth: oauth2({
      authorizationUrl: `${RANCHER_AUTH}/authorize`,
      tokenUrl: `${RANCHER_AUTH}/token`,
      // rancher-auth's RFC 8414 issuer, so v2 pairs this app with the registered "executor" client.
      issuer: RANCHER_AUTH,
      tokenEndpointAuthMethod: "client_secret_post",
      scopes: ["openid", "profile", "offline_access"],
    }),
  },
});

const options = {
  source: { document: spec as never },
  allowedOrigin: "https://rancher2.brandnewops.com",
  // The document names an oauth2 scheme; at runtime the token is a plain bearer.
  securitySchemes: { rancher: { type: "http", scheme: "bearer" } },
  methods: {
    oauth: [{ scheme: "rancher", field: "access_token", part: "value", prefix: "" }],
  },
  oauth: [],
} as const;

// Each person signs in with their own Rancher account; calls run with their permissions.
export default defineApp({ user: { accounts: { rancher: rancher.many() } } }, async ({ user, cache, fetch, signal }) => ({
  tools: router(
    await accountRouter(
      user?.accounts.rancher ?? [],
      (account) =>
        withApprovals(liveOpenapiRouter({ ...options, cache, fetch, signal, account }), (tool) =>
          // Everything that changes a cluster asks first, as in v1.
          tool.kind === "mutation" ? always() : undefined,
        ),
      { signal },
    ),
    {
      title: "Rancher Kubernetes",
      description: (spec as { info: { description: string } }).info.description,
    },
  ),
}));
