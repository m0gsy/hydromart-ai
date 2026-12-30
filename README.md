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
for a probe. On a laptop `/health` says isolation per legal entity does not hold: the compose
database's user is a superuser, which row level security never applies to. Anywhere without
`ALLOW_RLS_BYPASS=1` (which `.env.example` sets for a laptop, and a server never does) that is
a 503 (see Data below).

## Sign-in (AI-3c)

There is no password here. A person signs in to hydromart-digital and is handed over:

1. `/masuk` makes a PKCE S256 pair and a state, keeps the verifier and state in an HttpOnly
   cookie, and sends the browser to hydromart-digital's `/ai/masuk` with the challenge, the
   state and the address the code must come back to.
2. There, under the person's own session, auth-service issues a 60-second one-time code, only
   for staff, and only for the address in its `AI_WEB_RETURN_URL`.
3. `/masuk/callback` checks the state against the cookie, then this server trades the code and
   verifier at `POST /auth/api/v1/auth/handoff/token` (hydromart-digital's
   `contracts/ai-v1/auth.openapi.json`). Direksi, HQ, Finance and SUPER_ADMIN pass an
   authenticator step on `/masuk/kode`; the 12-hour ticket that earns is kept in this browser
   only.
4. The token (ES256, 15 minutes) is the session cookie. Every page checks it against the keys
   at `/auth/api/v1/auth/jwks` (re-read every 30 seconds; an empty set, or none readable for a
   minute, is the kill switch). When it runs out the browser goes round the hand-over again,
   with no click while the hydromart-digital session lasts.

`/api/keluar` signs out of this app only, the ticket included.

| Variable | What it is |
| --- | --- |
| `AI_WEB_URL` | This app's origin. hydromart-digital's `AI_WEB_RETURN_URL` must be exactly this plus `/masuk/callback`. |
| `HYDROMART_WEB_URL` | hydromart-digital's web origin (where `/ai/masuk` is). |
| `HYDROMART_API_URL` | hydromart-digital's public API origin. |
| `HYDROMART_MACHINE_ID`, `HYDROMART_MACHINE_SECRET` | The AI web's own read-only machine account at hydromart-digital (scope aiReadAgent), on the aiweb service only. Used by the morning scans of the agents (Keuangan; Stok Depot, Kepatuhan, SDM dan Operasional) and by number 2's depot list; blank turns them off (the scans are skipped, and /tim-ai says why). The pipeline rotates the secret. |

Each is an origin only, over https (http only for localhost). Over https every cookie is
`Secure` with the `__Host-` prefix. Behind a proxy, pass the `Host` header through: the
authenticator form is a server action, which Next refuses when `Origin` and `Host` differ.

The one-time code reaches `/masuk/callback` in its query, so a proxy's access log can hold it.
It is worthless without the verifier, which never leaves this server and the browser's HttpOnly
cookie, and it runs out in 60 seconds; still, HD-9's site file should keep query strings out of
that log. Every page also answers `X-Frame-Options: DENY` and `frame-ancestors 'none'`.

## Data (AI-4)

`prisma/schema.prisma` and its migrations hold:

- `answer_trail`: one row per answer, naming the legal entities it touched, the metric keys it
  was rendered from, how it ended and what it cost. Never the question or the answer text:
  `src/lib/answer-trail.ts` takes only the shapes of ids, role and metric keys (no run of seven
  digits), model ids and numbers, and HD-6 will close metric keys to the metric dictionary.
- Row level security on `answer_trail`, FORCEd for the owning role: a transaction sees and
  writes only rows whose legal entities all sit in `app.legal_entity_ids`, which
  `withLegalEntities` (`src/lib/legal-entity-scope.ts`) sets for that transaction alone.
  Unset, nothing is visible.
- `spend_caps`, `llm_spend` and `kill_switches` (`src/lib/llm-guard.ts`): every LLM call
  reserves its estimate against the month's cap (WIB) first, under a lock, so parallel calls
  cannot overrun it; no cap row means no spend at all, and an engaged `all` or purpose switch
  refuses the call. Every flip of a switch is kept in `kill_switch_events`. The cap is seeded at
  Rp2,5 juta a month with the alarm at 80% (owner, 7 Dec 2026, migration `20261220100000_llm_global_cap`); no
  screen edits it, so a new value comes by migration. A reservation whose call died
  keeps its estimate counted until `releaseStaleLlmSpend` expires it; a periodic sweep (with
  AI-5's scheduling) runs it. A late settle of an expired reservation still counts, so the
  month can pass its cap by what the sweep freed: the one overrun allowed, since that money
  is already spent. Anything in llm-guard that throws means "do not call".

`npm run test:db` runs the database tests on a fresh database of their own, set up like the
server's: an owning role migrates, and the tests connect as an app role that holds row
privileges only. Set `TEST_ADMIN_DATABASE_URL` to a superuser connection
first, for example `postgresql://ai:ai@localhost:5433/ai` after `npm run db:up`.

## Minta akses (AI-7d)

A denied state's "Minta akses" opens `/minta-akses?untuk=`, one of hydromart-digital's nine data
groups (scope, money, stock, loyalty, franchise, hr, customers, delivery, gallons) or 1 to 20
legal entity ids; anything else is "permintaan tidak dikenali". The form's server action writes
the request to `access_requests` (who, their role, what; no free text is asked for or kept) and, in the same transaction, an `hd_events` row `ai-access-request:<id>` of kind
`ai.access_requested` with only `{ requesterAccountId (a v4 uuid), group | legalEntityIds }`; the signed ingress refuses that
kind from hydromart-digital. The forwarder
hands it to n8n's `ai-access-request` workflow like any event, and that calls hydromart-digital's
`POST /crm/api/v1/notifications/external/ai-access-requested` (machine scope
`aiAccessRequestNotify`), which writes the text and tells the people who can grant access. Per
person: at most 3 requests in a rolling hour, and the same request once in 24 hours. The workflow
must not be pinned in production before hydromart-digital has that route and the n8n machine
account holds the scope.

## Formulir publik (AI-14)

`/daftar-mitra` is the public form for a calon mitra (no sign-in; `robots: noindex`) and
`POST /api/public/leads` its one intake. A lead lands in the CRM as source Formulir Waralaba, in the
shared queue "Antrean" (`FORM_QUEUE_ACCOUNT`, not a hydromart account) until a Sales person
takes it with **Ambil** at `/calon-mitra?antrean=1`. A repeat of the same phone answers the same 200,
writes at most one history row a day and never edits the record. Abuse: honeypot, a signed form token
(3 s to 2 h), 8 KB body, per-IP limits (in memory, one process), a cap of 200 leads a day with an alarm.

- Closed until configured: `LEAD_FORM_LEGAL_ENTITY_ID` (uuid of the franchisor entity) and
  `LEAD_FORM_SECRET` (32 to 200 printable characters). Also `LEAD_FORM_WA_NUMBER`, `LEAD_FORM_ORIGINS`.
- The public site's Konsultasi page (AI-15) asks `GET /api/public/lead-token` for the same signed token (the site holds no
  secret; `no-store`, 503 `CLOSED` while the form is closed, CORS only for `LEAD_FORM_ORIGINS`, 60 an hour per address),
  then posts to the leads route. List the site origin in `LEAD_FORM_ORIGINS`; the site service sets `SITE_AI_ORIGIN` to
  this web's origin (blank = same origin, the staging preview). The site's own `POST /situs/_hit` only counts views,
  WhatsApp clicks and sent forms per page per day (statistics at `/kelola-situs/statistik`).
