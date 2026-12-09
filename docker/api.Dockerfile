# syntax=docker/dockerfile:1
# Build context is the repo root (see docker-compose.yml).
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && apk add --no-cache openssl libc6-compat
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/config/package.json packages/config/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm --filter @nexadesk/shared build \
 && pnpm --filter @nexadesk/api exec prisma generate \
 && pnpm --filter @nexadesk/api build \
 && pnpm prune --prod

# Migration image keeps the Prisma CLI and TypeScript, which the runtime image prunes away.
FROM deps AS migrate
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm --filter @nexadesk/api exec prisma generate
# Migrations run as the database owner (RLS is defined by them), then the seed fills the
# permission catalogue and the system role templates a new database cannot work without.
CMD ["sh", "-c", "pnpm --filter @nexadesk/api exec prisma migrate deploy && pnpm --filter @nexadesk/api exec ts-node prisma/seed.ts"]

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api ./apps/api
COPY --from=build /app/package.json ./package.json
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health/live || exit 1
CMD ["node", "apps/api/dist/main.js"]
