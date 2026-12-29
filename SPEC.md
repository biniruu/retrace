# Retrace: specification

Status: draft 1, 2026-12-28

Retrace is a small, self-run alternative to Hotjar. It records visits to a handful of content sites and shows them as session replays, heatmaps, and analytics with funnels. It is a learning and portfolio project that runs entirely on Cloudflare's free plan.

## 1. Decisions

### Chosen in the interview

| Topic | Decision |
|---|---|
| Audience | One owner, tracking their own sites |
| Sites | 2 to 5 marketing or content sites on separate domains |
| Traffic | Under 1,000 visits a month across all sites |
| Features | Session replay, heatmaps, analytics and funnels |
| Build order | Replay, then heatmaps, then analytics |
| Recorder | rrweb |
| Consent | Set per site; new sites start in `split` (changed on 2026-12-29, was `record`) |
| Consent prompt | Banner built into the tracking script |
| Masking | All form inputs masked; page text visible |
| Returning visitors | Recognized with a random ID, only after consent |
| Funnel steps | Page visits, custom events, and clicks on a CSS selector |
| Heatmap background | The page snapshot captured by replay |
| Finding replays | Filters and frustration signals |
| Retention | 30 days for replays, 12 months for statistics |
| Stack | Next.js and TypeScript, run with vinext |
| Hosting | Cloudflare, free plan only |
| Sign-in | Cloudflare Access, one admin |
| Portfolio | Public read-only demo with fake data |

### Filled in while writing

These were not discussed. Change any that look wrong.

- Ingestion is a separate Worker from the dashboard (section 3).
- Browsers that send Global Privacy Control are treated as having declined, in every mode.
- In `record` mode, the visitor ID still waits for an explicit accept.
- Opting out also deletes what was recorded in the current session.
- Funnels are measured within a single session.
- Click-based funnel steps collect data only from the moment they are defined.
- A heatmap has no background if its page has not been recorded in the last 30 days.
- Client-side navigation in single-page apps is not supported in v1.

## 2. Scope

### Goals

1. Watch a recreation of any recorded visit from the last 30 days.
2. See where people click, move and stop scrolling on each page, by device type.
3. See traffic, sources and drop-off between steps for each site.
4. Never store what a visitor types.
5. Cost nothing to run at the expected traffic.
6. Give portfolio visitors a demo that exposes no real visitor data.

### Not in v1

- Signup, billing, teams or roles
- Surveys and feedback widgets
- Single-page app navigation, logged-in products, checkout pages
- JavaScript error tracking, session notes and stars
- Naming visitors or attaching personal details to them
- Canvas, video or cross-origin iframe recording
- Live viewing, alerts, email reports, data export
- Working around ad blockers. Blocked visitors are not counted, so figures will run low.

## 3. Architecture

```
Tracked site                     Cloudflare
+------------------+   events    +------------------+     +-----------+
| r.js (core)      | ----------> | ingest Worker    | --> | D1        |
| recorder.js      |   replay    | fetch + cron     |     | stats     |
| (rrweb, lazy)    | ----------> |                  | --> +-----------+
+------------------+   chunks    +------------------+     | R2        |
                                                          | replays   |
Admin --> Cloudflare Access --> dashboard Worker -------> +-----------+
                                (Next.js on vinext)

Public ----------------------> demo Worker -------------> demo D1 + R2
                               (same dashboard code)
```

| Part | Role |
|---|---|
| `packages/tracker` | Script embedded on tracked sites |
| `packages/shared` | Types, validators, limits and metric definitions |
| `apps/ingest` | Plain TypeScript Worker: tracker files, config, ingestion, daily cleanup |
| `apps/dashboard` | Next.js app: UI and read API |
| `apps/sample-site` | Fake content site for tests and demo recordings |

The repo is a pnpm workspace. Ingestion is separate for three reasons: a dashboard deploy or a vinext bug cannot stop data collection, the ingest code stays small enough for the CPU limit, and it needs a scheduled handler, which the vinext pages reviewed did not document.

### Free-plan limits that shape the design

Checked against Cloudflare's docs on 2026-12-28.

