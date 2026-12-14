# What moves from Executor v1 to v2

> **Status 2026-12-14.** This was the plan written before the move. What happened since:
> - The copy Job copied all 20 planned values (16 DigitalOcean tokens, SendGrid `bnb`, and the
>   rancher-auth, slack-mcp and merchtable-slack client secrets); all checks passed.
> - Every v2 app is set to "Everyone in the organization".
> - The generated apps for bnb_mcp, circleci_mcp, everhour, github_com, integra, sentry_io and
>   slack_com were replaced (see `README.md`): bnb_mcp and integra by v2's "From an MCP server",
>   Slack, Sentry, Everhour and GitHub by catalog apps, CircleCI by a CircleCI API-token app. So
>   the shared CircleCI and Sentry sign-ins (rows 18-19) became personal accounts.
> - Will has signed in to bnb_mcp, Rancher Kubernetes, Slack, Sentry, Everhour, CircleCI and
>   Integra in v2. Other members still sign in themselves.

v1 holds 41 saved credentials today:
- 17 shared API tokens: 16 DigitalOcean team tokens and 1 SendGrid key.
- 2 shared OAuth sign-ins: CircleCI and Sentry.
- 32 personal OAuth sign-ins of 5 people. 3 of these are Will's test sign-ins.
- The secrets of 4 OAuth apps registered by hand.

The copy Job copies the 17 shared API tokens and 3 of the app secrets (rancher-auth and the 2 Slack
apps) into v2 without anyone seeing them.

Will sets up these himself:
- the 2 shared sign-ins (CircleCI, Sentry);
- a new GitHub OAuth app for v2;
- v2's address in the 2 Slack apps;
- his own sign-ins.

Each other person signs in again to their own services. Not needed in v2:
- Will's 3 test sign-ins;
- the expired Stripe sign-in;
- the 1Password link;
- the old GitHub app secret;
- the app registrations that v1 made by itself.

**What the marks mean**
- **[proven]**: read from v1's data, through its API with GET requests only, export of
  2026-12-11 22:57 UTC, or from the cluster or v1's config.
- **[guess]**: not checked.

Some terms:
- An **OAuth sign-in** is a "log in with X" approval. It gives Executor tokens that only that
  sign-in can make again.
- An **API token** is a fixed key that someone pasted in.
- A **client secret** is the password of an OAuth app that we registered with a service.

## Who uses v1 today

- **Agents, through Reins.** Reins' MCP server `executor` points at
  `https://executor.brandnewops.com/mcp` (v1), so every Reins agent session, including the BNB
  coordinator, calls these tools through v1 **[proven]**. Each call uses the signed-in person's
  own sign-ins plus the shared ones.
- **Other MCP clients** (Claude, Cursor and so on, per person): not known **[guess: some]**.
- **Workers or other servers:** none known **[guess]**.

## The table

Kinds: **token** = API token, **sign-in** = OAuth sign-in, **secret** = OAuth client secret.

Names, owners, kinds and integrations are **[proven]** from v1's data. For people other than Will,
v1 shows only the name and integration. The kind follows from the integration, because each
integration has only one way to sign in **[proven]**. "Used for" is a **[guess]** unless marked.

