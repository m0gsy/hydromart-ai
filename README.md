# hydromart-ai

The HYDROMART AI Company web app: an internal tool for the HYDROMART team, integrated with
hydromart-digital. The plan is the Plan Eksekusi Web HYDROMART AI Company 2027; this
repository carries its PRs AI-1 onward.

## Stack

Next.js 15.5 (App Router), React 19, TypeScript, Tailwind CSS v4, React Aria Components,
Prisma 7 on Postgres 16. Node 24 (`.nvmrc`).

## Run it locally

```bash
cp .env.example .env
npm install
npm run db:up      # Postgres 16 on 127.0.0.1:5433 (docker compose)
npm run dev        # http://localhost:3000
```

`/health` shows the app and database state for a person; `/api/health` answers 200 or 503
for a probe.

## Rules CI enforces

- `npm run check:rules`: no emoji and no long dash anywhere; under `src/`, no Tailwind
  default colours, gradients, shadows or hex colours outside the tokens; the partner
  wording of Rencana Induk 4.1 ("calon mitra"); and neither of hydromart-digital's two
  shared secret names anywhere in the repository.
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- The image (job `image`): built from `Dockerfile` and started against a throwaway Postgres
  on every run; it must answer `/api/health` with 200, serve its CSS and fonts, and not
  run as root.

## Design

Arah A "Lembar Pagi", designed by the owner in Claude Design. `src/styles/` holds the
exported tokens unchanged; `src/app/globals.css` maps them onto Tailwind and removes
everything else. The design PDFs stay with the owner and are never committed.

## Deploy

Every push to `main` that passes CI publishes `ghcr.io/m0gsy/hydromart-ai:<commit>`; the
run's summary prints its digest. The server never builds and never follows a tag: it runs
the digest pinned in hydromart-digital's `infra/aiweb/` (HD-9), which is where a release is
chosen. This repository holds no server credential, by design. The package is private, so
the server pulls with its own read-only `read:packages` token, kept in hydromart-digital's
server env (HD-9), never here.

The image is `node server.js` from Next's standalone output, as user `node`, on port 3000.
It needs `DATABASE_URL` at run time and nothing at build time. There is no `npm start`:
`next start` is not how a standalone build runs. To try the production build on a laptop:

```bash
docker build -t hydromart-ai .
docker run --rm -p 3000:3000 \
  -e DATABASE_URL='postgresql://ai:ai@host.docker.internal:5433/ai?schema=public' hydromart-ai
```