| Limit | Free plan | Design response |
|---|---|---|
| Worker CPU per request | 10 ms | Store replay chunks without parsing them; render charts and replays in the browser |
| Worker requests | 100,000 a day | Batch events; send replay every 10 seconds |
| D1 database size | 500 MB | Keep replay data in R2; one grid row per page view for mouse movement |
| D1 rows written | 100,000 a day | Batches, and few indexes |
| D1 rows read | 5 million a day | Every query is limited by site and date |
| D1 parameters per query | 100 | Multi-row writes use a batch of statements |
| R2 storage | 10 GB-month | Global intake cap of 300 MB a day |
| R2 writes | 1 million a month | About 60,000 expected at worst |

**R2 charges for use beyond its free tier.** The intake cap is what keeps the project free: 300 MB a day for 31 days is 9.3 GB. When the cap is reached, new replay chunks are refused until midnight UTC while statistics continue.

Expected use, assuming 1,000 visits a month at 5 minutes and 300 KB compressed each: about 0.3 GB of replays held at a time and 30,000 R2 writes a month. Milestone 1 replaces these assumptions with measurements.

### The vinext risk

vinext reimplements the Next.js 16 API on Vite. Its README says it can be used in production "with caution" and calls OpenNext the safer option. Server rendering inside 10 ms is also unproven. So:

- Pages are prerendered shells with no visitor data. Data loads in the browser from `/api/*`.
- D1 and R2 are reached through `import { env } from "cloudflare:workers"`, wrapped in one module.
- No `"use cache"`, native modules or build-time image optimization.
- Milestone 0 tests this before anything is built on it.

| If milestone 0 finds | Then |
|---|---|
| API requests over the CPU limit | Export the dashboard as static files and move `/api/*` to a plain Worker |
| vinext compatibility bugs | Switch to the OpenNext adapter |

### Milestone 0 results, local part (2026-12-28)

vinext 1.4.9 with Next.js 16.5.3 passed every local check: prerendered pages, route handlers, D1 and R2 bindings, storage shared with the ingest Worker, and Access token checks. The Cloudflare results below settle the final decision.

| Request | Mean CPU | p99 wall time |
|---|---|---|
| Ingest: 30 events | 1.7 ms | 13.5 ms |
| Ingest: 200 KB replay chunk | 3.3 ms | 9.3 ms |
| Dashboard: static shell | 1.8 ms | 9.0 ms |
| Dashboard: 30-day query over a year of data | 3.4 ms | 12.3 ms |
| Dashboard: stream 200 KB from R2 | 3.6 ms | 13.5 ms |
| Dashboard: server-rendered page | 2.7 ms | 12.5 ms |

- Measured on a development Mac, 1,000 requests each. Cloudflare's hardware will differ.
- Mean CPU includes the local D1 and R2 simulators, which Cloudflare does not count as Worker CPU.
- Wall time includes waiting, so a p99 above 10 ms does not mean the CPU limit was exceeded. It does mean the p99 target is unproven.
- The dashboard Worker is 994 KB and used about 20 ms of CPU to start locally. Cloudflare allows 1 second for startup.

### Milestone 0 results on Cloudflare (2026-12-28)

**Decision: keep vinext**, within the rules below. Real Access sign-in, D1, R2 and both Workers work together when deployed.

CPU time as reported by Cloudflare, in whole milliseconds. The limit is 10 ms.

| Request | Requests | p50 | p90 | p99 | Max | Over 10 ms |
|---|---|---|---|---|---|---|
| Ingest: 30 events | 330 | <1 | 2 | 3 | 5 | 0 |
| Ingest: 200 KB replay chunk | 369 | <1 | 1 | 2 | 5 | 0 |
| Dashboard: static shell | 180 | 2 | 3 | 14 | 20 | 2 |
| Dashboard: 30-day query, 9,900 page views | 108 | 2 | 5 | 16 | 18 | 2 |
| Dashboard: stream 20 KB from R2 | 291 | 3 | 4 | 10 | 27 | 1 |
| Dashboard: stream 200 KB from R2 | 287 | 5 | 11 | 35 | 49 | 31 |
| Dashboard: server-rendered page | 188 | 12 | 29 | 156 | 195 | 108 |

