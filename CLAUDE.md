# Retrace

A small, self-run Hotjar alternative for the owner's own 2 to 5 content sites, on Cloudflare's free plan. `SPEC.md` is the source of truth for scope, decisions and milestones: read the relevant section before changing behavior, and update it when a decision changes. `README.md` has the commands, layout and deploy steps.

## Before any task

**Read `TODO.md` first.** It is imported here so it loads with this file:

@TODO.md

- Start from its "Next task" unless the owner asks for something else. If they do, check whether a listed task already covers it.
- Follow its "How to use this list" rules. A task is done only when its **Check** has been run and passed.
- After finishing, tick the task and update "Next task" in the same change.

## Rules that must not be broken

- **Never store what a visitor types, or a visitor's IP address.** Mask all inputs and strip query strings as SPEC section 5 says.
- **Keep Cloudflare request logs off for the ingest and demo Workers.** They include visitor IPs. Turn them on only to measure generated traffic, then off again.
- **Stay on the free plan.** R2 bills for use beyond its free tier, so the 300 MB daily intake cap must stay. D1 allows 5 million rows read and 100,000 written a day; index writes count.
- **10 ms of CPU per request.** The dashboard is prerendered pages plus `/api/*`: no server-rendered pages. Store and serve replay chunks without parsing them.
- **Every `/api/*` route is wrapped in `adminOnly`** (`apps/dashboard/lib/access.ts`). It refuses all requests when the Access settings are missing; keep it that way.
- **Never print or read out `.env.secrets`.** Pass it only by path, or load it into the shell without echoing.

## Commands

| Command | Notes |
|---|---|
| `pnpm dev` | Both Workers plus a sign-in proxy on port 3000; `dev` in `.claude/launch.json` |
| `pnpm typecheck` | Safe to run alongside the tests |
| `pnpm test` | Builds and runs both Workers locally |
| `pnpm measure` | Local CPU only; local figures hid the server-rendering problem, so confirm on Cloudflare |

`test` and `measure` erase `.local/state`, delete `apps/*/.cloudflare/output` and share ports 3001 to 3003 with `dev` (`test` also uses 3000). Never run any two of the three together, or `test` or `measure` during a deploy build.

Run typecheck and tests before calling a change done.

## Conventions

- TypeScript run directly by Node 22.18+, so imports of local files outside the bundled apps need the `.ts` extension.
- Cloudflare is configured with `cloudflare.config.ts` and the `cf` CLI, not Wrangler. Run `npx cf` from inside an app folder.
- `cf` D1 commands take the database ID, not its name.
- Only `apps/dashboard/lib/storage.ts` touches Cloudflare bindings in the dashboard, so moving off vinext stays cheap.
- Names shared by both Workers live in `config/resources.ts`.
- Everything named `probe` (routes, tables, `PROBE_TOKEN`) is milestone 0 scaffolding. Replace it; do not build on it.

## Ask the owner first

- Deploying, changing the deployed database, or deleting deployed data
- Connecting a real site, and which consent mode it uses
- `git init`, commits and pushes. The project is not in git yet.

## Working with the live dashboard

It is behind Cloudflare Access. Cloudflare's sign-in check fails in the Claude app's built-in browser; the owner signs in through ego lite (`ego-browser` skill). Right after a first deploy, a new address can return 404s for a few minutes.
