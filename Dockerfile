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
