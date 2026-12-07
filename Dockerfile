# syntax=docker/dockerfile:1
# The AI web image (Plan Eksekusi AI-2). CI builds it from this file, starts it once against a
# throwaway Postgres, and on main publishes it to GHCR. The server runs only what
# infra/aiweb/ in hydromart-digital pins by digest (HD-9): this repository holds no server
# credential.

# One base for every stage, pinned by digest, so a rebuild of a commit gets the same Node.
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
# The font (Plus Jakarta Sans) is a local file under src/app/fonts (next/font/local), so this
# step needs no network for it; the image serves it itself and no browser calls Google.
RUN npm run build

# AI-4: the one-shot migration job the server runs before each release of the app (HD-9),
# published as :<commit>-migrate. `prisma migrate deploy` needs the Prisma CLI, which the
# runtime image does not have; this image has the CLI alone, from tools/migrate and its own
# lockfile (every package pinned; the version is the app's, scripts/migrate-tool.test.mjs), the
# config and the migrations: about 256 MB of packages, against 850 MB for the build stage. It
# connects as the role that owns the tables, never as the app's (README, "What HD-9 has to
# give the database").
FROM ${NODE_IMAGE} AS migrate
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY tools/migrate/package.json tools/migrate/package-lock.json ./
# Install scripts run here as root, at build time: @prisma/engines fetches the schema engine.
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --no-audit --no-fund
COPY prisma.config.ts ./
COPY prisma ./prisma
USER node
CMD ["npx", "--no-install", "prisma", "migrate", "deploy"]

# AI-18e: the render worker (render/server.mjs), published as :<commit>-render. Placed before `runtime` on purpose: a
# build without a target builds the last stage, and that must stay the app (CI's Build step names its target as well).
# Chromium and ffmpeg come from Alpine at build time (CI keeps no layer cache of this stage, so each build takes the
# repository's fixes); puppeteer-core from render/'s own lockfile, without install scripts. The server runs it read-only
# with /tmp a tmpfs, so HOME is there for Chromium's profile; its scratch is on the video volume (plan section 2.3). tini is
# process 1, so the processes Chromium leaves behind are reaped and Docker's stop signal reaches node.
FROM ${NODE_IMAGE} AS render
ENV NODE_ENV=production NPM_CONFIG_UPDATE_NOTIFIER=false CHROMIUM_PATH=/usr/bin/chromium PORT=3100
RUN apk add --no-cache chromium ffmpeg font-liberation tini
WORKDIR /render
COPY render/package.json render/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY render/contract.mjs render/graph.mjs render/server.mjs ./
# As in `runtime`: the named volume mounted on /data/video starts node-owned from the image.
RUN mkdir -p /data/video && chown node:node /data/video
ENV HOME=/tmp
USER node
EXPOSE 3100
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.mjs"]

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# The standalone output is server.js plus only the node_modules it uses: no npm install, no
# Prisma CLI, no dev dependency. Static assets are not part of it and go beside it: .next/static, and
# public/ (the logo PNGs under public/brand).
# Owned by root, so the server cannot rewrite its own code; only its cache is writable.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
RUN mkdir -p .next/cache && chown node:node .next/cache
# AI-18b: the video files (VIDEO_DATA_DIR). Made here and owned by node, so the named volume the server mounts on it is
# created node-owned from the image the first time it is used (nobody makes it by hand).
RUN mkdir -p /data/video && chown node:node /data/video
USER node
EXPOSE 3000
CMD ["node", "server.js"]