- Cloudflare ended no request for using too much CPU, not even those far over the limit. That leniency is not promised, so the design does not rely on it.
- **No server-rendered pages.** More than half went over the limit. Pages stay prerendered.
- **Keep stored replay chunks small.** Chunks are capped at 200 KB before compression, so about 10 to 20 KB is expected; milestone 1 must confirm this. Large ones cost more, probably because vinext passes API responses through its own JavaScript stream. If real chunks are often much larger, serve replay data from a plain handler in front of vinext.
- The slow shell and query requests came at the start of a run, which suggests a new Worker instance starting up.
- **D1 reads need watching.** One 30-day query over 9,900 page views read 29,705 rows, so about 168 loads would use the free daily allowance. This is fine at 1,000 visits a month. Add daily totals if traffic grows.
- **Request logs stay off for the ingest and demo Workers.** Cloudflare's logs include visitor IP addresses and approximate location, which section 5 forbids storing. They were on only while measuring generated traffic.
- **The daily cleanup runs.** Its first run was at 03:00:13 UTC on 2026-12-29. It deleted nothing, which is right: the oldest row was from 2026-11-29. This was the milestone 0 build. The cleanup of the real tables is deployed since 19:55 UTC that day, and runs for the first time at 03:00 UTC on 2026-12-30.

### First real deployment (2026-12-29)

All migrations are applied, and both Workers run the code of milestones 1 to 4. The tables, files and secret of milestone 0 are deleted. No real site is connected.

**The first CPU target, a 99th percentile under 10 ms, was not met.** The owner has since changed it to the 90th percentile, which every route meets: only the owner uses the dashboard, and the tracker sends a failed event batch again. Measured with 100 generated visits of 30 events each, about 30 visits by a browser, and 100 requests to each dashboard route. CPU time as reported by Cloudflare, in whole milliseconds:

| Request | Requests | p50 | p90 | p99 | Max | Over 10 ms |
|---|---|---|---|---|---|---|
| Ingest: site config | 130 | 1 | 3 | 5 | 5 | 0 |
| Ingest: event batch | 257 | 3 | 6 | 13 | 19 | 5 |
| Ingest: replay chunk | 259 | 1 | 3 | 5 | 7 | 0 |
| Ingest: delete a session | 128 | 2 | 2 | 5 | 5 | 0 |
| Dashboard: pages | 109 | 3 to 4 | 5 to 9 | 8 to 28 | 28 | 6 |
| Dashboard: list of visits | 113 | 4 | 8 | 26 | 70 | 4 |
| Dashboard: one visit | 151 | 6 | 8 | 14 | 28 | 4 |
| Dashboard: replay chunk | 94 | 6 | 9 | 14 | 14 | 3 |
| Dashboard: statistics | 98 | 5 | 8 | 32 | 32 | 4 |
| Dashboard: heatmap | 97 | 5 | 9 | 50 | 50 | 7 |
| Dashboard: other API routes | 93 to 109 each | 3 to 5 | 6 to 8 | 8 to 29 | 34 | 0 to 6 each |

- Cloudflare ended none of the 2,470 requests. As before, that leniency is not promised.
- The database held 128 visits, so this says nothing about a year of data.
- If Cloudflare starts to end requests for their CPU time, look for the cause first in the dashboard, where vinext passes on every API response.
- **Replay chunks are smaller than expected:** 2.3 KB compressed at the median and 2.6 KB at most, for 56 chunks of the sample site, whose pages are small. The last chunk of a page is not compressed: 1.4 to 10.7 KB. A real site will show more.
- **Nothing typed was stored.** A known text typed in Chromium and WebKit, and a known query string, were in no database row and no replay file. The typed field was masked in both.
- **Request logs are off again for ingest.** Two requests were still logged in the 25 seconds in which the change spread, and none after that. All logged requests came from the computer that measured.
- **Playwright loses the last batch of a page in Chromium** if it is given another user agent: that request goes out with the automated one, which ingest refuses. A Chromium that nothing controlled delivered it 4 of 4 times.

### Speed and database use with a year of data (local, 2026-12-28)

Measured with `pnpm measure` in a cloud container, on 12,000 visits of one site: 48,000 page views and movement grids of 300 cells, 96,000 clicks and 24,000 events. Rows read are as D1's local simulator counts them.

