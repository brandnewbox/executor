# Credentials copy Job

Copies the values that can be copied from Executor v1 to v2 (see `../credentials-copy.md`):

- the shared API keys: the DigitalOcean team tokens and the SendGrid key, as v2 app accounts
  labelled with the v1 connection name and linked to the app;
- the OAuth client secrets of `rancher-auth`, `slack-mcp` and `merchtable-slack`.

It runs once, inside the cluster, on v1's node. It mounts v1's volume read-only, decrypts in
memory with v1's key (`/data/secret.key`), and writes through v2's API on its cluster address.
It never prints a value, nor a length, hash or prefix of one.

| File | What |
|---|---|
| `copy-credentials.mjs` | The script (Bun). Dry run unless `MODE=apply`. |
| `job.yaml` | The Job, `MODE: dry-run`. Pinned `oven/bun:1.4.4` by digest. |
| `networkpolicy.yaml` | Egress only to cluster DNS and the v2 pods; no ingress. |
| `kustomization.yaml` | Makes the ConfigMap from the script and applies all three. |
| `test/make-fixture.mjs` | Test only: fake v1 rows for a local try. |

## Run

Needs: `kubectl` for cluster `c-tmnrk`, and a v2 personal access token for the
"Brand New Box" organization (v2 → avatar menu → Account settings → Tokens → Create token).

```sh
# 1. The token, from a file (never on the command line).
kubectl -n executor create secret generic executor-credentials-copy-token --from-file=token=./v2-token
# 2. The ConfigMap, the NetworkPolicy and the Job (dry run).
kubectl apply -k v2/move/credentials-copy
kubectl -n executor wait --for=condition=complete --timeout=300s job/executor-credentials-copy
kubectl -n executor logs job/executor-credentials-copy
# 3. Clean up. Keep the Secret only if an apply comes next.
kubectl -n executor delete job/executor-credentials-copy configmap/executor-credentials-copy networkpolicy/executor-credentials-copy
kubectl -n executor delete secret executor-credentials-copy-token
```

Apply: set `MODE` to `apply` and `ALLOW` to the item names from the dry run (comma-separated,
for example `digitalocean:atlas,client:rancher-auth`) or `all`, delete the old Job, and apply
again. A rerun replaces the credentials of the account with the same label instead of adding
one. After it: delete everything as in step 3 and revoke the v2 token.

## Output

Dry run: the table check, counts, `decrypt ok` or the problem for each item, whether v2 answers
on `http://executor-v2.executor-v2.svc` (with `Host: executor-v2.brandnewops.com`), and the
planned action (create, replace, set secret). Apply adds per item: the v2 account ID, whether it is
linked, and v2's health check, or the HTTP status and error tag. No response body is printed.

## Test locally

```sh
# An empty v1.6.11 data dir (start and stop the v1 image once), then fake rows:
bun test/make-fixture.mjs <copy of the data dir>
docker run --rm --network host --read-only --cap-drop ALL --tmpfs /scratch --tmpfs /tmp \
  -v <data dir>:/v1-data:ro -v <token dir>:/v2-token:ro -v $PWD:/app:ro \
  -e V2_URL=http://localhost:4401 oven/bun:1.4.4 bun /app/copy-credentials.mjs
```
