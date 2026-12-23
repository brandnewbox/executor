# Executor

Brand New Box's self-hosted [Executor](https://executor.sh), at `https://executor.brandnewops.com`.

- `v2/`: the Executor deployment (a pinned upstream image) and our apps. Released with `executor-v2-*` tags; see [v2/README.md](v2/README.md).
- `rancher-auth/`: a separate service that Executor's Rancher Kubernetes app signs in through, so connections get long-lived, rolling Rancher API tokens instead of tokens tied to a 16-hour Rancher session. It has its own image and release tags; see [rancher-auth/README.md](rancher-auth/README.md).
