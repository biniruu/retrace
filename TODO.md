# Retrace: tasks

Built from [SPEC.md](SPEC.md), which stays the source of truth. `§` numbers point to its sections.

**Next task: 1.29**, which waits for the owner to choose a site. 1.33 needs it

## How to use this list

1. Work top to bottom, one task at a time. Read the `§` sections named in the task first.
2. Write the test named under **Check** as part of the task.
3. Tick a task only after its check, `pnpm typecheck` and all test commands pass. Then update "Next task" above.
4. If a check cannot be run, leave the box empty and write why under the task.
5. If the work shows the spec is wrong, stop and ask the owner. Change SPEC.md and this file together.
6. Tasks marked **[owner]** need the owner's action or approval. Do not work around them.

Test commands: `pnpm test` runs the Worker and dev-server tests, `pnpm test:unit` the unit tests, `pnpm test:e2e` the browser tests (Playwright), and `pnpm test:demo` those of the public demo. All four must pass.

---

## S. First working slice: record one visit and watch it

**Goal:** open a sample page on this computer, click and type, then watch that visit play back in the dashboard. Every layer is real but minimal. It runs locally only: the new endpoints are not deployed before task 1.32.

Not in the slice: consent banner, filters, heatmaps, signals, statistics. Input masking and address scrubbing are in from the start.

- [x] **S1. Local sign-in for development.** Add `pnpm dev`, which starts both Workers, the stand-in Access issuer and a small proxy on port 3000 that adds a signed token. Add no bypass to the dashboard itself. (§9)
  - Check: `localhost:3000/api/probe` returns 200, and `localhost:3001/api/probe` without the proxy returns 401.
- [x] **S2. Sample page.** Create `apps/sample-site` with one page holding a heading, text, link, button and form. Serve it on port 3004 from `pnpm dev`. (§3)
  - Check: a request to `localhost:3004` returns 200 and contains the heading.
- [x] **S3. First real tables.** Add a migration for `sites`, `sessions`, `pageviews` and `usage_daily` with the columns in §7, and seed the sample site locally.
  - Check: a Worker test applies the migrations to an empty database and reads the seeded site back.
- [x] **S4. Accept a session and page view.** Add `POST /v1/events` for those two types only. Check the site key, origin, 64 KB limit and ID format. (§6)
  - Check: Worker tests show a valid batch stored, the same batch sent twice stored once, and a wrong origin, bad ID and oversized body refused with nothing stored.
- [x] **S5. Tracker core.** Create `packages/tracker`, and serve the script at `GET /r.js`. It creates session and page view IDs and sends the first event batch, with query strings and fragments removed. (§4, §5)
  - Check: unit tests cover address scrubbing. Loading the sample page with `?email=x@example.test#top` stores one page view whose path has neither.
- [x] **S6. Accept a replay chunk.** Add `POST /v1/replay/...`: write the body to R2 unchanged, count bytes against the 300 MB daily cap and the 20 MB session cap. (§6)
  - Check: Worker tests show a chunk returned byte for byte, 404 for an unknown session, and 413 with nothing stored when either cap is reached.
- [x] **S7. Recorder.** Load `@rrweb/record` (exact version pinned) separately from the core, with every recorder setting in §4. Scrub addresses inside events, compress, and send every 10 seconds, only after the first event batch is accepted.
  - Check: after typing a known string on the sample page, the decompressed chunks contain a full snapshot but neither the string nor the query string.
- [x] **S8. Watch it.** Add `GET /api/sessions` and `GET /api/sessions/:id/chunks/:pageviewId/:seq`, a plain list page, and a page with rrweb's player in an iframe without script permission. (§8, §9)
  - Check: both routes return 401 without a token. Clicking a session in the list starts playback.
- [x] **S9. Prove the whole path.** Add a browser test: Playwright visits the sample page, clicks, types a known string, then opens the dashboard and plays the visit. Set `navigator.webdriver` to false in the test browser, because task 1.10 makes the tracker ignore automation.
  - Check: the test finds the page heading and masked input inside the replay, and finds the typed string in no D1 row or decompressed chunk.
- [x] **S10. [owner] Try it yourself.** Run `pnpm dev`, visit `localhost:3004`, then open `localhost:3000`.
  - Check: you can watch your own visit, and what you typed appears as asterisks.
  - Confirmed by the owner on 2026-12-29. A field shows its asterisks only once the visitor has left it, because of the `sampling` setting in §4.

---

## 0. Left over from milestone 0

Can be done at any point.