| Request | 30 days: p99 time | Rows read | 12 months: p99 time | Rows read |
|---|---|---|---|---|
| Overview | 37 ms | 47,600 | 201 ms | 432,000 |
| Recordings | 16 ms | 100 | 17 ms | 100 |
| Recordings that left a funnel | 26 ms | 19,300 | 141 ms | 234,000 |
| Heatmap: pages to choose from | 20 ms | 7,900 | 54 ms | 96,000 |
| Heatmap: clicks | 23 ms | 14,400 | 69 ms | 102,000 |
| Heatmap: movement | 97 ms | 306,500 | 123 ms | 355,400 |
| Heatmap: scroll | 27 ms | 13,400 | 39 ms | 107,000 |
| Events | 32 ms | 4,100 | 71 ms | 48,100 |
| Funnel of 4 steps | 54 ms | 75,300 | 392 ms | 916,000 |

- Every answer is under the 500 ms target, also for 12 months. Time on Cloudflare is not yet measured; that is part of task 1.32.
- A busy day of 20 overviews, 50 lists, 10 click maps, 5 movement maps and 5 funnels over 30 days reads about 3.1 million rows. A usual day, with a few of each, stays well under 1 million, of 5 million allowed. So there are no daily totals.
- Movement maps read the most, because every cell of a grid counts, about four times. That is why they use the newest 500 page views at most.

## 4. Tracking script

### Installation

```html
<script async src="https://INGEST_HOST/r.js" data-site="SITE_KEY"></script>
```

Sites with a Content Security Policy must allow the ingest host in `script-src` and `connect-src`.

### Startup

1. Stop if the browser reports automation (`navigator.webdriver`), or if the page is inside another page.
2. Fetch the site config: consent mode, banner text, click events, masking rules. If this fails, collect nothing.
3. Work out the consent state (section 5).
4. Start whatever that state allows. Load the recorder only when replay is allowed.

The script must never break the host page: all entry points catch their own errors, and it adds only the global `retrace`.

### Public API

```ts
retrace.track(name: string, props?: Record<string, string | number | boolean>): void
retrace.consent.accept(): void
retrace.consent.decline(): void
retrace.consent.open(): void   // reopen the banner, e.g. from a footer link
```

Event names are at most 64 characters. Props are limited to 10 keys and 1 KB. The docs must warn against sending personal data in them.

### Sessions and page views

- **Session:** random 128-bit ID in `sessionStorage`. It ends after 30 minutes without activity, and activity after that starts a new session and page view. Each tab is its own session, including one that starts with a copy of another tab's storage.
- **Page view:** new random ID on each page load, including a page restored by the back button.
- **Active time:** time while the page is visible and there was input in the last 30 seconds.

### Recorder settings

rrweb leaves most inputs unmasked by default, so masking is set explicitly.

| Setting | Value |
|---|---|
| Package | `@rrweb/record`, exact version pinned |
| `maskInputOptions` | Every `input`, `textarea` and `select`. rrweb's `maskAllInputs` is not used, because it leaves hidden and file inputs readable |
| `maskTextClass` | `rr-mask`, plus per-site selectors |
| `maskTextSelector` | `contenteditable` elements, and the text inside a `textarea` |
| `blockClass` | `rr-block`, plus per-site selectors. If any masking or blocking selector is not valid, nothing is recorded |
| `recordCanvas`, `recordCrossOriginIframes`, `collectFonts` | `false` |
| `sampling` | Mouse movement every 50 ms, scroll every 150 ms, last input value only |

- The first snapshot waits until the browser is idle, for a second at most, because it reads the whole page at once.
- Every address inside rrweb events is scrubbed before buffering, using the URL rules in section 5. That includes addresses of images, fonts and style sheets, because they can carry the page's own address. An image that needs its query string is therefore missing or full size in a replay.
- The same step masks a field's original value, which rrweb keeps if the visitor has emptied the field.
- Recording pauses after 5 minutes without activity and resumes with a new full snapshot.
- Recording stops at 60 minutes or 20 MB compressed per session.

### Sending data

- **Events:** JSON, sent every 10 seconds and when the page is hidden.
- **Replay:** sent every 10 seconds or at 200 KB of raw data, compressed with `CompressionStream`.
- **Leaving the page:** compression may not finish in time, so the last chunk goes uncompressed with `keepalive` if it is under 60 KB. Larger remainders are dropped. A page that was only hidden tries again if this fails.
- **On its way when the visitor leaves:** requests up to 20 KB may finish after the page has closed. Otherwise the browser cancels them, and a replay with a missing chunk is broken from there on.
- **Failures:** retry network errors and 5xx responses three times, after 1, 4 and 15 seconds. Stop on any 4xx. If a chunk is lost, the next one starts with a new full snapshot.
- Requests use `text/plain` to avoid a CORS preflight.