| # | Integration | Name in v1 | Kind | Whose | Used for today | Action |
|---|---|---|---|---|---|---|
| 1–16 | digitalocean_com | atlas, basestation, bnb, cppr, curbsight, friends, integrity, merchtable, momentWealth, odradek, pds, sisep, standardvision, swift, tasn, zone14 | token | shared (org) | Agents read DigitalOcean (droplets, apps, databases) per client team. All 16 healthy on 2026-12-10 **[proven]**. | **COPY.** Re-entering means creating or finding 16 tokens in 16 DigitalOcean teams. The Job moves the same tokens unseen and checks each one against DigitalOcean after writing. |
| 17 | sendgrid_com | bnb | token | shared | Agents read SendGrid (email activity). Health "degraded" on 2026-12-11 **[proven]**; the reason is not known. | **COPY.** Same reason. The v2 SendGrid app has no check, so test one call after the apply. |
| 18 | circleci_mcp | bnb | sign-in | shared | Agents read CircleCI pipelines. Healthy **[proven]**. | **WILL SETS UP.** Tokens cannot be put into v2. v2 → Apps → CircleCI MCP → Accounts → App accounts → Connect → sign in to CircleCI as the shared user. |
| 19 | sentry_io | workspaceSentryMcp | sign-in | shared | Agents read Sentry issues. Healthy **[proven]**. | **WILL SETS UP.** Same. v2 → Apps → Sentry → App accounts → Connect → sign in to Sentry. |
| 20 | bnb_mcp | bnb | sign-in (Rancher) | Will | Logs, SQL and metrics of our apps. | **WILL SETS UP** (his own). v2 → Apps → BNB MCP → Your accounts → Connect → Rancher sign-in. Needs the rancher-auth secret first (row 39). |
| 21–22 | bnb_mcp | rancherAuthV3Check, rancherAuthV3Recheck | sign-in | Will | Tests made on 2026-12-11 for the rancher-auth change **[proven]**. | **DROP.** Test only. Delete them in v1. |
| 23 | rancher_kubernetes | rancher | sign-in (Rancher) | Will | Agents read and change the cluster. | **WILL SETS UP** (his own), as for row 20. |
| 24 | rancher_kubernetes | rancherAuthV3Check | sign-in | Will | A test from 2026-12-11 **[proven]**. Agents still use it today to read the cluster **[proven: this work did]**. | **DROP** after the move. |
| 25 | everhour | everhour | sign-in | Will | Time tracking. | **WILL SETS UP** (his own). v2 → Everhour → Your accounts → Connect. |
| 26 | github_com | personal | sign-in | Will | GitHub through GitHub's MCP. | **WILL SETS UP**, after the new GitHub app (row 41). |
| 27 | integra | personalIntegra | sign-in | Will | Integra (trucking). | **WILL SETS UP** (his own). |
| 28 | slack_com | merchtable | sign-in | Will | Slack, MerchTable workspace. | **WILL SETS UP**, after the Slack redirect (row 40). |
| 29 | slack_com | personalSlackMcp | sign-in | Will | Slack, BNB workspace. | **WILL SETS UP**, after row 40. |
| 30 | stripe_com | personalStripeMcp | sign-in | Will | StandardVision's Stripe. **Expired since 2026-10-14**; the last check, on 2026-10-16, failed **[proven]**. | **DROP**: unused for 2 months. Sign in again in v2 only if it is needed. |
| 31 | bnb_mcp | tedTash | sign-in | Ted | Logs, SQL and metrics. | Ted signs in again. |
| 32 | everhour, github_com, rancher_kubernetes, sentry_io, slack_com ×2 | personal… (6) | sign-in | Ted | His own tools. | Ted signs in again (GitHub and Slack after rows 40–41). |
| 33 | bnb_mcp, everhour, github_com, rancher_kubernetes, slack_com ×2 | personal…, jacebayless (6) | sign-in | Jace | His own tools. | Jace signs in again. |
| 34 | circleci_com | personalCircleciApi | his own integration | Jace | CircleCI's REST API, through an integration only Jace added **[proven]**. | **DROP** in this form. The move does not copy integrations that a person added for himself. Jace uses the shared CircleCI MCP app, or adds his own app in v2 **[guess: he still needs it]**. |
| 35 | bnb_mcp, everhour, github_com, rancher_kubernetes, slack_com | personal… (5) | sign-in | Ashley | Her own tools. | Ashley signs in again. |
| 36 | bnb_mcp, everhour, github_com, rancher_kubernetes, slack_com | bnbMcp, personal… (5) | sign-in | Nathan | His own tools. | Nathan signs in again. |
| 37 | (all) | 1Password "BNB" service account (vaults BNBHQ, Development Credentials, …) | token | shared | A place to keep values. **No v1 credential uses it**: all 30 connections are stored in v1's own encrypted store **[proven]**. | **DROP.** v2 has no 1Password support, and nothing needs it. |
| 38 | circleci_mcp, everhour, integra, stripe_com | app registrations made by v1 (`dcr-…`) | client ID | shared / Will | v1 registered these with each service by itself. | **DROP.** v2 registers its own at the first sign-in. |
| 39 | bnb_mcp, rancher_kubernetes | client `rancher-auth` (ID `executor`) | secret | shared | Our Rancher sign-in bridge. | **COPY.** Same ID in v2, and rancher-auth already accepts v2's address. The other source is the Terraform value `rancher_auth_executor_client_secret`; the Job saves looking it up. |
| 40 | slack_com | clients `slack-mcp` and `merchtable-slack` | secret | shared | The BNB and MerchTable Slack apps. | **COPY**, plus **WILL SETS UP** one step in Slack: in each Slack app → OAuth & Permissions → Redirect URLs → Add `https://executor-v2.brandnewops.com/api/oauth/callback` → Save. Keep v1's URL there. |
| 41 | github_com | client `github-mcp` (`Ov23liBqk3gdoFNgV9g6`) | secret | shared | The GitHub OAuth app. | **DROP** the old secret. A GitHub OAuth app allows only one callback address, so v2 cannot use v1's app. **WILL SETS UP** a new one: GitHub → brandnewbox org → Settings → Developer settings → OAuth Apps → New. Callback `https://executor-v2.brandnewops.com/api/oauth/callback`. Then register the new ID and secret in v2 → Settings → OAuth clients, and remove the `github-mcp` client there. |
| 42 | sentry_io | client `sentry-mcp-cimd` (its ID is a v1 web address) | client ID | shared | How v1 introduces itself to Sentry. | **DROP.** The ID points at v1; v2 uses its own **[guess: v2 does this by itself at sign-in]**. |

