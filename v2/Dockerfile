# Executor v2 (beta), deployed beside v1 at its own host. Upstream publishes a
# ready self-host image; we pin it by version and digest and re-publish it to our
# registry, so the cluster pulls from one place and every release is a tag here.
# Bump both together; see v2/README.md.
ARG EXECUTOR_V2_IMAGE=ghcr.io/usefulsoftwareco/executor-selfhost:2.0.0-beta.99@sha256:654ad75c45a4a60fb264b2c7b448ebb831111dac34106a1cb164f1438fbdabc2

FROM ${EXECUTOR_V2_IMAGE} AS runtime
LABEL org.opencontainers.image.source="https://github.com/brandnewbox/executor" \
      org.opencontainers.image.description="Brand New Box self-hosted Executor v2 (upstream executor-selfhost, pinned)" \
      org.opencontainers.image.licenses="MIT"

# beta.88 turned new-format apps (apps 2, EXECUTOR_APPS_PLATFORM) on by default; beta.87 had them
# off unless set to "true". Keep them off, as before: turning them on creates the app host's tables,
# and turning them off again later deletes every new-format app's database. Remove this line only
# as its own decision.
ENV EXECUTOR_APPS_PLATFORM=false