### Interaction capture

| Data | Method |
|---|---|
| Click | Generated CSS selector from IDs, tags and positions, position within the element as a percentage, page position, device type. Never the element's text or value. |
| Click event | On click, run `target.closest(selector)` for each click event in the site config; send its name on a match |
| Movement | Counts in a grid of 50 columns by 20 px rows, one grid per page view, at most 2,000 cells |
| Scroll | Deepest point reached, as a percentage of page height, and the height of the window |

### Frustration signals

| Signal | Definition |
|---|---|
| Rage click | 4 or more clicks within 2 seconds and 30 px. The click that completes a burst is marked, so each burst counts once |
| Dead click | Click on something that looks interactive (link, button, `role="button"`, pointer cursor) with no page change, navigation, scroll or focus change within 1 second. Downloads, links to new tabs and email links do not count, because the page cannot see what they do |
| Quick back | Leaving page A for page B and returning to A after less than 7 seconds of active time on B. Counted by the ingest Worker from the page views |

Thresholds live in `packages/shared` so they can be tuned.

### Size budget

Core script: 10 KB gzipped at most, enforced in CI; it is 5.3 KB. The recorder loads separately and must not delay page rendering. It is 23.9 KB gzipped, and CI fails on growth above 10%.

## 5. Consent and privacy

### Modes

| Mode | Before a choice | After accept | After decline |
|---|---|---|---|
| `record` | Everything except the visitor ID. Banner is a notice with an opt-out. | Adds the visitor ID | Nothing; current session deleted |
| `split` (default) | Anonymous page counts | Everything | Anonymous page counts |
| `consent` | Nothing | Everything | Nothing |

- Anonymous page counts store nothing on the device and carry no session or visitor ID.
- The choice is saved in `localStorage` on that site and can be changed with `retrace.consent.open()`.
- Global Privacy Control counts as a decline and shows no banner, even if the visitor accepted earlier or the page asks for the banner.
- A page view that was counted anonymously joins the session if the visitor accepts on that page, so it is counted once.
- After a decline, the session's ID is kept on the device until the server has confirmed the deletion, so that it can be asked again.
- A batch that was on its way during a decline can arrive after the deletion, so the tracker asks for it again once nothing is on its way. A batch that is only waiting for its next try is dropped at once. If the page closes before the second request, what arrived stays stored until the visitor returns to the site.
- The visitor ID is a random 128-bit value in `localStorage`, separate per site, and expires after 12 months.

> **Check before launch.** Recording by default generally conflicts with EU and UK rules, which expect consent before non-essential tracking or device storage. Use `split` or `consent` on any site with visitors there. The dashboard shows this warning beside the mode setting. This is a design note, not legal advice.

### Banner

Plain text, Accept and Decline buttons of equal prominence, and a link to the site's privacy policy. Text, position and accent color are set per site. It must work by keyboard and screen reader, and sit in a shadow root so site styles do not affect it.

### Data rules

- IP addresses are never stored. Country comes from Cloudflare's request data. Cloudflare request logs stay off for the ingest and demo Workers, because they include IP addresses.
- The user agent is reduced to browser, operating system and device type, then discarded.
- Query strings are removed from URLs, except `utm_*` and parameters allowed per site. Fragments are removed.
- Only the host of an external referrer is kept. An address that differs only by `www.` counts as the same site.
- Visible page text is recorded. Any page that shows personal data needs `rr-mask` or `rr-block`, or no script at all.

### Deletion

- **Replays:** an R2 lifecycle rule deletes `replays/` objects at 30 days. It is set on the deployed bucket since 2026-12-29. Cloudflare says removal typically happens within 24 hours after that, so the dashboard hides replays at exactly 30 days.
- **Statistics:** a daily cron deletes rows older than 12 months in batches.
- **On request:** the admin can delete one session, or everything for a visitor ID.
- D1 Time Travel can restore deleted rows for 7 days on the free plan. Privacy policies should allow for that.

## 6. Ingest Worker

| Endpoint | Purpose |
|---|---|
| `GET /r.js`, `GET /recorder-[hash].js` | Tracker files |
| `GET /v1/config/:siteKey` | Public site config, cached for 5 minutes |
| `POST /v1/events` | Session, page view, click, movement and custom event batch; 64 KB and 30 events at most |
| `POST /v1/replay/:siteKey/:sessionId/:pageviewId/:seq` | One replay chunk; 5 MB limit (5,000,000 bytes; every MB here is decimal); `?enc=gz` or `?enc=json` |
| `POST /v1/forget` | Delete the current session after opt-out |

