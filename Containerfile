FROM node:26-slim AS build

RUN npm install -g pnpm@12.30.1

WORKDIR /app/

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

ARG GIT_HASH=unknown
ARG GIT_BRANCH=unknown
ARG GIT_DATE=unknown
ARG BUILD_STAMP=unknown

ENV PUBLIC_GIT_HASH=$GIT_HASH \
    PUBLIC_GIT_BRANCH=$GIT_BRANCH \
    PUBLIC_GIT_DATE=$GIT_DATE \
    PUBLIC_BUILD_STAMP=$BUILD_STAMP

COPY . .
RUN pnpm build \
    && mkdir -p /app/sourcemaps \
    && cp -a /app/build /app/sourcemaps/build \
    && find /app/build -name '*.map' -delete

# ─────────────────────────────────────────────────────
FROM ghcr.io/betterleaks/betterleaks:v2.0.3 AS betterleaks

FROM node:26-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

# yt-dlp reads the YouTube videos of the import pipeline. This program contains its own
# Python. YouTube changes often, so an old version stops working: update the version and
# the checksum together.
ADD --chmod=755 --checksum=sha256:57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a \
    https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_linux /usr/local/bin/yt-dlp

RUN npm install -g pnpm@12.30.1

WORKDIR /app/

ENV PATH="/app/node_modules/.bin:${PATH}"
ENV NODE_ENV=production
ENV SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL="postgres://postgres:postgres@postgres:5432/postgres"
ENV SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_SCHEMA="public"
ENV SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN=""
ENV BODY_SIZE_LIMIT=256M
ENV OPTIMIZE_FOR_MEMORY_SIZE=""

ARG GIT_HASH=unknown
ARG GIT_BRANCH=unknown
ARG GIT_DATE=unknown
ARG BUILD_STAMP=unknown

ENV PUBLIC_GIT_HASH=$GIT_HASH \
    PUBLIC_GIT_BRANCH=$GIT_BRANCH \
    PUBLIC_GIT_DATE=$GIT_DATE \
    PUBLIC_BUILD_STAMP=$BUILD_STAMP

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY --from=build /app/build/ ./build/
COPY --from=build /app/sourcemaps/ ./sourcemaps/
COPY src/ ./src/
COPY sqls/ ./sqls/
COPY cache/ ./cache/
COPY entrypoint.sh /entrypoint.sh

RUN --mount=from=betterleaks,source=/usr/bin/betterleaks,target=/usr/local/bin/betterleaks \
    --mount=type=bind,source=.betterleaks-image.toml,target=/tmp/.betterleaks.toml \
    betterleaks fs --no-banner --redact --config /tmp/.betterleaks.toml /app && \
    betterleaks fs --no-banner --redact --config /tmp/.betterleaks.toml /entrypoint.sh

USER node

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -f http://localhost:${PORT:-3000}/-/healthy || exit 1

ENTRYPOINT ["/entrypoint.sh"]
CMD ["serve"]