- [x] **0.1 Confirm the cleanup runs on Cloudflare.** It first runs at 03:00 UTC on 2026-12-29. (§12)
  - Check: the deployed dashboard shows a "Last cleanup" time instead of "never". The build that is deployed now shows it on its first page; from 1.28 on, it is in the `cleanups` table. Record it in SPEC.md.
  - Confirmed on 2026-12-29 by reading the deployed `probe_cron` table, where the dashboard gets that time. The page itself was not opened, because it needs the owner's sign-in.
  - Still to check: the `cleanups` table. The cleanup of the real tables is deployed since 2026-12-29 and first runs at 03:00 UTC on 2026-12-30.
- [x] **0.2 [owner] Put the project in git.** Choose whether to create a repository and where to host it. Task 1.26 needs a host that can run checks.
  - Check: `git status` is clean, and `git ls-files` lists no `.env*`, `.local` or `node_modules` files.
  - Hosted on GitHub as `biniruu/retrace`. Checked at the first commit, `d1a5a9b`.

---

## 1. Capture

**Done when** the privacy tests pass and one real site has sent data for a week within the limits.

### Shared rules and storage

- [x] **1.1 Types, limits and validators** in `packages/shared` for every event type; unknown fields are dropped. (§4, §6)
  - Check: unit tests give each validator one valid, one missing-field, one oversized and one extra-field input.
- [x] **1.2 Full address rules:** keep `utm_*` and per-site allowed parameters, and only the host of an external referrer. (§5)
  - Check: a table of unit tests, including encoded parameters, repeated keys and an invalid address.
- [x] **1.3 Browser, system and device type** from the user agent and viewport, plus the known-bot list. (§5, §6, §7)
  - Check: unit tests with real user agents for each supported browser and five bots, and widths 767, 768, 1023 and 1024.
- [x] **1.4 Rest of the schema:** `clicks`, `move_grids`, `events`, `click_events`, `funnels` and all indexes. (§7)
  - Check: a Worker test applies all migrations, and `EXPLAIN QUERY PLAN` uses the intended index for each main query.
- [x] **1.5 Script to add or edit a site**, for use until the Sites page exists. (§7)
  - Check: running it locally adds a site that `/v1/config` then returns.

### Ingest

- [x] **1.6 `GET /v1/config/:siteKey`**, cached for 5 minutes. (§6)
  - Check: Worker tests confirm the cache header, 404 for an unknown or archived site, and only public fields in the response.
- [x] **1.7 `/v1/events` for all types**, with country from Cloudflare and `local_day` in the site's time zone. (§6, §7)
  - Check: a Worker test sends every type, including a page view near midnight in two time zones. No column holds an IP address or full user agent.
- [x] **1.8 Safe retries:** duplicates ignored, running totals stored with `MAX`, session totals recalculated. (§6)
  - Check: sending batches twice and out of order gives the same rows as sending them once in order.
- [x] **1.9 `POST /v1/forget`** deletes the session's rows and replay files. (§6)
  - Check: afterwards no table or R2 key contains the session ID, and another session is untouched.

### Tracker

- [x] **1.10 Safe startup:** stop for automation or when the config fails, catch every error, add only `window.retrace`. (§4)
  - Check: browser tests with a failing config and a forced internal error show no requests, no uncaught errors and one new global.
- [x] **1.11 Sessions and page views:** 30-minute timeout, one session per tab, a new page view after the back button, active time. (§4)
  - Check: browser tests with a controlled clock cover each rule.
- [x] **1.12 Sending:** every 10 seconds and when hidden, three retries with backoff, stop on 4xx, final uncompressed chunk under 60 KB. (§4)
  - Check: browser tests with simulated 500, 404 and offline responses count the requests. Closing the page still delivers the last events.
- [x] **1.13 Recorder limits:** 200 KB raw per chunk, pause after 5 idle minutes, stop at 60 minutes or 20 MB. (§4)
  - Check: controlled-clock tests show no chunks while idle, a new full snapshot on return, and nothing after a limit.
- [x] **1.14 Masking and blocking selectors** from the site config, plus `rr-mask` and `rr-block`. (§4)
  - Check: known text in masked and blocked elements appears in no decompressed chunk.
- [x] **1.15 Clicks:** selector, position in the element and page, device type; never text or value. (§4)
  - Check: a browser test clicks a known point and compares the stored row. The button's text is not in it.
- [x] **1.16 Movement grid and scroll depth**, with the 2,000-cell limit. (§4)
  - Check: scripted movement and scrolling give the expected cells and percentage, and a long path stops at 2,000 cells.