- Consent wording and version: `src/lib/leads/consent-text.ts` (hash-pinned by its test).
- SLA: first call within 2 working hours (reminder) and 4 (escalation), Monday to Saturday 08.00-17.00 WIB;
  n8n `ai-lead-sla` calls `/api/internal/n8n/ai-lead-sla` every 30 minutes, which raises `ai.lead_overdue`
  once per level. Staff are told by hydromart's `notifications/external/ai-lead-notice`.
- AI suggestions on calon mitra (AI-AK8a): n8n `ai-crm-suggest` calls `/api/internal/n8n/ai-crm-suggest` at 07.00 WIB; two rules
  (`src/lib/crm/suggestions.ts`) write `ProspectSuggestion` rows that a person accepts (Terima makes a follow-up) or ignores (a note).
- Morning briefing (AI-AK9b): n8n `ai-briefing` calls `/api/internal/n8n/ai-briefing` at 06.30 WIB. The Kepala Tim first does its own work
  (`src/lib/agents/proposals.ts`: a cap raised for a month goes back; a `PLAFON_AGEN` proposal into the inbox when an agent's 7-day pace
  passes its cap; a playbook draft that also switches a paused agent on, never past a boss's lock), then `composeBriefing`
  (`src/lib/agents/briefing.ts`) stores the day in `team_briefings`; `/briefing` reads it and is stale after 24 h or on a new day
  (aiTeamManage may compose it again). "Tanya Kepala Tim" stays closed until `LLM_ROUTES` names `assistant:kepala-tim` and the assistant has a cap row.
- The seven agents that work without a model: n8n `ai-agent-scan` calls `/api/internal/n8n/ai-agent-scan` at 06.40 WIB (`src/lib/agents/ops/scan.ts`).
  Stok Depot, Kepatuhan and SDM dan Operasional read hydromart (S-01, Q-01..Q-03, V-02, V-03, H-02) and write `ops_flags` (rule, depot,
  period, severity); Penerima Lead, Tindak Lanjut, Penjadwal and Layanan Pelanggan work all day and leave yesterday's count in the work log.
  Each has its own switch on `/tim-ai` that really stops it (`src/lib/agents/stopped.ts`): Meta leads wait, sequences and booking reminders wait, a
  number 2 chat goes straight to CS. The model-wide switch `all` does not stop those four. `src/lib/agents/feature.ts` says why an agent cannot run here.
- Nothing under `src/lib/leads` or `src/app/daftar-mitra` may reach an LLM (isolation test).

## Klaim dan konten (AI-30)

`/klaim` is the registry of what the brand may say (a sentence, its source, its validity days) and
`/konten` the content calendar of the next four weeks. Brand data, so no legal-entity isolation:
read needs `aiTeamRead`; Marketing or `aiTeamManage` writes; approving and withdrawing need
`aiTeamManage`. Nothing here publishes: "Tandai sudah tayang" only records a post a person made by
hand on the channel, and no social API or key exists.

- A claim is approved by a second person, then locked (text, source, start day); a correction is a new
  claim. Money figures come from the prospectus or from a claim that starts "Asumsi HQ: ".
- A post cites approved claims valid on its day, and every number in it must stand in a cited claim
  (`src/lib/content/rules.ts`): checked on submit, again on approve, and by the database trigger
  `content_cites_approved`. Banned: promises, testimonials, the wrong audience wording. No image
  field: the visual brief always ends with "tanpa orang, depot, atau testimoni buatan AI".
- The Konten agent (`src/lib/content/plan.ts`) drafts on n8n `ai-content-plan`, Monday 07.15 WIB
  (`POST /api/internal/n8n/ai-content-plan`). Without a key it fills fixed templates with the
  claim sentences verbatim; with a key (`LLM_ROUTES` purpose `agent:konten`) the model only words the
  text around `<<A>>` markers and never writes a digit, any slip falls back to the template. The
  run then approves by itself every agent draft (today or later, never edited by a person, no video or
  Google Business post) that passes the checks: `APPROVED` with `decided_at` and no `decided_by`. A
  draft that fails one waits: a person reads and presses Ajukan, a second person approves in `/inbox`.
  Posting stays a person's act.
- The Iklan agent (`src/lib/ads/agent.ts`, only with `ADS_ENABLED`) writes on n8n `ai-ads-weekly`, Monday 07.45 WIB
  (`POST /api/internal/n8n/ai-ads-weekly`): for every planned or running campaign that already has a variant, up to 3
  new ones modelled on the newest (destination, call to action, claims, end day). One that passes every check is
  submitted by the agent (`PENDING`, no `submitted_by`) and the team gets one notice; one that fails stays a draft.
  Approving, placing in Meta and paying stay with a person.
- The only env read besides the usual ones is `LEAD_FORM_LEGAL_ENTITY_ID` (through
  `src/lib/leads/config.ts`): the call to action names `/daftar-mitra` only while the form is open,
  and the LLM answer trail is written under that entity.
- Nothing under `src/lib/claims`, `src/lib/content`, `src/app/klaim` or `src/app/konten` may import
  `src/lib/crm`, and the only LLM door is `askLlm` (isolation test).

## Pantauan pesaing (AI-30)

`/pesaing` is the competitor register and the weekly summary of the Riset Pasar agent. Brand data, so no
legal-entity isolation: read needs `aiTeamRead`; Marketing or `aiTeamManage` writes; deleting a sighting
needs `aiTeamManage`. Public data only: staff type what they saw in a public place or on a public page
(name, kind, kecamatan code, price, the https link of the page), and the open-data counts of depot-water
businesses come from the market datasets already held. No scraper, no Google Places, no site of anyone
else is read; a phone number, email or link in a note is refused (app and CHECK).

- The agent (`src/lib/competitors/summary.ts`) runs on n8n `ai-competitor-weekly`, Monday 07.30 WIB
  (`POST /api/internal/n8n/ai-competitor-weekly`): kecamatan with the largest rise and fall between the
  two newest datasets, new competitors and sightings of last week, prices of the last 30 days per
  product (a group of fewer than 3 sightings is withheld), the gap to the refill price in the
  assumptions, then deletes sightings older than 24 months. One row per Monday in `competitor_weekly`.
- With a key (`LLM_ROUTES` purpose `agent:riset-pasar`) the model adds at most three sentences, figures
  as number slots only and never a competitor's name; any slip leaves the template alone.
- `/wilayah` is the opportunity map (Celah B2C, Omzet celah, depot "luar area"); AI-30 only labels and
  links it. No hydromart path is called.

## Events and n8n (AI-5)

hydromart-digital's events come here first and reach n8n only through this app (Plan Eksekusi
section 4: n8n has no public route).

1. **Ingress** `POST /api/ingress/hd`, registered at hydromart-digital's /hq/webhooks for
   `franchise.application_submitted` only. Each delivery is checked as its contract
   (`contracts/ai-v1/events.openapi.json` there) asks: the raw body, the timestamp within 300
   seconds, `sha256=` HMAC over `<timestamp>.<body>`, compared in constant time. It answers 401
   for a bad signature, 503 while no secret is set or the database did not take it (the producer
   retries), and 204 for anything verified, a repeat included.
