# Executor v2 (beta), deployed beside v1 at its own host. Upstream publishes a
# ready self-host image; we pin it by version and digest and re-publish it to our
# registry, so the cluster pulls from one place and every release is a tag here.
# Bump both together; see v2/README.md.
ARG EXECUTOR_V2_IMAGE=ghcr.io/usefulsoftwareco/executor-selfhost:2.0.0-beta.87@sha256:1d87fb0dd4e2078c6dba47a642c573d2f58ed3286f220830239e5d1d472a8194

FROM ${EXECUTOR_V2_IMAGE} AS runtime
LABEL org.opencontainers.image.source="https://github.com/brandnewbox/executor" \
      org.opencontainers.image.description="Brand New Box self-hosted Executor v2 (upstream executor-selfhost, pinned)" \
      org.opencontainers.image.licenses="MIT"