### Request checks

1. The site key exists and the `Origin` header matches one of the site's allowed origins.
2. The user agent is not a known bot.
3. The body is under its size limit and IDs have the right format.
4. For events, every field passes its validator. Unknown fields are dropped.

The site key is public and `Origin` can be forged outside a browser, so these checks reduce junk data but do not prove it is genuine. The caps limit the damage.

### Replay chunks

1. In one D1 batch, add the chunk size to the session and to the daily total, but only if both stay under their caps.
2. If the session is unknown, return 404. If a cap is reached, return 413. The tracker then stops recording.
3. Write the body to R2 unchanged, without decompressing or parsing it.

R2 key: `replays/{siteId}/{sessionId}/{pageviewId}/{seq}.{json|gz}`, with `seq` zero-padded to 5 digits. The tracker sends the first event batch, which creates the session, before the first chunk.

### Retries

Every event batch repeats its session and its page view, so a lost first batch loses no later data. Clients generate all row IDs and the server ignores duplicates. Page view totals are sent as running totals and stored with `MAX`. Session totals are recalculated from page views, never incremented. A retried chunk overwrites the same R2 object.

## 7. Data model (D1)

Times are UTC milliseconds. `local_day` is the date in the site's time zone, set on arrival; changing the time zone affects new data only.

| Table | Main columns |
|---|---|
| `sites` | `id`, `name`, `public_key`, `origins`, `timezone`, `consent_mode`, `banner`, `mask_selectors`, `block_selectors`, `allowed_params`, `archived_at` |
| `sessions` | `id`, `site_id`, `visitor_id?`, `is_returning`, `started_at`, `last_seen_at`, `local_day`, `entry_path`, `exit_path`, `referrer_host`, `utm_source`, `utm_medium`, `utm_campaign`, `country`, `device`, `browser`, `os`, `pageview_count`, `active_ms`, `rage_count`, `dead_count`, `quick_back_count`, `replay_bytes`, `replay_chunks` |
| `pageviews` | `id`, `site_id`, `session_id?`, `path`, `started_at`, `local_day`, `is_entry`, `referrer_host`, `utm_*`, `country`, `device`, `active_ms`, `max_scroll_pct`, `doc_w`, `doc_h`, `view_h`, `has_snapshot` |
| `clicks` | `id`, `site_id`, `session_id`, `pageview_id`, `path`, `ts`, `device`, `selector`, `rel_x`, `rel_y`, `page_x_pct`, `page_y`, `is_rage`, `is_dead` |
| `move_grids` | `pageview_id`, `site_id`, `path`, `device`, `local_day`, `cells`, `samples` |
| `events` | `id`, `site_id`, `session_id`, `pageview_id`, `ts`, `local_day`, `name`, `source` (`code` or `click`), `props` |
| `click_events` | `id`, `site_id`, `name`, `selector`, `created_at` |
| `funnels` | `id`, `site_id`, `name`, `steps`, `created_at` |
| `usage_daily` | `day`, `replay_bytes`, `replay_chunks` |
| `cleanups` | `ran_at`, `deleted` |

Starting indexes:

- `sessions(site_id, started_at)`
- `sessions(visitor_id)`, only where it is set
- `pageviews(site_id, local_day)` and `pageviews(session_id)`
- `clicks(site_id, path, ts)` and `clicks(session_id)`
- `move_grids(site_id, path, local_day)`
- `events(site_id, name, ts)` and `events(session_id)`

Device type by viewport width: mobile below 768 px, tablet 768 to 1023 px, desktop from 1024 px.

## 8. Dashboard

Every page has a site switcher and a date range (today, 7 days, 30 days, 90 days, 12 months, custom). The Sites page and the player leave the dates out, because they change nothing there. Everything chosen is kept in the URL.

### Sites

- Add, edit and archive sites.
- Copy the install snippet, and see when data last arrived.
- Set the consent mode, banner, masking, allowed URL parameters and time zone.
- See replay storage, D1 size and today's intake against the free limits.

### Recordings

