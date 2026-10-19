# Google Analytics (GA4) in RankLens: the plan

Written 2026-10-19 for Kalraj. Three build sessions use it: **GA-1 Foundation**, then **GA-2 After the click** and **GA-3 Channels and
safety** in parallel (prompts: `docs/PROMPT-GA4-SESSION-1.md`, `-2.md`, `-3.md`). The PM session ("RankLens General Builder") reviews,
tests, merges, deploys and checks every step live. If the plan has to change, change this file and say so. Never change only the code.

## 1. Why, in one line
Search Console stops at the click. Analytics shows what happened after it: did they stay, call, send the form, book. With both,
RankLens can say which keywords and pages bring **leads**, not just visits, and prove the work in reports.

## 2. What it does for Kalraj (the features)
Each item names the screen it lives on. Nothing gets its own "Analytics" page: the numbers go where the question is asked (§9).

| # | Feature | Where | Session |
|---|---|---|---|
| F1 | Connect Google Analytics (same Google login, one more permission) and pick each client's GA4 property | Imports | GA-1 |
| F2 | "What counts as a lead" per client: ticks GA4 key events (calls, forms, quotes, bookings) | Imports, beside the property | GA-1 |
| F3 | Daily store of visits and leads, all history Google has, backed up like Search Console | server | GA-1 |
| F4 | Claude reads it all (status, pages, channels, leads, cities) and connects only after the owner's yes | MCP | GA-1 |
| F5 | "Tracking stopped" and "leads stopped" alerts (the tag fell off after a site edit, a form broke) | Today's Focus, Portfolio, MCP | GA-1 (detect), GA-2 (show) |
| F6 | Each page: visits from Google, stayed %, leads, lead rate, next to clicks and position | Pages | GA-2 |
| F7 | The search funnel for a page or keyword: impressions → clicks → visits → leads | Search Console drawer | GA-2 |
| F8 | "Leads from Google" this month vs last, and the pages that bring them | Today's Focus | GA-2 |
| F9 | Leads per client and the trend, worst first | Portfolio | GA-2 |
| F10 | Reports: visits and leads from Google, start vs now (baseline), month by month (frozen summaries) | Reports, client report | GA-2 |
| F11 | Did a change bring leads: before/after visits and leads on the changed page | Did it work, What worked, Change Log | GA-2 |
| F12 | "Clicks but no leads": pages with many visits from Google and no leads become a fix-list item | Today's Focus, Issues | GA-2 |
| F13 | Two pages fighting for a keyword: which one brings leads (pick the winner) | Cannibalisation | GA-2 |
| F14 | Target page picker shows each page's leads (boost the page that converts) | Link Plan → Plan a link | GA-2 |
| F15 | Business Profile visits and leads (from the UTM-tagged website link), and which clients' profile link has no tag | Competitors → Business Profiles (the client's own profile and its drawer) | GA-3 |
| F16 | Real visits from ChatGPT, Perplexity, Gemini, Copilot, Claude, next to the AI answer checks | AI Visibility | GA-3 |
| F17 | Backlinks that send visitors (referral visits per linking site), and whether a bought link sent anyone | Backlinks (Domains, Links to a page), Link Plan | GA-3 |
| F18 | Visits and leads by city, next to the map grid and keywords by city | Local | GA-3 |
| F19 | Phone vs computer leads, next to the device the rank checks use | SERP Tracker setup hint, Pages | GA-3 |
| F20 | Tracking health check per client: tag seen, key events set, hosts seen, GBP link tagged, self-referrals | Imports (Analytics card) | GA-3 |

Not in this plan, and waiting for Kalraj's decision (§14): a dollar value per lead, sending page leads to LinkMap, Business Profile
calls and direction requests (a different Google API), Google Ads.

## 3. What Kalraj and his team do (owner steps)
1. **Google Cloud, once** (the project that holds the OAuth client RankLens uses): enable **Google Analytics Data API** and **Google
   Analytics Admin API**; on the OAuth consent screen add the scope `https://www.googleapis.com/auth/analytics.readonly`.
   GA-1 writes the click-by-click steps in `docs/GA4-SETUP.md`.