Count check:
- rows 1–17: 17 tokens;
- 18–19: 2 shared sign-ins;
- 20–36: 32 personal entries (Will 11, Ted 7, Jace 7, Ashley 5, Nathan 5), of which 3 are tests;
- 39–41: 4 client secrets.

## The two tokens for the dry run

1. **`EXECUTOR_V2_TOKEN`**: a v2 personal access token, scope "Brand New Box", expires in 2 days.
   - **What it allows:** it acts as Will, an owner in v2. So it could do anything Will can in v2
     until it expires or is revoked. A token cannot be limited further.
   - **Dry run:** the Job uses it only to read v2: who am I, the list of apps, the accounts of the
     DigitalOcean and SendGrid apps, and the list of OAuth clients.
   - **Apply:** it also writes the accounts and the 3 client secrets.
   - It goes only into a Kubernetes Secret, from a file, and is never printed.
2. **`RANCHER_TOKEN`**: a Rancher API key for cluster `brand-new-box`, expires in 1 day.
   - **Why:** it lets `kubectl` on bigbox create and delete the Job's 4 objects in namespace
     `executor` (the Secret, script, network rule and Job) and read the Job's log.
   - **What it allows:** everything Will may do in that cluster, for 1 day. Revoke it after the run.
   - **The Job itself gets no cluster access:** no service account token. Its network is limited to
     DNS and v2's pods.

What the Job can read: all of v1's volume, read-only. That is v1's database and key, so also the
people's sign-in tokens. It decrypts only the 17 tokens and 3 secrets it is told to, and only in
memory. Nothing leaves the cluster except its log, which holds no values.

## What the dry run prints

- the check that v1's tables have the expected shape;
- v1 counts: connections, OAuth clients, and how many have a stored secret;
- whether v1's key opens each of the 20 items: "decrypt ok" or the problem;
- whether v2 answers on its address inside the cluster, and as whom the token signs in;
- for each item, what an apply would do:
  - "create account atlas and link it to the DigitalOcean app";
  - "set the secret of v2 client …";
  - or "SKIP" and why;
- a summary line.

It never prints a value, nor its length, a hash or its first characters. It writes nothing.

## What the apply changes in v2

- **DigitalOcean app:** 16 new shared accounts named after the v1 teams (atlas … zone14), linked
  to the app. Agents then see `tools.digitalocean.api.*` per team. v2 checks each one against
  DigitalOcean (`/v2/account`), and the result is printed.
- **SendGrid app:** 1 shared account `bnb`, linked to the app.
- **OAuth clients:** the secret is set on `rancher-auth` (ID `executor`), `slack-mcp` and
  `merchtable-slack`. Their IDs are already there, with no secret.
- **A rerun** replaces values on the same accounts and makes no duplicates.
- **It only runs** with an explicit list of items, given by name.
- **Nothing in v1 changes.**

## What stays in v1, and when v1 can be turned off

**v1 keeps everything:** all 41 credentials, its users and its policies. It works as before. The
apply does not touch it.

**v1 can be turned off when all of these are true:**
1. Will has done his set-up steps (rows 18–19, 20–29, 40, 41).
2. Ted, Jace, Ashley and Nathan are members of v2 and have signed in again.
3. Reins' `executor` server (and any personal MCP clients) point at
   `https://executor-v2.brandnewops.com/mcp`, and prompts use v2's tool names.
4. v1's logs show no tool calls for about a week **[guess: a week is enough]**.

**Then:**
- scale v1 to 0;
- keep the `executor-data` volume (or a snapshot of it) for a month as a fallback;
- after that, delete it.

**Keep the `rancher-auth` service running.** It is in the same namespace as v1 and v2 uses it
**[proven]**. Only remove v1's address from its list of callbacks.

**Afterwards:**
- remove v1's address from the Slack apps;
- delete the old GitHub app;
- delete the v1 DNS record and ingress.