2. **Record** in `hd_events` before the answer, keyed by `eventId` and kept for good (the app may
   add and update rows, never delete them). Only the fields a workflow reads are stored; an event
   no workflow takes is kept with no data, for dedupe.
3. **Hand-over** to n8n's webhook `/webhook/hd-<event with dashes>`, right after the answer and
   then by the sweep (`src/instrumentation.ts`, every 30 seconds). It counts as done only when the
   workflow finished (the webhook answers when its last node ran). Failures are retried after 30 s,
   1, 2, 5 and 10 minutes, then every 15, never giving up; at the third failure on-call is told
   once, and told again when it goes through. A workflow must therefore be safe to run twice for
   one event.
4. **Alarms**: n8n's alarm workflow reports any failed workflow to `POST /api/internal/n8n/failure`
   (the shared token; the public site refuses `/api/internal/*`), and this app posts it to
   `ALERT_WEBHOOK_URL`, the channel hydromart-digital's alerts use. One alarm per workflow per 10
   minutes; the rest are counted into the next.

`n8n/` is the n8n the server runs, built by CI as `:<commit>-n8n`:

- `n8n/Dockerfile`: n8n 2.50.16 pinned by digest, with its configuration locked in the image. Only
  the nodes in `NODES_INCLUDE` are loaded (no Code, command, SSH or file node); no public API,
  community packages, telemetry or AI features; requests from a workflow may not reach private
  addresses but the AI web's; a successful run is not kept (the hard delete runs every minute), a
  failed one is kept about 72 hours (gone within ~74) to be read in the editor (it holds the webhook's headers, the shared
  token included, and the machine token a node received).