- List of sessions, newest first: time, country, device, entry page, pages, active time, signals.
- Filters: page visited (exact path, or one `*` wildcard), date, device, country, referrer, active time, returning visitor, and each frustration signal.
- Pages of 50 using a cursor.

### Replay player

- Play, pause, seek, 1x to 8x speed, and skip inactivity (on by default).
- Timeline markers for page changes, rage clicks, dead clicks and quick backs.
- Side panel listing pages and events; selecting one jumps to it.
- Previous and next session within the current filter, and buttons that delete the session or everything of its visitor ID.

The browser downloads and decompresses the chunks, merges them by time, and passes them to rrweb's player. Playback starts once the first page view has loaded. The rest is added while it plays. A missing chunk shows a "gap in recording" marker instead of failing.

Images and fonts load from the live site, so an old replay can look different if those files changed.

### Heatmaps

- Choose a page, device type, and click, movement or scroll view.
- Background: the full snapshot from the newest matching page view that still has a replay, shown in a sandboxed iframe.
- **Clicks** are placed by finding the stored selector in the snapshot. If it is missing, the page position is used, and the number placed that way is shown. Selecting an element shows its clicks and share of the total. Rage and dead clicks can be shown alone.
- **Movement** adds up the grids, of the newest 500 page views at most.
- **Scroll** shows the share of page views reaching each depth and marks the average first screen.
- Below 30 page views, a small-sample notice appears.

### Analytics

| Metric | Definition |
|---|---|
| Page views | Count of page view rows |
| Visits | Sessions, plus anonymous entry page views (those with no referrer or an external one) |
| Known visitors | Distinct visitor IDs; labeled "consented visitors only" |
| Returning share | Returning sessions divided by sessions with a visitor ID |
| Pages per visit | Page views divided by visits |
| Active time | Median per session |
| Bounce rate | Sessions with one page view and under 10 seconds of active time |

The overview has a daily chart, comparison with the previous period, and tables of top pages, entry pages, referrers, campaigns, countries, devices and browsers. It also shows what share of visits is anonymous, because those are missing from session-based metrics.

### Events and funnels

- List of custom and click events with counts.
- Create a click event from a name and CSS selector, with a preview of matches on the latest snapshot.
- A funnel has 2 to 8 ordered steps: a page (exact path, or one `*` wildcard), a custom event or a click event.
- A session passes a step if it happens after the previous step. Other actions may come between.
- Results show sessions, conversion, drop-off and median time for each step, by device or referrer.
- "Watch drop-offs" opens Recordings filtered to sessions that stopped at a step.
- Funnels work on past data, but a click event has no data from before it was created.

### Read API

Routes under `/api`: `sites`, `sessions`, `sessions/:id` (with its neighbors in a filtered list), `sessions/:id/chunks/:pageviewId/:seq`, `visitors/:id` (delete only), `heatmap`, `stats`, `events`, `click-events`, `funnels` and `usage`. Each checks the admin's identity, validates input, and requires a site and date range where relevant. Replay chunks are streamed from R2 as stored.

## 9. Security

- Cloudflare Access covers the whole dashboard host. The API also verifies the Access token's signature, audience and expiry, so a routing mistake does not expose data.
- Alternative addresses for the dashboard Worker, such as `workers.dev` and preview URLs, are disabled or covered by Access. Preview URLs are off for the ingest Worker too, so that an old version cannot be used after a fix.
- Changes require a same-origin request, which the API reads from the `Sec-Fetch-Site` header.
- Everything collected is untrusted. Replays and heatmap backgrounds render in iframes without script permission, and the dashboard has a strict Content Security Policy: only its own scripts run, with a hash for each one written into a page. Styles, images and fonts may come from any HTTPS address, because the frame of a replay inherits the policy.
- SQL always uses bound parameters.
- Secrets are stored as Worker secrets, never in the repo.

## 10. Public demo

- The dashboard code deployed as a separate Worker with its own D1 database and R2 bucket. It has no binding to real data.
- `DEMO=true` turns off sign-in and rejects every change on the server, not just in the UI. One build setting, `RETRACE_DEMO`, sets it together with the Worker's name, database and bucket, so no build can be open to everyone and hold real data.
- Playwright creates the recordings by running scripted visits against `apps/sample-site` with the real tracker. They are kept in `demo/recordings`. A seed script adds a history of 90 days, made from the same visits, and is the only thing that writes to the demo.
- "Now" is fixed at the seed date, `DEMO_NOW` in `config/resources.ts`, so the demo never looks empty. The demo bucket has no expiry rule.
- A banner says that all data is generated.

