# Retrace

A small, self-run alternative to Hotjar on Cloudflare's free plan: session replays, heatmaps, statistics and funnels for a few content sites of your own. What visitors type and their IP addresses are never stored. See [SPEC.md](SPEC.md) for what it does and why.

| | |
|---|---|
| ![A replay, with a rage click marked in the list beside it](docs/images/replay.png) | ![A click heatmap over the page it is about](docs/images/heatmap.png) |
| ![The overview, with visits by day](docs/images/overview.png) | ![A funnel from any page to a newsletter sign-up](docs/images/funnel.png) |

These show the demo, whose data is all generated. `pnpm demo` runs it on your computer.

Status: everything works locally. Only milestone 0, a trial of the platform, is deployed: [TODO.md](TODO.md) has what is left.

## How it works

```
Tracked site                      Cloudflare
r.js, recorder.js  -- events -->  ingest Worker  -->  D1: visits, clicks, events
                   -- replay -->                 -->  R2: replay files
You  -->  Cloudflare Access  -->  dashboard Worker, which reads both
```

- **The tracker** is one small script (at most 10 KB gzipped). It loads the recorder, rrweb, only when a visit may be recorded, and masks what is typed before anything leaves the page.
- **The ingest Worker** checks each batch and stores it. It writes replay files to R2 without reading them, because the free plan allows 10 ms of CPU per request. Every batch can be sent again without counting twice.
- **The dashboard** is a set of pages built in advance, and an API that reads the database. Replays and heatmaps are drawn in the browser, inside a frame that runs no scripts.
- **Two Workers, not one**, so that a mistake in the dashboard cannot stop visits from being stored.
- **Limits are part of the design:** at most 300 MB of replays a day, replays gone after 30 days, and statistics after 12 months.

## Commands

Needs Node 22.18 or later and pnpm 9.

| Command | What it does |
|---|---|
| `pnpm install` | Install dependencies |
| `pnpm dev` | Run both Workers and the sample site with hot reload; open `http://localhost:3000` |
| `pnpm typecheck` | Type-check both Workers, the scripts and the tests |
| `pnpm test` | Build both Workers, run them locally and check them end to end |
| `pnpm test:unit` | Test the shared rules and tracker logic; needs no servers |
| `pnpm test:e2e` | Build both Workers, then visit the sample site in Chromium, Firefox and WebKit. Once: `pnpm exec playwright install chromium firefox webkit`. For one browser, add `--project=chromium`. Set `E2E_CHROMIUM` to the path of another browser built on Chromium, such as Chrome or Edge, to use that one instead; `pnpm test:demo` takes it too |
| `pnpm demo` | Run the public demo on port 3001, with generated data of its own in `.local/demo`. The first start takes a minute to fill it |
| `pnpm test:demo` | Build the demo, fill it twice and check in Chromium that it is open, unchangeable and always the same |
| `pnpm demo:record` | Make the demo's recordings again, after a change to the sample site or the tracker |
| `pnpm site` | Add or edit a tracked site; without arguments it lists its options. Uses the local database unless given `--deployed` |
| `pnpm test:privacy` | Only the browser tests for privacy and consent. A release must not go out while any of them fails |
| `pnpm measure` | Same setup, then measure CPU per request |

`pnpm dev` signs you in through a proxy on port 3000, which adds the same kind of token as Cloudflare Access. It listens on this computer only. The dashboard itself, on port 3001, still refuses requests without a token. Local data in `.local/state` is kept between runs.

The sample site, on port 3004, is a made-up shop to visit and record. Its forms send nothing, and one button does nothing on purpose.

`pnpm dev` builds the tracker once, at the start: restart it after changing `packages/tracker`.

`dev` uses ports 3000 to 3004; `test`, `test:e2e` and `measure` use some or all of them. Those three **erase local storage** in `.local/state` and remove their build output, which trusts a test-only sign-in issuer. Run one of the four at a time.

## Track a site