- [x] **1.17 Custom events and click events**, with the name and property limits. (§4)
  - Check: valid events are stored with source `code` or `click`; oversized names and properties are refused.

### Consent

- [x] **1.18 Consent rules** for `record`, `split`, `consent` and Global Privacy Control. (§5)
  - Check: unit tests cover every cell of the table in §5 plus Global Privacy Control in each mode.
- [x] **1.19 Visitor ID** only after an explicit accept, separate per site, expiring after 12 months. (§5)
  - Check: browser tests find no ID before accepting, a returning visit marked after it, and a new ID after expiry.
- [x] **1.20 Banner:** per-site text, position and color, equal buttons, policy link, in a shadow root. (§5)
  - Check: a keyboard-only test accepts and declines, an axe scan reports no violations, and hostile page styles do not change it.
- [x] **1.21 Change of mind:** `retrace.consent` functions work, and declining deletes the current session. (§4, §5)
  - Check: accept, reopen and decline in a browser; the session is gone from D1 and R2, and nothing more is sent.

### Release gates

- [x] **1.22 Privacy test suite, blocking release.** (§11)
  - Check: known strings typed into every input type and put in a query string are in no row or chunk. Each consent mode sends only what §5 allows. Turning masking off on purpose makes the suite fail.
- [x] **1.23 Yearly cleanup:** the daily cron deletes rows older than 12 months in batches, from every table that holds visits. (§5)
  - Check: a Worker test with old and new rows leaves only the new ones and no orphans.
- [x] **1.24 [owner] 30-day replay expiry:** add the R2 lifecycle rule for `replays/`. Needs approval because it deletes deployed files. (§5)
  - Check: reading the rule back from Cloudflare shows the `replays/` prefix and 30 days.
  - Approved by the owner, added and read back on 2026-12-29: `replays/`, 2,592,000 seconds. Cloudflare's own rule for unfinished uploads is still there. Setting rules replaces the whole list, so send both.
  - The 21 test files of milestone 0 under `probe/`, which the rule does not cover, were deleted with the owner's approval on 2026-12-29.
- [x] **1.25 Three browsers:** run the end-to-end tests in Chromium, Firefox and WebKit. (§11)
  - Check: `pnpm test:e2e` passes in all three.
- [x] **1.26 Size limits and automatic checks:** core at most 10 KB gzipped; record the recorder's size and fail on growth over 10%. (§4)
  - Check: the check passes, then fails when the limit is temporarily set to 1 KB.
- [x] **1.27 No harm to the host page.** (§11)
  - Check: a browser test on the sample page measures no added layout shift and no main-thread task over 50 ms from the core script.
- [x] **1.28 Remove the milestone 0 probes:** routes, tables, `/ssr`, `PROBE_TOKEN` and their tests. Point the measuring scripts at the real routes. Dropping the deployed tables needs approval.
  - Check: searching `apps`, `config` and `tests` for `probe` finds nothing, and all tests pass.
  - `migrations/0005_drop_probes.sql` was applied to the deployed database on 2026-12-29, with the owner's approval.

### Go live

- [ ] **1.29 [owner] Settle the open questions:** sites, visitor locations, time zones, hostnames, consent modes, banner wording and privacy policy updates, which must allow for deleted rows staying restorable for 7 days. (§5, §13)
  - Check: every answer is written in SPEC.md, except site details, which stay private (§13). No site with EU or UK visitors uses `record`.
  - Settled on 2026-12-29, in §13: visitor locations, consent mode, addresses, banner wording, and what each privacy policy must say.
  - Not ticked: the owner has not chosen the sites yet, so their time zones, private pages and policy updates are open. Only 1.33 needs them.
- [x] **1.30 Install guide:** snippet, Content Security Policy, masking classes, and the warning against sending personal data in events. (§4)
  - Check: following only the guide gets a fresh test page recording locally.
- [x] **1.31 Dashboard and ingest addresses** set up as decided in 1.29, with every dashboard address behind Access. (§9)
  - Check: a signed-out request to each address, including `workers.dev` and preview addresses, gets the login page or an error, never data.
  - Checked on 2026-12-29: every page and API route of the dashboard, changes, a false token and the addresses of three versions led to the login page or a 404. Preview addresses are now off for both Workers.
