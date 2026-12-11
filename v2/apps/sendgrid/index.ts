// SendGrid: v1's sendgrid_com integration as a v2 app, over the same OpenAPI document
// (apis.guru). One shared API key (v1's organization connection), linked by an app manager.
import { accountRouter, defineApp, defineProvider, object, router, secrets, string, withApprovals } from "apps";
import { always } from "apps/operations/approval";
import { liveOpenapiRouter } from "apps/openapi";

const sendgrid = defineProvider({
  name: "SendGrid",
  hosts: ["api.sendgrid.com"],
  auth: {
    apiKey: secrets({
      label: "API key",
      fields: object({ token: string({ minLength: 1, description: "A SendGrid API key (starts with `SG.`)." }) }),
    }),
  },
});

const options = {
  source: { url: "https://api.apis.guru/v2/specs/sendgrid.com/1.0.0/openapi.json" },
  allowedOrigin: "https://api.sendgrid.com",
  // The document's server is http://; always call the API over HTTPS.
  baseUrl: "https://api.sendgrid.com/v3",
  securitySchemes: { Authorization: { type: "http", scheme: "bearer" } },
  methods: { apiKey: [{ scheme: "Authorization", field: "token", part: "value", prefix: "" }] },
  oauth: [],
} as const;

export default defineApp({ app: { accounts: { sendgrid: sendgrid.many() } } }, async ({ app, cache, fetch, signal }) => ({
  tools: router(
    await accountRouter(
      app?.accounts.sendgrid ?? [],
      (account) =>
        withApprovals(liveOpenapiRouter({ ...options, cache, fetch, signal, account }), (tool) =>
          tool.kind === "mutation" ? always() : undefined,
        ),
      { signal },
    ),
    { title: "SendGrid", description: "Twilio SendGrid Web API v3: mail, templates, stats, suppressions, senders." },
  ),
}));
