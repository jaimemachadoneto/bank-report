# syntax=docker/dockerfile:1

# One deployable process: Fastify serves the API and the built SPA from the same
# origin, so there is one host, one port, no CORS, and the session cookie works
# unchanged on mobile.

FROM node:22-bookworm-slim AS build
WORKDIR /src

# better-sqlite3 is a native module. Prebuilds usually cover linux/amd64, but a
# toolchain here means an arm64 build or a missing prebuild fails loudly at
# build time rather than at pod start.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV PNPM_HOME=/pnpm CI=true
RUN corepack enable

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# A self-contained server tree with production dependencies only: no web
# toolchain, no test runner, no source.
#
# `--legacy` symlinks workspace dependencies, and the non-legacy deploy refuses
# to run unless inject-workspace-packages is set for the whole workspace — which
# would make every day-to-day edit to packages/shared need a reinstall before it
# took effect. So take the symlink and then materialise that one dependency:
# left as a symlink it points at /src, which exists in this stage and not in the
# next, and the image builds clean then dies at startup with ERR_MODULE_NOT_FOUND.
#
# shared's only dependency is zod, which the server also depends on directly, so
# it resolves up the node_modules chain from /prod/server. The import below
# proves that rather than assuming it.
RUN pnpm --filter @bank-report/server deploy --prod --legacy /prod/server \
  && rm -rf /prod/server/node_modules/@bank-report/shared \
  && mkdir -p /prod/server/node_modules/@bank-report/shared \
  && cp -R packages/shared/package.json packages/shared/dist \
        /prod/server/node_modules/@bank-report/shared/ \
  && cd /prod/server \
  && node --input-type=module -e "import { FILE_STATUSES } from '@bank-report/shared'; if (!FILE_STATUSES.includes('consolidated')) process.exit(1);"

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    ACTUAL_DATA_DIR=/data/actual \
    WEB_DIST_DIR=/app/web

COPY --from=build /prod/server ./
COPY --from=build /src/packages/web/dist ./web

# 2000 matches the fsGroup the cluster runs these workloads under, so the
# persistent volume is writable without a chown init container.
RUN install -d -o 2000 -g 2000 /data
USER 2000:2000

EXPOSE 3000
CMD ["node", "dist/index.js"]