- [x] **1.32 [owner] Deploy and measure** with generated traffic. Turn ingest request logs on only for the measurement. (§3, §11)
  - Check: p90 CPU is under 10 ms per route, compressed chunks are about 10 to 20 KB, and logs are off again with no new entries. Record the results in SPEC.md.
  - Deployed and measured on 2026-12-29; the results are in §3. Logs are off again, and the generated visits are deleted. Their site, `retrace-measure`, is archived.
  - The check asked for p99 at first, which event batches and most dashboard routes missed. The owner accepted p90 on 2026-12-30; Cloudflare ended no request.
  - Chunks were 2 to 3 KB, because the sample pages are small. Look at their size again in 1.33.
- [ ] **1.33 [owner] Connect one real site for a week.** (§12)
  - Check: after 7 days, data arrived daily, no cap or free limit was reached, and a review of several replays shows no personal data.

---

## 2. Replay

**Done when** a multi-page visit plays from start to finish with correct markers.

- [x] **2.1 Dashboard frame:** site switcher, date range and filters kept in the URL. (§8)
  - Check: a browser test sets each control, reloads, and sees the same state.
- [x] **2.2 API protections:** same-origin rule for changes, input validation, strict Content Security Policy. (§8, §9)
  - Check: a test calls every route without a token (401), with bad input (400) and with a cross-site change (403). The browser reports no policy violations.
- [x] **2.3 Sites page:** add, edit and archive; consent, banner, masking, parameters and time zone; install snippet; last data received. (§8)
  - Check: a site added in the browser accepts a visit using its copied snippet. The §5 consent warning is beside the mode setting.
- [x] **2.4 Usage panel:** replay storage, database size and today's intake against the free limits. (§8)
  - Check: figures match seeded totals.
- [x] **2.5 Frustration signals:** rage clicks, dead clicks and quick backs, with thresholds in `packages/shared`. (§4)
  - Check: unit tests sit just inside and outside each threshold, and one scripted visit triggers each signal once.
- [x] **2.6 Recordings list:** all columns, newest first, pages of 50 by cursor. (§8)
  - Check: with 120 seeded sessions, three pages show each session once, even when a new one arrives in between.
- [x] **2.7 Recordings filters**, all of those in §8.
  - Check: each filter alone, and two combined, return the expected seeded sessions.
- [x] **2.8 Hide replays at 30 days**, even if the file still exists. (§5)
  - Check: a session aged 30 days is missing from the list, and its chunk route returns 404.
- [x] **2.9 Player loading:** merge chunks from several pages, start after the first page view loads, show a gap marker for a missing chunk. (§8)
  - Check: a three-page visit plays in order; with one chunk deleted, it shows the gap and continues.
- [x] **2.10 Player controls:** play, pause, seek, 1x to 8x, skip inactivity on by default. (§8)
  - Check: a browser test uses each control by mouse and keyboard and reads the player's time.
- [x] **2.11 Markers and side panel** for pages, events and signals; selecting one jumps to it. (§8)
  - Check: marker times match the scripted visit within 0.5 seconds.
- [x] **2.12 Previous, next and delete.** Also delete everything for one visitor ID. (§5, §8)
  - Check: moving between sessions respects the filter; deleting leaves no matching row or file.
- [x] **2.13 Replay speed.** (§11)
  - Check: on a throttled broadband connection, a 5-minute session starts in under 3 seconds.
- [x] **2.14 Milestone check.**
  - Check: the end-to-end test records a multi-page visit with each signal and plays it to the end with every marker correct.

---

## 3. Heatmaps

**Done when** scripted clicks appear on the right elements at all three device sizes.

- [x] **3.1 Heatmap API** for clicks, movement and scroll by page, device and date. (§8)
  - Check: Worker tests compare each result with a small dataset counted by hand.
- [x] **3.2 Background:** newest matching snapshot that still has a replay, in an iframe without script permission. (§8, §9)
  - Check: the right snapshot is chosen, a script inside it does not run, and a page with no snapshot shows a clear message.
- [x] **3.3 Click view:** place by selector, fall back to page position, and show how many used the fallback. (§8)
  - Check: with one element removed from the snapshot, its clicks use the fallback and the count is right.
- [x] **3.4 Click details:** count and share for a selected element; rage or dead clicks alone. (§8)
  - Check: figures match the hand count.
- [x] **3.5 Movement view.** (§8)
  - Check: two known grids add up to the expected cells.
- [x] **3.6 Scroll view:** share reaching each depth, with the average first screen marked. (§8)
  - Check: page views at 25, 50 and 100% give the expected curve.
- [x] **3.7 Small-sample notice** below 30 page views. (§8)
  - Check: shown at 29, hidden at 30.
- [x] **3.8 Milestone check.**
  - Check: scripted clicks at mobile, tablet and desktop widths appear on the clicked elements, in only the matching device view.

