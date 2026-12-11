# Executor v2 beside v1

Executor v2 (beta) runs next to v1, at its own host, with its own data. v1
(`https://executor.brandnewops.com`, the repo root) stays as it is and in use.

| | v1 | v2 |
|---|---|---|
| Host | `executor.brandnewops.com` | `executor-v2.brandnewops.com` |
| Image | `registry.digitalocean.com/brandnewbox/executor:v*` (built from upstream source + our plugin config) | `registry.digitalocean.com/brandnewbox/executor-v2:executor-v2-*` (upstream `executor-selfhost`, pinned by digest, `v2/Dockerfile`) |
| Namespace / deployment | `executor` / `executor` | `executor-v2` / `executor-v2` |
| Storage | PVC `executor-data` (SQLite) | PVC `executor-v2-data` (PGlite), 10Gi |
| Secrets | generated in the volume | `BETTER_AUTH_SECRET`, `EXECUTOR_ENCRYPTION_KEY` made by Terraform (`random_password`, `random_id`) |
| Infrastructure | `brandnewbox/brandnewbox-shared-stack` `executor.tf` | same repo, `executor-v2.tf` |
| DNS | `brandnewbox/dns` `A("executor", BNB_LB)` | `A("executor-v2", BNB_LB)` |

## First deploy (in this order)

1. **rancher-auth with more than one callback.** Tag `rancher-auth-v3` (this repo). CircleCI
   deploys it. It still takes a single `EXECUTOR_REDIRECT_URI`, so v1 sign-ins keep working.
2. **DNS:** merge the `executor-v2` record in `brandnewbox/dns`.
3. **Terraform:** merge `executor-v2.tf` in `brandnewbox/brandnewbox-shared-stack`. It creates
   the namespace, secrets, volume, deployment (with the upstream image from `var.executor_v2_image`),
   service and ingress, and changes rancher-auth's `EXECUTOR_REDIRECT_URI` to v1's and v2's
   callbacks. Apply it only after step 1: an older rancher-auth reads the two callbacks as one
   address and v1's Rancher and bnb_mcp sign-ins fail.
4. **Admin:** open `https://executor-v2.brandnewops.com` at once and finish **Set up Executor**
   (organization "Brand New Box"). The first person to do it becomes the owner.
5. **Release through CircleCI:** tag `executor-v2-2.0.0-beta.87-bnb.1`. CircleCI re-publishes the
   pinned image to our registry and points the deployment at it (as v1).
6. **Move the setup:** `v2/move/README.md`.

## Upgrading

Upstream ships a beta about every day, and some betas remove upgrade paths. Upgrade on purpose,
never by a moving tag:

1. Read the release notes of every beta between the current one and the new one.
2. Back up the volume (a DigitalOcean snapshot of `executor-v2-data`).
3. Change `EXECUTOR_V2_IMAGE` in `v2/Dockerfile` (version and digest:
   `docker buildx imagetools inspect ghcr.io/usefulsoftwareco/executor-selfhost:<version>`).
4. Tag `executor-v2-<version>-bnb.1`.

The v1 workflow builds `^v.*` tags only; the v2 workflow builds `^executor-v2-.*` tags only.

## Rollback

Point Reins' MCP server back at v1 (`https://executor.brandnewops.com/mcp`). v2 never writes to
v1's data.
