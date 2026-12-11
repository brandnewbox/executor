# Copying credential values from v1 to v2

Question: can the move copy credential **values** from v1 to v2, so that fewer people must
connect accounts and enter secrets again?

Research only. No secret was read, moved or printed. Sources:
- v1: upstream `v1.6.11`, which `brandnewbox/executor` builds, with our `executor.config.ts`.
- v2: upstream `executor@2.0.0-beta.87` and the API description of a running beta.87
  (`/openapi.json`).
- The cluster (`c-tmnrk`): only names and counts, read through v1's `rancher_kubernetes`.

Legend: **[proven]** = I read it in the source or saw it in the cluster. **[guess]** = not checked.

## Short answer

| Kind | v1 count | Copy the value? | Works in v2? | Why |
|---|---|---|---|---|
| DigitalOcean team tokens (org, API key) | 16 | **Yes** | **Yes** | Static bearer tokens. v2 takes `secrets` fields through its API (`appConnect` → `submit`). |
| SendGrid API key (org) | 1 | **Yes** | **Yes** | The same. |
| OAuth client secrets, clients registered by hand: rancher-auth, slack-mcp, merchtable-slack, github-mcp | 4 | **Yes** (`PATCH oauth-clients/{id}` `clientSecret`) | rancher-auth: **yes**. Slack ×2: **yes, after** adding v2's redirect URL in each Slack app. GitHub: **no, not with the same app** (see below). | Same client ID in v2. The redirect URL is checked by the provider, not stored with the secret. |
| OAuth client secrets of dynamically registered clients (circleci, stripe, everhour, integra) | 4 | No need | — | v2 registers its own client at sign-in. |
| Sentry's client (its client ID is a v1 URL) | 1 | No | — | The ID is v1's own metadata document; v2 needs its own. |
| OAuth access and refresh tokens, people's own (bnb_mcp, Rancher Kubernetes, GitHub, Slack, Everhour, Integra, Stripe, Sentry) | 32 | **No** | — | v2 has no way to put in an OAuth token (below). |
| OAuth tokens, shared (circleci_mcp `bnb`, sentry_io `workspaceSentryMcp`) | 2 | **No** | — | The same. |
| 1Password service-account token (v1 vault config) | 1 | No | — | v2 has no 1Password provider (#2274). |

So a copy can save the **17 shared API-key accounts** and **4 client secrets**. It cannot save one
OAuth sign-in. Each person still signs in again to every OAuth service.

## 1. How v1 stores values [proven]

- **Where:** the SQLite (libSQL) file `/data/data.db` (`apps/host-selfhost/src/config.ts:195`,
  `EXECUTOR_DATA_DIR=/data` in our Dockerfile). It is on PVC `executor-data` in namespace `executor`
  (5Gi, `ReadWriteOnce`, `do-block-storage`), mounted at `/data`.
- **Tables** (`packages/core/sdk/src/core-schema.ts`):
  - `connection`: one row per connection, keyed by `(tenant, owner, subject, integration, name)`.
    Its `provider` is `encrypted` for all 27 real v1 connections. `item_ids` is JSON from each
    input variable to a value id (for example `{ "token": <id> }`). OAuth connections also have
    `refresh_item_id`, `expires_at`, `oauth_client` + `oauth_client_owner` (the client's slug),
    `oauth_scope` and `oauth_token_url`.
  - `oauth_client`: `client_id` in plain text. The secret is **not inline**:
    `client_secret_item_id` is a value id (null for public clients).
  - `plugin_storage`: the values. Plugin `encrypted`, collection `secrets`, `key` = value id,
    `data` = the encrypted value.
- **Encryption** (`packages/plugins/encrypted-secrets/src/index.ts`):
  - The AES-256-GCM key = `scrypt(master, "executor-encrypted-secrets/v1", 32)`.
  - Each value is stored as `v1.<iv b64>.<tag b64>.<ciphertext b64>` (12-byte IV).
- **Where the key lives:** `EXECUTOR_SECRET_KEY` if set. Otherwise it is the file
  `/data/secret.key`, which v1 made on first start (`config.ts:111-131`). The v1 deployment sets
  only `EXECUTOR_WEB_BASE_URL`, `EXECUTOR_ORG_NAME`, `EXECUTOR_ORG_SLUG` and
  `EXECUTOR_ALLOW_LOCAL_NETWORK`, and no `envFrom`. **So the key is the file `secret.key` on the
  `executor-data` volume, next to the data. There is no Kubernetes Secret for it.**
- **Counts** (from v1's API, GET only): 27 real connections, all `encrypted`. 17 are org API-key
  connections (16 DigitalOcean, 1 SendGrid). 2 are org OAuth (circleci_mcp, sentry_io). The rest
  are people's own OAuth: 32 across 5 people. There are 3 more of Will's test connections, which
  are not moved. v1 has 9 OAuth clients. The API does not say which ones have a stored secret;
  the dry run counts them.

## 2. How v2 stores values, and every way to put one in [proven, beta.87]

- **Storage:**
  - Accounts are rows in v2's `accounts` table with `encryptedCredentials`, made by
    `credentials.encrypt(accountId, fields)` (`packages/sdk/src/implementation/accounts.ts`). The
    key comes from `EXECUTOR_ENCRYPTION_KEY`; ours is in Kubernetes Secret
    `executor-v2/executor-v2-env`, made by Terraform.
  - The database is PGlite inside the container, at `/app/data` on PVC `executor-v2-data`.
  - OAuth grants (tokens) are encrypted the same way, per account.
  - OAuth client secrets are stored by the server and never returned.
- **Ways in:**
  1. **API, secret-type accounts.**
     `POST /api/organizations/{org}/apps/{app}/accounts/app/{requirement}/connections`
     (`appConnect`) returns a connection. Then
     `POST /api/organizations/{org}/connections/{connection}/submit` with
     `{ method, label, fields }` stores the value, and "completing it links the new account to this
     requirement". `appConnect` with `account` replaces an existing account's credentials, so a
     rerun can update instead of duplicate. `userConnect` does the same for people's own accounts,
     but the account always belongs to the caller, also for admins.
  2. **API, OAuth client secret.** `PATCH /api/organizations/{org}/oauth-clients/{client}` with
     `{ clientSecret, revision }` (admins).
  3. **API, OAuth tokens: none.** `validateFields` (`packages/sdk/src/implementation/provider.ts:128`)
     refuses every method that is not `secrets` (`AuthMethodInvalid`). An OAuth account gets tokens
     only through `connections/{c}/oauth/start` and `oauth/complete`, which needs a real code at
     the callback.
  4. **CLI:** the same API (`executor call tools.executor…`). It adds nothing.
  5. **Database import:** not supported. It would mean stopping v2, writing PGlite rows encrypted
     with v2's key for each account ID, and matching an internal schema that changes between
     betas. I reject it.

## 3. Will a copied value keep working?

- **DigitalOcean and SendGrid keys:** yes. They are static bearer tokens. Our v2 apps ask for field
  `token`, under method `token` (DigitalOcean) and `apiKey` (SendGrid). v2 stores a submitted value
  without checking it **[proven locally: a fake token was accepted]**, so the Job calls the account
  health check after each write. DigitalOcean's check reads `/v2/account` (a fake token gave
  `credentials_rejected`); the SendGrid app has no check.
- **rancher-auth client secret:** yes. Same client ID `executor`, and rancher-auth v3 accepts v2's
  callback.
- **Slack client secrets (slack-mcp, merchtable-slack):** the secret works, but Slack checks the
  redirect URL. Add `https://executor-v2.brandnewops.com/api/oauth/callback` to each Slack app's
  Redirect URLs. Slack allows more than one, so v1 keeps working. **[guess]** that the v1 apps list
  only v1's URL now.
- **GitHub client secret (github-mcp, `Ov23…`, a GitHub OAuth App):** an OAuth App has **one**
  callback URL, and GitHub accepts only a redirect_uri on that host and path. v2's host differs, so
  sign-in through this app fails from v2 **[GitHub's documented rule for OAuth Apps; not tried]**. Changing the
  callback breaks v1. **Fix:** make a second GitHub OAuth App for v2 (its own client ID and secret)
  and register that in v2 instead of github-mcp. Its secret is new, so there is nothing to copy.
- **OAuth tokens (even if v2 accepted them):**
  - Dynamically registered clients (circleci, stripe, everhour, integra) and Sentry's client
    belong to v1. A refresh token works only with the client that got it.
  - rancher-auth (bnb_mcp, Rancher Kubernetes) **rotates** refresh credentials and deletes the old
    ones. If v1 and v2 shared one grant, the first refresh in one would break the other.
  - GitHub and Slack user tokens may not expire, but they would have to be people's own accounts,
    and only the person can make those.
  - **Result: no.** Each person signs in again.

## 4. Design: a one-off copy Job inside the cluster

Goal: copy the 17 shared API-key values and 3 client secrets (rancher-auth, slack-mcp,
merchtable-slack) from v1 to v2. No value leaves the cluster, and no value is written to a log.

**Where it runs**
- A Kubernetes `Job` in namespace `executor`, so it can mount `executor-data`. It is
  `ReadWriteOnce`, so the Job must run on v1's node: pod affinity to `app=executor`, with
  `topologyKey: kubernetes.io/hostname`. The mount is `readOnly: true`.
- `ttlSecondsAfterFinished`, `backoffLimit: 0`, non-root, read-only root filesystem, and an
  `emptyDir` with `medium: Memory` for scratch.
- A NetworkPolicy allows egress only to DNS and to Service `executor-v2/executor-v2` (port 80).

**Image and code**
- A pinned `oven/bun` image (it has `bun:sqlite` and `node:crypto`).
- The script comes from a ConfigMap, built from `v2/move/copy-credentials.mjs` (to write, to be
  reviewed in git). It installs no packages at run time.

**v2 access**
- Will makes a v2 personal access token (Account settings → Tokens), scoped to the "Brand New Box"
  organization, with a short expiry.
- He puts it in a one-off Secret `executor/move-v2-token` himself (`kubectl create secret`). After
  the run, he revokes the token and deletes the Secret.
- The Job calls `http://executor-v2.executor-v2.svc` with `Host: executor-v2.brandnewops.com`
  and `X-Forwarded-Proto: https`. **[guess]** that v2 accepts this; the dry run checks it with
  `GET /api/context`.

**What it does**
1. Copy `data.db` (and `-wal` if present) into the memory `emptyDir`. Open the copy read-only, so
   the Job never locks v1's live file.
2. Read `/data/secret.key`. Derive the key with scrypt, as v1 does.
3. Select the targets:
   - org `connection` rows with `provider = 'encrypted'` and an API-key template, for integrations
     `digitalocean_com` and `sendgrid_com`;
   - `oauth_client` rows with origin `manual`, a `client_secret_item_id`, and a slug in an allow
     list (`rancher-auth`, `slack-mcp`, `merchtable-slack`).
4. For each target, decrypt the value in memory (the GCM check proves the key and data are right).
5. Map each target to v2:
   - DigitalOcean: app `DigitalOcean`, requirement `digitalocean`, method `token`, field `token`.
   - SendGrid: app `SendGrid`, requirement `sendgrid`, method `apiKey`, field `token`.
   - Client: match v2's `oauthClients.list` by issuer + client ID.
   - The label is the v1 connection name.

**Modes**
- **Dry run (default):**
  - Print each target's kind, v1 name and v2 target.
  - Print "decrypt ok" or "decrypt failed", "exists in v2" or "would create" or "would replace",
    and the counts.
  - It never prints a value, a length, a hash or a prefix.
- **Apply:** only with `MODE=apply` and an explicit allow list.
  - Accounts: `appConnect` (with `account` when an account with that label exists), then `submit`.
    The result is the health-check status only.
  - Client secrets: `PATCH oauth-clients/{id}` with the current `revision`.
  - The output is names, HTTP status and the v2 health status.
  - Response bodies are never logged: v2 may echo fields on validation errors.

**After the run:** delete the Job, the ConfigMap and the Secret, and revoke the token. Check in the
v2 dashboard that 16 + 1 shared accounts are linked and healthy, and that the 3 clients show
"has secret".

**What stays manual even with the Job**
- Every OAuth sign-in (34).
- A new GitHub OAuth App for v2.
- Adding v2's redirect URL to the two Slack apps.
- Inviting members.

## Risks

- The Job reads v1's master key. Anyone who can read its logs or exec into it while it runs could
  get values. Keep it short, with no shell in the logs, and run it once.
- v1's DB may change while it is copied. That is acceptable for a one-off read. A torn copy shows
  as a decrypt or read failure in the dry run.
- Table names in `data.db` may carry a Fuma prefix. The dry run lists the tables from
  `sqlite_master` and stops when they do not match.
