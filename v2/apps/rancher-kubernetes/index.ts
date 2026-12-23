// Rancher Kubernetes: the clusters you can see in Rancher, over the OpenAPI document in spec.json.
// Sign-in goes through rancher-auth (brandnewbox/executor rancher-auth/), which hands out
// rolling Rancher API tokens. Its client is registered once, in Settings → OAuth clients: ID
// "executor", secret = Terraform's rancher_auth_executor_client_secret (brandnewbox-shared-stack).
import { accountRouter, defineApp, defineProvider, oauth2, router, withApprovals } from "apps";
import { always } from "apps/operations/approval";
import { liveOpenapiRouter } from "apps/openapi";
import spec from "./spec.json" with { type: "json" };

const RANCHER_AUTH = "https://rancher-auth.brandnewops.com";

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
          // Everything that changes a cluster asks first.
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