2. **After GA-1 is live:** Imports → **Reconnect Google**, and leave both permissions ticked (Search Console and Analytics).
   Search Console keeps working whatever is ticked.
3. **Team:** add the connected Google account as **Viewer** on each client's GA4 property. Imports lists which clients still need it.
4. **Kalraj connects each client's property** in Imports (or tells Claude "yes" for each one). Claude never connects on its own.
5. **Kalraj ticks what counts as a lead** per client (default: the property's GA4 key events).
6. **Team:** tag each Business Profile website link with UTM (`?utm_source=GBP&utm_medium=organic`). Imports lists the untagged ones.
7. **In GA4, per client (team):** key events for phone-number clicks, form sends, quote and booking clicks. Without them Analytics
   shows visits but no leads, and RankLens says so (F20).

## 4. Google's side (facts the build relies on)
- **Permission:** `analytics.readonly`. Read only. Added to the existing Google connection (`companion/gsc.mjs`), never a second login.
  Google's granular consent lets the owner untick a permission: the token's granted scopes are read from the token response and
  stored, Search Console keeps working without Analytics, and Imports says "Analytics permission not granted: Reconnect Google".
- **Admin API** (`analyticsadmin.googleapis.com/v1beta`): `accountSummaries.list` (the properties the login can see),
  `properties.get` (time zone, currency, created), `properties/{id}/keyEvents` (the key events), `dataStreams` (the web stream's
  default URI, used to match a property to a client's domain).
- **Data API** (`analyticsdata.googleapis.com/v1beta/properties/{id}:runReport`), `returnPropertyQuota: true` on every call.
  - Quota per property (standard): 200,000 core tokens a day, 40,000 an hour, 10 at once. Small shops use a few hundred a day. The
    store records the quota Google returns and stops a property's pass when under 10% is left.
  - Up to 9 dimensions, 10 metrics, 250,000 rows a page (page through with `offset`).
  - History: standard reports go back to when the property started collecting (not limited by the "data retention" setting, which
    only affects explorations). The first pass fetches all of it, in 30-day chunks, oldest last (newest first, so screens fill fast).
  - Freshness: a day keeps changing for up to 72 hours. Fetch yesterday and re-fetch the last 3 days each pass; a day is final after 4.
  - A day is the **property's** day (its time zone). Search Console days are Pacific. Show the time zone in the Analytics card.
  - Response flags: `metadata.dataLossFromOtherRow` (Google folded rare rows into "(other)"), `samplingMetadatas`,
    `subjectToThresholding`. Store them per client and day; numbers built on such days show "approx." with the reason on hover.
- **Names:** "key events" (GA4 renamed "conversions" in 2024; metric `keyEvents`, per event `keyEvents:<name>`).
- **Users are not additive** across days or pages. RankLens shows **visits (sessions)**, never summed users.

## 5. Data model
### 5.1 The client's record (vault, `project`)
`project.ga4 = { propertyId: "123456789", name, timeZone, currency, hosts: ["precisiontintga.com"], leadEvents: ["click_call", ...] | null,
connectedAt, connectedBy: "operator" | "claude-after-yes" }`. `leadEvents: null` means "the property's key events". Written only by
the app (Imports) or by `connect_ga4_property` / `set_lead_events` after the owner's yes. Read by the server with
`vault.read(["project"])` (as `server/reportService.mjs` does), **not** through the companion registry: GSC's registry needs a browser
to push it, and Analytics must sync with no tab open.

### 5.2 The store: `$RANKLENS_STATE_DIR/ga4/ga4.sqlite` (`server/ga4Store.mjs`, `node:sqlite`, WAL)
Raw GA4 dimensions are stored; channels are classified on read (§6), so a better classifier never needs a re-fetch.
- `client(client TEXT PK, property_id, name, time_zone, currency, hosts_json, created_day, tracked INT, since)`
- `fetched(client, day, at, final INT, flags_json)`: flags = other-row, sampled, thresholded.
- `d_traffic(client, day, page_key, source, medium, device, sessions, engaged, eng_sec, key_events)`
- `d_event(client, day, page_key, source, medium, event, count)`: only key events and lead candidates (§6.3).
- `d_city(client, day, city, region, country, source, medium, sessions, engaged, key_events)`
- `hosts_seen(client, host, first_day, last_day, sessions)`: hosts that are not the client's (booking subdomains, staging, spam).
- `quota(client, day, tokens_used, tokens_left)`
- `deleted_client(client, at)`: like GSC's `deleted_site`. Deleting a client's GA4 data is owner-only and asks twice; no new delete
  button is added anywhere in this plan (the existing client purge removes it).
- Indexes on `(client, day)`, `(client, page_key, day)`, `(client, source, day)`.
- Size: about 300 rows a client a day → ~4M rows for 24 clients over 18 months. `server/sizeWatch.mjs` counts it.

### 5.3 Fetch requests (per client per chunk; dimension filter `hostName` in the client's hosts)
1. Traffic: dims `date, hostName, landingPage, sessionSource, sessionMedium, deviceCategory`; metrics `sessions, engagedSessions,
   userEngagementDuration, keyEvents`.
2. Events: dims `date, hostName, landingPage, sessionSource, sessionMedium, eventName`; metrics `eventCount`; filter eventName in
   (key events ∪ lead candidates).
3. Cities: dims `date, hostName, city, region, country, sessionSource, sessionMedium`; metrics `sessions, engagedSessions, keyEvents`.
4. Hosts: dims `date, hostName`; metric `sessions`, no host filter (fills `hosts_seen`).

## 6. Shared rules (pure, erasable TypeScript in `src/lib/ga4/`, imported by the app, the server and the MCP)
The server imports `.ts` directly (Node 22 type stripping): **no enums, no parameter properties, no namespaces**.
### 6.1 `channels.ts`: `channelOf({ source, medium, campaign? })`
`google` (google / organic, not the profile), `profile` (Business Profile: utm source, medium or campaign naming gbp, gmb, google
business, google my business, maps; same words as `isBusinessProfileUrl` in `src/lib/rank/cannibalisation.ts`, which moves to this
file and is re-exported), `otherSearch` (bing, yahoo, duckduckgo, ecosia, brave), `ai` (chatgpt.com, chat.openai.com, perplexity.ai,
gemini.google.com, bard.google.com, copilot.microsoft.com, bing copilot, claude.ai, meta.ai, poe.com, you.com, deepseek.com,
grok.com), `paid` (medium cpc, ppc, paid*, display), `social`, `email`, `referral`, `direct` ("(direct)" / "(none)"), `other`.
Word labels: "Google search", "Business Profile", "Other search", "AI assistants", "Ads", "Social", "Email", "Other websites",
"Direct", "Other". A table test covers 60+ real source/medium pairs.
### 6.2 `pageKey.ts`: one join key for GSC pages and GA4 landing pages
`pageJoinKey(urlOrHostAndPath)`: lowercase host without `www.`, path decoded, query and hash dropped, trailing slash kept as one
form, `index.html` dropped. GSC's `https://www.x.com/ppf/?utm_source=GBP` and GA4's `x.com` + `/ppf/` give the same key. Tested
against the GSC page keys in use (`src/lib/backlinks/urlKey.ts`) so a page never splits in two.
### 6.3 `leads.ts`
`leadEventsOf(project, propertyKeyEvents)`, `isLeadCandidate(eventName)` (call, phone, tel, form, submit, quote, book, appointment,
lead, contact, whatsapp, sms, directions), `leadsFrom(rows, leadEvents)`. Changing the lead events changes every past number the
same way (leads are computed on read).
### 6.4 `numbers.ts`
`stayedRate = engaged / sessions`, `leadRate = leads / sessions`, safe at zero. One function per number, used by every screen and
the MCP, so a number reads the same everywhere (a test compares the app's and the MCP's answers for one fixture).

## 7. Server (GA-1)
- `server/ga4Store.mjs` (schema, reads, `backupTo`), `server/ga4Ingest.mjs` (the pass: every 6 hours, first 3 minutes after boot,
  `RANKLENS_GA4_INGEST=0` turns it off; fetch days missing + last 3; newest first; per-client lock; backoff on 429/5xx with jitter;
  one client at a time, 10 calls at most in flight), `server/ga4Google.mjs` (Admin and Data API calls with the shared token),
  `server/ga4Api.mjs` (routes §7.1), `server/ga4Alerts.mjs` (§7.2). Reads and writes go through worker threads like GSC
  (`gscWriter`/`gscReader` pattern) because the disk is throttled.
- **Backups:** add `ga4.sqlite` to the daily local backup (`gsc/backups` pattern, keep 7) and to the offsite R2 set
  (`server/offsiteBackup.mjs`), restore test included. `docs/RESTORE.md` gets the line.
- **Status:** `/api/gsc/status`'s `google` gains `scopes` and `analytics: { granted }`; nothing else in it changes.
- **The token:** `companion/gsc.mjs` asks for both scopes (`include_granted_scopes=true`), stores the granted scopes beside the
  refresh token, and exposes `hasScope()`. A token from before (Search Console only) keeps working for Search Console.
### 7.1 Routes (`/api/ga4/…`, signed in; POST rate-limited like GSC)
`status` (Google permission, per client: property, tracked, last pass, stored from/through, days missing, flags, last error, quota),
`properties` (what the login can see, each matched to a client by domain), `GET/POST connect` (preview, then connect: writes
`project.ga4` through the vault, never silently), `key-events?client=`, `POST lead-events`, `summary`, `pages`, `channels`,
`events`, `cities`, `series`, `fleet`, `alerts`, `health?client=` (F20), `POST refresh`. Each read takes `client`, `start`, `end`
(the app's report period), returns `{ range, timeZone, approx: [...days with flags], rows }`. Documented in this file's appendix by
GA-1 before GA-2/GA-3 start; that appendix is the contract.
### 7.2 Alerts (detected in GA-1, shown in GA-2)
`tracking-stopped` (sessions under 10% of the 28-day daily median for 2 days on a client that had ≥ 20 a day), `leads-stopped`
(lead events at 0 for 7 days where the 28 days before had ≥ 5), `new-host` (a host not the client's sends > 5% of visits),
`permission-lost`, `sync-failing`. Each says what to check, in plain words.

## 8. MCP (Claude)
New file per session, names fixed now so they don't clash:
- GA-1 `mcp/tools/ga4.mjs`: `ga4_status`, `ga4_properties`, `connect_ga4_property` (dry run first; the standing rule: only after
  the owner's yes), `set_lead_events` (dry run first, owner's yes), `ga4_summary`, `ga4_pages`, `ga4_channels`, `ga4_leads`,
  `ga4_cities`, `ga4_sync_now`.
- GA-2 `mcp/tools/ga4Funnel.mjs`: `search_funnel` (keyword or page: impressions → clicks → visits → leads), `pages_without_leads`,
  `change_leads` (before/after for a change).
- GA-3 `mcp/tools/ga4Channels.mjs`: `profile_visits`, `ai_visits`, `link_visitors`, `tracking_health`.
- **The 14 LinkMap-frozen tools are not touched** (`FROZEN_FOR_LINKMAP`, `mcp/toolkit.mjs`). New fields go only in new tools.
- `mcp/instructions.mjs`: Analytics is connected only by the owner; setup reads all stored Analytics days (as Search Console);
  "leads" means the client's chosen lead events; say "approx." when a day is flagged. `test/mcp_instructions_check.mjs` checks the
  tools it names exist.

## 9. How it looks (it must not feel bolted on)
- **No Analytics page, no banners, no nagging.** The numbers join the screens that already answer the question.
- **Absent, not empty.** A client without GA4 shows exactly what it shows today: no empty columns, no "connect" prompts in tables.
  The one invitation lives in Imports (and a quiet one-line hint in the Pages column picker).
- **Plain words:** Visits, Stayed, Leads, Lead rate, "From Google search", "From your Business Profile", "From AI assistants".
  The GA4 term goes in the hover ("Sessions in Google Analytics").
- **Same period everywhere:** Analytics follows the report period picker. If Analytics starts later than the period, the card says
  "Analytics from 3 Mar 2026" instead of showing a fake zero.
- **Same number everywhere:** one read and one formula per number (§6.4).
- **Design system:** `docs/DESIGN-SYSTEM.md`, the shared kit, `test/ui_consistency_check.mjs` must pass with no new allowlist entry.
  Tables: new columns sized to fit, the less-used ones `defaultHidden`; phone cards get the same numbers; no sideways page scroll at
  1280, 800 and 390 px.
- **One request per screen**, never one per row. Loading shows the existing skeletons; an error says what to do.
- **The Analytics card in Imports** sits under the Search Console card and copies its layout: Google permission state, then a table
  of clients (property, matched by domain, Connect, What counts as a lead, last pass, health). Connect shows a preview first.

## 10. Order of work
1. **GA-1 Foundation**, alone. Deploy. Kalraj reconnects Google and connects one client (Precision). PM checks a full pass live:
   history fetched, numbers match GA4's own report for 3 sample days (within 1%), backups include ga4.sqlite, MCP answers.
2. **GA-2 After the click** and **GA-3 Channels and safety**, in parallel, against the appendix contract. Each pushes its branch;
   the PM merges one at a time, tests, deploys, checks live.
3. **Close-out (PM):** the blueprint, `docs/SWITCHES.md`, `docs/MCP-TOOLS.md`, `docs/DATA-PLAN.md` updated; a sweep of every
   touched screen at 1280/800/390, light and dark; Kalraj shown each feature.

## 11. File ownership (no two sessions edit the same file)
- **GA-1:** `companion/gsc.mjs` (scope only), `server/ga4*.mjs` (new), `server/offsiteBackup.mjs` (the ga4 line), `server/index.mjs`
  (mount + timers: one block), `server/sizeWatch.mjs` (one line), `src/lib/ga4/*` (new), `src/lib/projects.ts` (`setGa4Property`),
  `src/lib/db.ts` (the `ga4` field type), `src/components/Ga4Connect.tsx` (new), `src/views/Imports.tsx` (one line placing it), the three stubs
  (`server/ga4ApiScreens.mjs`, `server/ga4ApiChannels.mjs`, `src/components/Ga4Health.tsx`: created empty, then owned by GA-2/GA-3),
  `mcp/tools/ga4.mjs`, `mcp/server.mjs` (one register line), `mcp/instructions.mjs`, `docs/GA4-SETUP.md`, this file's appendix.
- **GA-2:** `src/views/Pages.tsx`, `src/components/DetailDrawer.tsx`, `src/views/TodaysFocus.tsx`, `src/views/Portfolio.tsx`,
  `src/views/Reports.tsx` + `src/views/reports/*`, `src/lib/report/*`, `mcp/tools/clientReport.mjs`, `mcp/tools/reportSnapshot.mjs`,
  `src/views/work/DidItWork.tsx`, `src/views/WhatWorked.tsx`, `src/views/timeline/*`, `src/views/Cannibalisation.tsx`,
  `src/views/linkplan/TargetPagePicker.tsx`, `src/views/Issues.tsx` (the new issue kind), new `src/views/ga4/*` shared bits,
  `server/ga4ApiScreens.mjs` (GA-1 creates the stub and mounts it; GA-2 fills it), `mcp/tools/ga4Funnel.mjs`.
- **GA-3:** `src/views/Locations.tsx` + `src/views/local/*`, `src/views/competitors/BusinessProfiles.tsx` +
  `src/views/competitors/BusinessDrawer.tsx`, `src/views/AiVisibility.tsx` + `src/views/ai/*`,
  `src/views/backlinks/Domains.tsx`, `src/views/backlinks/PageLinks.tsx`, `src/views/backlinks/columns.tsx`,
  `src/views/LinkPlan.tsx` + `src/views/linkplan/LinkResults.tsx`, `src/views/rank/TrackingSetup.tsx` (device hint),
  `src/components/Ga4Health.tsx` and `server/ga4ApiChannels.mjs` (GA-1 creates both stubs and places them; GA-3 fills them),
  `mcp/tools/ga4Channels.mjs`.
- A file not on your list: report the change needed to the PM, don't make it.

## 12. Never break (checked by tests and by the PM before each merge)
- Search Console: connect, sync, every GSC screen and MCP tool work exactly as before, with an old token (no Analytics scope), a new
  token with both, and a token where the owner unticked Analytics (`test/ga4_scope_check.mjs`).
- The 14 frozen LinkMap tools return byte-identical shapes (an existing snapshot test, or one is added).
- Root dependencies only (`test/server_deps_check.mjs`): GA4 calls use `fetch`, no Google SDK.
- No loopback self-calls (`test/in_process_fetch_check.mjs`).
- No new `delete` feature anywhere; nothing measured is ever trimmed.
- Clients never mix (the SoFloSuds-in-808 bug class): every read is keyed by client id; a test switches clients mid-load.
- A client with no GA4 renders exactly as before (snapshot of the Pages and Today's Focus DOM with and without).
- `test/ui_consistency_check.mjs` with no new allowlist entries.

## 13. Tests each session writes
- GA-1: `ga4_channels_check.ts` (60+ pairs), `ga4_pagekey_check.ts` (joins with GSC keys), `ga4_leads_check.ts`,
  `ga4_store_check.mjs` (fake Google: history in chunks, re-fetch last 3 days, final after 4, flags, quota stop, 429 backoff, two
  clients never mix, restart mid-pass), `ga4_scope_check.mjs` (§12 first point), `ga4_api_check.mjs` (every route on a throwaway
  server), `mcp_ga4_check.mjs` (tools, dry runs, refusals: connect without yes is a dry run only), `ga4_alerts_check.mjs`,
  `ga4_backup_check.mjs` (in the local and offsite sets).
- GA-2: `ga4_funnel_check.mjs`, `ga4_report_check.mjs` (baseline and monthly summary carry GA4 when connected, unchanged when not;
  an old frozen baseline still reads), `ga4_screens_check.mjs` (headless: Pages, Today, drawer with and without GA4; no sideways
  scroll at 1280/800/390), `mcp_ga4_funnel_check.mjs`.
- GA-3: `ga4_profile_check.mjs` (UTM detection incl. untagged links), `ga4_ai_visits_check.mjs`, `ga4_link_visitors_check.mjs`
  (referral host ↔ backlink domain key match), `ga4_health_check.mjs`, `mcp_ga4_channels_check.mjs`.
- Laptop sessions write tests and may run their **own new test files one at a time**; the PM runs the full suite, tsc and the browser.

## 14. Decisions waiting for Kalraj (not built until he says)
1. A dollar value per lead per client (reports would show "about $X of leads from Google").
2. Sending page leads to LinkMap (needs the LinkMap PM's agreement; adds fields only).
3. Business Profile calls, direction requests and website clicks (Google Business Profile Performance API: another permission,
   `business.manage`, and Google's approval for the API).
4. Google Ads cost per lead.

## 15. Bugs found along the way
Each session lists here what it found outside its own work (screen, steps, what's wrong), fixes those in its own files, and reports
the rest to the PM.

## Appendix: the API contract (GA-1 fills this in before GA-2 and GA-3 start)