Follow [docs/INSTALL.md](docs/INSTALL.md): the script tag, the Content Security Policy, and what to hide or leave out. A browser test follows it too, with the code taken from the guide.

## Layout

| Path | Contents |
|---|---|
| `apps/ingest` | Plain Worker: `/r.js`, `/v1/config`, `/v1/events`, `/v1/replay`, `/v1/forget` and the daily cron |
| `apps/dashboard` | Next.js app on vinext: list of visits, replay player and read API |
| `apps/sample-site` | Made-up shop for tests and demo recordings; local only |
| `demo` | Scripted visits to the sample site, their recordings, and the demo's data made from them |
| `packages/tracker` | The script embedded on tracked sites, and the recorder it loads; the ingest Worker serves its build output |
| `packages/shared` | Types, limits and validators that the tracker and the Workers share |
| `config/resources.ts` | D1 and R2 names shared by both Workers |
| `migrations` | D1 schema |
| `docs` | How to add Retrace to a site, and the pictures above |
| `scripts` | `pnpm dev` and `pnpm site`, and the local setup they share with the tests, which adds the sample site to the local database |
| `tests` | Worker, dev-server, unit and browser tests, and CPU measurement |

## Deploy

Run all the tests first, and do not deploy if one fails: `pnpm test:privacy` in particular checks that nothing typed is stored.

Sign in once with `npx cf auth login` from `apps/ingest`. Then, from the project root:

```bash
set -a; . ./.env.deploy; set +a
(cd apps/ingest && npx cf d1 migrations apply "$RETRACE_D1_ID" --dir ../../migrations)
(cd apps/ingest && npx cf deploy)
(cd apps/dashboard && npx cf deploy)
```

| File (git-ignored) | Contents |
|---|---|
| `.env.deploy` | The settings below; not secret |
| `.env.secrets` | Not used any more. It held the token of the milestone 0 probes, which are gone |

| Variable | Value |
|---|---|
| `RETRACE_D1_ID` | ID of the real D1 database |
| `RETRACE_INGEST_ORIGIN` | Address of the ingest Worker, such as `https://retrace-ingest.<name>.workers.dev`, for the install snippet |
| `RETRACE_ACCESS_ISSUER` | `https://<team>.cloudflareaccess.com` |
| `RETRACE_ACCESS_AUDIENCE` | Audience tag of the Access application |

The migrations go first, because the new code needs them. For 7 days, the database can be put back to an earlier moment with `npx cf d1 time-travel restore`.

The variables are read at build time. Without the Access settings, the dashboard API refuses every request.

## Deploy the demo

The demo is the same dashboard as a Worker of its own, `retrace-demo`, with its own database and bucket. Anyone can open it, and nobody can change anything in it. Create a D1 database `retrace-demo` and an R2 bucket `retrace-demo-replays` once, without an expiry rule. Then, from the project root:

```bash
export RETRACE_DEMO_D1_ID=<ID of the demo's database>
pnpm demo:seed --deployed
(cd apps/dashboard && RETRACE_DEMO=true npx cf deploy)
```

Set `RETRACE_DEMO` only for that one command: it is what turns sign-in off. It also chooses the demo's name and storage, so it cannot open the real dashboard. `demo:seed` replaces everything in the demo's database, and stops if it finds another site there. It writes about 30,000 rows with their indexes, out of 100,000 a day on the free plan.

## Measure CPU on Cloudflare

| Command | What it does |
|---|---|
| `node tests/measure-remote-ingest.ts` | Send generated traffic to the deployed ingest Worker. Needs `RETRACE_INGEST_URL`, and the `RETRACE_SITE_KEY` and `RETRACE_SITE_ORIGIN` of a site made for this |
| `node tests/cloudflare-cpu.ts <worker> [minutes]` | Show CPU per route from Cloudflare's request logs |

Request logs are off for `retrace-ingest` because they include visitor IP addresses. Turn them on in `apps/ingest/cloudflare.config.ts` only while measuring generated traffic.