- `n8n/workflows/*.json` with a plain-language summary beside each (`*.md`: pemicu, penerima,
  kanal, template, jadwal, cek consent). `npm run check:n8n` holds them to `scripts/n8n-rules.mjs`:
  allowlisted nodes, only hydromart-digital's API and the AI web as destinations, credentials
  from `n8n/credentials.json` held to their own host, the alarm workflow on every failure,
  successful runs not kept and failed ones kept, no secret written out, no percent-encoded URL.
  A workflow that calls hydromart-digital's staff notification route must list all three
  channels as bullets under "Kanal" (`- Lonceng + push`, `- Email`, `- WhatsApp`):
  every staff notification from n8n goes out by bell + push, email and WhatsApp (owner rule,
  24 Nov 2026; WhatsApp once Meta's number and templates are ready), all sent by
  hydromart-digital from that one call. A Schedule Trigger fires at most once a day, at a
  written-out hour on the workflow's WIB clock (AI-9's morning summary, 07.00 WIB: n8n sends
  only the day; hydromart-digital counts each person's waiting approvals and sends them).
- `n8n/bin/setup.mjs`: a one-shot run of the image while n8n is stopped. It stores the
  credentials from its environment (`N8N_SETUP_AIWEB_TOKEN`, `N8N_SETUP_MACHINE_ACCOUNT_ID`,
  `N8N_SETUP_MACHINE_SECRET`; n8n encrypts them), unpublishes everything, imports the workflows
  and publishes them, then checks that exactly those are published.
- `n8n/bin/drift.mjs`: run nightly inside the running n8n; exit 1 when what is published, or the
  credentials n8n holds, differ from the image's copy of git.

CI runs the whole path in job `image`: a signed event into the app, n8n and its workflows, and a
stand-in for hydromart-digital (`scripts/n8n-e2e/`), the failure alarm and the drift check
included.

| Variable | What it is |
| --- | --- |
| `HD_EVENT_SECRET` | The signing secret /hq/webhooks showed once when the endpoint was registered. `HD_EVENT_SECRET_NEXT` holds the next one during a rotation. |
| `N8N_URL` | n8n's origin on the private network, `http://n8n:5678` on the server. |
| `N8N_TOKEN` | The token between this app and n8n, both ways (n8n's setup stores it as its credential). |
| `ALERT_WEBHOOK_URL` | Where alarms go; blank sends them to the log only. |

## LLM (AI-8)

No vendor is chosen yet (Plan Eksekusi #6). The owner decided on 24 Nov 2026 "bisa pake semua AI,
bisa switching, pakai semacam harness": `src/lib/llm/` calls Anthropic, OpenAI or Gemini, each
purpose routed by configuration, with a harness to compare them. Nothing in the app calls it yet,
and with nothing set every call is refused.

- **One way to call** (`askLlm`, `call.ts`), in this order: the purpose's route, the
  personal-data allowlist, decision 8's numbers, the personal-data filter, a reservation against
  the month's cap (`llm-guard.ts`: the `all` and the purpose's kill switch, then the cap), the
  call, then the money settled and the answer trail written. A guard that throws stops it before
  the call. The reservation is the most the call could cost (every prompt byte counted as a token,
  every allowed output token used) at the price in `prices.ts` and `LLM_USD_IDR`. A request's
  `maxOutputTokens` is for the answer: `call.ts` adds room to think on top, because Claude counts
  its thinking inside the output limit. A vendor that
  answered with an error billed nothing, so the reservation is released; a call that brought no
  readable answer back (a timeout, a connection that broke after it was made) may have been
  billed, so the whole reservation is settled as its cost. A vendor never reached (no name, no
  connection, no handshake: ENOTFOUND, ECONNREFUSED, a failed connect) billed nothing either, and
  its reservation is released. So is one turned away with any 4xx (a 429 included) or a 503 or
  529 (overloaded); a 408 or another 5xx may have worked on the request, and is settled in full.
  Once the vendor has been called, a failure of our own settling or trail is logged and the
  answer still returned; the reservation then stays until the stale sweep, counted in full. A call waits 120 seconds by default; `LLM_TIMEOUTS` sets it per
  purpose (`ask=60,agent:konten=300`, in seconds, `*` for the rest), and a request may set its
  own. `askLlm` is the only way to a vendor: `providers.ts` is imported by `call.ts` alone
  (`provider-isolation.test.ts` fails otherwise), and the harness asks through it too. An answer the vendor declined or cut off, or one that breaks
  decision 8, is paid for and not shown.
- **Vendors** (`providers.ts`): plain fetch, one request per call and no retry. Anthropic through
  the Messages API (version `2026-10-21`) only, never Managed Agents or message threads, and never
  Claude Fable or Mythos, which need 30-day retention (`config.ts` refuses them by name). OpenAI's
  Chat Completions with `store: false` and `service_tier: "default"` (instructions in the `system`
  role; the `developer` role is a TODO in `providers.ts`). Gemini's `generateContent`, the key in a header. Paid
  accounts only, never a free tier (Gemini's lets Google use the prompts): the code cannot see an
  account's tier, so a key must come from a paid account, and each vendor still needs its DPA,
  transfer register entry and DPIA before real use. A temperature is sent only to a model that
  takes one (`prices.ts`). What a vendor reports about how it ran a call (service tier, inference
  geography, speed) is logged as words when it is not the plain default, never with a prompt.
- **Switching** (`LLM_ROUTES`, `config.ts`): `purpose=vendor:model`, comma separated, `*` for
  every purpose not named. A list with any entry it cannot read refuses every call rather than
  send one elsewhere, and a model needs a row in `prices.ts` to be routed to (a row is a price, not
  a choice). `RouteSource` is where a setting in the database plugs in, to switch without a deploy.
  `agent:sales-weekly` (AI-26, the sentence under the weekly Sales report) needs its own entry,
  e.g. `agent:sales-weekly=anthropic:claude-haiku-5-5`, or a `*` entry; with neither, the report
  goes out with its fixed template text. It reads aggregate numbers only, never a calon mitra's text.
- **Personal data** (`privacy.ts`): every outgoing text is folded (NFKC, invisible marks removed,
  dashes and the minus sign made hyphens, every Unicode decimal digit made 0 to 9), then phone
  numbers in their Indonesian forms (any of space, hyphen, dot, slash, underscore or comma between
  the groups, brackets round a group), email addresses (quoted, IP literal, any case), 16-digit
  numbers (NIK, KK, card), a dotted NPWP, cards of 13 to 19 digits, credentials (JWTs, keys, ids) and any other run of seven digits become
  typed placeholders such as `[TELEPON_1]`. The answer gets the originals back from that call's
  memory; the mapping is never logged or stored. A name, an address or a story about someone
  cannot be recognised: a request that may hold one sets `personalData`, and only a vendor in
  `LLM_PERSONAL_DATA_VENDORS` takes it. No prompt, answer or key is ever logged. Not caught, and
  said in the file header: numbers spelled in words, `[at]` emails, a PIN or account number with no
  word near it and under nine digits, a number that reads as an amount (812.345.678) or as a date
  and time. Caught by the word before them: PINs, OTPs, passwords, CVVs and account numbers
  ("PIN: 4821", "rek BCA 123-456-7890"), and any nine digits or more in groups joined by one
  space, dot or hyphen. A tab or a line break inside a number counts as a space, and a placeholder
  written in the text itself is made a lookalike, so it can never be taken for this call's. Every pattern runs in
  linear time on 64 KiB of hostile text (`regex-performance.test.ts`).
- **Angka lewat penanda** (`numbers.ts`, Plan decision 8): the caller passes each number as a
  named slot. The model sees the placeholder, the label and the value, and writes
  `{{omzet_bulan_ini}}`, never a number; an answer with any number character outside a
  placeholder (digits of any script, superscripts, circled or roman numeral signs, fractions) is
  refused, as is a personal-data placeholder this call did not put in (the model made it up).
  The numbers block is the app's own text and goes out unfiltered, so a label that the filter would change (a phone number, a code) is refused when the slots are checked. Then every placeholder is filled from the data (`Rp45.200.000`, `1.240`, `87,5%`). `ask` always
  holds to it, with no slots when none are given.
- **Harness** (`eval.ts`, `golden-set.json`): a case is a question, the numbers it may cite, what
  the answer must and must not contain, and an example of a good answer. Every `vendor:model`
  named runs every case through `askLlm` under the purpose `eval`: the `eval` and `all` kill
  switches and the monthly cap apply as for any purpose (it needs `DATABASE_URL` and a cap), with
  a budget of its own besides. It is scored on those checks, on decision 8 and on the house rules (`scripts/repo-rules.mjs`).
  Only aggregate numbers come out; no answer is kept. CI runs it against a stand-in for the three
  vendors that answers each case with its example (`eval.test.ts`). The owner runs it with real
  keys, never through CI (each call first reserves its most, about Rp35 on Haiku 5.5):

```bash
LLM_EVAL_MODELS=anthropic:claude-haiku-5-5,openai:gpt-5-nano,gemini:gemini-3.1-flash-lite \
LLM_EVAL_BUDGET_RUPIAH=5000 LLM_USD_IDR=16500 \
LLM_ANTHROPIC_API_KEY=... LLM_OPENAI_API_KEY=... LLM_GEMINI_API_KEY=... npm run llm:eval
```

| Variable | What it is |
| --- | --- |
| `LLM_ROUTES` | `purpose=vendor:model`, comma separated, `*` for the rest. Blank refuses every call. |
| `LLM_ANTHROPIC_API_KEY`, `LLM_OPENAI_API_KEY`, `LLM_GEMINI_API_KEY` | Each vendor's key, from a paid account. Not the vendors' usual names: Claude Code and the vendors' own tools read those, and a key set for this app in a shell would bill them. |
| `LLM_ANTHROPIC_API_KEY_PAYG` | Anthropic's second key, pay per use. `LLM_ANTHROPIC_API_KEY` is then the key of the Console organisation linked to the Claude Max plan (monthly credits included; when they run out the API refuses and nothing is billed). Both optional, one at least. SUPER_ADMIN picks the primary on `/tim-ai/kunci-llm` (SUBSCRIPTION until then). When the primary answers out of credit (HTTP 402 `billing_error`, or HTTP 400 saying the credit balance is too low) the same call is retried once on the other key, which then serves for an hour before the primary is tried again; each move is a row on that page (when, from, to, purpose, never a key). Nothing else moves a call between keys: not a 429, a 5xx, a 401 or 403, or a timeout. With one key set there is no retry. |
| `LLM_PERSONAL_DATA_VENDORS` | The vendors the owner approved to receive personal data, comma separated. Blank is none. |
| `LLM_USD_IDR` | Whole rupiah per US dollar, for the cap's arithmetic. Blank refuses every call. |
| `LLM_TIMEOUTS` | `purpose=seconds`, comma separated, `*` for the rest; 120 seconds when blank. |
| `ASSIST_ENABLED`, `ASSIST_NOTICE_OK` | AI-19/27, both blank = off. Both must be `true` (the second only after the privacy notice naming vendor processing is live) before any assist action exists. The prompt masks the name, phones and emails of the person in the conversation; names of other people typed inside a message are not masked, so the privacy notice must say message text goes to the approved vendor. A name the customer typed ("saya Budi") is not known to the masker, so it can remain in a stored summary (staff only, deleted with the conversation, at most 90 days after it closes); the privacy notice must say so before the gate opens. |

## Penawaran dan proposal (AI-24a)

Staff side only, OFF: `QUOTES_ENABLED` blank makes `/dokumen/*` and the prospect's `Penawaran` tab 404 and every action refuse. A **template** (`/dokumen/templat`) is a sentence bank: HEADING, PARAGRAPH, LIST, STEPS, CLAIM and FIGURE blocks, so a number is only ever a claim of the registry (the AI-15 checks are reused). Marketing or a manager writes and submits it; a different `aiTeamManage` person approves it (the inbox shows it as `Templat dokumen`); one APPROVED template per kind, and approving retires the previous one. A **quote** (`/calon-mitra/<id>/penawaran`, QUALIFIED or later, ACTIVE handover required) is made from that template with today's claims; `Kirim` resolves again inside its transaction and freezes the words, the claim ids, the prospectus label, `earliest_sign_on` (handover + 14 days), the validity (7, 14 or 30 days) and a sha256, and writes a `QUOTE` history row (id and hash prefix, never text). With `DOC_LINKS_MODE=on` and a `DOC_LINK_SECRET` of 32+ characters (AI-24b) a sent quote has a public page, `/dok/p/<id>.<sig>` on the AI web host (no proxy change; any other value answers 404): `sig` is an HMAC of the id and `link_version`, nothing is stored, `DOC_LINK_SECRET_NEXT` verifies while rotating. The page renders the frozen snapshot only, re-checks every cited claim on each open (a withdrawn or no longer legal-cleared claim turns the quote WITHDRAWN and alarms), counts opens, and carries a strict CSP, `noindex` and `no-store`. Unknown, expired, revoked and locked links answer the same 404 page. `POST /api/public/dok/terima` is the receipt (a name and the last four digits of a number on file; 5 wrong tries lock the link; no address kept; same defences as the lead form). Sent quotes become EXPIRED after `valid_until` (sweep, every 10 minutes) and quotes are purged 24 months after it; once ACCEPTED the database refuses any change of the receipt. With `QUOTE_WA_ENABLED` (also needs `QUOTES_ENABLED`, `WA3_ENABLED`, a ready link mode and the `sales_penawaran` MARKETING template APPROVED in `wa_templates`) a SENT quote has "Kirim lewat WhatsApp" on its tab (`src/lib/wa/sales/docs.ts`): the link goes to the primary consented number on number 3 as plain text inside the 24 h window, else as the template (needs the MARKETING Boleh), through the SA-5 gate (08.00-20.00 WIB Mon-Sat, 1/24 h, 3/7 d, 6/30 d, STOP, closed stage) and the category cap; refusals say why, a wait says when; `sent_via` becomes WHATSAPP and a history row is written. `/dokumen/setelan` holds `doc_settings` per legal entity (SUPER_ADMIN or Finance edit). Tables `doc_settings` and `quotes` are FORCE RLS per legal entity; no code here may import `src/lib/llm` (`isolation.test.ts`).

AI-25a, OFF: `INVOICES_ENABLED` blank makes `/dokumen/rekening` 404 and every action refuse. The **official account** of each legal entity (`official_accounts`, FORCE RLS): Finance or a manager writes a version (bank, number, holder, bukti), a different `aiTeamManage` person approves it from the inbox (`Rekening resmi`) after reading the whole number; the holder must equal the PT's name (`holderMatchesEntity`, so a personal account cannot be registered). An approved version is never edited: a change is a new version and approving it retires the old one in the same transaction; one APPROVED per entity; the authors and the bank data are frozen by trigger once submitted. Approving or retiring rings `sendAlarm`. Lists show the last 4 digits (the whole number only to Finance and on the decision page); `officialAccount(db, entityIds, entityId)` returns the APPROVED row for AI-25b, nothing else is official. Keep it equal to `/hq/legal-entities` in HYDROMART by hand (no machine compare yet). The inbox reads pending versions through the owner function `official_accounts_pending()` (bank and dates only).

AI-25b, OFF (`INVOICES_ENABLED`, and `DOC_LINKS_MODE=on` for the public page): **invoices for calon mitra** (`invoices`, `invoice_lines`, `invoice_counters`, FORCE RLS, kept 10 years, never purged; `crm_purge_expired()` skips a prospect that owns one and `requestPurge` refuses it). Two kinds, both checked by triggers: `BOOKING_FEE` (biaya pendaftaran) may be issued before the 14 days after the prospectus handover and takes its amount and refund wording only from the approved, legal-cleared figure claims `biaya.booking` and `biaya.booking.pengembalian`; `REGULAR` (every other line: KEUANGAN claims sourced from the prospectus, never an assumption) only from handover + 14 days. Every amount must be written in its claim (`Rp` figure), so nobody types a number. Sales drafts on `/calon-mitra/<id>/invoice` (stage NEGOTIATION or later, ACTIVE handover); Finance or SUPER_ADMIN issues on `/dokumen/invoice` (not the author, unless SUPER_ADMIN, which the row records), marks it PAID by hand after checking the bank statement (reference, day, amount equal to the total; not the author) or voids it with a reason. The number `<PREFIX>/INV/<WIB year>/<00001>` is taken by the issue trigger from a per-entity, per-year counter under a row lock (gapless; a rollback returns it; VOID keeps it; the app role has no write grant on the counters); the prefix is `doc_settings.invoice_prefix` (3 to 5 capitals, `/dokumen/setelan`). The invoice prints the APPROVED official account from `officialAccount()` (none = cannot issue), the PT name, NPWP and address from `doc_settings`; PPN is the entity rate (default 0), the page says it is not a faktur pajak, and a PKP entity with PPN must give the faktur pajak serial number at issue. Public page `/dok/i/<id>.<sig>` on the AI web host: same defences as `/dok/p` (strict CSP, `noindex`, `no-store`, per-address open limit, one 404 for every failure), HMAC over `i|id|link_version` (a quote token never opens an invoice), a PAID invoice shows as paid without the account, a VOID one as cancelled. WhatsApp template `sales_invoice` (UTILITY) is registered; the reminders below send it as `sales_pengingat_tagihan`. Owner tasks before ON: the legal opinion on the booking fee claims, the two claims approved, the official account approved, `doc_settings` filled (prefix, due days, PPN, NPWP), the accountant's answer on PKP/PPN.

AI-25c, OFF (`INVOICE_REMINDERS_ENABLED`; also needs `INVOICES_ENABLED`, `WA3_ENABLED`, the UTILITY template `sales_pengingat_tagihan` APPROVED by Meta and the monthly `wa_caps` row for (SALES, UTILITY)): **WhatsApp reminders for the unpaid invoice of a calon mitra** (`src/lib/docs/reminders.ts`, pure rules in `reminder-rules.ts`). The n8n workflow `ai-doc-reminders` (Mon-Sat 08.05 WIB) calls `POST /api/internal/n8n/doc-reminders` {eventId `doc-reminders:<WIB day>`}; the answer is counts only (blank switch: `{off: true}`, nothing planned, written or sent; 401/400/413; 503 only when the run failed as a whole; 200 with `errors` = invoices rolled back and retried next run, which the workflow alarms on). Kinds D-3 (BEFORE3), D (DUE), D+3 (LATE3) and D+7 (LATE7) of `due_on` in WIB: a kind runs when today >= its day and its day >= today - 2 (catch-up after a Sunday or a down day), older is written SKIPPED/MISSED, never a burst; nothing on a Sunday. Every send passes the ONE per-contact gate (`src/lib/wa/sales/gate.ts`: 08.00-20.00 WIB Mon-Sat, 1 automated message per contact per 24 h, STOP, data consent) with the explicit option `billing: true`, which lifts only the 3/7 d and 6/30 d limits (D8); the monthly cap is the (SALES, UTILITY) `wa_caps` row in `queueOutbound`. A Sales reply in the chat in the last 72 h also makes it wait; "two unanswered templates" does not apply (a fixed schedule of at most four that the debtor expects); a kind dated before the issue day is written MISSED so a late-issued invoice still reaches the manual flag, and a FAILED row is flagged too. A wait (quiet hours, the 24 h limit, a full cap) writes nothing and the next run tries again inside the catch-up window. The stop rules are read again inside the sending transaction under the advisory lock of the line: invoice PAID or VOID, the newest UTILITY ledger row revoked, number withdrawn, stage LOST, no consented number or no chat the person began (SKIPPED/NO_CONTACT: nobody is written to first). `doc_reminders` (FORCE RLS per legal entity, `UNIQUE(source, ref_id, kind)`, reason CODES only, kept 24 months by `doc_reminders_purge_expired()` in the 6-hourly sweep once `INVOICES_ENABLED` is on) already holds the `PARTNER_BILL` source and its kinds (BEFORE3, LATE1, LATE7) for AI-25d; only INVOICE rows are written. `/dokumen/invoice` shows "Hubungi manual" (no consented number or chat) and "Perlu ditindak manual" (all four kinds had their turn and it is still unpaid). The text of `sales_pengingat_tagihan` has no link, no penalty wording and no digit outside its three parameters (invoice number, amount, due date). AI-28 (upsell) is a later PR.

AI-25d, OFF (`PARTNER_REMINDERS_ENABLED`; also needs `INVOICES_ENABLED`, `WA3_ENABLED`, the 25c template and `wa_caps` row, and the scope `partnerBillRemind` on the AI machine account at HD): **the same WhatsApp reminders for the open HD-23 partner bill of an active partner** (`src/lib/docs/partner-reminders.ts`), run inside `POST /api/internal/n8n/doc-reminders` after the invoice part (a blank switch: HD is not even called). The run reads `GET /payout/api/v1/external/partner-bills/open` with the machine token (one attempt; a bill paid in HD is gone from the list = no more reminders, the list is read afresh every run), maps each `depotCodes` to a prospect by `onboardedDepotCode` inside the line's legal entity (`withLegalEntities`) and reminds the primary consented phone, kinds D-3 (BEFORE3), D+1 (LATE1) and D+7 (LATE7) of HD's `dueOn` with the 25c catch-up/Sunday rules, rows `doc_reminders` source `PARTNER_BILL` (`ref_id` = the bill id, UNIQUE = idempotent), the same template `sales_pengingat_tagihan` (the month label replaces the invoice number: HD has no bill number) and the same gate. Amount and due day come from HD only. The n8n answer gets `partner`: `hd` (`OK`, `NOT_GRANTED` for a 403 = scope not granted yet, `UNAVAILABLE` for a 5xx or timeout, `IDLE` on a Sunday), `bills`, `matched`, `unmatched`, `sent`, `skipped`, `missed`, `waited`, `errors`; HD trouble is counted, never a 503 on its own. `/dokumen/tagihan-mitra` (Finance and managers; 404 until both switches are on) lists the open bills with the reminders sent and, for a bill with no prospect or no consented number, "Tanpa kontak WhatsApp: hubungi manual".

AI-28, OFF (`UPSELL_ENABLED`; also needs `QUOTES_ENABLED` and `DOC_LINKS_MODE=on`; WhatsApp also `QUOTE_WA_ENABLED`, `WA3_ENABLED` and the MARKETING template `sales_upsell` APPROVED by Meta): **offers to active partners** (`src/lib/upsell`, no migration: the `UPSELL` kind and enum values already exist; no LLM, in the isolation test). Who may be offered anything is ONE query (`eligible.ts`, facts) plus the pure `exclusion` rules: stage ONBOARDING or WON, `onboardedDepotCode` set, `onboardedAt` at least 90 days ago, the primary number holds consent and is not withdrawn, the newest MARKETING ledger row is granted (an active partner who never tapped "Boleh" is NOT eligible: the franchise contract is not a marketing consent), no STOP in 180 days, no active `DepotHoldState`, no open `FinanceFlag` of the depot, no ISSUED invoice past its due day, no PARTNER_BILL reminder of kind LATE1/LATE7 (PENDING or SENT) in the last 45 days (HD gives no "paid" signal back, a paid bill stops being reminded), no UPSELL quote sent in 90 days, and not two sent UPSELL quotes in a row that were never opened (quiet 180 days). `/calon-mitra/mitra-aktif` lists them (counts for aggregate access, names and "Tawarkan" for `full`). UPSELL templates are written and second-person approved like the others at `/dokumen/templat` (CLAIM/FIGURE blocks plus headings; the database allows ONE approved template per kind, so the owner approves "Tambah depot" OR "Paket tambahan" at a time; both are seeded as DRAFT headings only by the "Siapkan contoh" button, nothing is approved by code; no approved template = nothing to send). "Tawarkan" makes the draft and sends it in one step (eligibility checked at both, and again at the WhatsApp send): the frozen snapshot and `/dok/p` link are the quote flow's, the acceptance page says "sudah menerima" and shows no signing date. WhatsApp: `sales_upsell` on number 3 through the same gate, sequence label `UPSELL`, at most 20 UPSELL messages per week per entity (number 3 is the franchisor's line, one legal entity, so this counts the line; a wait). Nothing changes a stage or books anything.

## Google Business Profile (AI-20a, OFF)

The adapter and the tables only; no route, no screen yet (posting is AI-20b, reviews AI-20c, below). `src/lib/gbp` is the only code that knows Google: an OAuth refresh-token flow (scope `business.manage`, the credential of an account that manages the locations), fixed Google hosts, a 10 s timeout, redirects never followed, and no body, header, token or review text in any log line (`gbp: <op> <status> <code>`). Switches, all blank = off: `GBP_ENABLED`, `GBP_CLIENT_ID`, `GBP_CLIENT_SECRET`, `GBP_REFRESH_TOKEN`, `GBP_ACCOUNT_ID` (values only on the box or in a GitHub secret). Not env: `gbp_state.paused` (starts true), `gbp_locations.active` (starts false, needs `verified`), the kill switch `agent:reputasi`. Tables `gbp_locations`, `gbp_publications` (UNIQUE item + location), `gbp_reviews` (rating, text and times only, never the reviewer), `gbp_replies` (approver is neither submitter nor last editor, CHECK) and `gbp_state` are brand data without row level security. Google's API names and quotas are re-read at onboarding. AI-20c (reviews): per active location the job reads reviews newest first until a known unchanged one (5 pages of 50 at most), never the reviewer; a review with no reply gets a template draft (`replyTemplate` by stars) or, with a route and key for `agent:reputasi` behind `LLM_PERSONAL_DATA_VENDORS`, the model's wording that must pass the output check (no digit, no quote over 20 characters, at most 3 sentences) or the template stays. Ajukan, then a second person with `aiTeamManage` approves for the review text they saw; the job posts through claim, call, guarded write (an ambiguous answer is never re-sent on its own). Before each send the review is read again: a reply already on Google, or a reply of ours that was changed there (its normalised hash no longer matches `last_posted_sha256`), is never overwritten; a change made on Google in the seconds between our read and our send can still be replaced, which this API does not let us avoid. `/reputasi` (404 while `GBP_ENABLED` is blank) shows the ratings, unanswered reviews and median reply time. Review text is nulled after 12 months and rows deleted after 24, daily after 03:00 WIB.

## Asisten (AI-21)

Three role assistants, `/asisten/supervisor`, `/asisten/keuangan` and `/asisten/sdm`, open to the roles in `src/lib/assistants/registry.ts`. They are not agents (no boss, no playbook, not in the agent list or the team cap) and they only read and answer: they never write to hydromart, move money or judge a person, and they answer from aggregates.

- **Rules choose the data, the LLM only words it.** A suggested question (chip) or a typed one is mapped to a fixed intent (`plan.ts`), which names the metrics and the period. An unknown question is refused politely. Refusals (`refusals.ts`: naming or ranking people, moving money, pay per person, predictions) are matched before any read or LLM call and cost nothing.
- **They read as the signed-in person** (`read.ts`, the same reader and token as every page), so hydromart still fences by depot scope and the legal-entity AI access matrix. A 403 on one metric keeps the rest. The visits group (V-01 to V-04) is not in the read API until the hydromart PR: its 404 shows "Data kunjungan belum tersedia", never an outage.
- **Every page has a part that needs no key** (tiles, the priority list with its checklist, the open flags). The written answer needs an LLM route and key; without them the page says so and the question box answers from the figures, marked "Dijawab tanpa AI".
- **Numbers.** Every figure is a number slot (`numbers.ts`, decision 8): the model writes `{{placeholder}}`, a digit it writes itself fails the answer (`STRAY_NUMBER`) and the person gets the deterministic sentence. The "Sumber: U-04, November 2026" line under an answer is written by the app from what it really read.
- **Money.** Purpose `assistant:<id>`, with its own kill switch (`/tim-ai` can stop `assistant:keuangan` alone) and its own cap in `assistant_spend_caps` (seeded Rp300.000 each; no row means refused, `CAPPED_ASSISTANT`). The global `llm` cap still applies, the agent team cap does not. When a call is capped, one alarm per assistant per month goes out. Per account: 20 written answers an hour and 100 a day (counted from the answer trail), 60 asks an hour (in memory).
- **Trail.** `answer_trail` has `assistant` and `intent` (fixed keys, never the question); a refused or deterministic-only ask writes a row too. Metric ids are written lower case without the dash (`u04`, `h02.prev`).
- **Usage and caps** are on `/tim-ai`, section "Asisten": status, cap, spent, written answers, and per account (shortened id and role, no names). Whoever manages the team can change a cap.
- **Env.** Nothing new: `LLM_ROUTES` (a `*` route covers `assistant:*`; add `assistant:keuangan=anthropic:claude-sonnet-5-5` to give Keuangan a stronger model), the vendor keys and `HYDROMART_API_URL`. Staging has no LLM key, so it shows the no-key state.
- **Eval.** `golden-set.json` has six cases per assistant (`sup-`, `fin-`, `sdm-`), asked under that assistant's system prompt and facts; run them with `npm run llm:eval` once keys exist.
- **HD-19.** The Ops app's "Tanya AI" opens `/asisten/supervisor?depot=<uuid>`; a depot outside the reader's scope is ignored without a word.

## Video render (AI-18b to AI-18f)

"Buat video" in `/video/<id>` makes a real MP4 of a VIDEO post: ElevenLabs narration, the kit design, and depot clips
uploaded per frame. Plan: "Video render plan" (owner decisions 5 to 8 Dec 2026).

- Switches: `VIDEO_ENABLED` (the VIDEO format and `/video`) and `VIDEO_RENDER_ENABLED` (clips, "Dengar narasi",
  "Buat video"; only with `VIDEO_ENABLED`). Blank `VIDEO_RENDER_ENABLED` brings back the old flow of links only.
- Settings: `ELEVENLABS_API_KEY` (the owner types it into the server's env block, never into git), `VIDEO_VOICE_ID`
  (the voice_id from ElevenLabs My Voices; blank = no narration), `VIDEO_TTS_MODEL` (blank = `eleven_multilingual_v2`),
  `VIDEO_DATA_DIR` (blank = `/data/video`), `RENDER_URL` and `RENDER_TOKEN` (the render worker, see Deploy).
- Volume: one named volume at `/data/video`, shared by the app and the worker, owned by uid 1000:
  `<contentId>/clips/<id>.mp4|.mov`, `<contentId>/audio/<id>.mp3`, `<contentId>/renders/<id>.mp4`, and the worker's
  scratch `_work/<renderId>/`. Paths are built from UUIDs only. It is not backed up: an MP4 is made again from its clips.
- Quota: 20 GB, the sum of the rows not purged (an upload counts the size it declared), checked under one lock before an
  upload and before a render (300 MB a render). Full = QUOTA ("Ruang video penuh (20 GB)..."). An upload also keeps 2 GB
  free on the disk (DISK). Narration: 30,000 characters a month (`tts_caps`), refused past it (TTS_CAP).
- Retention: n8n `ai-video-purge` calls `POST /api/internal/n8n/video-purge` at 02:30 WIB (`src/lib/video/purge.ts`),
  whatever the switches say. Rows stay with `purged_at`; their files go. Published: clips and narration from the WIB day
  30 days after `tayang_on`, MP4s from the day 90 days after. Approved, never published: everything 90 days after the
  decision. Rejected: 14 days after the later of the decision and the newest clip, narration or render (it is still
  edited). Revision asked: 14 days after the decision. Draft: 60 days after its last activity (the post or its newest
  file). Waiting for approval: kept. A finished render that is not the newest of its aspect: 2 days after it was made;
  a FAILED one at once, a late file of it too. An upload never finished: row and file a day after it started. Then the
  sweep: folders of removed posts, `_work` folders and `.tmp` files left a day, files without a row left a day, and files
  of purged rows. A post or an upload locked at that moment waits for the next night. Past 80% of the quota, one alarm a
  day. 503 (n8n retries, then alarms) when the database fails or a file cannot be removed.
- What a person can be told: NO_STPW (no approved `perusahaan.stpw` claim for the post's day), CLIP_MISSING, CLIP_BAD
  (unreadable, over 60 s, or outside 480 px to 4096 x 2304), QUOTA, DISK, TTS_AUTH, TTS_VOICE_GONE, TTS_FAILED, TTS_CAP,
  NARRATION_TOO_LONG (the narration would need more than 1.10x speed), RENDER_BUSY, RENDER_CURRENT, RENDER_FAILED,
  STALLED (lost for 15 minutes), SWITCHED_OFF; and at "Ajukan", NO_RENDER and RENDER_PENDING.
- Stopping it: "Hentikan pembuatan video" in `/video` (a manager, with a reason; it cancels what waits with
  SWITCHED_OFF, no deploy), or blank `VIDEO_RENDER_ENABLED` (env-set) for the button and the routes to go. Either way the
  purge keeps its dates.

## Rules CI enforces

- `npm run check:rules`: no emoji and no long dash anywhere; under `src/`, no Tailwind
  default colours, gradients, shadows or hex colours outside the tokens; the partner
  wording of Rencana Induk 4.1 ("calon mitra"); and neither of hydromart-digital's two
  shared secret names anywhere in the repository.
- `npm run check:n8n`: the n8n workflow rules (Events and n8n).
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db`, `npm run build`.
- The images (job `image`): built from `Dockerfile` on every run. The migration job runs as a
  non-superuser role that owns the database; then the app must answer `/api/health` with 200
  and `"rowSecurity":"enforced"`, serve its CSS and fonts, and not run as root; and Lighthouse
  on its `/kit` must hold the budgets in `lighthouserc.json` (see Design).

## Design

"Fresh Flow" (teal on warm cream, the look of the Hydromart customer app), chosen by the owner at
design gate G4 on 29 Nov 2026 over the first direction "Lembar Pagi", which was deleted. It is the look of
the AI web. The public site has its own since the redesign the owner approved in December 2026 (the `site` group of the tokens;
its text, prices and depot counts are in `src/site/content.ts`). `src/styles/` holds the tokens (`hydromart-tokens.json` is the one
palette); `src/app/globals.css` maps them onto Tailwind and removes
everything else. The design PDFs stay with the owner and are never committed.

The kit in code (AI-6) is in `src/components/`. Every data component takes a `DataStatus`
(`data-state.tsx`) and shows the kit's seven states: normal, memuat, kosong, basi, belum
lengkap, disembunyikan, ditolak. Interactive pieces are React Aria components (`ui.tsx`), with
the focus ring on `data-focus-visible`. Screens switch layout on their `@container` width, not
the window's, so one page can show a screen at two widths. A `type-*` utility is a `font`
shorthand that Tailwind places after its weight and italic utilities, so never put both on one
element: give the weight to text that inherits the size.

`/kit` shows all of it with made-up data and fictional names: every component in every state,
the tokens, and the depot page and approval inbox at 1440 and 390 px. It reads no session and
no data, so it is public (and, like every page, noindex); its links lead back to it. Two gates
watch it: `src/app/kit/kit.test.tsx` runs axe-core on the rendered page in jsdom and checks
that every component shows all seven states; the `image` job runs Lighthouse on the started
image (`lighthouserc.json`: accessibility and best practices 100, performance 80 with the
desktop preset, best of three runs; the page's own length dominates its timing).

## Deploy

Every push to `main` that passes CI publishes `ghcr.io/m0gsy/hydromart-ai:<commit>` (the app),
`:<commit>-migrate` (the migration job), `:<commit>-n8n` (n8n) and `:<commit>-render` (the render worker, AI-18e); the
run's summary prints the four digests. The server never builds and never follows a tag: it runs
the digest pinned in hydromart-digital's `infra/aiweb/` (HD-9), which is where a release is
chosen. This repository holds no server credential, by design, and neither does the server.
The package is private and gives the hydromart-digital repository's Actions read access, so
hydromart-digital's Deploy workflow (job permission `packages: read`) hands its own
`GITHUB_TOKEN` to the box for that run only. The box logs in to ghcr.io with it, on stdin and
in a throwaway docker config, only when a pinned image is missing, pulls by digest, logs out
and deletes that config. The token expires when the workflow job ends, so no long-lived
registry token is kept anywhere. A release can therefore only be pulled by that workflow,
never by a deploy started by hand on the box.

The render worker (`render/`, image `:<commit>-render`) makes the MP4s of "Buat video". It holds no database
credential and no vendor key. Its settings: `RENDER_TOKEN` (32 characters or more, the same value as the app's), `PAGE_ORIGIN`
(the app on the private network as a bare http origin on a name or an IPv4 address, such as `http://aiweb:3000`;
Chromium loads nothing else and resolves no other host name), `VIDEO_DATA_DIR` (default `/data/video`, the volume it shares with the app) and `PORT`
(default 3100). It runs on the private network only, its port never published, read-only with `/tmp` a tmpfs
(Chromium's profile; its scratch is on the volume under `_work/`, cleared at each start), without capabilities, in
1 GB, with tini as process 1. One job at a time (409 while busy), each ended at 12 minutes; a clip may run 60 s, its
picture from 480 px on its short side to within 4096 x 2304 either way up (4K), measured as the decoder allocates it (an
H.264 or HEVC stream that codes 8K and crops itself to 720p counts as 8K), else CLIP_BAD; the stream measured is the
stream decoded. What the probe cannot see (a clip that grows past its start) meets the 1 GB limit, which kills ffmpeg and
fails the job. The CI job `image` renders a 5 s video through it end to end, proves a script on the render page reaches
nothing past the page, with the worker's guard and with its resolver rules alone (`chromium-check.mjs`), makes the three
sizes from 10-bit HEVC phone clips (one 4K filmed upright, one 4096 x 2304) within 1 GB and no swap, and has an 8K clip,
one past the 4K box and two cropped from 8K (H.264 and HEVC) refused (`graph-check.mjs`).

What HD-9 has to give the database, as the CI job `image` does:

1. An owning role (NOSUPERUSER, NOBYPASSRLS) that owns database `ai`; the migration job runs as
   it before each release of the app.
2. An app role (NOSUPERUSER, NOBYPASSRLS) that owns nothing, so it can neither get past row
   level security nor switch it off.
3. In database `ai`, as the owning role:
   `ALTER DEFAULT PRIVILEGES FOR ROLE <owner> IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO <app>`.

The app connects as the app role. As a superuser, a BYPASSRLS role or the owner (or a member
of it), `/api/health` answers 503.

The migration takes UPDATE, DELETE and TRUNCATE on `answer_trail` and `kill_switch_events`, and
everything on `_prisma_migrations`, back from every role but the owner, once. A later broad
GRANT would undo that, so a post-deploy check should find the app role holding exactly
INSERT and SELECT on those two tables and nothing on `_prisma_migrations`:

```sql
SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type)
FROM information_schema.role_table_grants WHERE grantee = '<app role>' GROUP BY 1;
```

The image is `node server.js` from Next's standalone output, as user `node`, on port 3000.
It needs `DATABASE_URL` at run time and nothing at build time. There is no `npm start`:
`next start` is not how a standalone build runs. To try the production build on a laptop:

```bash
docker build -t hydromart-ai .
docker run --rm -p 3000:3000 \
  -e DATABASE_URL='postgresql://ai:ai@host.docker.internal:5433/ai?schema=public' hydromart-ai
```

## Asisten WhatsApp (AI-19/27, PR-A, OFF)

`src/lib/assist/run.ts` is the one door for every LLM call about a conversation: it goes through `askLlm` under the exact purposes `agent:cs-faq` (number 2) and `agent:sales-asisten` (number 3), which must be NAMED in `LLM_ROUTES` (`exactRoute`: the `*` fallback does not carry customer text). Every request declares `personalData: true`, so a blank `LLM_PERSONAL_DATA_VENDORS` refuses with `PERSONAL_DATA` before the guard and any spend. Before a byte leaves: at most the last 6 messages of one conversation, known names become `[NAMA]` (`mask.ts`), the filter hides phones and the like, and a claim must be in reach (`grounding.ts`: approved, valid today, by audience, token overlap, top 3; none = no call). The draft is dropped unless every post-check passes (no number outside the cited claims, no URL outside `SITE_URL`'s host, no promise word, no stray placeholder, at most 600 characters, a `SUMBER:` line naming the claims, written as letters because the model may write no digit at all). Claims that contain a digit therefore cannot be quoted yet (decision 8, `numbers: {}`); a later PR can pass them as number slots. `src/lib/assist/isolation.test.ts` pins the door: only `run.ts` reaches `src/lib/llm`, nothing under assist reads `wa`, `crm`, `leads`, `docs` or the database client, and those never import assist. `golden-set.json` holds the 40 evaluation cases (15 grounded, 8 no-claim, 6 number, 5 promise, 6 injection) that `golden.test.ts` runs against the stand-in vendor. Tables `assist_drafts` and `assist_suggestions` (FORCE RLS per legal entity) and the agents `cs-faq` and `sales-asisten` (NOT_BUILT, no cap row = no spend) exist; no action or button yet (PR-B, PR-C).
