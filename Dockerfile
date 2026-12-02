FROM node:26-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends python3 build-essential && rm -rf /var/lib/apt/lists/*
# Node 25+ no longer bundles Corepack; install it so the pnpm pin in package.json stays the single source of truth.
RUN npm install -g corepack && corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-workspace.yaml package.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --no-frozen-lockfile

FROM base AS build
COPY --from=deps /app/ /app/
COPY . .
RUN pnpm --filter @quota/web build

FROM debian:bookworm-slim AS agy
ARG TARGETARCH
ARG AGY_VERSION=1.5.21-6662629461196800
ARG AGY_SHA512_AMD64=bc704c0539f15dcf6f9b0661a68a2a5c18d63ef5e87061b677200e0c2f44cb93ab8920fd3db609cd54b061559620734955112fdc64900ddaa7c48ad621dc06ae
ARG AGY_SHA512_ARM64=1a8bba2c2a1397b614be1df2101c5dad3f238a56332831ff464079ddafa1e893f6b5a68fb05a0f316e50ae4b5297acba93c1ddef230bcfe1192d23c14c49623d
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
# Pinned download + checksum instead of install.sh, which always fetches the latest release.
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) dir=linux-x64; file=cli_linux_x64.tar.gz; sha="$AGY_SHA512_AMD64" ;; \
      arm64) dir=linux-arm; file=cli_linux_arm64.tar.gz; sha="$AGY_SHA512_ARM64" ;; \
      *) echo "unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    mkdir -p /tmp/agy /opt/agy/bin; \
    curl -fsSL -o "/tmp/agy/$file" "https://storage.googleapis.com/antigravity-public/antigravity-cli/$AGY_VERSION/$dir/$file"; \
    echo "$sha  /tmp/agy/$file" | sha512sum -c -; \
    tar -xzf "/tmp/agy/$file" -C /tmp/agy antigravity; \
    install -m 0755 /tmp/agy/antigravity /opt/agy/bin/agy

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000 HOSTNAME=0.0.0.0
ENV AGY_CLI_PATH=/opt/agy/bin/agy AGY_HOME_DIR=/app/apps/web/data/agy
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
# agy is a Go binary and verifies TLS against the system CA bundle, which node:26-slim lacks.
COPY --from=agy /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=agy /opt/agy/bin/agy /opt/agy/bin/agy
COPY scripts/agy-login.mjs ./scripts/agy-login.mjs
VOLUME ["/app/apps/web/data"]
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
