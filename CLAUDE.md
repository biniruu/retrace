# Retrace

A small, self-run Hotjar alternative for the owner's own 2 to 5 content sites, on Cloudflare's free plan. `SPEC.md` is the source of truth for scope, decisions and milestones: read the relevant section before changing behavior, and update it when a decision changes. `README.md` has the commands, layout and deploy steps.

**Repository:** <https://github.com/biniruu/retrace.git>, remote `origin`, branch `main`. Milestone 0 and task S1 are already committed and pushed, in the first commit, `d1a5a9b`. For anything later, check `git status` and `git log origin/main` instead of assuming it is pushed.

## Before any task

**Read `TODO.md` first.** It is imported here so it loads with this file:

@TODO.md

- Start from its "Next task" unless the owner asks for something else. If they do, check whether a listed task already covers it.
- Follow its "How to use this list" rules. A task is done only when its **Check** has been run and passed.
- After finishing, tick the task and update "Next task" in the same change.

### Git for every task

The owner has approved these steps for every task, so do them without asking:

1. **Before starting**, create a new branch for the task from an up-to-date `main`, named after it, such as `s2-sample-page`. If `main` lacks finished work from an earlier task, or there are uncommitted changes, ask the owner first.
2. **When the task is done** (its check, typecheck and tests have passed), commit it and push the branch to `origin`. Look through the changes first: no secrets, `.env*` files or local data.
3. **Open a pull request.** Merge it without asking only if the `Check` workflow has passed on its latest commit and it needs no review, as defined below. Otherwise, leave it open and ask.
4. **After a merge**, delete the branch here and on `origin`, once `main` contains all of its work.

A pull request **needs the owner's review** if it touches any of these, or if there is any doubt:

- What is collected, masked, stored or deleted, and consent
- Sign-in or access checks, secrets, or security headers
- Database migrations, Cloudflare configuration, usage caps or request logs
- New or upgraded dependencies, or `.github/workflows`
- `SPEC.md` decisions, this file, or `.claude/`
- A task marked **[owner]**, or a check that was skipped or loosened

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
| `pnpm dev` | Both Workers, the sample site and a sign-in proxy on port 3000; `dev` in `.claude/launch.json` |
| `pnpm typecheck` | Safe to run alongside the tests |
| `pnpm test` | Builds and runs both Workers locally |
| `pnpm test:unit` | Shared rules and tracker logic, with no servers; safe to run alongside anything |
| `pnpm test:e2e` | Browser tests (Playwright: Chromium, Firefox and WebKit) against both built Workers and the sample site |
| `pnpm test:demo` | The public demo, built and filled with its own data in `.local/demo`; uses port 3001 |
| `pnpm measure` | Local CPU only; local figures hid the server-rendering problem, so confirm on Cloudflare |

`test`, `test:e2e` and `measure` erase `.local/state`, delete `apps/*/.cloudflare/output` and share ports 3001 to 3003 with `dev` (`test` and `test:e2e` also use 3004, and `test` uses 3000). Never run any two of the four together, or any but `dev` during a deploy build. The same goes for `demo` and `test:demo`, which erase only `.local/demo`.

Local addresses while `pnpm dev` runs:

| Address | What answers |
|---|---|
| `localhost:3000` | **Open this one.** Proxy that adds a sign-in token and forwards every path unchanged to 3001 |
| `localhost:3001` | The dashboard itself. `/api/*` returns 401 here without a token, by design |
| `localhost:3002` | Ingest Worker |
| `127.0.0.1:3003` | Stand-in Cloudflare Access key endpoint |
| `localhost:3004` | Sample site (`apps/sample-site`), a made-up page to visit |

Run typecheck and all four test commands before calling a change done.

## Conventions

- TypeScript run directly by Node 22.18+, so imports of local files outside the bundled apps need the `.ts` extension.
- Cloudflare is configured with `cloudflare.config.ts` and the `cf` CLI, not Wrangler. Run `npx cf` from inside an app folder.
- `cf` D1 commands take the database ID, not its name.
- Only `apps/dashboard/lib/storage.ts` touches Cloudflare bindings in the dashboard, so moving off vinext stays cheap.
- Names shared by both Workers live in `config/resources.ts`.

## Ask the owner first

- Deploying, changing the deployed database, or deleting deployed data
- Connecting a real site, and which consent mode it uses
- Merging a pull request that needs review, pushing to `main` directly, force-pushing, or deleting an unmerged branch

## Working with the live dashboard

It is behind Cloudflare Access. Cloudflare's sign-in check fails in the Claude app's built-in browser; the owner signs in through ego lite (`ego-browser` skill). Right after a first deploy, a new address can return 404s for a few minutes.
