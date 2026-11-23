# syntax=docker/dockerfile:1
# The AI web image (Plan Eksekusi AI-2). CI builds it from this file, starts it once against a
# throwaway Postgres, and on main publishes it to GHCR. The server runs only what
# infra/aiweb/ in hydromart-digital pins by digest (HD-9): this repository holds no server
# credential.

# One base for both stages, pinned by digest, so a rebuild of a commit gets the same Node.
ARG NODE_IMAGE=node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# Dev dependencies included: `postinstall` runs `prisma generate`, and the Prisma CLI is a
# dev dependency. That is also why the schema and its config are here before the install.
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --no-audit --no-fund
COPY . .
# next/font/google downloads Source Serif 4 and Source Sans 3 here, at build time, so this
# step needs the network; the image then serves them itself and no browser calls Google.
RUN npm run build

# AI-4: the one-shot migration job the server runs before each release of the app (HD-9),
# published as :<commit>-migrate. `prisma migrate deploy` needs the Prisma CLI, which the
# runtime image does not have; this image has the CLI alone, at the version package.json pins
# (about 256 MB, against 850 MB for the build stage's whole tree), the config and the
# migrations. It connects as the app's own role, which owns the tables: row level security is
# FORCEd on them for that role.
FROM ${NODE_IMAGE} AS migrate
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
RUN node -e "const p = require('./package.json'); require('fs').writeFileSync('package.json', JSON.stringify({ name: 'hydromart-ai-migrate', private: true, dependencies: { prisma: p.devDependencies.prisma } }))"
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm install --no-audit --no-fund
USER node
CMD ["npx", "--no-install", "prisma", "migrate", "deploy"]

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# The standalone output is server.js plus only the node_modules it uses: no npm install, no
# Prisma CLI, no dev dependency. Static assets are not part of it and go beside it; a
# public/ folder, once there is one, has to be copied here the same way.
# Owned by root, so the server cannot rewrite its own code; only its cache is writable.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
CMD ["node", "server.js"]