---

## 4. Analytics and funnels

**Done when** every figure matches a hand-counted test dataset.

- [x] **4.1 Hand-counted dataset:** a small fixture with expected results worked out by hand, including anonymous visits, bounces, returning visitors and two time zones. (§8)
  - Check: the expected figures and how each was counted are written beside the fixture, not produced by the code under test.
- [x] **4.2 Statistics API** for every metric in the §8 table.
  - Check: each metric matches 4.1.
- [x] **4.3 Overview:** daily chart, previous-period comparison, all tables, and the share of anonymous visits. (§8)
  - Check: a browser test compares the displayed figures with 4.1; "consented visitors only" is shown.
- [x] **4.4 Events list** of custom and click events with counts. (§8)
  - Check: counts match 4.1.
- [x] **4.5 Create a click event** with a preview on the latest snapshot. (§8)
  - Check: the preview highlights the matching element, a bad selector is refused, and the next visit records the event.
- [x] **4.6 Funnel calculation** in `packages/shared`: 2 to 8 ordered steps, `*` wildcards, actions allowed in between. (§8)
  - Check: unit tests cover steps out of order, repeated steps, wildcards and sessions that stop at each step.
- [x] **4.7 Funnels page:** create, edit, and see conversion, drop-off and median time by device or referrer. (§8)
  - Check: results match 4.1, and a click event shows the note about having no earlier data.
- [x] **4.8 "Watch drop-offs"** opens the matching recordings. (§8)
  - Check: the list holds exactly the sessions that stopped at that step.
- [x] **4.9 Speed and database use** at 12 months of data. (§3, §11)
  - Check: on seeded data at the expected traffic, a 30-day range answers in under 500 ms. Record rows read per page load and confirm normal use stays well under 5 million a day; if not, add daily totals.

---

## 5. Demo and polish

**Done when** the demo is public and has been confirmed to hold no real data.

- [x] **5.1 Full sample site:** enough pages to show replays, heatmaps and funnels. (§3, §10)
  - Check: scripted visits reach every page and produce every signal.
- [x] **5.2 Demo mode:** `DEMO=true` turns off sign-in and refuses every change on the server. (§10)
  - Check: a test calls every changing route directly and each is refused. Without the flag, sign-in is still required.
- [x] **5.3 Demo data:** Playwright recordings plus a seed script for the longer history, with "now" fixed at the seed date. (§10)
  - Check: seeding twice gives the same figures, and the demo looks the same with the clock a year ahead.
- [x] **5.4 Demo banner** saying all data is generated. (§10)
  - Check: it is on every demo page and on no page of the real dashboard.
- [x] **5.5 Accessibility pass.** (§11)
  - Check: axe reports no WCAG AA violations on any page, and every main task can be done by keyboard alone.
- [x] **5.6 Browser pass** in current and previous Chrome, Edge, Firefox and Safari. (§11)
  - Check: record each version tested and its result here. List any that could not be tested.
  - All browser tests passed on 2026-12-29, on Linux, in Chrome 159.0.8154.112 and 158.0.8127.107, and in Edge 159.0.4402.72 and 158.0.4370.61.
  - They also pass on GitHub in the engines that come with Playwright 1.63.0: Chromium 153, Firefox 155.0 and WebKit 26.6. The layout shift, long task and slow network tests need Chromium.
  - Not tested: Safari itself, current or previous, which needs a Mac or an iPhone. WebKit is its engine, but not the same program. Nor the previous Firefox, or any browser on a real phone.
- [ ] **5.7 [owner] Check the name "Retrace"** for conflicts before it is public. (§13)
  - Check: the decision is recorded in SPEC.md.
- [ ] **5.8 [owner] Deploy the demo** as its own Worker, database and bucket, with request logs off. (§3, §10)
  - Check: its deployed bindings list only demo resources, and logs are off.
- [ ] **5.9 README** with architecture notes, screenshots and a demo link.
  - Check: following it from a fresh copy gets `pnpm dev` and all tests working.
  - Done on 2026-12-29 from a fresh copy, on Linux: `pnpm install`, typecheck, `pnpm dev` and all four test commands worked, the browser tests in Chromium only.
  - Not ticked, because the link needs the demo to be deployed first (5.8).
- [ ] **5.10 Milestone check.**
  - Check: every site, session and file in the demo comes from the seed run, and no real site key, domain or visitor ID appears in it.
  - `pnpm test:demo` and `tests/unit/demo.test.ts` check this for the demo on this computer. Not ticked, because it has to be checked on the deployed one (5.8).
