# Executor v2

| | |
|---|---|
| Host | `executor.brandnewops.com` |
| Image | `registry.digitalocean.com/brandnewbox/executor-v2:executor-v2-*` (upstream `executor-selfhost`, pinned by digest, `v2/Dockerfile`) |
| Namespace / deployment | `executor-v2` / `executor-v2` |
| Storage | PVC `executor-v2-data` (PGlite), 10Gi |
| Secrets | `BETTER_AUTH_SECRET`, `EXECUTOR_ENCRYPTION_KEY` made by Terraform (`random_password`, `random_id`) |
| Infrastructure | `brandnewbox/brandnewbox-shared-stack` `executor-v2.tf` |
| DNS | `brandnewbox/dns` `A("executor", BNB_LB)` |

CircleCI builds and deploys `executor-v2-*` tags: it re-publishes the pinned image to our registry
and points the deployment at it.

## Upgrading

Upstream ships a beta about every day, and some betas remove upgrade paths. Upgrade on purpose,
never by a moving tag:

1. Read the release notes of every beta between the current one and the new one.
2. Back up the volume (a DigitalOcean snapshot of `executor-v2-data`).
3. Change `EXECUTOR_V2_IMAGE` in `v2/Dockerfile` (version and digest:
   `docker buildx imagetools inspect ghcr.io/usefulsoftwareco/executor-selfhost:<version>`).
4. Tag `executor-v2-<version>-bnb.1`.
