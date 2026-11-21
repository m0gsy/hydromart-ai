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

## Design

Arah A "Lembar Pagi", designed by the owner in Claude Design. `src/styles/` holds the
exported tokens unchanged; `src/app/globals.css` maps them onto Tailwind and removes
everything else. The design PDFs stay with the owner and are never committed.

## Deploy

None yet. Images and the server compose come with AI-2 and HD-9; this repository holds no
server credential, by design.