## 11. Quality targets

| Area | Target |
|---|---|
| Worker CPU | 90th percentile under 10 ms on every route, and no request ended by Cloudflare for its CPU time |
| Host page | No measurable layout shift; no main-thread task over 50 ms from the core script |
| Dashboard API | Under 500 ms for a 30-day range at 12 months of data |
| Replay start | Under 3 seconds for a 5-minute session on broadband |
| Browsers | Current and previous versions of Chrome, Edge, Firefox and Safari |
| Accessibility | Dashboard and banner usable by keyboard, with WCAG AA contrast |

### Tests

- **Unit:** validators, URL scrubbing, consent states, signals, funnel logic.
- **Worker:** ingest against local D1 and R2, including retries, caps, bad origins and oversized bodies.
- **Browser:** scripted visits in Chromium, Firefox and WebKit, checked through to playback.
- **Privacy, blocking release:** type known strings into every input type and put one in a query string, then search all stored rows and decompressed chunks. Any match fails the build. Separate tests confirm that each consent mode sends nothing it should not.

## 12. Milestones

Each one ends in something that works.

Work starts with a thin local slice through milestones 1 and 2: record one visit and watch it. The task list, with a check for each task, is in [TODO.md](TODO.md).

**0. Prove the platform**
- Deploy a vinext app that reads D1 and R2 behind Access, and an ingest Worker with a cron.
- Done when real CPU times are measured and the vinext decision in section 3 is made.
- Status: deployed and measured on 2026-12-28; vinext stays. The first daily cleanup on Cloudflare was confirmed on 2026-12-29.

**1. Capture**
- Tracker, consent modes, banner, masking, ingestion, caps and retention.
- Done when the privacy tests pass and one real site has sent data for a week within the limits.

**2. Replay**
- Site settings, recordings list, filters, player and frustration signals.
- Done when a multi-page visit plays from start to finish with correct markers.

**3. Heatmaps**
- Click, movement and scroll views on recorded snapshots.
- Done when scripted clicks appear on the right elements at all three device sizes.

**4. Analytics and funnels**
- Overview, events, click events and funnels.
- Done when every figure matches a hand-counted test dataset.

**5. Demo and polish**
- Demo data and deployment, accessibility pass, README with architecture notes.
- Done when the demo is public and has been confirmed to hold no real data.

## 13. Launch decisions

### Settled by the owner on 2026-12-29

| Topic | Decision |
|---|---|
| Visitor locations | Every site is treated as having EU or UK visitors, so none uses `record` |
| Consent mode | `split` on every site: anonymous page counts until the visitor accepts |
| Addresses | The free `workers.dev` addresses for ingest, dashboard and demo. No domain is on Cloudflare yet; one can be added later |
| Banner | The built-in English text for `split`, with Accept, Decline and a link to the site's privacy policy. It can be changed per site |
| Pages with personal data | The script stays on, and the personal parts are marked with `rr-mask` or `rr-block` |
| Site details | This repository is public, so real domains, time zones and page lists stay out of it. They go in the dashboard and in `CLAUDE.local.md`, which Git ignores |

### Privacy policy

Before a site is connected, its privacy policy must be linked from the banner and say:

- that page views are counted anonymously before a choice, with nothing stored on the device
- that after accepting, clicks, movement, scrolling and the pages as shown are recorded, but not what is typed
- that country, browser, system and device type are stored, and the IP address is not
- that after accepting, a random ID on the device recognizes returning visits for up to 12 months
- that recordings are deleted after 30 days and statistics after 12 months
- that anything deleted from the database, also on request, can still be restored for 7 days
- that Cloudflare stores the data for the site's owner
- how to change the choice later, which needs a link or button that calls `retrace.consent.open()`

This is a list of facts to cover, not legal advice.

### Still open

1. **The sites:** which one to connect first, its time zone, and its pages with forms or personal data.
2. **The name.** "Retrace" has not been checked for conflicts.

## Sources

- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/) and [object lifecycles](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)
- [Next.js on Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) and [vinext](https://github.com/cloudflare/vinext)
- [rrweb guide](https://github.com/rrweb-io/rrweb/blob/master/guide.md)
