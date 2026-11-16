# The RankLens Blueprint

One map of RankLens for two readers: **Kalraj**, and **Claude** (Claude Desktop through the RankLens MCP, and every Claude SEO
session).
- Every page has its own section: what it's for, where its numbers come from, every control on it, how to use it, the MCP tools
  that do the same thing, and what the MCP can't do yet.
- The list of everything the app can do but Claude can't sits at the end: [What Claude can't do yet](#what-claude-cant-do-yet).

*Written 2026-10-14 from the code, not from memory. When the app changes, update the page's section in the same change.*

*How every page, table, card, button and chart should look and behave: [docs/DESIGN-SYSTEM.md](DESIGN-SYSTEM.md). Where today's pages still break it: [docs/UI-AUDIT.md](UI-AUDIT.md).*

## How RankLens fits together

**Clients.** Every client is a project: name, website, Google Search Console property, business profile, services, cities, and
tracked keywords. Pick one in the sidebar's client switcher; every page shows that client.

**Where the data lives:**

| Store | What's in it | Where |
|---|---|---|
| The vault | What you and Claude type and decide: clients, keywords, services, work items, Link Plan, issues, notes, settings | On the server; each browser keeps a synced copy (the sync status line at the bottom of the sidebar says if it's saved) |
| Search Console store | Google's own clicks, impressions and average positions, every day, for connected clients | Server database, synced in the background |
| Market store | Every SERP check (results page, map pack, AI Overview), map grid scans, competitor backlinks, business-profile reads, LinkMap's internal-link posts, page patches | Server database |
| AI store | Every AI answer (ChatGPT, Gemini, AI Overview, AI Mode, Copilot; questions and keywords) | Server database |
| History, costs, reports | Issue history, the cost ledger, monthly report drafts and approved reports | Server databases |

Everything is backed up daily to off-site storage and kept at least a year.

**Times.** The server stores every moment in UTC. People read them in one zone, yours (default Pacific; Imports → Keys and tokens →
Time zone), with its label: "Thu 15 Oct, 2:29 PM PDT". Claude's reads keep the ISO (UTC) field and add the same moment in your zone
(`atLocal`, or a `…Local` twin of each `…At` field, and `timeZone`).

**What runs on its own** (per client, only when switched on):
- SERP checks of the tracked keywords (daily, weekly or monthly);
- the map pack top 10;
- map grid scans;
- AI tracking (questions and keywords);
- business-profile reads;
- monthly competitor backlink pulls;
- keyword volumes;
- weekly page watch;
- Google's index check (URL Inspection);
- monthly report drafts on the 4th.

What's on, what it costs and how to switch it: `docs/SWITCHES.md`, and each page's section below.

**Connected systems:**
- **LinkMap:** the site crawler and page scorer. It runs on Kalraj's Mac and talks to RankLens through the API in
  `docs/LINKMAP-API-CONTRACT.md`. It sends findings (issues), decisions (page changes, site plan) and internal-link summaries. It
  reads keywords, competitors, backlinks, AI answers and core services.
- **Jev:** LinkMap's AI decision-maker. Its business-profile decisions come back as Decisions cards marked owner only.
- **CloudPush:** the cloud sites and blogs. **It is not connected to RankLens.** The cloud-blog drip and the G-Stack after a
  profile change are notes only (`docs/GBP-BOOST-NOTES.md`).
- **DataForSEO:** pays for the SERP checks, the map grid, AI answers, backlinks and business profiles. Ahrefs and Semrush are
  used through their own exports or API keys.

## The rules (for people and Claude)
1. **Nothing paid runs without a yes.** Every paid action shows its price first and needs a second click (in the MCP:
   `dryRun`/estimate first, then `confirm: true`). Daily spend ceilings on the server stop anything past them. Claude asks Kalraj
   before spending.
2. **Only Kalraj connects Google Search Console.** In the app (Imports), or with `connect_gsc_property` after his yes. Claude never
   connects a property on its own.
3. **Keys and passwords are typed by Kalraj, in the app.** The MCP has no tool that sets an API key.
4. **No disavow, ever.** No tool, plan, issue or move suggests one, and the MCP can't queue one. (The Backlinks Action Queue still has an older manual "Mark for disavow" and file export; it is described there as it is.)
5. **Nothing is deleted for good.** "Drop", "trash" and "set aside" keep the record. Permanent deletes are the owner's, in the
   app.
6. **Client-facing text** (reports, profile fields, schema) follows the hard rules (no agency name, nothing invented) and passes
   the guard before it's shown or sent. Drafts wait for Kalraj's approval; Claude never approves a report.
7. **Numbers say where they come from:** which check, where it was searched from, which date. Estimates are labelled as
   estimates.

## Glossary
- **Tracked keyword:** a search the client wants to win. It has a target page, a place, a device, a tier (money or supporting) and
  up to 10 chosen competitors.
- **SERP check (SERP check):** one paid look at Google's results for a search at a place, saved whole. SERP Explorer shows
  them; SERP Tracker follows the positions.
- **Map pack:** the 3 businesses with the map at the top of Google. **Map grid:** the same search run from a grid of points across
  the area, showing where on the map the shop shows up.
- **AI · questions:** questions a customer asks a chatbot. **AI · keyword:** the keyword itself typed into AI Mode and the chat
  assistants. **AI Overview:** Google's AI box on the keyword's results page.
- **Market:** one service in one area ("PPF · Naples"), measured in every place a customer finds a shop.
- **Core service:** a service the client most wants to win (ticked on the Services screen). Its **main keyword** is the one its
  competitors are chosen on.
- **Work item:** a planned or done piece of work (Work Plan). **Issue:** a problem found on the site (Issues). **Link Plan
  item:** a planned backlink (bought, earned or citation).
- **Decision card:** a change LinkMap or Jev proposes. The owner adds it to the Work Plan or dismisses it.
- **Did it work?:** after a change, RankLens compares the 28 days after with the 28 before (Search Console, rank checks, map, AI),
  against the keywords that weren't touched. It's a pattern, not proof.

---

## Contents

- [How RankLens fits together](#how-ranklens-fits-together) · [The rules](#the-rules-for-people-and-claude) · [Glossary](#glossary)
- **Part 1: the app shell, Portfolio, Today's Focus, Reports, Market**
- **Part 1 · The app, and the pages at the top**
  - [The app shell](#the-app-shell)
  - [Portfolio (`portfolio`)](#portfolio-portfolio)
  - [Today's Focus (`today`)](#todays-focus-today)
  - [Reports (`reports`)](#reports-reports)
- **Part 2 · Search & visibility**
  - [Market (`market`)](#market-market)
  - [SERP Tracker (`ranktracker`)](#serp-tracker-ranktracker)
  - [SERP Explorer (`serp`)](#serp-explorer-serp)
  - [GMB (`local`)](#gmb-local)
  - [Competitors (`competitors`)](#competitors-competitors)
  - [AI Visibility (`ai`)](#ai-visibility-ai)
- **Part 3 · Search Console data**
  - [Search Console keywords (`keywords`)](#search-console-keywords-keywords)
  - [Pages (`pages`)](#pages-pages)
  - [Cannibalisation (`cannibal`)](#cannibalisation-cannibal)
- **Part 4 · Improve & build**
  - [Issues (`issues`)](#issues-issues)
  - [Schema (`schema`)](#schema-schema)
  - [Backlinks (`backlinks`)](#backlinks-backlinks)
  - [Link Plan (`linkplan`)](#link-plan-linkplan)
  - [Monthly PR (`pr`)](#monthly-pr-pr)
- **Part 5 · Plan & deliver**
  - [Game Plan (`gameplan`)](#game-plan-gameplan)
  - [Work Plan (`workplan`)](#work-plan-workplan)
  - [Timeline (`timeline`)](#timeline-timeline)
- **Part 6 · Client setup**
  - [Client (`client`)](#client-client)
  - [Imports (`imports`)](#imports-imports)
- **Part 5: Agency pages (all clients) and pages outside the sidebar**
- **Part 7 · All clients and the agency**
  - [Link Marketplace (`marketplace`)](#link-marketplace-marketplace)
  - [Link spend (`linkspend`)](#link-spend-linkspend)
  - [Costs (`costs`)](#costs-costs)
  - [Requests (`requests`)](#requests-requests)
  - [What worked (`whatworked`)](#what-worked-whatworked)
  - [Work · all clients (`workacross`)](#work--all-clients-workacross)
  - [Campaigns (`campaigns`)](#campaigns-campaigns)
  - [Issues · all clients (`fleetissues`)](#issues--all-clients-fleetissues)
- **Part 8 · Outside the sidebar**
  - [Pages and controls outside the sidebar](#pages-and-controls-outside-the-sidebar)
- **[What Claude can't do yet](#what-claude-cant-do-yet)** · [MCP tools with no page](#mcp-tools-with-no-page) · [How to ask SEO Claude](#how-to-ask-seo-claude)

---

# Part 1: the app shell, Portfolio, Today's Focus, Reports, Market

Read from the code on 2026-10-14 (src/App.tsx, src/components/layout/*, src/components/CommandBar.tsx, src/views/Portfolio.tsx,
src/views/TodaysFocus.tsx, src/views/Reports.tsx, src/views/reports/*, src/views/Market.tsx, src/views/market/*). MCP tool names are
from docs/MCP-TOOLS.md.

# Part 1 · The app, and the pages at the top

## The app shell

**What it's for.** The frame around every page: the sidebar to pick a client and a page, the top bar to search, pick dates and log changes,
and the line at the bottom of the sidebar that says whether your data is backed up.

**Where the data comes from.**
- The client list and every client's records: this browser's copy, synced to the private RankLens vault on the server (free).
- The date range numbers: the server's Search Console store for connected clients (free); imported snapshots for clients without a property (free).
- The red and amber dots beside clients: the client's Search Console property and whether any days are stored (free).
- Sign-in: one password on the hosted app, kept in a signed cookie for 30 days (free).

**On the page.**
- *Sign in*
  - **Password + Sign in**: the only login screen. Five wrong tries locks you out for 15 minutes. There is no sign-out button in the app.
- *Sidebar: client switcher (the box at the top)*
  - **Client box**: shows the open client's name and domain, with a dot when Search Console needs a look (red = no property picked, so
    nothing syncs; amber = linked but never synced; no dot = fine). Click it to open the menu.
  - **Search client or domain…**: filters the list by name or domain. Enter opens the first match; Escape clears the box.
  - **Client list**: click a client to switch to it. Every page then shows that client.
  - **New project**: asks for a project name and an optional client domain, then creates the client and switches to it.
  - **Rename project**: change the name or the domain.
  - **Enrichment rules**: four tag lists: brand terms, services, service-area cities, competitor business names. **Suggest from SERP
    checks** offers business names seen in this client's map pack results; click one to add it. **Save** re-tags every keyword
    (branded, intent, place).
  - **Local grid places**: the client's real service area for the Local page's map grid. Add a place by name and two-letter state, remove
    one with the X, or **Suggest places from address & site pages**. **Save** stores the list.
  - **Export for MCP (JSON)**: downloads the client's data as a JSON file.
  - **Delete project**: moves the client to the trash after you type its name. Nothing is deleted yet; it is purged after 30 days.
  - **Trash section** (shown when something is in it): each trashed client with days left, a **Restore** button, and a **Delete
    permanently now** button. Permanent delete needs the name typed, saves a copy of every store to the off-server backup first (kept 13
    months), and stops if that copy fails.
- *Sidebar: page list*
  - **Top three**: Portfolio, Today's Focus, Reports.
  - **Groups**: Search & visibility (Market, SERP Tracker, SERP Explorer, GMB, Competitors, AI Visibility); Search Console data (Search
    Console keywords, Pages, Cannibalisation); Improve & build (Issues, Schema, Backlinks, Link Plan, Monthly PR); Plan & deliver (Game
    Plan, Work Plan, Timeline); Client setup (Client, Imports). Click a group title to fold it; this browser remembers which are folded.
    The group holding the page you're on always stays open.
  - **Work Plan number**: open work items planned for this month or earlier.
  - **All clients**: Link Marketplace, Link spend, Costs, Requests, What worked, Work · all clients, Campaigns, Issues · all clients. These do not
    change when you switch client.
  - **New project** button at the bottom: same as the menu item.
- *Sidebar: backup line (bottom)*
  - **Synced** (green): saved to the vault and shared with every browser.
  - **Saving…** / **Syncing…**: writing or reading right now.
  - **Backup failed — retrying…** (red): it keeps trying; your changes stay in this browser.
  - **Signed out — changes kept here**: your session ran out. Reload and sign in; do not clear site data.
  - **Save refused — needs review**, with a **Review** button: the save would remove a large share of stored rows (looks like a wiped
    browser, or a big delete). Review explains; OK saves it anyway, Cancel keeps it on hold.
  - **Backup unavailable — retrying**: the vault service can't be reached.
  - **New version — reload this tab**, with a **Reload** button: a newer RankLens was deployed; this tab stopped saving until reloaded.
  - No line at all, plus "100% local & private": a build with no vault.
  - **Hover the line** for a card: what is waiting to upload (tables and rows changed, the size of the whole save, about how big compressed),
    the last good save (when, how big), and the last refusal in plain words with what to do about it (too large, another device saved first,
    the backlink rows are being moved, this tab is an older version, signed out, offline…). Kept until a later save works, then greyed as resolved.
- *Top bar*
  - **Menu** (phones only): opens the sidebar as a drawer.
  - **Search or jump to… (⌘K / Ctrl+K)**: one box that jumps to any page, finds a keyword or a page of the open
    client (from the date range on screen) and opens its detail panel. Below 1280 px (a tablet, a phone) the bar keeps icons only (the
    search, the compare picker and Import show no words, the range its short form); the time-zone clock, the compare picker and the
    Change Log icon wait for 640 px, so nothing is pushed off a 375 px screen.
  - **Date range** (clients with Search Console): Last 24 hours, 3, 7, 14, 28 days, 3, 6, 12, 16 months, **All stored history**, or a
    **Custom range** with **Apply range**. Every window ends today. Nothing is copied: the server adds up the stored days. If the client
    was never synced it offers **Sync 16 months** (free).
  - **Snapshot picker** (clients without Search Console): pick which imported file the pages read.
  - **Compare**: with a date range, **Previous period** or **Same period last year**. With snapshots, **Auto (previous snapshot)** or a
    chosen one (a snapshot that overlaps the active one is refused and the automatic one is used; the label says "(auto)").
  - **Log a change** (clipboard icon): what changed on the site or profile (Title, Meta description, Content, Schema, Internal links,
    Google Business Profile, Technical, Other), the day, an optional page, keywords and note. Fills in the page or keyword the detail
    panel has open. Only the kind is needed. Refuses the word "disavow" and the agency's name.
  - **Change Log** (clock-history icon): opens the Timeline's Log for this client.
  - **Clock**: a small analogue dial with the date, the zone's name and its label ("Thu, Oct 15 · Pacific time · PDT"), in your time
    zone. It ticks each minute; on a narrow window only the dial shows. Set the zone under Imports → Keys and tokens → Time zone.
  - **Import**: opens the Imports page.
- *Back and forward*
  - Every page or client switch is one step in the browser's history, so the browser's back button, a trackpad swipe or Cmd+[ goes to the
    previous page (and its tab) instead of leaving RankLens. A form with unsaved edits asks before you leave.
  - Reloading the browser keeps you on the same client, page and tab (a tab the page no longer has opens its first tab).
- *Charts, graphs and bars* (every page; docs/PROMPT-INTERACTIVE-CHARTS.md)
  - Hover, or tap on a phone, any chart, sparkline or bar: a tooltip gives the exact numbers (the date in words, each series with its
    unit, or "38 of 120 links · 32%") under a crosshair or a highlighted bar. A tap elsewhere hides it; nothing needs hover.
  - Each chart can be focused (Tab): the arrow keys move point by point (Home, End), Enter opens what the point is about, Escape hides.
  - A legend item shows or hides its line (the last one shown stays). Time charts longer than 60 days get **30 d / 90 d / 6 m / 1 y /
    All** buttons, kept per chart while the page is open.
  - Click-through where it means something: a SERP check point opens that check; a Timeline point opens that day's events; a Work Plan
    progress segment or an anchor-type segment filters the list; a map grid trend point shows that scan; a map grid dot lists its top 10.
  - Free: nothing is read or bought by looking.

**How to use it.**
1. Sign in with the password.
2. Click the client box, type part of the name or domain, press Enter.
3. Pick a page from the sidebar, or press ⌘K and type the page, keyword or page address.
4. Set the date range and the comparison in the top bar; every Search Console page follows it.
5. After changing something on a client's site, click the clipboard icon and log it. The clock-history icon shows what was done, when and by whom.
6. Glance at the bottom line of the sidebar: green "Synced" means your work is saved on the server.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| List clients | `list_projects` | Read |
| Read a client's record (name, domain, terms, cities, places, exclusions) | `get_project` | Read |
| New project | `create_project` (dryRun first; never sets Search Console) | Write |
| Rename, change domain | `update_project` (name, domain), `set_project_domain` | Write |
| Enrichment rules (brand terms, services, cities, competitor names) | `update_project` (brandTerms, serviceTerms, cities, competitorNames; each list replaces the old one) | Write |
| Local grid places | `update_project` (localPlaces) | Write |
| Business Profile categories, hours | `update_project` (business.gbpPrimaryCategory, gbpAdditionalCategories, hours) | Write |
| Which category Google shows the client under on each service's searches (also a line under the categories on Client → Business) | `category_by_search` | Read |
| The client's Google listing (hours, categories) against what is saved, differences flagged | `listing_vs_saved` | Read |
| Fill hours / primary category from the listing (refused when they differ, unless the user chose Google's: `replaceDifferent`) | `fill_from_listing` | Write |
| Search Console health dot | `gsc_status` | Read |
| Sync a never-synced client ("Sync 16 months") | `gsc_sync_now`, `gsc_track` (client must already be connected by the user) | Write |
| Date range numbers | `summary`, `gsc_history` (any start/end) | Read |
| Same period last year / previous period | `summary` or `opportunities` with the dates you want (`opportunities` compares with the period before by default) | Read |
| What data is stored | `list_snapshots` | Read |
| Command bar: find a keyword or page | `search_keywords`, `keywords_for_page`, `pages_for_keyword` | Read |
| Log a change | `add_annotation` (kind, date, url, keywords, note); `list_annotations`, `update_annotation` | Write |
| Change Log (everything done on the client, with who, when, cost, result) | `change_log` | Read |
| Claude's own changes, one client or all | `list_activity` | Read |
| Is the data backed up | `backup_status`, `offsite_backup_status`, `storage_usage` | Read |
| What long-running work is queued or running (report PDFs, report builds, build-all), and what ended lately | `jobs` | Read |
| Reload the MCP's copy of the vault | `refresh_data` | Read |

**Not in the MCP yet.**
- Delete project (move to trash), Restore from trash, and Delete permanently: `update_project` says trash, restore and delete are app only.
- Export for MCP (JSON): no tool downloads the client file (the MCP reads the hosted vault directly, so it is not needed for Claude).
- The two suggestion helpers: Enrichment rules' "Suggest from SERP checks" and Local grid places' "Suggest places from address & site
  pages". Claude can read the inputs and write the lists with `update_project`, but there is no tool that makes the same suggestions.
- The backup line's **Review** (save a refused shrink anyway) and **Reload**: they act on one browser's copy, which the MCP can't see.

**Related pages.** Imports (connect Search Console, upload files), Client (business facts and start date), Activity (Claude's changes).

Client → Business also has **Client status** (Active SEO / Website only / Off-boarded / Paused / Sample): pick one, give a reason, press **Preview change**, then **Yes, change it** (the /api/reports/classification preview-then-apply route). It decides who gets monthly reports and who the Slack bot picks by itself. Nothing is deleted; every change is kept in the client's history.

## Portfolio (`portfolio`)

**What it's for.** Every client on one screen: Search Console clicks and impressions for the last 28 settled days against the 28 before,
how far each client's history has synced, AI visibility, and what needs attention. It never connects or changes a client.

**Where the data comes from.**
- The server's Search Console store: totals per client, sync status, history progress (free).
- The server's alerts, worked out from the same store and cached 30 minutes (free).
- The AI tracker's newest cycle per client (free to read; the tracking itself is a paid switch on AI Visibility).
- *Tracking* (added 2026-10-23): one read of `/api/onboarding/summary`: how many of the 14 tracking items each client has set up (Client → Setup). Free.
- *Measuring* (added 2026-11-03): one read of `/api/market/health/fleet`, the daily tracking health check. A column with "OK" or the number of problems per client
  (amber or red; sortable, worst first; hover for the sentences), and one red note above the table when the rank or AI scheduler has been silent for over an hour. Free.
- Your Google account's list of properties, only when you press "Check my Google account" (free).

**On the page.**
- *Search Console history card*
  - Shows how many synced clients have their full 16 months, a progress bar, and what the fetcher is doing ("Fetching …", "Waiting for the
    next fetch", "Up to date", or how many failed).
  - **Open Imports** (shown when Google is not connected): nothing syncs until Google is connected there.
- *Search Console connection check* (shown when any client has no property)
  - **Show / Hide**: lists the clients not connected.
  - **Check my Google account**: for each, says whether your Google login can see a property for its domain ("In your Google account: …",
    "Added in your Google account, not verified", "Not in your Google account", "No domain set"). It only reads.
  - **Open in Imports**: switches to that client and opens Imports, where you connect it yourself.
- *Search Console history no client uses* (shown only when some exists)
  - **Remove…** then type the property and **Remove for good**: deletes stored days that belong to no client. A backup of the whole store is
    taken first. Properties still syncing can't be removed.
- *Needs attention*
  - Worst first: clicks or impressions down last week against the four weeks before, keywords that slipped, failing syncs. Click a line to
    open that client's Today's Focus. **Show all N** / **Show fewer** when there are more than 8.
  - **Wins to tell the client**: the good news, in green.
- *Totals row*: Clicks · 28d, Impressions · 28d (with change), Clients up 10%+, Clients down 10%+. Only clients with both periods fully
  stored count.
- *Client table*
  - Columns: Client, **Tracking** ("Ready", "11 of 14" set up, plus an "Unlocked" chip when Kalraj unlocked the client anyway; hover for what is
    missing; click Client → Setup to finish), Clicks · 28d and Impressions · 28d (each with its change), Position, AI visibility ("7 of 9" answers named the client,
    the change, prompts lost), GSC history (Complete, Syncing now, Queued, Error, Starting sync…, Not connected, Not on the server yet).
    Hidden columns you can add: Clicks change, Impressions change (to sort by change), Property.
  - **Search clients…** (with a regex toggle), **Filters** (filter by client name), **Columns**, **Export** (CSV of the rows shown).
  - Click a row: switches to that client and opens Today's Focus.

**How to use it.**
1. Open Portfolio first thing; read **Needs attention** top to bottom.
2. Click a red line to open that client's Today's Focus and look into it.
3. Note the green **Wins to tell the client** for your next update.
4. If the history card is red, go to Imports and reconnect Google.
5. Sort the table by Clicks change (turn the column on) to see who is sliding.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The client table (28-day clicks, impressions, position vs the 28 before) | `fleet_overview` | Read |
| GSC history column, history card, fetcher state, Google connected or not | `gsc_status` | Read |
| AI visibility column | `ai_portfolio` | Read |
| Tracking column (how many of the 14 tracking items each client has) | `onboarding_status` (per client) | Read |
| Needs attention and wins | `alerts` | Read |
| Market standing across clients (not on this page, the same morning check) | `market_fleet` | Read |
| Connection check for one client (which properties match its domain) | `connect_gsc_property` without `confirm` (preview only; connecting needs the user's yes) | Read |
| Keep a connected client syncing, or stop it | `gsc_track` | Write |

**Not in the MCP yet.**
- Removing Search Console history that no client uses ("Remove for good").
- "Check my Google account" for every unconnected client in one go: the MCP does it one client at a time with the `connect_gsc_property`
  preview.

**Related pages.** Today's Focus (a row click), Imports (connect Search Console), Reports → All clients (the same clients, start against now).

## Today's Focus (`today`)

**What it's for.** The open client's short list for today: the four headline numbers for the date range, the alarms, and three short lists
of keywords to work on.

**Where the data comes from.**
- Search Console for the top-bar date range and comparison: the server's store for connected clients, or imported snapshots (free).
- Site integrity alarm: worked out in the browser from the same Search Console data and the client's record (free).
- Links and PR placements: the server's weekly re-check of placed links (free; its monthly "is it indexed" check is about $0.002 a link).
- AI visibility changes: the AI tracker's last two cycles (free to read).
- Annotations: the client's timeline in the vault (free).

**On the page.**
- *Header*
  - **Sync GSC**: fetches new days from Search Console for this client; days already stored are updated in place (free). For a client
    with no property it reads **Connect GSC** and opens Imports instead.
- *Alarms* (each shows only when there is something to say)
  - **Site integrity**: Google is sending traffic for words that have nothing to do with the business (gambling, pharma, adult, or a big
    unexplained cluster), which is what injected spam looks like. Lists the pages serving it, with links. Red for a named spam family; amber
    when the client record is thin and it may just need filling in.
  - **Links and PR placements**: placed links that are gone, no longer dofollow, pointing somewhere else, or with a changed anchor.
    **Link Plan** opens the Link Plan page.
  - **AI visibility**: prompts where an AI stopped (or started) naming the client, "was 3/3, now 0/3". **Open AI Visibility**.
  - A read error card with **Retry** when Search Console could not be read (not the same as "no data").
- *KPI cards*: Clicks, Impressions, CTR, Avg. position, each with the change against the comparison period and a small trend line.
- *Performance over time*
  - **Clicks / Impressions / Position** switch for the chart.
  - **Notes** (the shared note layer, below): each note of the client is a dashed line and a dot on the chart; hover for its words, click
    for **What changed after**. Click a day on the chart, then **Log what we did on 14 Oct**, or press **Add a note**. A list under the chart
    names each note with its **What changed after** button. A note is never removed.
- *Action cards* (top five each; click a keyword to open its detail panel)
  - **Top quick wins**: keywords at about position 4 to 15 with real demand, most extra clicks a month first. **View all** opens Search
    Console keywords with the Quick wins preset.
  - **Decaying**: keywords that lost the most clicks against the comparison period (including ones that vanished). **View all** opens the
    Decaying preset.
  - **Zero-click demand**: 100+ impressions and almost no clicks. **View all** opens the Zero-click preset.
- *Devices* and *Top countries*: clicks, CTR and position by device; the top six countries.
- *No data yet*: **Import data** opens Imports.

**How to use it.**
1. Switch to the client; check the date range and comparison in the top bar.
2. Read any alarm first: a site integrity alarm makes every other number untrustworthy.
3. Read the four KPI cards and the chart; add an annotation if a change explains a jump.
4. Pick two or three keywords from Top quick wins and Decaying; click each for its detail panel.
5. Press **Sync GSC** if the newest day looks old.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| KPI cards (clicks, impressions, CTR, position) | `summary` | Read |
| Chart over time, with annotations | `gsc_history` | Read |
| Top quick wins, Decaying, Zero-click demand | `opportunities` (preset quickwins, decaying, zeroclick), `top_opportunities` | Read |
| Devices, Top countries | `gsc_devices`, `gsc_countries` | Read |
| Site integrity alarm | `site_integrity` | Read |
| Links and PR placements alarm | `alerts` (source "placement"), `placement_status` | Read |
| AI visibility changes | `ai_visibility` (lost and gained since the cycle before) | Read |
| Sync GSC | `gsc_sync_now` | Write |
| Connect GSC (no property yet) | `connect_gsc_property` (preview, then `confirm: true` only after the user's yes) | Write |
| Annotate | `add_annotation`; `list_annotations`, `update_annotation` | Write |
| Open a keyword's detail | `rank_history`, `pages_for_keyword`, `gsc_history` (query) | Read |

**Not in the MCP yet.**
- Nothing removes a note: by rule notes are never deleted, in the app or the MCP.

**Related pages.** Search Console keywords (View all), AI Visibility, Link Plan, Timeline (every dated change), Imports.

## Reports (`reports`)

**Star a report: "good to send" (14 November 2026).** Each client row in the Monthly sidebar has a small star left of the status chip (tooltip "Star: good to send"; filled yellow when starred, outline when not). It is per client and per month: October's star is not November's. A click on the star does not also open the row. The star is saved on the server (`report_star` in `reports.sqlite`, via `POST /api/reports/star?client=&month=` with `{starred}`, owner session only): every toggle is a new row `{client, month, starred, at, by}`, the newest is the answer, un-starring writes `starred: false`, nothing is updated or deleted. A **Starred** filter sits beside "Find a client…", and the header line ends with the count ("October 2026: 37 ready for review · 5 starred."). A star is NOT an approval and sends nothing; it is not part of the report, so a rebuild, reopen or approval never touches it, and a starred report whose gate says "Numbers disagree" keeps its star beside the red chip. `GET /api/reports` rows and the MCP `client_reports` rows carry `starred` (true/false); there is no MCP tool to set a star. Test: `test/report_star_check.mjs`.

**Reopen a monthly report (13 November 2026).** An approved monthly report has **Reopen** in the app. After confirmation, it becomes a draft again: rebuild, headline and other edits, order and hide/show work as usual, and invalid readiness still blocks approval. Only a signed-in owner browser session can call `POST /api/reports/reopen?client=&month=` with `confirm:true`; bearer tokens, companion requests, MCP cookie requests and internal MCP/Slack sessions are refused. There is no MCP or Slack reopen tool.

Before changing status, one transaction saves the exact approved HTML, report data, build and headline details, approval date/name, preparer, token and reopen date/name in `client_report_history`. Its update and delete triggers preserve every earlier version in insertion order. Reports lists **Approved <date> by <name>, reopened <date>**, with **Open read-only** for each version (`GET /api/reports/version?client=&month=&id=` behind sign-in).

The current row's token remains the only live link authority. While reopened, `/r/<token>` serves the latest archived approval unchanged; after approval it serves the new approved page with the same token. New link replaces the token and Turn the link off revokes it, including while reopened. Reapproval retains a revoked link as off. A draft with no archived approval can never be read by token. The app's monthly PDF downloads print the current draft with a visible **DRAFT** label and a draft filename. MCP `client_report`, `client_reports` and `report_layout`, and Slack `monthly_report` / `report_pdf`, add `approvedVersions` with approval and reopen dates while retaining current draft status and existing fields. Since we started and Year in review keep their existing behavior.

Validation: `test/report_reopen_check.mjs` covers atomic history/rollback, repeated review cycles, owner session restrictions, unchanged public bytes, reapproval, token rotation/revocation, editing and invalid-readiness refusal, real MCP reads, fake Slack reads/uploads and a local draft PDF. Existing approved-publication freezing remains covered by `test/report_publication_highlights_check.mjs`. All server test data is isolated; no live report is approved, rebuilt or reopened by this change.

**One number per fact: the consistency gate (FIX 17 stage 1, 13 November 2026).** Every monthly draft is compared with itself when it is built, drawn again or approved (`src/lib/report/consistency.ts`): the finished page's printed text (one line per block) and the report data. It lists where the report says two things about one fact: clicks (glance tile, search tile, headline, honest part), leads, visibility, page 1, the map top 3 count, the map grid %, AI count and %, the listing "X of Y", each service's rank in Your core services / Results by service and city / Wins, an impossible points change (last month below 0 or above 100), an AI line in a report whose package has no AI (the headline too, hand-written or not), and every wording rule of `report_check.py` (old press wording, internal notes, an exact day, an em dash …). The result `{version, findings:[{where, what}]}` is stored in the report as `report.consistency` (no clock in it, so an unchanged draft is not written again; a stored result of an older gate version is worked out again by the next build). The Reports screen shows **Numbers disagree: <where>** with the list and a red "Numbers disagree" chip in the client list, and its Approve is off. The server refuses too: `approveMonthly` (the app's route and Slack's Approve button both call it) answers 422 `numbers-disagree` and approves nothing; Slack says why in plain words. MCP `client_report` and `client_reports` add a `consistency` field (add-only); no MCP tool approves a monthly report. `GET /api/reports?month=` rows carry `consistency` too. `scripts/export-month-drafts.mjs --month=2026-10 --out=<folder>` (read-only) writes `<client>-2026-10-draft.html`, `.txt` (the printed text the Python checkers read) and `consistency.json` for every draft. Owner edits (the headline in `client_report.headline_edit`, the press intro and every other line in `report_edits.content`, the priorities in `report_edits.priorities`) are not part of the built data, so a rebuild keeps them. Tests: `report_consistency_check.ts`, `report_consistency_server_check.mjs`, `report_consistency_route_check.mjs`, `report_owner_edits_rebuild_check.mjs`, `export_month_drafts_check.mjs`.

**One number per fact: stage 2 (FIX 17, 13 November 2026).** `src/lib/report/serviceRanks.ts` is the one resolver for a service's rank in a city. It picks ONE search (the one the market's Google or map reading came from), takes its Google and map rank from that search's own check (the row the Google results table shows for it; the market's cell only when the report does not hold the search), and says the day of that check. **Your core services** prints the home city's reading (the client's first listed city, else the first market of that service; with no market, the best-read single search, one that names the home city first), **Results by service and city** prints each city's, and the service **win** names the service, the city and the search ("window tinting in Naples (search “window tint naples”, checked 27 Oct): #1 on the Google map."). Both tables have a **Based on** column; the home city is the first row of its service. Search Console's average place is labelled as a different measure (the search table's column is "Average place"; a line under the tiles and one above the tracked ranks say what each is). Visits from Analytics and clicks from Search Console have a line saying they are counted differently; the Google listing's visits and leads say they are a part of the totals counted another way. **Pages that brought the leads** never add up to more than the total: the lead rows are cut back to the total (the last row takes the rest) and page visits that exceed the visits from Google are left out, each with a one-line note (`fitToTotals` in `leadPages.ts`). The gate reads the new formats (a win that names its city is read against that city's row) and checks the page rows against the totals. Tests: `report_service_rank_check.ts`, `report_consistency_check.ts`.

**One number per fact: stage 3, the map (FIX 17, 13 November 2026).** (1) One definition of "top 3 on the Google map" (`src/lib/report/mapDefinition.ts`): N of M, the searches in the top 3 of those with a map reading. The "SERP top 3 map" card is N/M as a percent; the headline says "N of your M searches are in the top 3 on the Google map" (movement is the same line, "K of them new this month: …"; the old "N searches reached the top 3" is gone); the honest part's "Top 3 on the Google map: N, from S" starts from the same N, or its title says over how many searches it compares; and a line under the Google results table repeats N of M and says how many searches the table lists. (2) The headline's map grid % is over the grids the page draws for the month (the Map grids card's), not the five best-share scan rows. (3) A grid card prints "Top 3: 55% (22 of 40 spots)", the count of its drawn spots; a scan that read only some of its spots says so (the grey dots are not counted). (4) Strongest and weakest are the highest and lowest grids of the month, a 0% grid included, ties share the label, and with all grids equal (or one grid) neither is printed. (5) A search that is the top shop in the Google results table and the weakest (or under 50%) grid carries a note: the table is the map from the shop's own spot, the grid is the whole area. (6) "Before and after use matching grids" is printed only when an "After" grid is. (7) A platform card's change ("up 50 points") is printed only when it is measured on the searches its number is over, so it can never put last month's value outside 0 to 100 (Precision's 24%, up 50 points). (8) Grid squares are pictures (their label is the line in the printed text; the squares are not text). The gate checks all of it (`map top 3`, `map section`, `grid counts`) and reads the headline as the page presents it (phone view, package), with the stored headline still checked for AI lines. Tests: `report_map_check.ts`, `report_consistency_check.ts`.

**One number per fact: stage 4, the honest part and the wins logic (FIX 17, 13 November 2026).** (1) A **Why** names a cause (the card's or the owner's own words) or says plainly "We do not know the cause yet. We are checking …" with what is checked (`unknownCause` in `numericResults.ts`; never "do not know the reason", which `report_check.py` refuses), after a sentence that says where the drop was. It is never only the figures again. (2) A count (clicks, times shown, visits, leads) that moved under 5% and under 10 held steady (`heldSteady` in `cards.ts`): no dip, no win, no "Most of the drop"; a move of one point or less in a percent, or in the visibility score, is not a dip either. (3) Parts never add up to more than the whole: when a search segment lost more than the site did, the page says both segments and "Together that is N fewer clicks"; a page that lost more than the site says other pages gained. (4) An average place is "N places worse" or "N places better" (honest part and the tile), never "down N places". (5) **What we do** keeps the automatic work promises only when a Next priority names that work (`promiseCovered`, by topic or a shared real word); otherwise it promises only "We will check the next results." The owner's own words are never cut. (6) When clicks and visits move opposite ways by 20% or more, the Visits and leads note says so ("The two tools do not always move together. We do not know the cause yet."). The gate (`honest part`) checks all of it, plus "fewer people came" while Visits from Google is up (and the reverse). Tests: `report_honest_check.ts`.

**One number per fact: stage 5, the work list against Next priorities (FIX 17, 13 November 2026).** `src/lib/report/clientCopy.ts`. (1) A priority says what is new and still to do: a sentence that says what this month's work list already says is left out (`sameTask`: three words and three quarters of the priority's words are in one work line, with "benchmark/compare" and "leading/competing" read alike), and a sentence written as finished work ("We cleaned up …", "Updated …") is never a priority. (2) Internal wording never reaches a client: the agency, a placeholder or path ("/blog/<slug>/"), a redirect code ("301"), "Person schema" and similar jargon, "Unassigned", "dead URLs" (`internalWording`, also checked in `safeLine`, so a work item's own client line with such words falls back to the plain line); and the shop talked about in the third person ("Huncho's Friday closing time"). A finished-work line with internal wording is not printed. What the page leaves out of Next priorities and the work list, and why, is in the Reports screen's "left out" list. (3) The owner's own edited priority cards are never rewritten; the gate tells the owner when one has any of this (`priority copy`). (4) **The build refuses**, with code `missing-client-line` and the item names, when a work item the client would read has no client line of its own: every next priority, and finished work of a kind with no plain line of its own (a blog, a location page, schema, redirects, listing posts and the other Fix 10 kinds may go without). (5) Gate: the table columns are read from their header (a column left out is not read as the next one: DaVinci Detail's "22 of 57 answers" was the AI column, not a map rank). Tests: `report_priority_copy_check.ts`, `report_consistency_check.ts`.

**One number per fact: stage 6, press, listing, AI, start month (FIX 17, 13 November 2026).** (1) **Press:** a campaign's title is the release's own title (`publicHeadline`, else the release's headline), never the placeholder "Press release"; an outlet is listed once (the newest campaign's placement stays); with several campaigns each title carries its month; "local TV news sites" is said only when two or more stations carried the release ("a local TV news site" for one, nothing when none). (2) **Google listing:** a rival is listed once, with no stray number ("American Car Craft 3") and not under the shop's own name; each idea is listed once; the "only add categories" caution is printed only when an idea is a category; the checklist is a headed block that says what it counts ("You have 9 of the 17 things the top shops have on their Google listing."). (3) **AI:** one total from the tools with at least 5 answers (`aiTotalOf`, used by the headline, tile, card, stats and the table), and a shop is one row in "Other shops AI tools mention". (4) **One start month:** "Tracking started" is gone from the first-results line ("Your first tracked results were checked …"); a grid is labelled "Starting point" only in the client's starting month ("First scan" otherwise); a platform card with no reading says "First results are shown above" when the page shows first results, never "Not measured" beside numbers. (5) **Page:** a block line that is only a label ("Tracking:") and a block with stale press wording are not printed; a duplicate page of the site ("Copy of ceramic coating") is not reported; "SERP top 3 map" is in Words used. (6) **Headline:** the editor refuses an AI line for a package without AI. (7) **Rebuild:** a rebuild leaves a draft alone only when its data, its page and its gate result are what is stored (Eclipse Auto Spas came back with the old build time because the data had not changed; a changed page or gate now stores the draft again). (8) **Fewer clicks, more visits:** the Why says both ("Visits from Google rose N% in Google Analytics, so this is fewer clicks from Google search, not fewer visits overall"); an owner's own cause is not followed by automatic page sentences that could contradict it; a percent card that moved a point or less is not a dip, whoever wrote it. The gate (`page integrity`, `listing section`, `AI rivals`) checks all of it, plus dead references ("the map section below" with no map), empty labels, one start month and the release title's spelling of the shop's name. Tests: `report_stage6_check.ts`.

**One number per fact: stage 7, the search visibility score (FIX 17, 13 November 2026).** It read 1/100 for Alta Mere, DecoTinting and Orlando, 11 for Buffalo and 14 for Auto Protection Studio, beside 40% to 80% cards. Cause: it was the average over every market (a service in a city) of five place values **weighted by each market's monthly searches**, so one broad search the shop does not show for ("window tinting in Texas", "paint protection film", tens of thousands of searches) outweighed every local market it shows up in; and a Google result counted as its share of a #1's clicks (a #5 is about a tenth), while the card says "36% of your searches on page 1". Now the score is **the average of the cards beside it** (`src/lib/report/visibilityScore.ts`): Google page 1, map top 3, map grids and, for a package with AI, AI answers; a card with no number is left out. The tile says what it is made of in one line ("The average of Google page 1 (36%), map top 3 (61%), map grids (48%) and AI answers (50%)."). Last month's score is the average of last month's cards, only when every card in this month's score has a last month (the same rule as each card's own change), otherwise "Starting point". The same number is in the built headline line (an owner's own headline line keeps its words and takes the number), the owner's editor, the honest part's "Search visibility" card and the goals' starting number (`cardScored`, applied when a draft is drawn and stored). With no card number there is no score ("Not available yet"). The market page and the per-market numbers (Results by service and city) are unchanged. The glossary says what the score is. Gate (`score fits cards`): a score of 10 or less beside a card of 40% or more, or a score more than 15 from the average of the cards, is a finding. Test: `report_visibility_score_check.ts`.

**Missing client lines, revised (FIX 17 stage 5 follow-up, 13 November 2026).** The first rule ("refuse to build when a work item the client would read has no client line") stopped 32 of 37 October rebuilds on standard plan items ("Advanced schema (sameAs / socials)", "Citations campaign", "Monthly SEO report", "PR / press release" …). Now: an item with no client line of its own says what its KIND says, in plain words and the future tense (`src/lib/work/kindLines.ts`: "Citations campaign" becomes "List your business on more trusted local directories.", "Advanced schema (sameAs / socials)" becomes "Connect your website to your social profiles so Google links them to your business."); the item's internal title is never printed as a fallback (Buffalo's "Replace the agency email as author in Person schema on all 41 posts" prints as "Add behind-the-scenes business details to your pages so Google reads them correctly."), also not in a priority group; an internal "why" is dropped; and the agency's own housekeeping kinds (the monthly report, a client call, tracking set-up, stored monitoring, the saved starting point) are not client priorities at all. The build now refuses only a CUSTOM item (a kind this tool does not know) with no client line, naming it. `GET /api/reports/missing-lines?month=` and `scripts/missing-client-lines.mjs --month=2026-10 [--json]` list those, per client, with item id, kind, where it prints and title: read only (the saved Work Log; no build, no writes). On the live Work Log of 13 November, 261 October items had no client line and every one is of a known kind, so none stops a build. Tests: `report_priority_copy_check.ts`, `report_priority_groups_check.ts`.

**One number per fact: stage 8, the seven findings left in the October drafts (FIX 17, 13 November 2026).** (1) The gate's "idea listed twice" check compared only the words before the first colon, so every "Extra category: X: 1 of 3 shops." read as the same idea; it now compares the idea without its count (a real duplicate is still found). (2) **Notes:** the stored result is now `{version: 3, findings, notes?}`. A **note** is something worth a look that does NOT stop Approve; `findings` still do. Two things are notes: an owner's priority that repeats this month's work ("Compare your listing with real competing shops." beside "Benchmarked your Google listing…"; the line is the owner's, so it is kept as written and the note says what to reword), and a published release title that spells the shop's name differently ("The release calls the shop "Fick’s Auto Detailing". The report calls it "Fick's Detailing". The release is published and its title cannot change."). The Reports screen shows them in a **Worth a look** card (Approve is not affected); `approveMonthly` reads only `findings`; MCP `client_report` and `client_reports` add an optional `consistency.notes` (add-only); a clean draft has no `notes` key. (3) A sentence that points to a part of the report that is not there ("Your map results are in the map section below." with no map; "Your October baseline near the top shows…" with no baseline above it) is left out of its paragraph (`dropDeadReferences` in `layoutV2.ts`, run on the finished page; a paragraph left empty goes; the owner's headline lines are held back while it runs). The gate still flags any that remain. (4) The Why of a "fewer people clicked" card says both when Analytics visits rose, also for an owner's own card (the card's words, or clicks that really fell, count; `visitsUp` takes the card titles). (5) **Results by service and city** columns are now Service, Google, Google map, **Based on**, AI answers, Who leads on Google: the line after a service's Google rank is the same "Based on" line in both service tables, so the outside `consistency_check.py` (which reads the second cell after a name) no longer takes the AI cell ("22 of 57 answers", DaVinci Detail) for a map rank. Tests: `report_stage8_check.ts`, `report_consistency_check.ts`, `report_priority_copy_check.ts`, `report_stage6_check.ts`.

**FIX 18, batch 1: `story_check.py` in the gate, R1, R2, the TV stations (14 November 2026).** The re-check of the October drafts found 93 HIGH contradictions the number gate could not see. (1) **The text checks of `story_check.py` are now gate checks** (`storyFindings` in `consistency.ts`, the same patterns on the same text the export writes, so the script and the gate agree on a folder of drafts; exact parity on the 37 `gate-final3` drafts): two different search totals in one sentence, a map note that points to a row the Google results table does not have, schema/SEO-blog/redirect/agency wording, "local TV news sites", "First results are shown above" with none, the placeholder press title "Press release", two Weakest or two Strongest labels, a priority that repeats finished work (new services structure, Google posts, competitor listing review), listing leads bigger than all the leads from Google, "No earlier reading" beside "0% before". Each is a finding (Approve stays off); the stored result is version 4. (2) **R1, one total per sentence:** the line under the Google results table now says "N of the M searches with a Google map reading are in the top 3 on the Google map. This table lists K of the A searches we track." and the headline says "N of the M searches with a Google map reading …" (an older stored headline keeps its words and takes the live numbers). (3) **R2:** a grid's "top shop" note says "In the Google results table this search is the top shop on the map" only for a search that is a row of that table (the table's own row decides); a search the table does not show says "Checked from your shop's own spot, this search is the top shop on the map" and only when every reading of it is #1. (4) **R9, stations:** the release line names TV stations (call letters or a network: WBOC, KTEN, WFXG FOX 54) and never says "local TV news sites"; a name with "news" in it, or a host like wire.com, is not a station. Tests: `report_story_check.ts`, `report_map_check.ts`, `report_stage6_check.ts`.

**FIX 18, batch 2: R3 to R13 in the engine (14 November 2026).** One rule for all reports. **R3:** a search that is top 3 on the map from the shop's own spot (#1, #2 or #3 in the Google results table), beside a grid under 70%, gets the one-spot-against-the-whole-area note ("In the Google results table this search is #2 on the map (top 3). That is the map as seen from your shop's own spot…"); the gate asks for it on any such pair. **R11:** ONE grid is "Strongest" and ONE is "Weakest" (the first of a tie), and "Strongest" is printed only from 25%; the Map grids card says it is an average over the grids ("of map spots in the top 3, averaged over your grids") and the headline "(the average of N map grids)". **R5/R6:** a next priority is in plain owner words and says a NEW step (`plainStep` in `clientCopy.ts`: "Review your Google listing against the services you offer" becomes "Add the services you offer that are still missing from your Google listing."; weekly post lines become "Publish a new post on your Google listing every week about …"; "Compare your listing with real competing shops" becomes "Use what we found about the top shops to close the gaps on your Google listing."; "hidden business and service information", "Choose fitting new types", "SEO blog", "old blog addresses" and "missing-page responses" are replaced or dropped; a run-on ("…before making fixes Prepare an SEO blog…") is split). Owner-edited cards are never touched. **R4, the honest part:** (1) the Why never says the card's own figures again and never "We do not know the cause yet": it says where the drop was (a page, a group of searches) and then what was checked and what comes next ("We checked which pages and searches lost clicks and found no single change that explains it. We will check the same again next month."); (2) "fewer clicks from Google search" is said only when clicks fell; when clicks rose or held it says so with the visits ("Clicks from Google search rose 36%, and visits from Google rose 77.8% in Google Analytics. Only the times your site was shown dipped."); (3) the shop-name and service-search sentences are said only when each part fits inside the site's own clicks, and "Together those two lost N clicks" is the sum of the parts said (the whole site's own change follows when it differs); (4) a few points (up to 3), 0.6 of a place or a couple of leads are not dips (a count under 5%, or of two or fewer, held steady); (5) "What we do" promises work only when a Next priority names that same work (no generic "pages" match), in "We will …" words; (6) "map grids dipped" is said only for a grid; the searches' top-3 count dipping is "Google map rankings". The gate checks a "fell" that rose, "fewer clicks" in a month clicks rose, and a Together that is not the sum. **R7:** the listing's visits and leads are called "a part of your Google visits and leads" only when they are not bigger; otherwise they are labelled "Visits/Leads counted from your Google listing link" and "are not a part of those totals" (the gate checks it). **R10:** a shop is one row in "Other shops AI tools mention" however its name is written (`src/lib/report/rivalNames.ts`: same letters, or one name inside the other from 7 letters), with the larger count, and the count is "N answers" (no second total). **R12:** the Google listing table leaves out a column nobody has and says nothing in an empty cell, which the printed text shows as "–" so a row never shifts; a category the shop already offers as a core service, a category from another trade ("Window treatment store" for a tint shop) and a profile detail ("Wheelchair accessible entrance") are not "Ideas from the top shops" (details have their own short list). **R13:** "No change" instead of "0 places better"; a page that is the site's plumbing (privacy, terms, CRM, login, cart) is not listed; pages with one name are told apart in words, never an address; "Form sent" says no page was recorded; a search operator ("site:…") is not a top search; a tile with "0% before" says "No earlier reading". The gate checks the small things. Tests: `report_fix18_check.ts`, `report_map_check.ts`, `report_honest_check.ts`, `report_priority_copy_check.ts`.

**FIX 18, batch 2 follow-up: story rules are rules on the data; replay; R14 (14 November 2026).** (1) The gate's port of `story_check.py` no longer matches words. **Done against next** compares the TASK and the STAGE of a line (`taskOf` / `stageOf` in `clientCopy.ts`: the listing's services, posts, competitor comparison, blog, location page, technical work, links, press, keywords; "plan" is looking, comparing, mapping, preparing, "do" is the change): a next priority that is the same task at the planning stage as finished work is a finding, and an automatic card turns it into the step that follows ("Use what we found about the top shops to close the gaps on your Google listing."). **"local TV news sites"** is a finding only when the press section lists fewer than two TV stations. **Two totals** are a finding only for two unnamed totals for "your searches"; a named set ("with a Google map reading", "we track") is fine. A **map note** is checked against the rows of the Google results table itself. **"First results are shown above"** needs first results above it, and a page that says the first tracked results were checked in a later month must not also print results of the report month. A number that is only a number ("301 clicks") is not a redirect code. (2) **`scripts/replay-drafts.mjs --in=<export folder> --out=<new folder>`** draws every exported `.report.json` again with this code and writes the .html, .txt and consistency.json, so the three checkers can be run on what a rebuild produces (offline, no live data). (3) **R14 (SoFlo Suds):** the visibility score is the average of the cards (stage 7); the leads table adds up to the tile (an "Other pages" row holds the leads of pages not listed, and a page with more leads than visits says a visit can bring more than one lead); one search per service and city (stage 2); the press title is never the placeholder; a #1 search beside a 27% grid gets the one-spot-against-the-area note; outlet names are never raw domains. (4) A system page (privacy policy, terms, cookies, CRM, sitemap, thank-you) is recognised by its whole name made only of such words. (5) "Leads 0" with an earlier 0 says "No change" (a percent of zero cannot be computed), and the leads-per-visit tile only says "N% before" when the earlier leads were read. Tests: `report_fix18_check.ts`.

**FIX 18, batch 3: press blocks, brand clicks, page totals, gate messages (14 November 2026).** (1) **Press:** the newest release (by campaign month) is "Your press release appeared on" with its own outlets; each earlier release is its own block "Earlier release (August 2026)" with its own outlets, after it (an outlet is still listed once). (2) **Brand split in the honest part:** Search Console lists the searches by name for only part of the clicks (about 30% to 65% in the October data), and the share differs from month to month (Alta Mere: 45% of last month's clicks, 32% of this month's), so "Searches for your shop's name fell from 61 to 27 clicks" compared two different samples. The split is now said only when both months list at least 30% of the clicks and within 10 points of each other, and then with "These are the searches Search Console lists by name; it leaves some out, so they are not all of your clicks." (3) **Pages against the site (R7):** Search Console counts each page on its own, so the pages can add up to more than the site's clicks and a search can show two pages; the Google results by page table then says "Search Console counts each page on its own…", and a page shown more often than the whole site (808 Shine) loses its Times shown column. The gate checks both. (4) A promise of work in the honest part (also the leads "Next month, we will review the pages receiving Google visits…" line) is printed only when a Next priority names that work. (5) **The gate says which line to change:** a finding on text the owner may have written names the section, quotes the line, and suggests the plain replacement or the step that follows ("Change it to, for example, …"); owner-edited text itself is never rewritten. Tests: `report_fix18_check.ts`.

**FIX 18, batch 4: a first-look client prints no result of the month (option B, Kalraj, 14 November 2026).** The first-look rule (`server/marketApi.mjs`, `server/reportFirstLook.mjs`: Eclipse Auto Pros, Eco Wash Hawaii and Portland Window Tinting ENM in 2026-10; October checks are setup, the first tracked results were checked in November) stays. The page now agrees with it: when a report has a `firstLook`, `heldAsSetup` (`layoutV2.ts`, applied wherever the page is drawn, and the report builder `mcp/tools/clientReport.mjs` no longer reads the month's ranks, service ranks, market share, map grids or rank notes for it) leaves out every rank row, service rank, map grid, rank win, visibility score, rank headline line and an authored "Your October baseline" block; the First look section is the only place ranks appear, and its numbers are its own. The First look section is no longer taken out for a package without AI (its AI heading was an AI trace that removed the whole section while the tile still said "They are below"); the AI part is printed only when there are first AI answers. The gate (`story` rules) checks that a page that says the first results were checked in a later month prints no result of the report month (a Google results table, a map section, Results by service, a rank "checked … Oct", a baseline heading, a map grid, a rank win) and says what to change. Other clients and months are untouched. Test: `report_fix18_check.ts`.

**FIX 18, batch 5: the work list's press line and schema-speak (14 November 2026).** A Work Log item keeps the wording it was saved with, so the work list still said "…ABC 12 and local TV news sites" after the press section was fixed. `namedPressLines` (`layoutV2.ts`) rewrites that sentence at render time from the report's own press data (`wentLiveOn` in `src/lib/pr/pressLine.ts`: the leading outlets and up to two named TV stations), whatever the stored client line says; the stored report is not changed and a line the owner edited on the page is not touched. Automatic priorities also lose plan wording that is schema-speak: "hidden business/address/website details" and "hidden business and service information" become "behind-the-scenes … details", "Add suitable schema types" becomes "add the right behind-the-scenes details", and any remaining "schema" becomes "behind-the-scenes details". Test: `report_fix18_check.ts`.

**FIX 18, batch 6: the PM's five-report read (14 November 2026).** (1) **AI win:** "23 of 42 ChatGPT answers name your shop" (the tool named, the count over its own answers), never "AI tools mention your shop"; the gate checks that its number equals its own sentence. (2) **Cover start line** (`startLine`): "June 2026 is your starting month" is the month the work began; when the first tracked results came in a later month the cover says "Working with us since June 2026 · Tracking since October 2026" (a first-look client: "… Tracking since November 2026"); the gate flags a cover start month that contradicts the first-look month or "the first month we have measured it this way". (3) **One cut-off per rank column** (`unifyCutoffs`): every "Google" column and every "Google map" column on the page is read at the smallest depth any of its cells names; a rank beyond it and a longer "Not in top N" say "Not in top <that depth>" (true of both). (4) **"What we do"** no longer says "We will check the next results.": it names the Next priority that is the work for what dropped ("This is in Next priorities: …") or the line is left out; the gate flags the filler. (5) The visits-against-clicks note says "The two tools count in different ways, so they do not always move together." (never "we do not know the cause yet"). (6) **Off-trade categories** (`isOffTradeCategory` with the shop's services): a category idea is kept only when it is inside the shop's trade (detailing, coating, tint, film, wrap, paint protection …); body shop, glass shop, repair, audio, boat, truck and the like only for a shop whose own services use that word. Tests: `report_fix18_check.ts`.

**FIX 18, batch 7: a map note only cites a reading the page shows.** A grid under 70% whose search is top 3 on the map from the shop's own spot says "In the Google results table this search is …". The Google results table now always lists that search (`gridNoteSearches` joins the table's selection, so FD "car window tinting near me" and AO Detail's grids have their row); when the search is not a row of the table (the owner hid it, or the table is a curated one) there is no note at all, and the old "Checked from your shop's own spot, this search is …" fallback is gone. The gate flags any map note whose search is not a row of the Google results table. Tests: `report_map_check.ts`.

**FIX 18, batch 8: hand-written text is held to the same rules, and a same-name business is not a competitor.** (1) The gate reads "What we do" as a promise whoever wrote it (`PROMISE`: improving, strengthening, refreshing, checking, adding, building, linking …, not only "review/improve/update"): every sentence of work must be named in Next priorities (`promiseNamed`: a priority sentence of the same KIND of work on the same thing; a new post about ceramic coating is not "improving your coating pages"; a promise with no object, "improving that page", takes its object from the sentences around it). The finding quotes the line and gives the two fixes (add that priority, or take the sentence out of the card); the owner's words are never rewritten. (2) Next priorities written by hand are checked for plain owner words (`plainStep` would change them: "point your old blog addresses to the new ones", "Prepare a blog post and a location page"); the finding gives the plain line. (3) A hand-written win is read like an automatic one: "#N on Google / on the Google map" against the Google results table's row for the search it names; the "N of M AI tools" wording is checked on any win line. (4) A Google listing with the shop's own name, or of a different trade (body shop, collision, towing, tires, dealership), is left out of the competitor rows (`notACompetitor`); the gate flags one that gets through. Note: the honest card prints the first What-went-down card's "What we do" only, so a second card's promise is not on the page and is not flagged. Tests: `report_fix18_check.ts`.

**FIX 18, batch 9: package terms, repeated steps, lowercase sentences in Next priorities.** (1) A package name or its allowance ("Foundation: 1 per month", "Clarity: 4 per week") is internal wording (`clientCopy.INTERNAL`): never printed. A plan with no groups (package plan only) is drawn by `flatPriorities` in the usual "area. step." style: the steps of one area (new website content, Google listing and posts, website technical work, trust signals) are ONE card, the same step is said once, and the allowance is never the card's "why". The package's own blog/page line is added only for work the priorities do not already say. (2) `cleanPriorities` says a step once across cards (the first card keeps it; a card left empty is dropped). (3) `plainStep` capitalises the sentence after a replacement ("Make sure links to your old blog posts reach the right pages."). Gate: package name or allowance anywhere in client copy; the same step in two Next cards; a sentence that starts with a lowercase letter in Next priorities, the work list and the honest part. A package-only plan with one area is now ONE card (Eclipse Auto Spas: "New website content. Write a new blog post for your website. Add a page for a nearby area you serve."): the engine never invents more priorities than the plan holds. Tests: `report_fix18_check.ts`.

**FIX 19 (after the FIX 18 re-check), nine rules, each with a gate check (`CONSISTENCY_VERSION` 5).** (1) A tie at the top or bottom of the map grids labels NO grid (Strongest only alone at the highest share and at 25% or more, Weakest only alone at the lowest); the gate blocks a label on a tied grid. (2) "Searches for your shop's name / services fell from A to B clicks" is computed from the rows the Top searches table prints (each month's top 10 by clicks, with the table's own area filter, `printedQueries` in numericResults.ts), only when every printed row has a brand or non-brand class; otherwise the split is not said. The gate adds up the printed table by the report's own classes. (3) A client whose first tracked results came after the report month (a first look): the Google search, map box and AI cards say "First results are shown above" only when that kind of result is in the first look, else "… start in the <next month> report" (Map grids always, a first look holds no grid); no "<month> is your starting month" note; an AI work line is dated by the month of the first AI checks. (4) The Google search card names its base ("of your 69 tracked searches on page 1", or "of the 39 searches with a Google reading, on page 1"). (5) A row of Results by service and city (and Your core services, and the wins that read them) uses the plain "service city" search (an optional two-letter state after the city) when it is tracked and has a reading (`marketRank` in serviceRanks.ts); another search only when it is not, and the Based on column names it. (6) "The two tools count differently" is said only for clicks against visits, never after times shown, average place or click rate dipped (all Search Console). (7) "Review your Google listing for …" after the done services structure/benchmark work becomes the next step (task `listing-services`), and the gate blocks a Next step that is the same planning step as finished work. (8) "Improve website access and missing-page responses" is said as "Fix pages that no longer open." (9) `sameShop` also merges a listing name with its tag line ("T.C. Detailing - Ceramic Coatings & Paint Protection Film" and "T.C. Detailing & Coatings"); AI answers carry no listing id, so the brand before the tag line (10 letters or more) is the key. Tests: `test/report_fix19_check.ts`, `test/report_map_check.ts`.

**FIX 19b / FIX 20 (after the FIX 19 re-check), eight rules, each with a gate check (`CONSISTENCY_VERSION` 6).** (19b) A page-1 count over the searches read at both times says so, and a bare "Page 1 on Google: N, from" that is not the card's count is blocked. (1) A Clicks win says "The change is shown in What Google sent you." (the real section). (2) A plain service checked from a city whose "service city" search is also a row (a tracked search or one printed in Top searches) reads "ceramic coating (checked from Hilo)"; rows with no such twin keep "(Hilo)". (3) A first-look client's tracking work line is only "Saved your starting point." (no "started checking" dated before the first results). (4) "of the N searches checked both months" only when the starting readings are from an earlier month; otherwise "read at both times". (5) "What we do: This is in Next priorities: <step>" quotes the priority as Next prints it, an owner's edit of the card included. (6) Done "Rebuilt the services list ... adding new services" turns a Next "Add the services you offer that are still missing" into "Add a short description to each service on your Google listing."; the gate names an owner's line that contradicts. (7) The Part 1 line names "the honest part" only when the report has that section. (8) A stored rank-table intro that says "Each tracking check has a date" over a table with no dates is named by the gate (owner words are never rewritten). Tests: `report_fix20_check.ts`.

**FIX 21 (data check of maps, ranks and AI), six rules (`CONSISTENCY_VERSION` 7).** (1) The month is cut in the CLIENT's own time zone, not UTC (`src/lib/report/clientZone.ts`: the zone is the Analytics property's, else the state of the shop pin's address, else the state most tracked searches are checked in, else Los Angeles; no dependency; `monthWindow`, `dayIn`): a map check or grid run the evening of 31 Oct in Florida is October. It reaches the rankings read (`reportData`, `buildRankings`, `reportOptions`), the grid picks (`local.ts`, `gridPicture.ts`), profile ranks, the health check's "future endpoint" test and the AI cycle month; the zone is stored on `rankings.zone` and `local.zone`, and a report without one behaves as before. (2) Grids: no default cap (a report's own `limit` or `include` still decides); the grid %, Strongest/Weakest and visibility are worked out over every grid shown; when a month has a scheduled scan and a same-month one-off (manual or Claude) rescan of one grid the scheduled scan stands (`newerScan`); a BrightLocal import says so on its scan line. (3) The grid legend says "not in top 20" (100 for a deeper scan), never "not yet". (4) Phone first, shown as "Google": a check set aside (`asideAt`, set by the other builder's `set_serp_check_aside`) is never read, and a phone check that was set aside or failed hands its day to the computer check made the same day; `selection.rankings.devices` now works (the server no longer overwrites it and `phoneReport` no longer turns a computer choice back into phone rows). (5) A map check where Google listed fewer than `THIN_ANSWER_MIN` businesses and not the shop reads "No usable map reading" (not "Not in top 100") and is left out of the map denominators. (6) Each AI tool reads its newest FULL cycle of the month (at least 90% of the answers of its biggest settled cycle of the month; `chooseCycles`), and `selection.ai.cycle` (a day) picks the cycle that began that day. Gate checks: a "not yet" legend, a grid scanned this month and not drawn (only in a report built with the zone), an unlabelled BrightLocal import. Kalraj's decisions on top: a RankLens scan of the month is used over a BrightLocal import of the same keyword (the import only when it is the only scan, labelled); a search whose checks are all set aside on every device reads "No clean reading" and counts in no percentage; a hidden-grid 0% that a later scan of the same grid confirms is real and shown (only a grid a later scan proved bad, and same-day 0% scans, are hidden). Tests: `report_fix21_check.ts`.

**Report bug hunt, 13 November 2026.** (1) Approve names the draft that was read: the screen sends `expectedBuiltAt` (the draft's build time) and the server refuses with `draft-changed` if the draft was rebuilt since (the automatic pass, Slack, another tab); the screen says so, shows the current draft again and approves nothing. The Slack Approve button already did this. (2) The server refuses to approve a month that is still running (`month-running`), as the screen always did. (3) The Reports screen follows the owner's time zone for "the month still running" (it used the browser's UTC day, wrong for the last evening of a month). (4) A draft's PDF is saved under a name ending `-DRAFT`, so it is never mistaken for the approved file. (5) Typed headline edits are no longer thrown away when the report is redrawn with the same headline (a rebuild, a picture choice). (6) A client with no reporting decision ("Reporting classification required") has **Include in monthly SEO reports** on its panel: the same two-step `POST /api/reports/classification` (preview, then apply with the token). Before, only an API call could do it. (7) RankLens's own tracking housekeeping (baseline saved, first scan received, monitoring stored, roster filed) is not work done for the client: "Since we started" no longer lists or counts it, and the monthly headline counts what the page lists (the tracking setup once, in the starting month only). "Since we started" no longer has a "N pieces of work finished" line (the client-page rule strips the number and left a sentence with no subject). (8) The "no search / visits numbers" explanation on a client page says "This site isn't connected to Google's search data" and never the owner's instruction ("the user connects it on Imports") or a server error text. Tests: `report_work_count_check.ts`, `report_approve_guard_check.mjs`, `report_ui_approve_check.mjs` (Chrome; after `npm run build`), `baseline_report_check.mjs`.

**Report speed and plain wording, 13 November 2026 (second round).** (1) The screen asks for a slim report (`?slim=1` on `/api/reports/one`, build, headline, section, approve, reopen, share): the page, the headline, the work lines, the readiness and the business-name review's count and top 20 rows. The data behind the page (search rows, rankings and so on) stays on the server; the MCP and other readers still get the whole report. The page's fonts and logos (~250 KB of base64, the same every time) are sent once (`GET /api/reports/assets?hash=…`) and put back by the screen. The whole business-name list is read on "Show all N" (`GET /api/reports/identity-review`). JSON answers over 16 KB are gzipped when the browser accepts it. A seeded report went from 776,284 characters / 302 KB on the wire to 33,997 characters / 9.9 KB. (2) Approve no longer draws the report a third time to read its readiness (it uses the one just worked out from the evidence). (3) The build poll survives a restart: lost poll requests are retried, and when the server no longer knows the update the saved draft is shown with "the update was cut off, press Rebuild draft". (4) "Report readiness" is a short grouped list in plain words ("Needs review", "3 things to review", what to do, the separate items under "Show the N items"); the same count is said by the Slack bot (`src/lib/report/readinessWords.ts`). Copy ids become section names; the retired "services in search" part no longer warns; sources and dates use plain states ("Not connected yet…"), with no API words; the report-standard version sits under "Sources and dates". (5) "1 package detail", and a package that starts after the report's month is a plain note, not something to review. (6) The Reports panel re-reads when the list says something else about the report than the panel does. (7) Fixed from the test triage: pages with no readable name are no longer merged in the went-down/wins lists; the plain-words filter no longer leaves a hole where "measured" was; the visibility tile shows the change from the earlier score after the first month. Not fixed, needs a decision: device "Both" prints only the computer rank; the overall-score "compares N of M markets" note is not shown in layout v2; a "To confirm:" label split by bold markup can still reach a client. Tests: `report_slim_check.mjs`, `report_readiness_words_check.ts`, `report_background_build_check.mjs`.

**Reporting system v3, November 6, 2026.** Shared calculation and data-state repairs, stored-action evidence, recurring Work Plan priorities, native profile performance support, goal measurement definitions and versioned fleet policy extend this same reporting system. See `docs/REPORTING-SYSTEM-V3.md` for behavior, migration safeguards and reproducible acceptance. Live activation is recorded separately from implementation. Approved pages remain byte-identical.

**Report fixes, 4 November 2026.** Reports use one per-client settings record: Phone (the default), Computer or Both; seven source switches (rank checks, Search Console, map grid, Business Profile, AI answers, Google AI box, Analytics); Core services only (default), All tracked or chosen markets; and a separate social/directory table, or off. These settings also drive Market's Google results, headline counts and measured work outcomes. No Ahrefs, Semrush or Mangools authority figures enter monthly client reports. Every rankings row prints its check date; the automatic tracker statement names DataForSEO and the device. Client reports do not print check-origin cities or pins: no “Checked from Shop” / city lines, row-origin annotations or origin sentence in the intro. Location matching still filters the stored checks internally; no location evidence is removed.

**Report searches (FIX 24, Kalraj's decision).** RankLens tracks and checks every keyword (often 100 to 200 a client); a client's report SHOWS only a chosen list of searches (10 to 50), kept with the client's report preferences (`prefs.searches`), carried every month until changed, and replaceable per draft (`edit_report_draft searches`; `[]` turns it off for that draft, `null` returns to the client's list). With a list set, "Where you show up on Google", "Your core services", "Results by service and city", the wins and the Google pictures read ONLY those searches (a service whose own search is not listed uses another listed search of that service, else its row is left out); the rankings table opens with "We track N searches for your shop. This table shows X of them." when X < N. The headline numbers (page 1 %, map top 3 %, visibility, platform cards) keep reading every tracked search. A listed search whose check was set aside uses the other device's clean reading, else a clean earlier day of the month, else prints "No clean reading this month" (never "Not in top 20"). No list: every report is exactly as before. MCP (free): `report_searches { project, month? }` reads the list; `suggest_report_searches { project, month?, size? }` proposes one (each core service's main search, the strongest clean results, 2 or 3 weak ones, default 15, with why for each); `set_report_searches { project, searches, confirm? }` saves it (dry run until `confirm: true`; every search must be tracked; `[]` clears). Code: `src/lib/report/reportSearches.ts`.

**Every word can be edited.** `report_layout.editable` lists each copy id, its kind, automatic words, current words, whether hidden, and whether the source is auto, client or draft. The catalog includes hidden sections, individual honest-part lines, number-strip values and labels, the closing panel, sub-parts, every table header/cell/row, captions, chart legends, Work Log lines, competitor names and picture text alternatives. `edit_report_draft` accepts `content: { "id from editable": { text: "Words for this draft", hidden: false } }`; `hidden:true` hides an item (a column switch removes its header and matching cells). `null` removes the draft override and inherits the client's default; `{auto:true}` reverts to automatic copy even over a client default. `set_report_preferences content` uses the same shape for reusable defaults. Every replacement goes through the plain-words guard, refuses promises of results and numbers not present in that item's automatic evidence, and accepts only escaped text, **bold** and numbered lines. Measurements are never replaced. History keeps previous versions. Approved reports remain locked; no SEO tool approves or sends.

**Fixed opening note and final glossary (4 November 2026, report version `2026-11-04-report-words-v3`).** Every monthly client report carries `note` immediately after its cover, before the short version, and `glossary` after the closing panel as its last section. These cannot be moved, hidden through the generic section switches, or used as block anchors. Reports → Settings → **Words shared by all client reports** edits the one agency-wide opening note and glossary; each save redraws draft reports and preserves previous versions. Approved reports and private approved pages remain frozen. No paid calls are made.

The opening note defaults verbatim to the CEO's title and four paragraphs in `src/lib/report/editorial.ts` (source: SEO-Main/_Playbook/Report-Guidelines-CEO-2026-11-04.md). It is stored once in the shared agency defaults, never copied into client preferences. `report_defaults` reads the shared words. `set_report_defaults note:{text}` replaces the agency note; `note:null` restores the CEO version. Per client, `set_report_preferences note:{text}` overrides it, `{off:true}` switches it off, and `null` inherits again. Per draft, `edit_report_draft note:{text}` overrides either level and `null` inherits the client's or agency's setting. Draft text takes priority over a client off switch. Notes allow 2,000 characters, plain paragraphs and a **bold title line**, checked by the same report plain-words guard. `report_layout.note` lists the id, effective text, off state, source (`agency`, `client`, `draft`), and each layer; the note is also in `client_report.report.editorial.note` and the printable HTML.

The shared glossary has 18 starter terms, matching forms and verbatim definitions in `editorial.ts`. `set_report_glossary entries:[{term, forms?, definition?, off?, revert?}]` adds or edits terms, switches them off/on, or restores starter words. Reverting an added term switches it off and keeps its words and history. Definitions pass the same plain-words guard; only the explicitly approved starter labels may name jargon they explain. `edit_report_draft glossary:{"Clicks":"Your definition", "Ranking":false}` replaces a definition or hides it for this draft; a term set to `null` inherits the shared definition again. Keys are canonical term names from `report_layout.glossary`, ignoring case. Unknown terms are refused for a draft. All edits persist through rebuilds.

Every monthly build and redraw scans the final visible report text, after headline edits, section hiding, per-item copy changes and custom blocks, including the note. Case, singular/plural and the saved forms match whole words. Only terms that appear are included, ordered by their first appearance. Glossary definitions never trigger more terms. The last section is **Words Used in This Report**, each line `Term: definition.`; the old mini glossary is suppressed in monthly reports. `report_layout` lists both fixed ids and effective glossary entries; `client_report.report.glossary` contains the used entries. HTML and print share the same renderer. Agency defaults and every replaced draft edit retain history; nothing is deleted. SEO tools still never approve or send.

**The short version.** `numberStrip` chooses up to four available measured numbers, in order (`clicks`, `page1`, `reviews`, `ai`, `leads`, `links`, `impressions`, `work`); `report_layout.numberStrip.available` lists the actual available values. An empty list hides the strip; draft `null` inherits the client default. Item copy edits change labels or hide individual cards. Values always come from stored evidence. New-review numbers stay unavailable during the unverified-review period, even if selected explicitly.

**Rebuilds and plain copy.** `report_layout.warnings` identifies recognized edited headline counts that disagree with the sections, numeric content overrides whose evidence changed, and saved edits whose item is currently absent. `edit_report_draft resyncNumbers:true` previews or refreshes recognized headline page-1, map top-3, click, appearance and AI-answer counts while preserving the rest of the wording. Per-item `{auto:true}` restores the latest automatic numbers and wording. Dynamic keyword rows and work items retain their own identities across ordering changes. Custom blocks now allow 40 blocks with 6000 characters each, **bold**, and numbered lines.

**Honest part and reviews.** Auto copy excludes work completed before the client's SEO start and does not point to hidden sections. The honest section remains present, but every line can be hidden or replaced. Fake listings are a per-client opt-in, default off. October 2026 and later monthly new-review/reply counts stay suppressed in every report surface until the review-data repair is verified in `reviewQuality.ts`; ratings and lifetime totals remain. Nothing claims the underlying review data has already been repaired.

**Maps and visibility.** Small single-scan grids use two columns. Comparable before/after grids share a row, previous left and newest right, with both dates and top-3 coverage. A later-month preview with only an earlier scan shows it on the left and an explicitly blank “next scan not available” panel on the right; no result or percentage is invented. “Search visibility” replaces client-facing “market share,” including charts and captions. Its note explains the average of measured Google, map, map-grid and AI showing across tracked searches, out of 100, with known search demand weighting; it is not a share of sales. Below 10 readable AI-box readings, show X of Y searches and named Z times with “too few readings yet”; no bar, percentage, strongest/weakest claim or contribution to the overall number. Keyword AI-answer samples use the same minimum.

**Readable report tables (4 November 2026).** Search-visibility tables reserve space for all four columns. Long Google AI-box readings wrap as normal paragraphs; numeric-cell styling never forces sentences onto one line. On narrow screens, data tables scroll within their own wrapper, with minimum widths based on their header count. This keeps keywords and headings readable without widening the report page. Map-grid pictures keep their own two-per-row layout. Print uses the available paper width and repeats table headers. Layout attributes preserve every existing MCP copy id, column edit/hide switch and revert; no report words or measurements change.

**Look and wording.** Every report (and the Backlinks client summary) is drawn in the Shop Positioner brand: see `docs/REPORT-BRAND.md`.

**What it's for.** The reports you send clients, and one internal report across all clients. The server builds each client's monthly report
as a draft on the 4th; you read it, edit the headline or lines, approve it, then print it or copy its private link yourself. RankLens never
sends a report.

**Where the data comes from.**
- Monthly report: built on the server from the Search Console store, the rank checks, the Work Log, links and press, AI visibility,
  changes in Google's results and the authority history (free to build; nothing is bought for a report).
- Your share of the market (a section of the monthly report): the stored monthly Share of market snapshots (see Market) of the report's month and the month before (free). It draws a donut of the overall share (the top businesses ahead of the client as slices) and a "Where you show up" bar chart (one bar per place, last month as a faint tick, strongest and weakest named). "Our goal for next month": last month's goals against where the client landed (hit, close, missed) and next month's goals.
- Since we started: the client's locked starting point (written from the start date in Client → Business) against today's numbers (free).
- Year in review: the frozen monthly summaries (one per finished month since the start) (free).
- All clients: every client's starting point against its newest monthly summary, built on demand and never stored (free).

**On the page.**
- **Tabs**: Monthly, Since we started, Year in review, All clients, Settings.
- *Monthly*
  - **Top bar**: **Month** (the month still running first, "so far"; then the last 12) and **Brand** (see below). The default **Prepared by** is in Settings.
  - A line saying how many reports are ready for review, how many are not built, and what the last automatic pass did.
  - **Client list** with a chip each: None, Draft, Approved. Click one to open it.
  - Not built: **Build the draft** (free).
  - Draft with a share-of-market part: a box **Include "Your share of the market" in this report** (ticked by default). Untick it and the draft is rebuilt without that part (page, headline and honest part); a rebuild keeps it out. Approved reports are locked. Claude never approves.
  - Draft: **Make this report fit the client: goals, section order, extra notes** (fold-out): *Goals for next month* (an overall goal and one per place, each with a one-line note; **Suggest goals** fills the boxes with the current numbers plus a few points, nothing is saved until **Save goals**; locked once a report that shows them is approved), *This client, every month* (the order of the sections with up and down arrows, a tick for each section to show or leave out, the client's requirements as notes that are never printed, the donut and the bars on or off; **Save for this client** applies to every report built for it), *This draft only* (tick a section to show or hide it here, a note under a section, text blocks with a title, a paragraph and the section they follow; a block is switched off, never deleted). Every text is checked against the plain-words rules as you type. Claude does the same with `report_layout`, `set_report_preferences`, `edit_report_draft`, `set_report_goals`.
  - The same fold-out also has: **Templates** (pick one and **Apply to this draft** or **Use for every month of this client**; **Save template** stores what is set now under a name), **What goes in** (one fold-out per section: compare with the month before, where the work began or a year ago; show at most N; picture size; untick what to leave out; for Where you rank on Google each search's own **before** and **after** day, only days a check exists; for the map grid each keyword's own before and after scan, the same grid or it is refused with the reason; your own intro for the section; **Save these choices**; **Back to the built choices**) and **Chart blocks** (a KPI card and small chart for one number from stored data: pick the number, where it goes, the month and what to compare with). When the dates are chosen, every search row in the report prints its own two days (for example "8 Aug → 28 Oct").
  - Draft: **Rebuild draft** (reads today's numbers again; your headline edits stay), **Download PDF** (the main button), **Full screen**, **Approve**.
  - **Download PDF** opens the browser's print window with the file name already filled in; choose Save as PDF there (a browser cannot save the PDF by itself without a PDF library or server-side Chrome). The name is the report page's title: `NVS-Customs-October-2026-SEO-Report` (Since we started: `…-Since-We-Started-Report-October-2026`; Year in review: `…-Year-2026-Review`; All clients: `RankLens-Portfolio-October-2026`). The private link page has the same title. The rule is `src/lib/reports/fileName.ts` (`test/report_filename_check.ts`).
  - **Full screen**: the report fills the window (the same page as the frame) with Download PDF and Close; Esc closes it.
  - **Approve** asks once more ("Yes, approve and lock it" or Cancel). It is locked for good: no rebuild, no edit. Approve waits while
    you have unsaved edits.
  - **Edit the headline and the lines the client reads** (fold-out): up to five headline lines (**Add a line**, **Remove**, **Save
    headline**, **Undo my edits**, **Back to the built headline**). Below, the work lines: changing one and pressing **Save** saves it on
    the work item itself, then rebuilds the draft. The agency's name and the word "disavow" are refused.
  - Approved: **Private link** box. **Make a private link**, then **Copy**, **New link** (the old one stops working), **Turn the link
    off**. Anyone with the link can read the report without signing in.
  - **Brand** (top bar beside Month, also on Since we started and Year in review): whose name the open client's reports carry: **Shop Positioner** (built in, the default), one of your agencies, or **Manage in Settings →**. A draft is redrawn in the brand chosen now; an approved report stays as approved, with a note when it differs. See `docs/REPORT-BRAND.md`.
  - The report itself shows below in a frame.
  - **Authority and traffic** (a section of the report, after Rankings): the client's Domain Rating (Ahrefs) or DataForSEO's own rank, and
    its estimated visits a month from Google search, now against an earlier month (a year before when stored, else the first month
    stored, and the table says which month), with the change, and the same for each chosen competitor that has stored months. It says
    which API the figures come from and the date of the newest read, and that they are estimates from a third-party tool, not the
    site's own analytics. A site on another source keeps its own scale (a "DataForSEO rank" tag), never mixed into one line. It is left
    out when nothing is stored for the client (or only for competitors), and it only shows what Competitors → Authority history has
    stored: a report never buys a read. A site with a single stored month shows its figures and no comparison.
- *Since we started* and *Year in review* (same layout)
  - **Top bar**: **Brand**. **Client list** with a chip: None (no start date, or no starting point yet), Locked (starting point written), Draft, Approved.
  - No start date: a note to set it in Client → Business.
  - No starting point yet: **Write the starting point now** (it is also written by itself a few minutes after the date is saved).
  - **Starting point for <date>** (fold-out): the locked numbers for Search Console, rank checks, map scans, AI answers, reviews and links,
    with what is missing and why. If the start date changed: **Write the new starting point now** (the old one is kept).
  - **Build the draft**, then **Rebuild draft** (or **New draft with today's numbers** once approved; the approved one stays),
    **Print / save as PDF**, **Approve** (asks once more, then locked).
  - Approved: the same **Private link** box. **Earlier reports with a private link** lists older approved ones whose link still works,
    each with **Turn the link off**.
- *All clients* (internal, never sent)
  - **Prepared by (optional)**, **Refresh**, **Download PDF**, **Full screen**. Says how many clients have both a starting point and a monthly summary.
- *Settings* (branding and defaults)
  - **Agencies**: Shop Positioner (built in, can't be edited) and each agency you added, with its colour, logo and website. **Add an agency…**, **Edit**, **Hide** / **Show** (hidden, never deleted).
  - **Prepared by**: the default name printed on a built report (kept in this browser).
  - **Which brand each client's reports use**: every client with a brand select and a search; sets many at once. Writes the client's `reportBrand`; the default is Shop Positioner.

**How to use it.**
1. On or after the 5th, open Reports → Monthly; last month is picked.
2. Click each client with a Draft chip; read the report in the frame.
3. Open the fold-out, fix the headline or any work line, save.
4. Press **Approve**, then **Yes, approve and lock it**.
5. Press **Download PDF** (choose Save as PDF; the file name is filled in), or **Make a private link** and **Copy**, and send it yourself.
6. For a new client's first quarter, use **Since we started**; at the anniversary, **Year in review**.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Month list with each client's status and headline (and save the pages as HTML files) | `client_reports` (outDir) | Read |
| Read one monthly report (data and printable page; `report.marketShare` is the share-of-market section, `report.hidden` what you took out) | `client_report` | Read |
| See the agencies a report can carry; choose a client's report brand (dry run, then `confirm: true`) | `list_agencies`, `set_report_brand` | Read, Write |
| The figures behind the report's Authority and traffic section (and to read or switch on the monthly read) | `authority_history` | Read (pull and switch spend, with confirm) |
| Build or rebuild a draft | `build_client_report` (refused once approved) | Write |
| Build every missing draft (the 4th's pass) | `build_all_reports` | Write |
| See what is being built or printed, and what is queued behind it | `jobs` | Read |
| Edit the headline | `set_report_headline`; back to the built one: `revert_report_headline` | Write |
| Edit a work line | `update_work_item` (clientLine), then `build_client_report` | Write |
| Starting point | `client_baseline` | Read |
| Set the start date (writes the starting point within minutes) | `update_project` (startedAt) | Write |
| Monthly summaries | `client_monthly_summaries` | Read |
| Since we started: read, build | `client_since_report`, `build_since_report` | Read / Write |
| Year in review: read, build | `client_year_review`, `build_year_review` | Read / Write |
| All clients report | `portfolio_report` | Read |
| Prepared by | `preparedBy` field on the build tools | Write |

**Not in the MCP yet.**
- **Approve**: not in the MCP on purpose. Every report tool says approving is the owner's click.
- The private link: **Make a private link**, **New link**, **Turn the link off** (on current and earlier reports).
- **Write the starting point now** as one step: the MCP can only set the start date (`update_project` startedAt) and wait for the server
  to write it.

**Related pages.** Client → Business (start date), Work Plan / Work Log (the work lines), Portfolio.

# Part 2 · Search & visibility

## Market (`market`)

**Check locations and history (4 November 2026).** Reports and Market accept only checks whose saved location and request proof match the keyword's own saved city, chosen ZIP or point. Wrong-city results are set aside as suspect, never deleted. The free `review_check_locations` tool previews all mismatches (or one client) and with `dryRun:false` sets them aside and stops affected unfinished jobs. A startup audit runs before durable jobs resume; late answers from a stopped job remain stored as suspect. Every flagged result remains readable in history. “Fill in earlier months” retries unavailable months while final historical snapshots remain frozen; current report/share views may read their stored evidence with the client's current settings. Missing volume uses Search Console impressions for market weighting.

**What it's for.** For the open client, how much of each market it owns. A market is one service in one area ("PPF in Naples"). Each is read
in Google results, the map pack, the map grid, AI answers (to questions and to the keyword as typed) and Google's AI Overview. The page
shows who beats the client, why, and what to do next. Market itself never spends money.

**Where the data comes from.**
- The server's market overview, built from what RankLens already holds (free to read): the daily Google rank checks and map pack checks,
  the map grid scans, AI answers, keyword volumes, LinkMap's findings, the issue register, cannibalisation, the backlink gap and the
  Business Profile gap.
- Each of those checks is a paid switch somewhere else (rank checks, map pack, grid, AI tracking, keyword volumes). A place nobody
  measures says "Not measured" with its monthly cost, never a zero.

**On the page.**
- **Try again**: shown when the read failed; the numbers stay from the last good read.
- A line: "As of <day> · checks made from <place>".
- *Tracking health banner* (above What is measured; nothing at all when the client is fine; added 2026-11-03): amber or red, one plain sentence per problem and how long
  ("9 keywords have no Google Maps result in 3 days: …"): tracked keywords with no good result newer than their cadence plus slack, checks that keep failing,
  the rank or AI scheduler silent for over an hour (shown on every client), map grid keywords that gave up after two failed scans, and Business Profile, search
  volume or AI passes that keep failing. Free: it reads what is stored (the server works it out daily, kept 5 minutes). Claude reads it with `tracking_health_check`.
- *What is measured* (seven cards: Google results, Map pack, Map grid, AI · questions, AI · keyword, AI Overview, Demand)
  - Each says Measured, Partly measured or Not measured, how often it is read, when it was last read, and what it covers.
  - **Switch button** on a place that is not fully on, with its monthly cost: Google rank checks (daily, top 20) (paid: ~$0.58 a month),
    Google Maps rank (daily) (paid: ~$0.29 a month), Map grid scans (weekly, every 2 weeks or monthly) (paid: ~$0.13 a keyword a month weekly), AI visibility Core (weekly)
    (paid: ~$1.30 a month), AI for each keyword (paid: ~$0.40 a month for 16 keywords), Keyword volumes + $ worth (monthly) (paid: ~$0.06 a
    city). Costs are for a client with 16 keywords; the card shows this client's own figure. The button does not spend: it opens the page
    that holds the switch (SERP Tracker → Tracking setup, GMB → Map grid, or AI Visibility → Settings), which shows the estimate and asks a second click.
    AI Overview rides on the AI Core switch.
- *Share of market* (above the Scoreboard): how much of each market the client holds, month by month: the same numbers the monthly report sends.
  - **Month**: the month still running ("so far") and every stored month. **Fill in earlier months**: rebuilds the months that were never stored, from what is already stored (checks, grid scans, AI answers); nothing is bought. A month that cannot be rebuilt says why.
  - One line: the overall share (markets weighted by searches a month; equal when no volumes), and its change against last month.
  - One row per market: **Share** (the mean of the places read, 0 to 100%; "Too few read" under two places), the five places (Google results, Google Maps, Map grid, AI · questions, AI Overview) each as the reading with ↑/↓, "no change" or "first month" and last month's reading, and **Who leads**. A place nobody reads says "Not measured" here; the client's copy leaves it out. Under 1100 px each market is a card.
  - Taken once a month on the server (the month so far about daily; frozen at the month's end), kept for good and backed up with the reports store.
- *Scoreboard* (one row per market, money markets first)
  - Market name, its tier, how many searches, and the monthly searches and what the top spot is worth (when volumes are on). "Not enough
    measured" when fewer than two places have a reading.
  - One coloured cell per place: the number plus one short line; hover for details. **Click a cell** to open the proof: the check in SERP
    Explorer, the map competitors on Competitors, the heat map on GMB → Map grid, or the answers on AI Visibility.
  - A "Not measured · $X/mo to switch on" cell opens the switch.
  - **Who is ahead**: up to three competitors; click one to open Competitors.
- *Who owns what*
  - **Service tabs** (Ceramic coating, PPF, Window tinting…): one row per competitor, the biggest threat first, with Google results, map
    pack and grid, AI, and "Why they win here" (sites linking to it, its ranking pages, reviews and categories, sites AI cites it from). Red
    "ahead of you" where it beats the client. A "You" line shows the client's best cell per place.
  - **Chosen-competitor check**: chosen competitors that don't show in a market (**Review on Competitors**), and competitors that rank there
    but aren't chosen yet, each with **Choose** (adds it to that market's tracked keywords and the client's competitor list; free).
- *Why you're losing*: causes grouped by the place they hurt, each with its evidence, its source (LinkMap's scan, Cannibalisation, AI
  sources, Backlink gap, Business Profile gap, Map grid, Coverage, Issues), the markets or pages it hurts, and **Open in Issues** when it is
  on the issue register.
- *Next moves* (ranked by expected gain per dollar)
  - Each move: why, gain ("Estimate" until enough of your own changes are measured, then "From your own results"), cost, effort, markets
    and places it helps, evidence.
  - Buttons by kind: **Add to Work Plan** (writes a work item; free; shows "In Work Plan" once added), **Queue citations** (opens AI
    Visibility → Sources), **Ask LinkMap** (opens Link Plan), **Answer reviews** (opens Competitors → Business profiles), or the switch
    button(s) (open the switch, as above).
- *Did it work?*
  - **Market** picker (opens on the market with the most changes): each place's readings over time as a share from 0 to 100%, with every
    change (work item, page change, citation, Business Profile change, note) as a dashed line and listed below. Whether a change worked is
    judged on What worked.

**How to use it.**
1. Open the client, then Market. Read *What is measured*: any "Not measured" place is a blind spot.
2. If a blind spot matters, press its switch, read the estimate on the page it opens, and confirm there.
3. Scan the Scoreboard for red cells in money markets; click one to see the proof.
4. In *Who owns what*, choose the competitors the check suggests.
5. Work down *Next moves*: add the top ones to the Work Plan.
6. A few weeks later, open *Did it work?* for that market.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The whole page (coverage, scoreboard, competitors, causes, moves) | `market_overview` (sections; `market` for one) | Read |
| Did it work? timeline | `market_overview` (sections: timeline) | Read |
| Who owns what, by service | `competitor_map` | Read |
| Share of market, a month (the report's numbers), with the change since last month | `market_share` (month) | Read |
| Every client's markets at once | `market_fleet` | Read |
| What quietly stopped measuring (stale keywords, failing checks, a silent scheduler, a grid that gave up) | `tracking_health_check` | Read |
| Cell proof: SERP check | `serp_snapshot`, `list_serp_checks` | Read |
| Cell proof: map grid | `grid_results`, `grid_competitors` | Read |
| Cell proof: AI answers | `ai_answer`, `ai_visibility` | Read |
| Switch on Google rank checks | `set_rank_schedule` (paid; cost first, `confirm: true` after the user's yes) | Write |
| Switch on map pack | `set_maps_schedule` (paid, same) | Write |
| Switch on weekly grid scans | `set_grid_schedule` (paid, same) | Write |
| Switch on AI Core / AI for each keyword | `set_ai_tracking` (paid, same) | Write |
| Switch on keyword volumes | `set_keyword_volumes` (paid, same) | Write |
| Choose a suggested competitor for a market | `choose_competitor` (pass the market's keywords) | Write |
| Add a move to the Work Plan | `create_work_item` (dedupeKey `market:<move id>`, as the app uses) | Write |
| Open in Issues | `list_issues` | Read |
| Queue citations | `queue_citation` | Write |
| Ask LinkMap | `request_linkmap_score` | Write |
| Answer reviews | `gbp_reviews` (unansweredOnly) | Read |
| Did a change work | `change_outcome`, `what_works`, `client_timeline` | Read |

**Not in the MCP yet.** None found.

**Related pages.** SERP Tracker and AI Visibility (the switches), SERP Explorer, GMB → Map grid, Competitors, Work Plan, Issues, What worked.

## SERP Tracker (`ranktracker`)

**What it's for.** Where each tracked keyword ranks on Google and on Google Maps, and whether it is moving; and, on one form, what
is tracked automatically and what that costs a month. Each keyword opens a panel with its location, competitors, the links it
would take to pass them, and its check history.

**Where the data comes from.**
- SERP checks of the tracked keywords: DataForSEO, from the server's market store. **Paid**, only when the SERP checks are on.
- Google Maps rank (Google Maps, read 100 deep: the client's own Maps position) and Local Finder ("More places") checks:
  DataForSEO. **Paid**, each its own switch and its own frequency.
- Map grid scans: one Google Maps check from every point around the confirmed shop pin. **Paid** per scan.
- Search Console average position, clicks and the page that ranks: the server's Search Console store. **Free.**
- Searches a month and what #1 is worth: Google Ads volumes through DataForSEO. **Paid**, its own switch.
- Competitor backlinks for "What it takes" and "Backlink gap": the stored links (imports and pulls). Reading them is **free**; a
  pull is **paid**.
- "Page changes": LinkMap's answer for the target page. Free in RankLens.
- "Compare around a date": a copy of Search Console history pulled into this browser. **Free.**

**On the page.**

*Three tabs at the top: **Keywords**, **Compare around a date** and **Tracking setup**. The open tab is kept on reload.*

*Keywords tab, three cards*
- **Tracked keywords**: the count, with "8 ready · 1 needs a location", then "· 38 filed" and "· 3 retired" when the client has keywords in those states (see *Three states* below).
- **Latest SERP check**: how long ago, with the date.
- **Automatic checks**: the SERP checks' frequency ("Daily", "Every 2 weeks", "Off"), what else runs on its own (map pack,
  Local Finder, map grid) and the monthly total, with **Set up tracking →** (opens the Tracking setup tab).

*Keywords tab, location banner* (only when a keyword has no readable location)
- "1 keyword needs a location. It will be skipped by automatic checks." **Use Wilmington, NC for N keywords** gives the client's
  keyword location (Client → Location; the business address's city until one is saved) to every keyword with none, in one click;
  with no client location at all, **Set the client's keyword location** opens Client → Location instead. **Review keyword** opens
  that keyword's panel on its Location box. With more than one: **Show them** turns on Needs attention.

*Keywords tab, the table* (cards on a phone)
- Toolbar: **All / By Claude**, **Needs attention (N)** (only rows with something in Attention), **Tick all** / **Untick all** and
  **Set location… (N)** for the ticked rows (a checkbox on each row; desktop table only): the same choices as the panel's Location,
  then **Apply to N** / **Cancel** (free; each moved keyword starts a new baseline), **Check now…** (shows what is
  due and its price, "Check 12 + 12 map now ($0.02)"; a second click runs it; **Nothing due** when nothing is; shown when anything
  runs on its own; paid: $0.0006 per 10 results a keyword, asks first), **Filter tracked keywords…**, **Columns** and **Export**
  (CSV).
- **Computer and phone** (2026-10-20): when any keyword is checked on both devices, the one **SERP** column becomes **Computer** and
  **Phone**, side by side, each with its own position, move since that device's earlier check, trend line and check date (never
  mixed), and a **Phone vs computer** column ("phone −4" = four places lower on a phone; sort it to find the biggest gap; empty
  until both devices found the client). A keyword on one device shows in its device's column ("—" in the other). Phone cards carry
  the same three lines. With no keyword on both, the table is as it was.
- Default columns: a tick box, **Keyword / target page** (two lines, always: the keyword with its ★ and ✦, whole width, full text in the
  hover; under it the "not in Google's top N" chip, then one quiet line: "supporting", the automatic-depth note, where it is checked
  when that differs from most rows, phone, tags, and the target page with where it ranks; what does not fit is cut at the end and sits whole in the hover), **SERP check** (position, move since the check before, a small trend line, the check date, "Ads" tag when
  Local Services Ads show), **Maps** (the client's own Google Maps position from the latest map check, "#14" or "Not in top 100",
  with its move; "3-pack #2", "Not in 3-pack" or "No 3-pack shown" under it from the SERP check; without map checks the 3-pack
  alone), **GSC avg · 7d** (free; with 28-day clicks), **Attention** ("Missing location" or "Location can't be read", which opens
  the keyword's Location box; "Wrong page 5 of 28 days", "Target not ranking", "target ranks now", URL swaps).
- **Columns** menu: Searches / worth, Competitors ("3 chosen, best: rival.com #2"), Local Finder, Worth / mo, 28-day avg, Clicks,
  Ranking now (7 d), Target page, 3-pack, Source.
- Under the table: "SERP check = a position at one moment. GSC avg = Search Console's average over 7 days."
- Click a row to open the keyword panel (the quick view; **Open the full page** in it). The **›** at the end of a row opens the Keyword page: everything about the keyword on one screen ([Keyword page](#keyword-page-keyword)).

*Keyword panel* (header: place, device, check date, depth, searches a month and worth)
- **Overview** tab:
  - **Position over time**: Search Console's average and the paid SERP checks. A keyword checked on both devices draws one line per
    device (**Computer** in blue, **Phone** in green and dashed, each with its own legend entry that shows/hides it); a computer
    check and a phone check are never joined. "You vs the chosen competitors" says "· phone"/"· computer" under each check time when
    both are stored.
  - **Location**: "Now: Wilmington, NC" (or "no location"), then **Client default (Wilmington, NC)**, **Another city** (a city
    box), **The state (North Carolina, statewide)** or **Nationwide (the whole country)**, and **Save location** (an unreadable
    city, or a state typed as a city, shows an error). "A state or the whole country costs the same per check, but a city keyword
    gives the local result people see." **Device** (the client's default, Computer, Phone, Computer and phone) and **Priority** (None, High, Medium,
    Low) save at once, except a device change that costs more (Computer and phone is two checks every time, Maps and More
    businesses follow): it asks a second click with "about $X a month, was $Y". Saving moves the next check there; the change log starts a new baseline (it compares a check only with the
    one before at the same place and device). A state or nationwide keyword is never checked from the shop's pin. Free.
  - **Checked from**: **Automatic**, **The shop** (needs the confirmed pin), **Another city's center…** (type a city, **Look
    up**, then **Use …**) or **A point I choose…** (latitude, longitude, name, **Save**). Changing it starts a new baseline.
  - **Top 4 now**: who holds the top 4 in the latest check, and your position.
- **Competitors** tab:
  - **Use the top N Google results**: ticks the first real businesses in the latest top 10.
  - **Who competes in [service]**: competitors of this keyword's service, biggest threat first, each with **Choose**.
  - A checkbox list of suggested domains (position, "directory", who chose it), **Add a domain** box with **Add**, then **Save
    competitors**. Saving also adds new domains to the client's competitor list. Free.
  - **Map pack competitors (business profile)**: **Use the top N in the map pack**, tick businesses, **Save map competitors**.
    Free; GBP tracking reads these first for money keywords.
  - **You vs the chosen competitors**: a table of each stored check with your position and theirs.
- **What it takes** tab: **Work it out** compares your target page with chosen competitors ranking above you (linking sites to the
  page, strong ones DR 40+, whole site, dofollow, new a month, anchors). Then:
  - If competitors above you have no link data: pick the API (DataForSEO, Ahrefs, Semrush) and **Estimate pulling…**, then
    **Yes, pull N (up to $X)**. (paid: DataForSEO ~$0.024 + $0.000036 a row, up to 1,000 rows each; asks first)
  - "About N more sites linking to your page": the pace, the anchor plan and anchors that worked for them.
  - No target page yet: **Save target page** (pick or type one).
  - **Add N to Link Plan**: one planned link per month row, with the reason in the notes. Adding again adds nothing.
  - **Sites first**: the sites to ask first.
- **Backlink gap** tab: **Show the backlink gap**: your target page against each competitor's ranking page from stored links
  (linking domains, dofollow, anchors, which pages get links, an estimated weight), the median of the competitors, how far behind
  you are, and **Sites linking to them, not to you**. Nothing is pulled or paid.
- **Page changes** tab (only when the keyword has a target page): LinkMap's read of the page against the top competitor pages.
  **Ask LinkMap** / **Look again** queues a job (needs Send to LinkMap on). Each suggestion has **Apply**, **Add to Work Plan** and
  **Dismiss** (Apply and Add show the change first).
- **Checks** tab: **How often this keyword is checked** (Same as the client, Daily, Weekly, Every 2 weeks, Monthly, Off; with no
  location a link back to Overview to set one); **How many Google results its checks read** (Same as the client (top N), Top 10,
  20, 30, 40, 50 or 100, with this keyword's monthly cost; deeper asks first: **Yes, read the top 50 · about $X a month, was $Y**;
  when a check found the client deeper than the tracked checks read, "found you at #34 … **Track at top 40**"; the note of an automatic change, "Depth 100 · auto, found at #67 on 27 Oct", and "Set by hand: never changed automatically" for a depth chosen here); **This keyword's SERP checks** (grouped history with **Check again**, see SERP
  Explorer); **Open SERP Explorer**.

*Three states* (2026-10-22). A keyword on the client's list is in exactly one, said the same everywhere (the Keyword page header,
Client → Services and Service areas, SERP Tracker, Claude's `list_tracked_keywords`):
- **Tracking**: its checks run on the schedule (a keyword paused on its own cadence "Off" is still tracking, paused).
- **Filed**: on the client's list (tier, target page, tags, and its own cadence, device and depth if set), never tracked: nothing is
  checked or spent until tracking is switched on. This is where every keyword Claude files lands (`track: false`).
- **Retired**: tracking was stopped. Every stored check and the history stay; nothing new is checked; it can be tracked again.
Filed and retired are both `status: "retired"` in the table (`active` = tracking); a stop is marked with `stoppedAt` (the app's
**Tracked** switch off, `untrack_keywords`), and a stop from before that mark reads as retired because a scheduled check of it is
stored. In long lists the chip is shown only on the exception (a **Retired** chip on a Services row: the **Track** button already says
"tracking"); the Keyword page header always shows it. Nothing deletes a keyword.

*Compare around a date tab*
- **History** line: days, keywords and dates stored in this browser. A dropdown (90 days, 180 days, 365 days, Everything Google
  has) and **Pull history** / **Pull more**, with **Stop** while it runs. Free. **How the history works** explains it.
- **Compare either side of** (a date), **Window length** (7, 14, 28, 90 days), **Save as relaunch date** (saves the date as the
  client's launch marker). The before and after dates show beside it.
- Three cards: **Keywords in both windows** (new and lost), **Portfolio position, mix held fixed**, **Clicks**.
- A warning when a window overlaps Google's logging error (13 May 2025 – 27 Apr 2026): lead with clicks.
- The table: a **star** to track or stop tracking each keyword, **Before**, **After**, days with data, **Δ Position**, **Trend**,
  **Δ Clicks**, **Clicks** (more in **Columns**), **Filter keywords…** and **Export**.

*Tracking setup tab: "Automatic tracking: choose what to collect and how often"* (badge "Saved · Daily"). Nothing changes until
**Save settings**; each row has an ⓘ that explains it in a sentence or two.
- **Google rankings**: **Check frequency** (Off, Daily, Weekly, Every 2 weeks, Monthly, Custom with **every N days**), **Search
  depth** (top 10 to 100, with the price a check), the monthly cost, "8 keywords ready · 1 missing a location", and the server's
  last run (or "This server has no DataForSEO key"). (paid: $0.0006 per 10 results a keyword a check)
  - **Check on** (2026-10-20): **Computer**, **Phone** or **Computer and phone**: the device for every keyword that has none of its
    own (a keyword picks its own in its panel → Location). Computer and phone is a check on each device every time: **twice the
    checks and twice the price**, and Google Maps rank and More businesses rank follow it, so the footer's monthly total (before →
    after) roughly doubles those three lines and the save asks a second click. Each device is due on its own: a fresh computer check
    never hides a stale phone one. Precision Auto Styling (71 keywords, weekly): Google $0.37 → $0.74 and Maps $0.18 → $0.36 a month.
  - **Adjust depth automatically** (2026-10-27, on by default, per client): a keyword's own depth follows its ranking. After any good
    Google check (scheduled, Check now, Re-check Google deeper, Claude's `run_serp_check`) a keyword found below the depth it reads
    (say #67 while it reads the top 20) is read deeper from then on: top 50 or 100, the smallest step that leaves it room (a place
    needs to be within 75% of the step: #45 at 50 goes to 100). When it climbs back and stays inside a smaller step for two
    **scheduled** checks in a row (#13 then #14) it steps back down, to the client's depth or the smallest step with room, never
    below the client's depth. A keyword that was found and drops out of its depth is looked for one step deeper each check; not found
    even at 100 it goes back to the client's depth and reads "not in Google's top 100" (the Re-check Google deeper offer is not made
    again for it). A keyword never found stays at the client's depth: reading deeper for nothing costs. A depth chosen by hand
    (keyword → Checks, or `set_keyword_depth`) is never changed automatically, and picking "Same as the client" gives the keyword
    back to the automatic depth. The row under the switch says **auto depth adds $X a month (N keywords read deeper than the
    client's top 20)**: the same cost function as the footer prices each keyword at its own depth, so Tracking setup,
    `tracking_cost_summary` and the onboarding costs agree. Each change is written on the keyword (`depthAuto`: from, to, when,
    why), shown as "Depth 100 · auto, found at #67 on 27 Oct" under the keyword on the SERP Tracker row and the Checks tab, and listed
    in the Change Log ("Depth for ppf: top 20 → top 100 (auto, found at #67)", by the schedule). The server does this in one pass
    after checks are stored (scheduler pass, Claude's jobs, the app's own checks about 20 seconds after they finish). Switching the
    client's setting off stops all of it and keeps the depths as they are. **For Claude:** `list_tracked_keywords` and
    `rank_schedule` give each keyword's `depth`/`checkDepth`, `depthSetBy` (client, manual or auto) and `depthAuto`; `rank_schedule`
    gives `autoDepth` (on, keywords raised, what it adds over 30 days); `set_rank_schedule` takes `autoDepth`.
  - **Filed keywords** (2026-10-22), under the keyword ticks: "38 filed (not tracked) · 3 retired", **Show their settings** lists each
    filed keyword with the cadence, device and depth it will have once tracking is switched on (its own, or "client's (Weekly)"),
    and says "Tracking all 38 would add about $X a month at the settings below" (the same cost function as the footer, with every
    filed keyword switched on). Nothing here is checked or spent; read-only (a keyword's cadence, device and depth are set in its
    panel or by Claude).
- **Local visibility**: **Google Maps rank** and **More businesses rank**, each with **Include** and **Frequency** ("Same
  as SERP checks", the default, or Daily, Weekly, Every 2 weeks, Monthly), with the monthly cost (or "off · about $X a month if
  included"). A frequency of its own runs whether the SERP checks are on or not; "Same as SERP checks" with the SERP checks
  off runs nothing and says so. A keyword still needs a location. (paid: map $0.0006 a check, Local Finder $0.0012 a check at 20)
- **Map grid**: the grid size and the cost a scan ("7 × 7 grid, 1 mile apart: $0.029 a keyword a scan", the size is changed on
  GMB → Map grid), a checkbox per tracked keyword and a frequency each: **One time now**, Weekly, Every 2 weeks, Monthly. "One
  time now" isn't saved: **Scan N keywords now · $X** then **Yes, scan N keywords for $X** starts the scans. Without the confirmed
  shop pin it says so, with **Open Client → Location**. (paid: ~$0.029 a scan at 7 × 7: ~$0.13 a month weekly, $0.06 every 2
  weeks, $0.03 monthly)
- **Keyword volumes read once** (added 2026-10-23): a client switched on by an onboarding profile reads each tracked keyword a single time (no monthly refresh; a keyword tracked later is asked once, alone). It shows "On, read once" and "$X one time, no monthly refresh", and is not in the monthly cost. Google Ads gives ONE number for computer and phone together: DataForSEO's search volume has no device field. MCP: `set_keyword_volumes` with `once: true`.
- **Monthly extras**: **Keyword volumes** (Include; $0.06 a city a month; when saved on, **Refresh now…** then **Yes, ask now for
  $X**) and **Report screenshots** (Include, **up to N keywords**; $0.004 a picture every 28 days, "plus $0.004 for each new
  keyword's first picture"; when saved on, **Take this month's set now…** then **Yes, take N for $X**, and the pictures already
  taken). While it is on, each keyword added to the tracker gets one picture of its earliest check (its "before" picture for the
  report), through the spend guard; one bought that failed is not bought again on its own.
- Footer: "Unsaved changes", **Monthly total for this client: $A → $B** (from the cost function each switch uses), **Discard** and
  **Save settings**. A save that raises any line asks **This adds about $X a month. Save?** then **Yes, save** (also when another
  line falls by more: "This switches on or raises …"). Lowering or switching off saves at once. Leaving the page with unsaved
  changes asks first.

**How to use it.**
1. Track keywords (star them on Compare around a date, or ask Claude), and give each one a city (the keyword panel's **Location**,
   or **Review keyword** on the banner) and a target page.
2. Open **Tracking setup**: SERP checks daily at top 20, **Google Maps rank** for local keywords (weekly is often enough), and
   the map grid every 2 weeks or monthly for the 2–3 money keywords. Check the monthly total and **Save settings**.
3. Read the Keywords tab each week: SERP check, Maps (and the 3-pack under it), and **Needs attention**.
4. Open a money keyword: choose 3–4 competitors, then **What it takes** and **Add N to Link Plan** for the links you agree with.
5. After a relaunch or big change, use **Compare around a date** with that date and lead with clicks.

*Background checks for Claude* (2026-10-23, `docs/ONBOARDING-PLAN.md` Part 2 #3). A paid run started by Claude (`run_serp_check`,
`qualify_keywords`) is one job on the server (`server/serpJobs.mjs`), not a long call: it is written to a state file before anything
is paid for, every DataForSEO task id is written down the moment the tasks are posted (also in the market store's task ledger), each
answer is stored once as a SERP check (the market store and SERP Explorer) and a restart reads the open tasks again by id for free
(a task that was mid-send at the crash is marked, never sent twice; a task still open at its deadline is picked up by a free sweep
every 10 minutes for 3 days). A second start for the same client while one runs returns that job: never a second purchase.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The tracked table (positions, Maps position, 3-pack, Search Console, flags) | `list_tracked_keywords` (`mapsPosition` per keyword; `devices` and `positionByDevice` { desktop, mobile } for the computer's and the phone's own position; `device` stays one device, `deviceChoice` is the stored choice incl. "both") | Read |
| The roster in a few lines: counts by state, tier, service, cadence, device and depth, and the monthly cost (the Tracking setup screen's total) | `list_tracked_keywords` with `summary: true` (every row has `state`: tracking / filed / retired; `state: "filed"` filters; `ownCadence` and `checkDepth` show on filed keywords too) | Read |
| Add, change or stop tracking a keyword (star, tier, priority, tags, location, device: desktop, mobile or both; its own cadence and depth, filed or not) | `add_tracked_keyword` (answers `track`, `tracking`, `trackingBefore`), `update_tracked_keyword`; `set_rank_schedule` with `keyword` takes a filed keyword too | Write |
| File, change or stop MANY keywords at once (up to 500): **one dry run, one total monthly cost**, `confirm: true` applies the whole list | `add_tracked_keywords` (default `track: false`: filed; each item: keyword, tier, targetPage, priority, tags, location, checkFrom, cadence, device, depth; skips duplicates and another city's keyword aimed at a service page, as `upsert_service` flags), `update_tracked_keywords` (fields to change, `track: true` starts tracking), `untrack_keywords` (stops the checks, keeps every stored result) | Write (paid when it starts tracking: total shown first) |
| Set the target page and check which page really ranks | `set_target_page` | Write |
| Where a keyword is checked from | `set_keyword_check_from`, `set_home_point` | Write |
| SERP checks: frequency (incl. `biweekly`), depth, device (desktop / mobile / both), per-keyword cadence and its cost | `rank_schedule`, `set_rank_schedule` | Read / Write (paid, confirm) |
| Google Maps rank switch and its frequency (`cadence`: same / daily / weekly / biweekly / monthly) | `set_maps_schedule` | Write (paid, confirm) |
| Local Finder switch, its frequency (`cadence`) and ranks | `set_local_finder`, `local_finder_ranks` | Write (paid, confirm) / Read |
| Map grid keywords and a frequency each (`schedule`), "One time now" | `set_grid_schedule`, `grid_scan` | Write (paid, confirm) |
| "Check now…" (what is due) | `run_due_checks` | Write (paid, confirm + the server-signed `confirmToken` from its preview) |
| **Qualify a list of filed keywords with a live check** (default rule: track if found in the top 50 on either device, check every 2 weeks): the first call is the price; `confirm: true` starts ONE background job on the server (survives a restart, no paid answer lost, one job at a time per client); `jobId` reads the compact table (keyword, device, position, ranking page, map pack, pass / fail); `jobId` + `apply: true` tracks only the passes with one dry run and one total monthly cost | `qualify_keywords` (the same background job and recovery as `run_serp_check`; `rule`: `topN`, `devices` either / all, `cadence`, `mapPackPasses`) | Write (paid, confirm; apply: confirm) |
| Positions of a list of keywords on each device, from the stored checks (keyword, device, position, page, map pack) | `positions_table` (instead of one `serp_snapshot` each) | Read |
| The schedule in a few lines (counts by cadence, device, depth; only the keywords that cannot be checked are listed) | `rank_schedule` with `summary: true` | Read |
| Every paid switch of the client over 30 days and the total (the screens' own functions, to the cent) | `tracking_cost_summary` (the Tracking setup lines, GBP, review race, posts, AI, AI per keyword, All shops nearby, competitor pulls) | Read |
| Keyword volumes switch, numbers, "Refresh now" | `set_keyword_volumes`, `keyword_volumes` (`refresh` + `confirm`) | Write (paid) / Read |
| Report screenshots switch, "Take this month's set", the pictures | `set_report_screenshots`, `take_screenshot_set`, `serp_screenshots` | Write (paid) / Read |
| Position over time (both lines), URL swaps, the Maps position and its history | `rank_history` (`mapsPosition`; `summary: true` by week or month for long ranges, `limit` for the newest days) | Read |
| Top 4 now, one check's results | `serp_snapshot`, `competitor_positions` | Read |
| Suggested competitors, "Use the top N" (organic and map) | `suggest_competitors` | Read |
| Save a keyword's competitors / map competitors | `set_keyword_competitors`, `set_keyword_map_competitors` | Write |
| Competitors by service | `competitor_map` | Read |
| Recommended for this keyword's service | `recommend_competitors` | Read |
| You vs the chosen competitors | `competitor_positions` | Read |
| What it takes | `what_it_takes` | Read |
| Pull missing competitor links | `pull_competitor_backlinks` | Write (paid, confirm) |
| Add the plan rows to the Link Plan | `create_link_plan_item` (one per row) | Write |
| Backlink gap | `backlink_gap` | Read |
| Page changes: ask LinkMap, read, act | `request_linkmap_score` (`score_page`), `linkmap_results`, `linkmap_decisions`, `apply_linkmap_decision` | Write / Read / Write |
| This keyword's checks, Check again | `list_serp_checks`, `run_serp_check` (with `confirm: true` it runs as a background job on the server and waits a minute; `jobId` reads it back) | Read / Write (paid, confirm) |
| Compare around a date (before/after, mix held fixed, entered/left top 10) | `rank_movers`, `gsc_history` | Read |
| Save as relaunch date | `add_annotation` (kind launch), `update_annotation` | Write |
| Google updates inside a window | `list_google_updates` | Read |

**Not in the MCP yet.**
- **Pull history / Pull more / Stop** on Compare around a date: these fill this browser's own copy. Claude reads the server's
  Search Console store instead (`gsc_history`, `rank_movers`; `gsc_sync_now` refreshes a connected client), so the numbers are
  there, but the browser copy can't be filled from the MCP.
- **Export** (CSV file) of the tracked table and the comparison table. The MCP returns the same rows as data, not a file.
- The Tracking setup form's before → after in one call: `tracking_cost_summary` gives every switch's cost and the total as the
  client is set now; a change's before → after is each `set_*` dry run (or the bulk keyword tools' `cost`).
- The client's **Keyword location** has no tool of its own (by the brief, the MCP stays as it is): `update_tracked_keyword`
  sets one keyword's location, and `add_tracked_keyword` gives new keywords the client default.
- **Per service location** (Client → Services, "PPF: Wilmington, NC"): not built. Keywords take the client default; a service's
  keywords can be moved with **Set location…**.

**Related pages.** SERP Explorer (every check), Competitors (the client-wide view), GMB (map grid), Link Plan (where "Add to
Link Plan" lands), Backlinks (competitor links), Client → Location (the shop pin the grid and "The shop" need).

### Google checks set aside, broken checks, goto results (FIX 21; MCP and server, no screen yet)

- **A stored Google check set aside** (organic or map; kept, never deleted): `asideAt` / `asideReason` / `asideBy` ("you", "claude", "auto") on the check
  (`serp_check.aside_at`, log in `serp_check_aside_log`, shown in the Change Log). Left out of the SERP Tracker's latest and history, the Competitors tab's
  tiles, the page-1 % and map top-3 %, share of market and the monthly reports; `includeSetAside` reads them. MCP: `set_serp_check_aside` (dry run first,
  `confirm: true` applies; only when the owner asks), `list_serp_checks` / `rank_history` / `positions_table` leave them out and say how many.
  Setting one aside never makes a check due again (no spend). Server: `POST /api/market/checks/aside`; shared predicate `src/lib/serp/aside.ts`.
- **Broken checks of a date range** (`set_broken_checks_aside`): Google reported 0 results and most results are other states' shops (the 28-31 Oct mobile
  "near me" checks). Judged on the check alone; dry run lists client, keyword, device, day, why; held-back (0 results, not clearly elsewhere) listed apart;
  confirm sets them aside as "auto"; safe to run again.
- **Results wrapped as google.com/goto?url=…** are read as the site they point to (`src/lib/serp/goto.ts`): new checks store the shop's own domain;
  `reread_goto_results` re-reads stored checks (free, dry run shows the client's rank before and after, old domain kept in `serp_item_goto_log`).

## SERP Explorer (`serp`)

**What it's for.** Exactly what Google showed for each search, where the client came up on Google and in the map pack, and what
each check cost. It is also where you run a one-off check of any keyword.

**Where the data comes from.**
- SERP checks (results page and map pack in one call): DataForSEO. **Paid** per check.
- The history: every stored check for the client (scheduled and by hand), kept forever, never overwritten.
- DataForSEO balance: read from DataForSEO's account. Free to read.
- LinkMap's requests: searches LinkMap asks the owner to check. Running them is **paid**.
- Every check started here (Check now, Check again, Check deeper, LinkMap's) **runs on the server**, not in the page: the server writes
  the task's id down the moment DataForSEO takes it, reads the answer even if the page is closed or reloaded, and stores it once in the
  market store and in this page's history. A reload while one waits shows it as waiting, then the result; **Stop** only stops watching.
  The check detail moves to the new check as soon as it is stored.

**On the page.**

*Top*
- **Check now** button (top right): opens the Check now tab.
- **DataForSEO balance** card with **Refresh**.
- **SERP checks this month · this client**: dollars and number of checks ("~" where older checks use list prices).

*Tabs: **History**, **Check now**, and **LinkMap asks (N)** (shown only when LinkMap has open requests).*

*History tab*
- **Search by keyword or place…** box.
- **One line per search / Show every check** switch.
- **Check all again** (or **Check these again** when a search is typed): re-runs the searches shown, each the way it was run
  before, then **Yes, check … · about $X**. (paid, asks first)
- **Check the not found deeper** (Top 20 / 30 / 40 / 50 / 100): re-runs only the searches whose newest check did not find the
  client, reading more results ("Not in top 19" → "#34"). Also in a check's detail as **Check deeper**. (paid, asks first) Found
  deeper: set that keyword's own tracking depth (keyword → Checks).
- *One line per search*: keyword, and under it a **Computer** or **Phone** chip (and the place) on every row whenever the list mixes them
  (a computer and a phone of one search are two rows side by side, never two lookalikes); the place or device every row shares is said once
  above the list ("All checked in Fresno, California; each line says its device."). The detail sheet opens on the device, the place and the day; **Google** position and move; **Map pack**; **Trend**; **Last checked**;
  **Checks · cost**; **Check again** (paid, asks first). Click the line to list every check of that search; click a check to open
  its detail.
- *Show every check*: a flat table (Keyword, Where, Location, Device, Google #, Map pack, Checked, Cost, Status) with **Columns**
  and **Export**. Click a row for its detail.

*Check detail (side sheet)*
- Header: place, device, time, and what this check cost. **Check again** (paid, asks first).
- **Error** (if the check failed).
- **Position history**: every check of the same search; click one to see that day.
- **Checks set aside**: checks that looked wrong (for example run from another place), kept but not used, with **Open that search
  in Google**.
- **Checked from**: the place or exact pin, a small map, **Open this search in Google** (tip: use a private window).
- **Picture of this search**: shows the picture if one exists, or **Save a picture · $0.004** then **Yes, spend $0.004**.
  (paid, asks first; only for checks under 30 days old)
- **Local Services Ads**: who advertises, and whether the client does.
- **What Google showed**: every element on the page (results, map pack, People also ask, AI Overview…), the client highlighted,
  with service chips for known competitors.

*Check now tab*
- **DataForSEO settings**: opens the shared settings dialog (companion, index-check provider, keys, standard or live mode).
- **Your tracked keywords**: a checkbox per keyword (checked at its own place and device; last check shown), **Select all**,
  **None**.
- **Other keywords**: a box, one keyword per line. Then **At a place** (city or "near me") and/or **Across a state** (pick a
  state), and **Look on a Computer / Phone**.
- **How many results**: Top 10, 30, 50, 100, with the price per keyword beside it.
- **Re-check ones done in the last 12 hours** (otherwise they are left out).
- **See the price** then **Yes, spend $X** (paid: $0.0006 per 10 results a keyword on the standard queue; $0.006 at top 100;
  asks first). While it runs: progress and **Stop**. After: what it cost and the balance before → after, **Done**.
- A check left running from before is collected, never run twice (**Stop**, **Forget it**, **Dismiss**).

*LinkMap asks tab*
- The searches LinkMap wants checked, each with its place and why, and **Decline**.
- **Estimate & run** then a second click to run them all at top 10. (paid, asks first)

**How to use it.**
1. Open History and type a keyword to see every check of it.
2. Click a line, then a check, to see what Google showed that day and where the client sat.
3. To look again, use **Check again** on that line and agree the price.
4. To try new keywords, go to **Check now**, type them, pick a place and device, **See the price**, then say yes.
5. When LinkMap asks for checks, open **LinkMap asks**, decline what you don't want, and run the rest.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| List stored checks (organic, map pack, Local Finder) | `list_serp_checks` | Read |
| What Google showed on a day | `serp_snapshot` | Read |
| Check now / Check again / Check all again / Check deeper (tracked or typed keywords, place or state, device, depth, re-check) | `run_serp_check` | Write (paid, confirm) |
| One keyword's tracking depth over the client's (null = the client's) | `set_keyword_depth` (`list_tracked_keywords` shows `checkDepth`) | Write (paid, confirm) |
| Save a picture of a check | `screenshot_of_check`, `save_serp_screenshot` | Write (paid, confirm) |
| See pictures kept | `serp_screenshots`, `file_link` | Read |
| This month's Google-check spend | `cost_report`, `list_costs` | Read |
| Today's spend against the daily ceiling (a Pacific day: it rolls over at midnight America/Los_Angeles, not UTC) | `spend_status` | Read |
| LinkMap's requested checks | `linkmap_workspace` (what: requests), then `run_serp_check` (depth 10) | Read / Write (paid, confirm) |
| Checks set aside and what changed between checks | `serp_changes` | Read |

**Not in the MCP yet.**
- **DataForSEO balance** and its **Refresh**: no tool reads the account balance (`spend_status` gives today's spend against the
  daily ceiling, not the balance).
- **Decline** a LinkMap check request: `linkmap_workspace` only reads the requests.
- **Stop** a running check, and **Forget it** / **Dismiss** for a check collected from an earlier run.
- **DataForSEO settings** dialog (companion, keys, standard or live mode). Keys stay the owner's, by rule.
- **Export** (CSV file) of the "Show every check" table. The MCP returns the rows as data.

**Related pages.** SERP Tracker (the tracked keywords and schedule), Competitors (who ranks), Market.

## GMB (`local`)

**What it's for.** The client's Google Business Profile and Maps on one screen (2026-10-21; it was "demand and map"): **Profile**
(its own profile, where it ranks on Google Maps, the category Google shows it under, its profile changes and reviews), **Map
grid** (where the shop shows on Google Maps, point by point around it), **Vs the top 3** (the client against the three businesses
at the top of Google Maps on its main keywords: reviews, posts and photos, profile gap, reviews from other sites) and **Spam
listings** (fake listings in its Maps results; 2026-10-22). The page was named **Local** until 2026-10-23; it is **GMB** now in the sidebar, the command bar and the page title (the screen id stays `local`, so every old link and saved step still opens it; the command bar still finds it by "local"). The subtitle is "Your Google
Business Profile and Maps". The old **Demand** tab (which cities search for which services) moved to Search Console keywords →
**By city**; an old address `?screen=local&tab=demand`, a saved step and every link to it open the new tab
(`src/lib/navHistory.ts` `movedTab`, and `setView`).

**Where the data comes from.**
- Profile: reads only, nothing is bought from this tab. The profile numbers are the newest Google Maps check (free), or the daily
  profile snapshot when GBP tracking is on; categories and hours are the ones saved on the Client page; the Maps ranks are the stored
  map checks (and the "More businesses" checks when that switch is on); the category Google shows is read from those same checks;
  changes and reviews come from GBP tracking (paid, per client, off until it is switched on on Competitors → Business profiles).
- Map grid: one Google Maps check from every point of a grid around the confirmed shop pin, DataForSEO. **Paid** per scan.

**On the page.**

*Tabs: **Profile**, **Map grid**, **Vs the top 3** and **Spam listings**.*

*Profile tab*
- **Your profile**: Rating, Reviews, Photos, Claimed (with the source and day under the first: "Google Maps check of …" or "Daily
  profile snapshot of …"), then **Categories** (the primary one marked, then the additional ones; the saved ones from the Client page,
  else what Google showed) and **Hours** (saved on the Client page, as runs of days: "Mon–Fri 8:00 AM–5:00 PM"). **Edit on Client**
  opens the Client page. RankLens never changes a profile.
- **Where you rank on Google Maps**: one row per tracked keyword with its **Google Maps** rank on a computer and on a phone (read 100
  deep, with the move since the check before) and its **More businesses** rank when that check is on; click a keyword for its page.
  **Tracking setup** opens SERP Tracker → Tracking setup (where map checks are switched on and priced).
- **What Google shows** and **Shown as, by search**: the category Google shows the client under on each search, with the categories
  rivals show that the client doesn't list (the same read as Competitors → Business profiles → Shown as).
- **Profile changes** and **Reviews** (GBP tracking on): the dated changes found between daily snapshots (a category added, hours,
  rating drop, a burst of reviews), and the review pace (30 and 90 days), reply rate, reviews waiting for a reply and the newest
  ones without a reply. With tracking off, one note says so and **Open Business profiles** goes to the switch and its monthly cost.
- Competitors' Business profiles and how the client compares stay on **Competitors → Business profiles** (a link under the tab).

*Vs the top 3 tab* (the Business Profile extras, `src/views/gbp/*`, `server/gbpExtras*.mjs`, `/api/gbpx/*`)
- **Who "the top 3" are**: the three businesses (never the client) that hold the top of the newest Google Maps check of each main
  (money) keyword, ordered by how many of those keywords they are in the top 3 of ("top 3 on 3 of 3 keywords"), then the top 10, then
  their average place; with no main keyword marked, every keyword that has a Maps check. Named under each section's title.
- Every section reads what is stored (free). A read that fills a section is **paid, shows its price beside the button
  (`ConfirmCost`) and asks a second click**, goes through the daily DataForSEO ceiling and the spend ledger (each response's own cost
  is kept), and skips any business read in the last 25 days by anything (GBP tracking included), so nothing is bought twice. Reviews,
  posts and profile snapshots are the same tables GBP tracking fills, so what a read here stores shows on Competitors → Business
  profiles too.
- **Reviews vs the top 3**: a table (cards on a phone) of you and the three: **12 months** (new reviews), **A month** (twelve little
  bars, Nov → Oct; a paler bar is a month that isn't over or comes before the oldest review read: low, not zero), **Recent rating**
  (the last 3 full months against the 3 before, needs 3 reviews each), **Replied to** and **Reply time** (median). Headline
  sentences above it ("Rival got 40 reviews in 12 months, you 6"). **What customers name in their reviews**: which of your services
  and target cities each business's reviews name, and the ones rivals' customers name that yours never do. **Your reviews waiting for
  a reply**: **Draft a reply** asks Claude to write one in your voice (Claude keeps it with `save_review_reply_draft`); the draft shows
  with **Copy**. Nothing is ever posted. **Read these reviews** (paid: the newest 300 of each business once, about $0.02 each; then 60
  a month, about $0.004) and **Read these every month** (a switch, OFF until turned on, its monthly cost shown: about $0.02 for four
  businesses, plus about $0.09 once for the 12-month history).
- **Posts and photos**: the same layout: posts this month, in 30 days, twelve bars a month, photos on the profile, photos added
  between two readings ("+40 in 32 days"; one reading is only a count; under 30 days of readings is said). A business whose posts
  were never read shows "—", not zero. Headline: "Rival posted 12 times in October, you 0." **Read posts and photos** (paid: each
  business's profile $0.0015 and its posts: 100 the first time about $0.009, then 30 about $0.004) and the monthly switch (OFF; about
  $0.02 a month for four businesses, plus about $0.02 once).
- **Profile gap**: a checklist of what the top 3 have and yours lacks: main and extra categories, services, attributes, photos,
  opening hours, the description's length, products. Each line names who has it and the day it was read; **You have it** lines need
  nothing; the rest have a box you tick when it is done on Google (kept per client, never deleted; a ticked line the data still shows
  missing says "not seen yet" until the next profile read). Products are not in DataForSEO's profile read: that line always says
  "Check on Google". A line the data can't give (your services when your profile was never read) says unknown, never missing. **Read
  their profiles** is the same paid read as Posts and photos.
- **Reviews from other sites**: Yelp, Facebook, Tripadvisor and the like that Google shows on each profile, counted by site with the
  average rating (Google's own reviews counted apart). DataForSEO `extended_reviews`, by cid: $0.0015 per 20 reviews, 40 asked, so
  $0.003 a business (about $0.012 for you and three); **Read other-site reviews** is one paid read, stored and dated; no monthly
  switch.

*Spam listings tab* (free)
- Looks through every business in your Maps results (the newest Maps check of each keyword, the map grid scans and the "shops
  nearby" businesses) for three things. **A stuffed name**: a service, city or sales word in the name that is not the brand, compared
  with the business's own website (its domain and its page title, fetched free for suspect names only and kept 30 days) and the city
  of its address. **A duplicate**: the same phone, website or address on two listings (a chain's branches and a plaza's tenants are
  told apart). **A virtual address**: a mailbox or PMB, a virtual-office or co-working address, a suite used by three unrelated
  businesses, an apartment or a residential street for a category that needs a shop; very few photos only supports another sign
  (RankLens can't see whether a photo shows the outside).
- Four cards (Likely fake, Possible, Marked Not spam, Listings checked), a filter (Open, Likely, Possible, Not spam) and a table
  (cards on a phone): the listing and its address, how sure, what looks wrong, where it ranks for you. **Click a row** for the
  evidence in plain sentences, the places it holds on your keywords (and the map grid), the listing's Google Maps link and Google's
  Business Redressal Complaint Form link. **RankLens and Claude never report anything: you do.** **Not spam** (with an optional
  reason) keeps the listing in the list, marked, out of the counts; the mark and taking it off are kept in a log, never deleted.

*Map grid tab*
- Needs the shop's pin confirmed (**Open Client → Location**) and at least one tracked keyword.
- **Layout** (2026-10-28), top to bottom: **All keywords** (the overview), one tidy **toolbar**, **Scan settings** (one summary line), then the map and
  everything under it for the keyword picked.
  - **All keywords**: one row per keyword that has a scan (a scan set aside doesn't count): the **latest scan** date, **Avg rank**, **Top 3** and
    **Found at** each with ▲▼ against the scan before on the same grid, a **thumbnail of the grid** (one coloured square per point, the map's bands),
    and **who owns the map** (the business with the best share of the top 3, "You" in green when it is the shop; for a BrightLocal import, the competitor
    with the best average rank it printed). Sortable by every column but the thumbnail, searchable, exportable. A click on a row, or ↑ / ↓ with the table
    in focus (they follow the sort and the search), loads that keyword's map below; the page never jumps. Under 1100 px: cards with the thumbnail,
    ending "Show its map". Server: `GET /api/market/grid/overview`. Code: `src/views/local/gridOverview.tsx`.
    **New light** (2026-11-13): a small green dot and "New" beside the keyword when its newest RankLens scan finished after Kalraj last opened that keyword
    here (a click on its row, the keyword picker, a scan in the Scan list or trend, or a link that names it) and within the last 7 days; the tooltip says
    "Finished 6:42 PM". The seen time is one small row per client and keyword on the server (`grid_seen` in market.sqlite), so it holds across devices.
    An imported (BrightLocal) scan is never New. "Mark all seen" (above the table, only while a row is New) puts every light out; "New first" sorts the
    lit rows to the top (remembered in the browser). **Scanning bar**: while a scan of a keyword runs, its row shows "Scanning 23/81" and a thin bar in the
    Latest scan cell, for every keyword scanning, not just the open one; a keyword whose first scan is running gets a row with no numbers yet. One light
    read of all the client's running scans (`GET /api/market/grid/running`, every 5 s while any runs, every 30 s otherwise); when a scan ends the table is
    read again and the bar gives way to the New light. Seen is written by `POST /api/market/grid/seen` (app only); MCP `grid_results` says `isNew`,
    `finishedAt` and `scanning` but never marks anything seen. Rule: `src/lib/grid/seen.ts`.
  - **Toolbar**: Keyword (search box), Scan, Compare with; on the right Show set aside (N), Set aside, "…" and Scan now. The Keyword page link is
    on the map's section. **Compare with** is always there: it lists the earlier scans of the SAME grid (newest first) and, greyed under "Different
    grid: compare the trend only", the earlier ones that are not; with none it says "No earlier scan of this grid" and is disabled. Choosing one
    makes the four cards, the arrows on the dots and the words "since 14 Oct" all measure against THAT scan, for you or for a business picked in
    Show (they used to say "since the scan before" while the map showed the picked scan; and the field disappeared when the newest scan was another grid).
  - **Scan settings**: a card with one line, "7×7 · 1 mi apart · zoom 12 · the client's grid · scanned by hand only · $0.03 a scan", an (i) that holds
    the long explanation of the cost and the grid, and **Edit settings** to open the controls (Grid, Apart, Zoom, this keyword's own grid, the schedule,
    and the notes that ask first). Nothing below it shows empty skeleton rows: picking the keyword already open does nothing, and a scan that can't load
    says so ("This scan didn't load") instead of a skeleton that never resolves.
- **The map opens on the WHOLE grid**: every point in view with room for the biggest dot, when the page opens, on another scan, on another keyword
  and when Show businesses is switched on; picking a competitor to look at leaves the view where you put it. (It used to open at zoom 12 on the middle
  whenever the pins arrived before the map was built.) `src/lib/ui/mapFit.ts`, `PinMap`.
- **Where the shop and the competitors are**: the shop's pin is a red map-pin with a star and the label **You**, always on. **Show businesses**
  (a checkbox in the map's header; RankLens scans only) adds a dark diamond for each competitor near the grid at its real location (the scan's own record
  of the business, else the shops pulled around the client, else the Maps checks stored; one with no stored location is not drawn, and the key says how
  many), labelled with its name and average rank (the top five and the one picked; the rest on hover: "average rank #5.2 · top 3 at 64% of the points ·
  #1 at 9"). Clicking a business in **Who owns the map** (or choosing it in Show) turns its pin amber, draws its ranks on the dots, rings the points
  where it beats you ("they beat you here") and scrolls the map into view. Server: `GET /api/market/grid/businesses`; new scans keep each business's
  pin (`grid_biz.lat/lng`).
- **Delete a scan** (2026-10-28; Kalraj's own exception to "RankLens deletes nothing", for map grid scans and BrightLocal imports of the grid ONLY):
  not a visible button: the **"…"** beside Set aside → **More** → *Delete this scan…* opens a dialog that names the scan (keyword, date and time, grid)
  and says its points and businesses cannot be brought back; **Delete scan** stays off until **DELETE** is typed. The app only: the route
  (`POST /api/market/grid/delete`) refuses a request labelled as Claude's (403 "app-only"), a wrong word (400), an id that is not a scan of this client
  (404: a client id, a check, another client's scan: nothing is touched), and a running scan (409); there is no MCP tool, and Claude is told it can
  never delete one (it sets aside instead). It removes the scan row, its points, businesses and open tasks, in one step, and keeps a one-line record in
  `grid_scan_delete_log` (when, who, the keyword, the day, the grid, how many points counted, average rank, share of the top 3, found at, whether it
  was the baseline: never the points). The **Change Log** shows it ("Deleted a map grid scan: ppf naples … It had: average rank 3.4, in the top 3 at
  41% of the points … Deleted for good"); the scan's own entry goes with it. A deleted baseline passes to the keyword's next finished RankLens scan.
  **Set aside** stays the way to keep a scan out of the numbers.
- **Keyword**: a search box (added 2026-10-23): click it and type to filter every scanned, scheduled and not-yet-scanned keyword (every word
  typed must be in the keyword or in its note, any order: "tint alph", "weekly"); the arrow keys walk the list, Enter picks, Escape closes; on a
  phone the tap opens the list with the keyboard up. The list is grouped by where each stands — **On a schedule** (how often, last scan),
  **Scanned by hand** (last scan, how many), **BrightLocal scans only**, **Not scanned yet** — so which keywords are covered shows at a glance
  (free; read from the stored scans). It is the shared `Combobox` (`src/components/ui/combobox.tsx`).
- **Grid** (3 × 3, 5 × 5, 7 × 7, 9 × 9, 11 × 11, 13 × 13 or 15 × 15; default 7 × 7), **Apart** (0.1, 0.25, 0.5 mile,
  then 1 to 10 miles, plus 250 m and 500 m; each shown in both units, "0.25 mi (402 m)"), **Scan** (pick an earlier scan; "baseline"
  marks RankLens's first; a scan imported from another tool is tagged "BrightLocal · 9×9 · 2 mi"; a scan set aside is hidden unless **Show set
  aside** is on), **Compare with** (an earlier scan of the same grid, or Nothing: draws the change since it on the map).
- **Zoom** (Scan settings, saved per client, free): Neighbourhood (13), **Town (12, default)**, Wide area (11), Rural (10): how wide an
  area Google Maps answers for at each point. 14 is not offered (Google listed only 1–3 businesses a point). Scans at different
  zooms are not compared.
- **Thin points asked again wider**: a point where Google lists fewer than 5 businesses is asked once more at zoom − 1, then − 2
  (never wider than 10), each round through the spend guard ($0.0006 a point, added to the scan's cost). The first full answer is
  kept and counts, marked "widened to zoom 11" (a note above the map says how many); still thin at the widest, it stays "!" and left
  out ("a thin answer: few businesses here"). More than a quarter thin: the note suggests a wider Zoom.
  You see it: while it runs, the progress box says "Google listed fewer than 5 businesses at 7 points at zoom 12: asking them again
  wider, at zoom 11 ($0.0042 so far)"; after, a note "Asked again wider. 7 points … 4 filled up and count; 3 still thin, left out"
  (a warning when the spend limit stopped it), the scan's cost line includes what the re-checks cost, the scan picker says
  "· 4 widened", and each widened dot says its zoom. Claude sees the same in `grid_results` (`askedAgainWider`, `widenedPoints`,
  and the running scan's `widening`).
- **No businesses found on Maps here.** When Google Maps lists no businesses for a keyword (at 95% or more of the points: Fick's "tesla ppf near me",
  81 of 81 empty), the scan is kept as a real result (status `no_results`), never counted as a failure and never retried forever:
  the schedule, **Scan now** (it asks again anyway) aside, leaves that keyword alone for 90 days, then tries once more. You see it: a note
  "No businesses found on Maps here: Google Maps lists no businesses for this search around the shop (checked 3 Nov) … Pick another keyword for the grid"
  (the empty state when the keyword has no real scan), the same line under **All keywords**, "no businesses on Maps (3 Nov)" in the keyword picker, and on the
  Keyword page. A point with no businesses in an otherwise normal scan is greyed ("–") and left out of the numbers. Setup readiness counts it as
  answered (and says "Pick a grid keyword that shows on Maps" when every scheduled keyword is empty). Claude sees `noBusinessesOnMaps: true` (and its
  day, why and retry day) in `grid_results` / `grid_competitors`; `grid_scan` skips such a keyword unless `force: true`. Setting the scan aside releases the keyword.
- **Scan now · $X** then **Yes, scan for $X**. (paid: $0.0006 a point: ~$0.005 for 3 × 3, ~$0.015 for 5 × 5, ~$0.03 for 7 × 7, ~$0.05 for 9 × 9, ~$0.135 for 15 × 15 (225
  points); the line under the settings gives the points, the price a check and the price a scan; asks first)
- A bigger grid while keywords are scanned on a schedule asks first: **Yes, use 9 × 9** with the new monthly cost.
- **This keyword's grid** (added 2026-10-23, under Scan settings): **Use the client's grid** or **Its own grid**, with **Its grid**, **Its spacing**
  and **Its zoom** for the keyword picked. Grid, Apart and Zoom above are the client's: they never change a keyword that has its own (the
  client's change first writes every own grid out in full, so a keyword set to 9 × 9 stays 9 × 9 whatever the client's size becomes). A bigger own
  grid for a keyword on a schedule asks first, with the monthly cost before and after. "Scan now", the price, the map's dots and the
  schedule cost all read the keyword's own grid; the keyword picker shows each scheduled keyword's grid ("weekly · 9×9, 2 mi · last 15 Oct")
  and SERP Tracker → Tracking setup shows an own grid beside the keyword. Scans compare only with scans of the same grid, as before.
  Stored in `project.mapGrid.keywordGrid` (by roster key; `grid_size_plan` writes the same column). A size set by hand is never
  overwritten by `grid_size_plan` apply (it reports `keptTheirOwnGrid`).
- **Scan this keyword on a schedule**: Off (by hand only), Weekly, Every 2 weeks or Monthly, each with its monthly cost. More often
  asks first (**Yes, switch it on**); less often or off saves at once. The same setting as SERP Tracker → Tracking setup's Map
  grid. (paid: ~$0.13 a month a keyword weekly at 7 × 7, $0.06 every 2 weeks, $0.03 monthly; asks first)
- While a scan runs: a progress bar.
- After a scan:
  - A **You / competitor** picker for whose ranks to draw.
  - Four cards: **Average rank**, **Average total rank** (not found counts as 21), **Share of top 3**, **Found at**, each with the
    change since the scan before.
  - The map: a coloured dot per point (green 1–3, yellow 4–10, orange 11–20, grey not found). Pointing at a dot names its rank, how
    far and in which direction it is from the shop, and who holds #1 there; tap or click it for the top 10 from there.
  - **Who owns the map**: each business's top-3 share, found-at and average rank. Click one to draw its map.
  - **Compare two scans** (added 2026-10-28): pick **A (before)** and **B (after)** of this keyword; it opens on the newest scan against
    the newest earlier one laid out the same way. Four views (a switch above): **Side by side** (both maps), **Change map** (one map, each
    point coloured by its move: green ▲ up or "new", red ▼ down or "lost", grey = same, light grey ! left out; pointing at a dot says
    "#7 → #2" and where it is; under it "46 up · 0 down · 3 the same · 0 new · 0 lost"), **Numbers** (the four numbers for B with "was …"
    and the change, coloured when it moved) and **Who gained / lost** (each business's share of the top 3 in A and in B, the biggest
    movers first, you as one row; an imported scan has no businesses per point, so it compares the tool's printed average rank by name).
    Two scans on a different grid (size, spacing, zoom, device, centre, or a BrightLocal import against a RankLens scan) are NEVER drawn
    point by point: the page says "Different grid (9×9 against 7×7 points; 2 mi against 1 mi apart): the points are not the same
    places, so compare the trend only" with a **Show the trend** button. An import is only compared with an import of the same grid.
    A failed or thin point in either scan is left out of the move. Stacks on a phone (the maps one under the other, the table as cards).
    Code: `src/lib/grid/compare.ts` (pure), `src/views/local/gridCompare.tsx`.
  - **How it has moved**: one chart with a switch for **Average rank** (1 at the top), **Share of top 3** and **Found at** over every scan
    of the keyword; a point gives its date, number and grid, and a click (Enter, or a second tap) opens that scan on the map. RankLens's own
    scans and imported scans are two lines (imports dashed, hollow dots, another grid; the legend hides one); a caption says when the grid
    changed along a line, so a jump there is not read as Google.
  - **Set aside** (added 2026-10-28; RankLens deletes nothing): **Set aside** beside the Scan picker asks for an optional reason and keeps the
    scan in the store, hidden from the Scan picker, Compare with, Compare two scans, the trend, the reports and snapshots (Market's map grid
    cell, share of market), onboarding readiness, "the scan before", the keyword list's counts and the MCP reads. **Show set aside (N)** puts
    them in the picker (marked "set aside"; opening one shows a note with the reason and **Bring back**) and lists them under the page with **Open** and
    **Bring back**. A re-import of a set-aside imported scan leaves it set aside. A scan still running cannot be set aside. Every set-aside and
    bring-back is an entry in the Change Log (who, the reason); the scan itself stays in the Log, marked. Free. Server: `POST /api/market/grid/aside`;
    `GET /api/market/grid/scans?includeSetAside=1`; stored on the scan row (`aside_at`, `aside_reason`, `aside_by`) and in `grid_scan_aside_log`.
    MCP: `set_grid_scan_aside` (owner action: only when the owner asks); `grid_results` and `grid_competitors` leave set-aside scans out and say
    how many (`setAsideLeftOut`), `includeSetAside: true` reads them.
  - **Re-score a stored scan for the right "you"** (FIX 21, MCP only for now): when the shop's Google listing links to a different website than the
    client's (DecoTinting: listing → tintamerica.com) the scan counted the shop's own pin as a competitor and read 0%. `rescore_grid_scans` matches the
    client by its listing id (cid / place id) first, then its website, and rewrites the client's rank at each point from the stored businesses. Free; dry
    run first (share of top 3, found at, average rank before and after); undo puts the ranks back (kept in `grid_rescore_log`). Imported scans are left
    alone. Server: `POST /api/market/grid/rescore`; logic `src/lib/grid/rescore.ts`.
  - The dots shrink with the grid (36 px for 3 × 3 to 5 × 5, down to 20 px for 15 × 15) so the map, the dots and the four cards fit at
    1280 and 375 px.
- **An imported scan** (a BrightLocal Local Search Grid PDF read by the `brightlocal-grid-import` skill): free, never posted to
  DataForSEO, labelled "BrightLocal · 9×9 · 2 mi" in the Scan and Compare lists, the trend, Market's map grid cell and the reports.
  It keeps its own size, spacing, centre (the confirmed pin unless the PDF states one) and date, the rank at each point (a point
  shown as "-" is not found, counted 21; a point the tool didn't give is left out), the average map rank as the tool printed it and
  the tool's competitor table (average rank, reviews, rating, categories, links, authority), shown in place of "Who owns the map".
  It is never mixed into a RankLens average and never compared with a RankLens scan (the grids differ), and it never counts for
  the schedule, "last scanned" or the baseline. The same client + keyword + date + source replaces itself; nothing is deleted.

**How to use it.**
1. On **Profile**, check the numbers, the categories and the hours against the Client page; look at where the shop ranks on Google
   Maps and which category Google shows it under for each search. On **Vs the top 3**, read the headlines first, then work down the
   Profile gap checklist and tick lines as they are done on Google; on **Spam listings**, open the likely ones and decide.
2. Switch GBP tracking on (Competitors → Business profiles, cost shown first) to see profile changes and reviews here.
3. On **Map grid**, confirm the shop pin first, pick a money keyword, run **Scan now** at 7 × 7 and agree the price.
4. Put the 2–3 most important keywords on a schedule (every 2 weeks or monthly is often enough), and use **Compare with** to show
   movement.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The profile next to its competitors', and what to fix | `gbp_compare` | Read |
| Profile changes, reviews | `gbp_changes`, `gbp_reviews` | Read |
| Where the shop ranks on Google Maps / in "More businesses" per keyword | `list_tracked_keywords` (`mapsPosition`), `local_finder_ranks` | Read |
| The category Google shows per search | `category_by_search` | Read |
| Demand by city (now Search Console keywords → By city) | `local_grid`, `keywords_by_city` | Read |
| Confirm or see the shop pin | `set_home_point` | Write |
| Scan now | `grid_scan` | Write (paid, confirm) |
| Bring in a scan made in another tool (BrightLocal): dry run, then `confirm: true` | `import_grid_scan` | Write (free) |
| Grid size, spacing, zoom (13 / 12 / 11 / 10), scheduled keywords and a frequency each (`schedule`; old `weekly` list) | `set_grid_schedule` | Write (paid, confirm) |
| A grid of its own for a keyword (`keywordGrid: { "ppf near me": { size: 9, spacingMiles: 2 } }`, or `keyword` + `size`/`spacing`/`zoom`; null puts it back on the client's); change the client's default without touching the keywords already on (`keepExisting: true` pins every scheduled keyword to its current grid first). The dry run lists each keyword's grid and the cost over 30 days before and after (added 2026-10-23) | `set_grid_schedule` | Write (paid, confirm when it costs more) |
| Size the grid from results per Core service (added 2026-10-23): what to scan next with its price; `confirm` starts the next step's scans; `apply` writes each service's size to its scheduled keywords and records it | `grid_size_plan` | Read / Write (paid, confirm) |
| The four numbers, a scan on a date (imported scans included, with `source`; `source: "ranklens"` for RankLens's own; `widenedPoints` lists points asked again wider) | `grid_results` | Read |
| Who owns the map, where they beat the client (an imported scan: the tool's competitor table) | `grid_competitors` | Read |
| Did a change move the map | `change_outcome` | Read |
| Fake and spam listings in the Maps results, with evidence, positions and where the owner reports | `gbp_spam` | Read |
| Mark a listing Not spam (owner's say-so, `confirm: true`) | `set_listing_not_spam` | Write (free) |
| Reviews against the top 3, the services and cities customers name, replies, reviews waiting | `gbp_review_race` | Read |
| Keep a drafted reply for the owner to copy (nothing is posted) | `save_review_reply_draft` | Write (free) |
| Posts a month and photos added against the top 3 | `gbp_posts_photos` | Read |
| What the top 3 have on their profile that the client's lacks | `gbp_profile_checklist` | Read |
| Tick a checklist line (owner's say-so, `confirm: true`) | `set_profile_checklist_item` | Write (free) |
| Reviews Google shows from other sites | `gbp_other_sites` | Read |
| Buy one of those reads (price first; `confirm: true` to spend) | `gbp_extras_read` | Write (paid, confirm) |
| The monthly switch of the review race or the posts and photos (OFF until turned on) | `set_gbp_extras_switch` | Write (paid, confirm) |

**Not in the MCP yet.** None found.

**Related pages.** SERP Tracker (tracked keywords, map pack checks), Competitors (business profiles), Client → Location (shop
pin, categories and hours), Search Console keywords → By city (the old Demand tab).

## Competitors (`competitors`)

**What it's for.** Who ranks against the client on Google and in the map pack, what changed on the results and when, who moved on
which date, how the client's Google Business Profile compares, and every shop nearby.

**Where the data comes from.**
- The stored Google and map pack checks (market store). Reading them is **free**; the checks themselves are paid on SERP Tracker.
- The change log: worked out on the server from the stored checks. **Free.** Your notes are kept on the server.
- Business profiles comparison: built from the stored map checks. **Free.** Daily profile reads, reviews and posts need **GBP
  tracking** (**paid**).
- All shops nearby: a monthly Business Listings search around the shop, DataForSEO. **Paid.**
- Keyword gap, Top pages and Authority over time (docs/COMPETITOR-RESEARCH.md): reads of the chosen competitors from **Ahrefs** or
  **DataForSEO** (you pick). Each read is **paid**, shows its price beside the button and asks a second click; what it finds is stored
  on the server with its date and kept (the history grows). Reading what is stored is **free**. Your own positions in the gap come from
  Search Console and your latest SERP checks, also free.

**On the page.**

*Tabs: **Competitors**, **Keyword gap**, **Top pages**, **What changed**, **Who moved when**, **Business profiles**, **All shops nearby**.*

*Competitors tab, on top: **Authority over time***
- A chart of the client against its chosen competitors, month by month: **Rating** (Ahrefs' Domain Rating, or DataForSEO's own rank on
  the same 0-100 scale: a site's line is drawn from one source, never a mix), **Traffic** (estimated visits a month from Google) and
  **Linking sites** (referring domains). The client is the primary colour, the competitors grey in steps (each with its own dash and its
  own legend entry; click a legend entry to hide a line). Hover, tap or the arrow keys read a month.
- A table under it: each site's latest value, its change over 12 months (or since its first stored month), where it came from and the
  newest month stored.
- **Read these sites**: pick **Ahrefs** or **DataForSEO**; the price shows beside the button (Ahrefs: units; DataForSEO: dollars), then
  **Yes, read these sites**. The first read goes back 24 months; later reads add only what is new. **A site's month is bought once**: a
  site already read this month is listed as "Already read in Oct 2026, so not bought again" and the button stays off until next month
  (a competitor shared by two clients is bought once too).
- **Read these sites every month** (Off by default): once a month the server reads each site that has no read for the month. It shows
  "about N units a month" or "about $X a month" first and needs **Switch on** then **Yes, switch on**; **Switch off** is immediate.
  Nothing is read on its own before you switch it on. Reads stop at the daily spend limit.
- Empty state until something is stored ("Nothing read yet").

*Competitors tab, below it*
- **Recommended competitors** (on top; read-only, free; MCP `recommend_competitors`):
  - A **service** switch (All services, then the client's services). For the service: the businesses that **keep showing up
    across its tracked keywords**, wherever a customer looks: Google's top 10 (latest SERP check), the 3-pack, Google Maps' top 10,
    the Map grid (top 3 at 20% or more of a scan's points; imported BrightLocal scans count, labelled) and the AI answers.
  - Not a fixed top 5: it recommends the businesses above the biggest gap in the scores (at least 3, at most 12). The next few are
    **Also seen**; chosen ones that no longer recur are **Chosen, not recurring** ("Seldom seen now", or "Not in any check now").
  - A keyword counts by weight (main ★ ×3, money ×2, high priority ×1.5, times a damped log of its searches when known), a place by
    its own (Google 1, 3-pack 1, Maps 0.8, grid 0.8, AI 0.6; a place that isn't measured is left out, never counted as zero). A little
    extra where the business ranks **above the client**, and for holding its place across the last checks.
  - Directories and social sites are left out; national brands with a local page (Tint World, Ceramic Pro, Sun Stoppers…) are marked
    **National brand**, not dropped. The client itself is never listed.
  - Each row: the business, a **Score** bar (0–100), **where it shows** (Google 7/9 · 3-pack 5/9 · Maps · Grid · AI with counts), the
    **reasons** in words ("In Google's top 10 for 7 of 9 Window Tinting keywords (★ 3 of 3), in the 3-pack on 5, ahead of you on 4,
    named by AI in 3 of 16 answers") and **Choose** (its site: adds it to the client's list and to the keywords it shows on) or
    **Choose listing** (its Google listing: adds it to those keywords' Google Maps competitors).
  - **Choose all recommended**: two clicks; the first lists who will be added (national brands are left out of it: choose them one at a
    time). Nothing is ever chosen automatically.
  - The same list shows in SERP Tracker → a keyword's panel → Competitors as **Recommended for <service>**.
- **You**: the client's organic and map pack position on every checked keyword.
- If the map pack isn't tracked: a note with the cost to switch it on in SERP Tracker → Tracking setup.
- **Service** filter chips (All services, Ceramic coating, PPF…).
- **Main competitors: in both** (organic top 10 and map top 10), **Organic competitors**, **Map competitors**. Each row has
  positions, service chips (red where it beats the client) and **Choose** (adds it to the client's list and to every keyword it
  ranks on). "no website" rows can't be chosen. Free.
  A row opens a drawer with where it ranks, keyword by keyword, and **See their backlinks** (Backlinks → Competitors → Links, set to that competitor).
- **Named by AI only**: businesses the AI answers name that aren't in the Google lists.

*Keyword gap tab*
- **Read keywords** (paid, price first): source **Ahrefs** or **DataForSEO**; for DataForSEO a **How** switch: **Their top keywords**
  (one read of each competitor's keywords on Google's first two pages) or **Only what you lack** (they rank, you don't, or you are
  beyond page 1: two smaller reads). Under the button: the price in words and each competitor with its last read date. Needs the
  competitors to be chosen first; a note says so when none are. Volumes are for the whole country: for choosing, never local rank.
- The result (free, from what is stored): keywords the competitors rank for that the client doesn't rank for, or ranks 10 or more
  places below. Local ones first (the keyword names one of the client's cities, or says "near me"), then the keywords the most
  competitors share, then searches a month. A table of **Keyword** (with its service and a city or "near me" chip), **Searches a
  month**, **Who ranks** (the best competitor and its position, "+N more"), **You** (the position and where it came from: Search Console,
  Latest check, or DataForSEO) and **Plan**. Cards below 1100 px. The **Best** column is in the Columns menu.
- Filters: **All competitors**, **All services**, **Local only**, **Also keywords I rank near them on** (shows the ones you already
  rank near them on, too).
- **Plan** adds the keyword to the Game Plan (the same add as Search Console keywords → Plan; "Planned" once it is there). It never
  starts tracking: you do that in Client → Services.
- When opened from Top pages: **Keywords of /page/ on rival.com** with **Show the whole gap**.

*Top pages tab*
- **Read pages** (paid, price first): the same source picker. Each chosen competitor's pages that bring it traffic. Ahrefs gives each
  page's top keyword directly; DataForSEO gives traffic and keyword counts, and a page's top keyword is then taken from the keywords
  you have read for that competitor.
- The table (free): **Page** (opens it) with the competitor under it, **Traffic a month**, **Keywords**, **Top keyword** (position and
  searches), **In the gap** (a button with how many of that page's keywords are in the stored gap: it opens the **Keyword gap** tab on
  just those keywords; "—" when none are stored). Filter by competitor. Cards below 1100 px.

*What changed tab*
- **Project started** date (changing or clearing it asks first: every report counts from it), **Keyword** (or all), **Show** (All
  changes, Important only, Not reviewed yet).
- One card per day: what changed (entered or left the top 10 or the map pack, moves of 3+, your moves, new or gone result types,
  the kind of page ranking). **Show** / **Hide** opens and closes it.
- Per change and per day: **Your note**, **What we did about it**, **Reviewed** tick, **Save**.
- On a day many keywords moved: **Log as a Google update** (adds a timeline note).

*Who moved when tab*
- **Organic / Map pack**, **14 / 30 / 90 days**, **Keyword** (or all keywords, each one's best position).
- A grid: one row per competitor (yours on top), one column per date, the position in each cell.

*Business profiles tab*
- **Compare / Gap by keyword / Shown as** switch.
- *Compare*:
  - **What to fix**: plain items with their evidence ("4 of 5 competitors list …").
  - The table: categories, rating, reviews, reviews in 30 days and reply rate (with GBP tracking), photos, posts (with GBP
    tracking), hours, claimed. Cells where the client trails most competitors are tinted. Click a business name to open its
    profile: facts and sources, rating spread, reviews by month, unanswered reviews (yours first), review topics, and what
    changed in its profile.
- *Gap by keyword*:
  - Pick a **Main keyword**.
  - Your profile against the map competitors chosen for it: main category, extra categories, services, attributes, review topics,
    reviews, photos, posts, hours.
  - **Jev's answer** with **Ask Jev again** (needs Send to LinkMap on).
- *Shown as* (free, read-only; MCP `category_by_search`): Google Maps shows a business under the category that fits the search, chosen from
  its primary and additional categories (NVS: "Window tinting service" on tint searches, "Car detailing service" on PPF ones). From the
  newest good Google Maps check of each tracked keyword: **what Google shows you as**, whether that **fits the keyword's service**, what the
  **top 3 and top 10 show** (counted), and **rivals show, you don't list**: a category most of the top 5 rivals show that is on none of your
  listing's categories (any check, or saved on Client). Findings in plain words with their counts, grouped by service; a keyword with no Google
  Maps check, or one you're not in, says so and claims nothing. Evidence for the owner to weigh; RankLens changes no profile. Client → Business
  has a one-line version under the categories.
- **GBP tracking** (On/Off badge):
  - Options: **Reviews (weekly)**, **Posts (weekly)**, **Also read the last 200 reviews once**, and (added 2026-10-23) **Only the map
    competitors I chose: no nearby fill-ins** with **Most businesses read** (5 to 25, the client included). An explicit list reads only the
    client and the map competitors chosen for the main keywords, in the order chosen, never the nearby businesses that used to fill the
    count; it says how many chosen ones the cap leaves out. It is the default for a new switch when any are chosen; a switch made before
    keeps what it was agreed at. It shows who would be read and the cost.
  - **Switch on** then **Yes, spend about $X a month**. (paid: ~$0.40 a month for 6 businesses; the 200-review backfill ~$0.09
    once; asks first)
  - When on: **Read now…** then **Yes, read now for $X** (paid, asks first), **Save options**, **Switch off**.
  - **Read all N…** then **Yes, read N businesses · about $X a month** when chosen map competitors raise the count (up to 25,
    ~$1.50 a month).

*All shops nearby tab*
- **Switch on · up to $X a month** then **Yes, spend up to $X a month** (needs the confirmed shop pin). (paid: ~$0.05 a month,
  asks first)
- When on: **Pull now…** then **Yes, pull now (up to $X)** (paid, asks first), **Radius** (10, 25, 50 km), **Switch off**.
- A map (your shop red, new shops green, map-pack shops yellow with how many keywords, others grey) and **Only new** filter.
- A table: **Shop** ("new", "not claimed"), **Category**, **Rating**, **Reviews**, **Away**, **Ranks for**, and **Watch** (adds
  its website to the client's competitor list).

**How to use it.**
1. On **Competitors**, read **Main competitors: in both** and **Choose** the 3–4 real rivals.
2. Each week, open **What changed**, filter **Not reviewed yet**, write a note and tick **Reviewed**. Log a Google update when many
  keywords moved on one day.
3. Use **Who moved when** to show a client which day a rival jumped.
4. On **Business profiles**, work through **What to fix**; for money keywords use **Gap by keyword**.
5. Switch on GBP tracking or All shops nearby only when you need review pace or new shops, and agree the price.
6. To find what rivals rank for that the client doesn't: **Keyword gap** → **Read keywords** (check the price), then **Plan** the
  ones that fit; **Top pages** shows which of their pages bring the traffic. Read **Authority over time** once a month, or switch the
  monthly read on, to show a client how its Domain Rating and traffic move against the rivals'.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The keyword gap (stored); read the competitors' keywords (dry run, then confirm) | `keyword_gap` (`pull`, `confirm`) | Read (pull spends, with confirm) |
| Competitors' top pages, with their keywords in the gap | `competitor_top_pages` (`pull`, `confirm`) | Read (pull spends, with confirm) |
| Domain Rating and traffic over time; the monthly read and its switch | `authority_history` (`pull`, `switchMonthly`, `confirm`) | Read (pull and switch spend, with confirm) |
| Organic, map and "in both" lists, your own positions | `market_competitors` | Read |
| Service chips, filter by service, named by AI only | `competitor_map` | Read |
| Recommended competitors per service (the ones that keep showing up), with the reasons | `recommend_competitors` | Read |
| Choose a competitor | `choose_competitor` | Write |
| The change log (what changed, by day) | `serp_changes` | Read |
| Note, reviewed, action taken on a change or a day | `review_serp_change` | Write |
| Log as a Google update | `add_annotation` (Google algorithm update) | Write |
| Project start date | `update_project` (`startedAt`) | Write |
| Who moved when | `competitor_timeline` | Read |
| Profile comparison and what to fix | `gbp_compare` | Read |
| Gap by keyword | `gbp_gap` (after `set_keyword_map_competitors`) | Read |
| Shown as: the category Google shows you under per search, the top 3/10, and what rivals show that you don't list | `category_by_search` (`project`, `service`) | Read |
| A business's profile, reviews, changes | `gbp_history`, `gbp_reviews`, `gbp_changes` | Read |
| GBP tracking switch and options (also "Read all N"; the explicit list and cap) | `set_gbp_tracking` (`list: chosen`, `cap`) | Write (paid, confirm) |
| Read now | `gbp_read_now` | Write (paid, confirm) |
| All shops nearby switch and radius | `set_area_shops` | Write (paid, confirm) |
| Pull now | `area_pull_now` | Write (paid, confirm) |
| The shops list | `area_businesses` | Read |

**Not in the MCP yet.**
- **Ask Jev again** on Gap by keyword: `request_linkmap_score` takes `score_placement`, `score_page`, `compare_options` and
  `site_plan`, not this profile-decision job.
- **Watch** on All shops nearby (add one website to the client's competitor list on its own). `choose_competitor` and
  `set_keyword_competitors` add it only as part of choosing it for keywords.

**Related pages.** SERP Tracker (per-keyword competitors and map competitors), GMB (map grid), AI Visibility (who the AIs
name), Timeline (logged Google updates), Client (start date, shop pin).

## AI Visibility (`ai`)

**What it's for.** Whether the client is named when people ask an AI (ChatGPT, Gemini, Google AI Overviews, AI Mode, Bing Copilot,
and Claude and Perplexity after a price check), how high, whether its site is cited, who else is named, and how that changes.

**Where the data comes from.**
- AI answers to saved questions: DataForSEO (and the model providers for Claude and Perplexity). **Paid**, off until switched on.
- Each tracked keyword as typed: Google's AI Overview is read from the daily SERP check (**free**); AI Mode and the chat
  assistants are their own switch (**paid**).
- Monthly discovery: DataForSEO's database of AI Overview and ChatGPT answers. **Paid.**
- Sentiment: one small model call per sentence that names the client. **Paid** (fractions of a cent).

**On the page.**

*Tabs: **Overview**, **Questions**, **Keywords**, **Sources**, **Competitors**, **Settings**.*

*Overview tab*
- No answers yet: a note and **Open Settings**.
- A card per platform: named in N of M runs, average rank, cited, change since the last cycle.
- **Brand checks (not counted)**: answers to questions that name the client.
- **Trend** (carries the client's notes: a dashed line and a dot per note day, hover for the words, click for **What changed after**;
  click a check, then **Log what we did on …**), **Share of voice** against the competitors, **How the sentences about the client read** (with sentiment on), **What
  changed since the last cycle**.

*Questions tab*
- **Kind of prompt** filter (All, Best / who to hire, Question, About the business, Compare, Near me); a **Platform** picker on a
  phone.
- A grid: questions down, platforms across. Each cell: "named in 2 of 3", position, a link icon when the site is cited.
- The **star** on a question runs it daily (up to 5).
- Click a cell to open the answer: one line on what it did, the answer text with the client and competitors highlighted,
  businesses named in order, sources in rank order, searches the AI ran, the samples side by side, the history, and the
  platform's own check link.

*Keywords tab*
- Each tracked keyword exactly as typed, across AI Overview, AI Mode and the chat assistants. Click a cell for the answer.
- When the keyword switch is off: a note with the cost and **Open Settings**.
- When on: **Ask every keyword now** then **Ask now** (shows runs and cost first). (paid: ~$0.40 a cycle for 16 keywords on the
  four cheap platforms; ~$3 with Claude and Perplexity; asks first)

*Sources tab*
- **Sites the AIs cite**: each site with how often and for how many questions, marked "your site", "you're listed", "link
  planned" or "not listed". **Add to Link Plan** then **Yes, plan it** (plans one branded link to the home page this month,
  status planned; nothing bought).
- **Your pages the AIs cited**.
- **Searches the AIs ran**: content ideas, each with **Add to Work Plan** then **Yes, add it**.
- **Already in the AI databases** (monthly discovery): answers that name or cite the client, example questions, top cited sites.
  **Run it now…** then **Yes, pull it**. (paid: at most ~$0.62, asks first)

*Competitors tab*
- Each tracked competitor's share of answers per platform, the questions where they are named and the client isn't, and **Also
  named, but not tracked**.

*Settings tab* (nothing is saved until **Save settings**; leaving with unsaved edits asks first)
- **Draft the 16** (Questions card, added 2026-10-23): Kalraj's hand-written pattern drafted from the client's Core services, home city and other
  cities, the brands its services use and the chosen competitors: 6 best / who to hire (3 in the home city for the Core services, 3 asking
  who to hire in the other cities), 3 cost, 3 near me, 2 compare (service against service, brand against brand), 2 brand; 5 starred. Shows
  the list with its kinds, the notes (no Core service picked, no cities, no competitors) and the names it would add as aliases. **Use
  these** replaces the questions below with the draft (a question already there keeps its platforms and keyword) and adds the aliases;
  **nothing is saved until Save settings**. MCP: `build_ai_prompts` (a draft; saving is `set_ai_prompts`, which now also takes `aliases`).
- **Track AI visibility for this client** checkbox, with the monthly cost as set.
- **Platforms**:
  - Tier: **Core**, **Standard**, **Full**, **Custom**.
  - A checkbox per platform, with its price a run and **samples** (1–5). Claude and Perplexity are locked until the price
    check.
  - **Cycle** (Weekly, Monthly), **Run starred prompts daily**, and how many top questions go to Claude and Perplexity.
- **Extras**, each off until ticked:
  - **Ask each keyword of the AIs**, with platform checkboxes.
  - **Monthly discovery (LLM Mentions)**.
  - **Sentiment**.
- **Prompts**:
  - **Suggest from tracked keywords**: tick the ones you want, then **Add the ticked ones** (or **Cancel**).
  - **Add one** (a blank prompt).
  - Per prompt: **star**, text, kind, **on**, and a remove button.
- **Names that count as the client, and as each competitor**: name lists used to spot them in answers.
- **Save settings**: when it costs more, a second click **Yes, spend about $X a month**. (paid: Core ~$1.30 a month; asks first)
- **Claude and Perplexity: price check**: ten real calls on your own prompts to measure their price.
  **Check the price…** shows the cost, then **Yes, run the price check**. (paid: ~$0.20, asks first)
- **Runs**: answers stored, waiting, failed, 30-day spend. **Run now…** then **Yes, send N runs ($X)** (paid, asks first).
  **Check for answers now** collects finished answers.

**How to use it.**
1. Open **Settings**, press **Draft the 16** (or **Suggest from tracked keywords**), keep the good questions, edit them, and star up to 5 key ones.
2. Choose **Core**, tick **Track AI visibility**, **Save settings** and agree the monthly price.
3. After the first cycle, read **Overview**: named in N of M, by platform.
4. Use **Competitors** to see who is named instead, and **Sources** to plan links on cited sites the client isn't on.
5. Add **Searches the AIs ran** that have no page to the Work Plan.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Overview: named in N of M, share of voice, trend, what changed | `ai_visibility` | Read |
| The AI rounds per tool: dates, prompts asked / answered, full or not (FIX 21) | `ai_cycles` | Read |
| One answer (text, rank, cited, sources, samples) | `ai_answer` | Read |
| Every client's AI line | `ai_portfolio` | Read |
| Keywords as typed, across AI places | `ai_keyword_visibility` | Read |
| Ask every keyword now | `run_ai_keyword_check` | Write (paid, confirm) |
| Sites the AIs cite, your cited pages, searches the AIs ran | `ai_sources` | Read |
| Add a cited site to the Link Plan | `create_link_plan_item` | Write |
| Add an AI search to the Work Plan | `create_work_item` | Write |
| Monthly discovery: read, run now | `ai_discovery`, `run_ai_discovery` | Read / Write (paid, confirm) |
| Competitors in AI answers | `ai_competitors` | Read |
| Saved prompts, switch state, tier, cost | `ai_prompts` | Read |
| Suggest prompts | `suggest_ai_prompts` | Read |
| Draft Kalraj's 16 prompts and the aliases (Draft the 16) | `build_ai_prompts` | Read |
| Save the prompt list (text, kind, star, on) and add aliases | `set_ai_prompts` | Write (confirm if cost rises) |
| Switch, tier, platforms, samples, cycle, starred daily, extras | `set_ai_tracking` | Write (paid, confirm) |
| Names that count as the client and competitors | `update_project` (`aiAliases`) | Write |
| Claude and Perplexity price check | `run_ai_pilot` | Write (paid, confirm) |
| Run now | `run_ai_check` | Write (paid, confirm) |
| Check for answers now | `ai_tick` | Write (confirm + the server-signed `confirmToken` from its preview) |

**Not in the MCP yet.** None found.

**Related pages.** Competitors (named by AI only), SERP Tracker (the tracked keywords the Keywords tab asks), Link Plan, Work
Plan, Market.

# Part 3 · Search Console data

## Search Console keywords (`keywords`)

**What it's for.** Every search the client showed up for in Google, ranked by how many extra clicks a month it could bring. It
is where you find quick wins, weak click rates and keywords that are slipping.

**Where the data comes from.**
- A connected client: the server's Search Console store (synced in the background, kept past Google's 16 months). **Free.**
- A client that isn't connected: Search Console exports you imported (Imports page). A manual export stops at 1,000 rows, and
  the page says so in an amber note. **Free.**
- The date range or snapshot, and the one it is compared with, are picked in the top bar, not on this page.

**On the page.**

*Tabs: **Keywords** (the list below) and **By city** (2026-10-21; it was Local's Demand tab).*

*By city tab*
- Which cities search for which of the client's services, from Search Console: a place × service table, **free**. The data is the one
  read (`useLocalGrid`) that Local's Demand tab used; nothing about it changed, only where it lives.
- No data yet: **Import data**. **Retry** if the list of places couldn't load.
- **Your target cities**: the client's place list (Client → Local grid places, else its city list) and every city the website has its
  own page for (a globe chip), plus "Implicit local" ("near me"). Chips of the target cities, **Edit the list**, and the target
  cities with no searches yet. LinkMap plans pages and links for these only (MCP `local_grid` / `keywords_by_city`: `target` on
  every row, `targetCities`, `targetOnly: true`).
- **Possible new targets**: cities people search for the client's services that are not on the list and have no page.
  **Add to your targets** buttons ("+ Marietta, GA · 62 impressions") move a city up.
- Each table: **Place**, **Service**, **Impressions** (with an up/down arrow), **Position**, **Queries** (hidden by default),
  **Page** ("our page ranks", "wrong page ranks", "no page yet"), **Flags** (Demand no page, Page no demand, Wrong page,
  Cannibalised, Close to page 1), **Score**. Click a row for the cell's detail: its flags, the page that should win against the page
  Google shows, sample searches with **Open in Keywords** (opens the Keywords tab searching those), how the score is worked out, and
  **Record as an issue** and **Add to Work Plan**.

*Header (Keywords tab)*
- **This snapshot / All snapshots** switch. All snapshots joins every stored day (connected client) or every imported
  snapshot into one list with the newest numbers. It is greyed out for an unconnected client with fewer than two snapshots.

*Difficulty* (2026-10-21)
- A **Difficulty** column: the keyword's difficulty 0–100 with its word (0–29 **easy**, 30–59 **medium**, 60–100 **hard**); the
  source and the day it was read are in its title. Empty ("—") until read. Sortable and exported.
- **Get difficulty** (above the table): reads difficulty for the keywords in the list (the first 1,000 of it). The owner picks the
  source: **DataForSEO** (Labs `bulk_keyword_difficulty`, the default) or **Ahrefs** (`keywords-explorer/overview`). **Paid:** the price
  is on the button ("about $0.132 on DataForSEO (1 request)" for 1,000 keywords: $0.012 a request + $0.00012 a keyword; Ahrefs about 11
  API units a keyword, at least 50 a request), a second click confirms, and it goes through the server's daily spend ceiling and the
  spend ledger (feature "Keyword difficulty"). A number read in the last 30 days is reused: only keywords with none, a stale one or one
  from the other source are bought; if all are fresh the button reads **Read again** (priced). Nothing runs on a schedule.

*Table toolbar*
- **Preset chips**: **Quick wins** (position about 4–15 with the most upside), **Low CTR** (page 1, clicking well below the
  expected rate), **Zero-click** (100+ impressions, almost no clicks), **Branded** (contains the brand), **Near-me / local**
  (local or city words), **Decaying** (lost clicks against the compare period; also shows keywords that vanished).
- **Search keywords…** box (typo-tolerant), and a **regex** button to search with a pattern instead.
- **Filters**: per-column filters (contains / doesn't contain for text, ranges for numbers). **clear filters** removes them.
- **Columns**: show or hide columns. Hidden by default: Δ Clicks, Δ Position, Seen in N snapshots, Intent, Geo, Modifier.
- **Export**: downloads the rows on screen as CSV.

*Table*
- Columns: Query, Clicks, Impressions, CTR, Position, Opportunity (extra clicks a month), CTR gap, Difficulty, and the optional ones above.
- **Add to Game Plan** button on each row (shows "In Game Plan" once added): puts the keyword on the Game Plan with its target
  position.
- Click a row to open the **keyword detail** drawer (**Open the keyword page** inside it, and **Keyword page** beside each keyword, show everything about it on one screen).

*Keyword detail drawer (shared with Pages)*
- Badges: brand, intent, city, modifier. Clicks, Impressions, CTR, Position, and "+N clicks/mo potential if moved to
  position X".
- **Trend** chart with a **Clicks / Impressions / Position** switch (weekly over all stored history for a connected client). It carries the
  notes that concern this keyword or page (its own, the keywords or page it is meant to win, and the client's): a dashed line and a dot per
  note day. Hover for the words, click a dot for **What changed after**; click a point, then **Log what we did on 14 Oct** (the dialog opens with
  that day and this keyword or page filled in).
- **Pages ranking for this**: the pages Google showed for it ("from GSC", or "inferred" from URL similarity when only an
  export exists). Click one to open that page's detail.
- **Tags**: type and press Enter to add; x removes one. **Note**: free text, saved as you type.
- **Add to Game Plan** (or **In Game Plan, view**), and **Log a change** (dates a change on the client's timeline, filled in
  with this keyword).

*Empty state*: **Import data** opens Imports when there is no data yet.

**How to use it.**
1. Pick the client and the date range in the top bar.
2. Click **Quick wins** and sort by Opportunity.
3. Open a keyword to see which page ranks for it and how it has moved.
4. Click **Add to Game Plan** for the ones worth working on.
5. After changing a page, use **Log a change** so the result can be measured later.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The opportunity table with presets (quick wins, low CTR, zero-click, branded, near-me, decaying) | `opportunities` (level: keywords), `top_opportunities` | Read |
| Search for a keyword | `search_keywords` (`all` + `offset` pages through every keyword, `countOnly` counts) | Read |
| One keyword's day-by-day trend | `gsc_history` (query), `rank_history` | Read |
| Pages ranking for a keyword | `pages_for_keyword` | Read |
| Biggest gains and losses | `rank_movers` | Read |
| Totals for the range | `summary` | Read |
| Which data is stored | `list_snapshots`, `gsc_status` | Read |
| Add to Game Plan | `create_game_plan_item` (kind: keyword) | Write |
| Log a change | `add_annotation` | Write |
| Difficulty per keyword (what is stored; `pull: true` is a dry run with the price, `confirm: true` reads and spends) | `keyword_difficulty` | Read; Write (paid, confirm) |
| By city: demand per place and service | `local_grid`, `keywords_by_city` | Read |

**Not in the MCP yet.**
- Tags on a keyword (add or remove).
- The free-text note on a keyword.

**Related pages.** Pages, Cannibalisation, Game Plan, SERP Tracker, Imports.

## Pages (`pages`)

**What it's for.** Every landing page that got impressions in Google, ranked by opportunity. It is also where spam or junk
URLs are hidden from every Search Console number in the app.

**Where the data comes from.**
- Same as Search Console keywords: the server's Search Console store for a connected client, or imported exports. **Free.**
- **Fetch all keywords** in the page drawer asks Google's Search Console API directly for that page. **Free.**

**On the page.**

*Header*
- **Exclude** button (shows the count hidden, e.g. "Exclude (12)"): opens the **Excluded URLs** dialog.
- **This snapshot / All snapshots** switch (same rules as Keywords).

*Excluded URLs dialog*
- **Exclude by pattern (URL contains)** box with **Exclude**: hides every page whose address contains the text, and keywords
  that only rank through them, from every view. It shows how many pages match as you type. A pattern that matches half the
  site or more asks "Exclude anyway?" first.
- Lists the **Patterns** and **Individual URLs** already hidden, each with **Restore**. Nothing is deleted; data keeps
  syncing.

*Table toolbar*
- **Preset chips**: **Quick wins**, **Low CTR**, **Zero-click**, **Decaying** (no Branded or Near-me for pages).
- **Search by slug or paste a full URL…**, **regex**, **Filters**, **Columns**, **Export** (same as Keywords).

*Table*
- Columns: Page, Clicks, Impressions, CTR, Position, Opportunity, CTR gap (Δ columns optional). **Add to Game Plan** on each row.
- With Google Analytics connected: Visits, Leads (and Stayed, Lead rate behind Columns). Analytics counts a page once, so when
  Search Console lists the same page twice (`/` and `/?utm_source=GBP`) the row without a query string carries the numbers (else the
  one with most impressions) and the other says "same page as /". Sorting, Export and totals count the page once (also in
  Cannibalisation's sheet and the Plan a link picker); `src/lib/ga4/pageOwner.ts`.
- Click a row for the **page detail** drawer.

*Page detail drawer*
- The same numbers, trend chart, Tags and Note as the keyword drawer.
- **Backlinks to this page, Open →**: jumps to Backlinks → Your links → Pages.
- **Keywords this page ranks for**, with **Open full list →** (opens the full page-keywords screen).
- **All keywords for this page (GSC API)**: two date boxes, **Fetch all keywords** (no row cap), and an **Export to CSV**
  button once rows arrive.
- **Exclude this page (spam)**: hides this one URL (restore it in the Exclude dialog).
- **Add to Game Plan**, **Log a change**.

**How to use it.**
1. Click **Quick wins** or **Low CTR** to find pages with upside.
2. Open a page to see its keywords and its backlinks.
3. If junk or hacked URLs show up, click **Exclude** and hide them by pattern (check the match count first).
4. Add the pages worth work to the Game Plan, and log changes as you make them.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The page opportunity table with presets | `opportunities` (level: pages) | Read |
| Pages by clicks or impressions | `top_pages` | Read |
| All keywords a page ranks for | `keywords_for_page` | Read |
| One page's trend | `gsc_history` (page) | Read |
| Backlinks to a page | `links_to_page` | Read |
| See, add or restore exclusions (patterns and single URLs) | `set_exclusions` (dryRun shows how many pages a pattern hides) | Read and Write |
| Add to Game Plan | `create_game_plan_item` (kind: page) | Write |
| Log a change | `add_annotation` | Write |
| Device and country split | `gsc_devices`, `gsc_countries` | Read |

**Not in the MCP yet.**
- Tags on a page (add or remove).
- The free-text note on a page.

**Related pages.** Search Console keywords, Backlinks (Your links → Pages), Game Plan, Schema.

## Cannibalisation (`cannibal`)

**What it's for.** Keywords where two or more of the client's own pages compete for the same search, so Google splits the
impressions instead of ranking one page well. It also shows which pairs of pages clash most often.

**Where the data comes from.**
- Search Console's keyword × page rows in the server's store, for the range picked in the top bar. **Free.** A plain
  export has no keyword-to-page link, so an unconnected client sees "Needs Search Console's keyword × page data" with
  **Open the client settings**.
- The page each keyword should win: a tracked keyword's target page (SERP Tracker), or else a Game Plan item's target.
- Nothing is stored, except an issue when you ask for one.

**On the page.**

*Summary tiles*: **Keywords checked** (20+ impressions; branded left out unless included), **Cannibalised** (two or more pages
each with 10%+ of impressions, in the top 30), **High / medium / low**, **Impressions split off** (went to a page other than the
leader).

*Controls*
- **By keyword / Page pairs (N)** switch.
- **Severity**: All, High, Medium, Low (keyword view only).
- **Include branded** checkbox (off by default: a brand search reaching several pages is normal).
- **Count the Business Profile link** checkbox (off by default: the profile's website link is the map listing, not a rival
  page).
- Search box and **Export** on each table.

*By keyword table*: Keyword, Severity, Impressions, Clicks, Competing pages (share and position each; the target page in
green), Split off, Target (Leads / Not leading).

*Page pairs table*: the two pages, Shared keywords, Impressions, Biggest shared keywords. Clicking a pair switches to By keyword
filtered to that pair, with a **Show all** button to clear it.

*Keyword sheet (click a keyword)*
- Each competing page with its share, position and clicks, a link to open it, and **Backlinks** (jumps to Backlinks → Your links → Pages).
- Whether the target page leads, and how many times the top page changed day to day.
- **Record as an issue**: adds a Duplication issue with the evidence (or shows "Recorded in Issues (status)").
- **Keyword detail**: opens the keyword drawer.

**How to use it.**
1. Pick a 90-day range in the top bar.
2. Start with **High** severity.
3. Open a keyword: check which page should win and whether it does.
4. Click **Record as an issue** for the real problems, then plan the fix (merge, re-target, or internal links).
5. Look at **Page pairs** to spot two pages that should be merged or made clearly different.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The full report: keywords, severity, page pairs (with include branded / Business Profile options) | `cannibalisation_report` | Read |
| One keyword in detail, including how often the top page changed | `cannibalisation_report` (keyword) | Read |
| Record as an issue | `create_issue` (category duplication, dedupeKey "cannibal:<keyword in lower case>") | Write |
| Set the page a keyword should win | `set_target_page` (tracked keyword), `update_game_plan_item` (targetPage) | Write |
| Day-by-day top page for a keyword | `rank_history` | Read |

**Not in the MCP yet.**
- None found.

**Related pages.** Issues, Search Console keywords, SERP Tracker (target pages), Game Plan.

# Part 4 · Improve & build

## Issues (`issues`)

**What it's for.** The register of problems found on a client's site, each kept with its evidence until it is fixed and
checked. Nothing is deleted: an issue set aside is "Won't fix".

**Where the data comes from.**
- Issues recorded by you (Add issue), by Claude through the MCP (audits), by LinkMap's crawl, and by "Record as an issue" on
  Cannibalisation. **Free.**
- Every change is dated by the server and kept for good (the issue's history).
- "Google after" reads the Search Console store: the 28 days after the fix against the 28 before. **Free.**

**On the page.**

*Header*
- **Recorded by** switch: Everyone, You, Claude, LinkMap (each with its count).
- **Which issues** switch: **Open** (open, verified, in progress), **Fixed & won't fix**, **All**.
- **Add issue** button.

*Severity strip*: open counts for Critical, High, Medium, Low, plus fixed, won't fix and total recorded.

*Table*: Severity, Issue (with a Claude badge when Claude wrote it), Page / subject, Category, Status, Found by, First seen,
Fixed on, Google after (what Google did after the fix), Last verified, Linked work, Recorded by. Search box, Filters, Columns,
**Export**. Click a row to open it.

*Add an issue dialog*
- **Title**, **Category** (Technical, On-page, Content, Duplication, Internal links, Schema, Links, Google Business, Speed,
  Entity), **Severity** (Critical, High, Medium, Low), **Page (optional)**, **Evidence**, **Note**, and **Line for the client's
  report** (plain words, no tool names). **Add issue** saves it as found "Manual", first seen today.
- It refuses the word "disavow" and the agency's name anywhere in the text.

*Issue sheet*
- **Where** (the page link), **Evidence**, **Verified** (when and how it was last checked on the live site), **Work to fix it**
  (linked Work Plan items; click to open one), **Notes**, the **Line for the client's report**.
- **What the crawl found** (LinkMap issues only): the rule, the affected pages (up to 200), and the fix.
- **Status** switch: Open, Verified, In progress, Fixed, Won't fix.
- **What Google did after the fix** (once fixed), and the full **History** of changes, newest first.

**How to use it.**
1. Have Claude run an audit; its findings land here with evidence.
2. Keep **Open** selected and work from the top (worst first).
3. Open an issue, read the evidence, and plan the fix in the Work Plan.
4. When the fix is live, set the status to **Fixed** (or have Claude verify it on the live site).
5. A month later, check **Google after** to see if it helped.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The register with filters (status, severity, category, url, who recorded it, text), with "Google after" | `list_issues` | Read |
| Counts by severity, category, status (one client or every client) | `issue_summary` | Read |
| An issue's full history | `issue_history` | Read |
| A month's issues for the report (found, fixed, still open, what Google did) | `issues_month` | Read |
| Add one issue / an audit's findings | `create_issue`, `bulk_create_issues` | Write |
| Change status, severity, category, text, client line | `update_issue` | Write |
| Record a live-site check | `verify_issue` | Write |
| Link the work item that fixes it | `link_issue_to_work_item` (the app only shows the link) | Write |

**Not in the MCP yet.**
- "What the crawl found": the list of affected pages and the fix that LinkMap stored for a crawl issue.

**Related pages.** Issues · all clients, Work Plan, Cannibalisation, Reports.

## Schema (`schema`)

**What it's for.** First, the list of every page the client's site publishes, with what kind of page each is. On top of that
list it builds the schema markup (JSON-LD), and it checks the markup the live site already has.

**Where the data comes from.**
- robots.txt and the sitemaps it names (the pages themselves are not fetched). **Free.**
- The client record (business facts), the confirmed page kinds, and the service-area places.
- Place lookups: Wikidata. **Free.**
- **Check live schema**: reads up to 40 money pages (home, service, location, about, contact) from the live site. **Free.**

**On the page.**

*Header*: **Clear** (only when pages exist): removes every discovered page for this client, after "Remove all N discovered
page(s)?".

*Crawl box*
- **Website** field (pre-filled from the client record).
- **Crawl sitemap** / **Re-crawl**: reads robots.txt and the sitemaps and stores the page list. A successful crawl writes the
  website back to the client record. A **Sitemaps checked** report shows below.

*Service areas*
- Place chips: green (found), amber (needs a choice), red (no match), dashed (not looked up yet).
- **Resolve**: looks the places up on Wikidata.
- For a place with several matches, click the right one. A picked place has an **x** to undo the pick (asks first; it
  affects every client that serves that place).

*Generated schema*
- **Build schema**: builds the markup from the client record, confirmed kinds and resolved places. Shows "Facts that would
  improve this", errors and warnings grouped by problem.
- **Download**: a zip of every block plus a manifest. Disabled while there are errors.
- **Copy** on each block (also disabled while there are errors).
- **This site runs Rank Math** checkbox: blog posts then use Rank Math's variables. Only for sites that paste into Rank Math.

*Schema on the live site*
- **Check live schema**: grades what the pages already publish ("N of M clean"). Click a row to see what is wrong.

*Page list*
- Kind chips (each a filter): **All**, **N unconfirmed**, then one per kind (Home, Service, Location, Blog post…).
- **Re-guess**: re-classifies every unconfirmed page now that the whole site is known. Pages you confirmed are left alone.
- **Confirm N**: accepts the remaining guesses as they stand.
- Table: #, Path, **Kind** dropdown (italic = a guess; picking one confirms it), Last modified, Listed in (which sitemap).

**How to use it.**
1. Check the **Website** field and click **Crawl sitemap**.
2. Click **Re-guess**, then fix any wrong kinds with the dropdown and click **Confirm**.
3. Click **Resolve** under Service areas and pick the right place where asked.
4. Click **Build schema**, fix what it lists, then **Download** or **Copy** the blocks.
5. Click **Check live schema** to see what the site publishes today.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Crawl the sitemap into the page list | `run_site_inventory` | Write |
| Read the page list with kinds and confirmed flags | `list_site_pages` | Read |
| Re-guess unconfirmed kinds | `reguess_page_kinds` | Write |
| Set a page's kind (confirms it) | `set_page_kind` | Write |
| Confirm the guesses | `confirm_page_kinds` | Write |
| Change the business facts the markup is built from | `get_project`, `update_project` | Read and Write |
| Profiles that should be in sameAs | `profile_entries`, `upsert_profile` | Read and Write |

**Not in the MCP yet.**
- **Clear** (remove the whole page list).
- **Resolve** service areas on Wikidata.
- Picking a place match, or undoing a pick.
- **Build schema**, **Download**, **Copy** (generating the markup).
- **This site runs Rank Math** switch.
- **Check live schema** (the live audit).

**Related pages.** Client (business facts), Services, Pages.

## Backlinks (`backlinks`)

**What it's for.** One clean list of the client's backlinks, built from every tool's exports (Search Console, Ahrefs, Semrush,
Mangools, DataForSEO) with nothing hidden. From here you check links, set spam aside, compare with competitors, and queue
follow-up work.

**Where the rows are kept.** The parsed backlink rows (hundreds of thousands) live in the server's backlink store, not the vault
(docs/BACKLINK-STORE.md). An import sends its rows to the server in chunks; the Backlinks screens and every Claude/LinkMap read take them
from there, one client at a time. The vault keeps each import's small record. Nothing is deleted: a replaced import is retired and its
rows stay. The rows this browser already held are sent to the server once, in the background.

**Where the data comes from.**
- Export files you import (CSV, Excel, ZIP) and links you paste. **Free.**
- Competitors' links: their exports (imported as the competitor's) or an API pull. **Paid** for pulls.
- Index checks (is the linking page in Google): DataForSEO or Serper, through the local companion app on this Mac. **Paid.**
- Domain Rating: Ahrefs' free endpoint. **Free.** Site traffic: Ahrefs API. **Paid** (Ahrefs units).
- Redirect traces: plain HTTP from the server. **Free.**
- Broken links (links to pages that now answer 404 or 410): Ahrefs or DataForSEO. **Paid**, price first, stored and dated.

**On the page.**

*How the page is laid out* (regrouped 2026-10-22, docs/BACKLINKS-PLAN.md step 4)
- Under the title a **switch: Your links / Competitors / Work**, then that group's tabs. Where you are is in the address
  (`&group=yours|competitors|work&tab=…`, plus `&show=` on Links and `&competitor=` on the Competitors tabs), so any tab opens in a new
  tab. **Every old `tab=` address redirects** (`src/lib/backlinks/nav.ts`): overview, anchors, spam keep their names; all → Links
  (Show: Links), domains → Links (Show: Sites), page → Pages, redirects and broken → Fix, sources → Citations (Work), queue → Action
  queue (Work), compare → Competitors.
- **Your links:** Overview · Links · Anchors · Pages · Fix · Spam. **Competitors:** the group in `src/views/backlinks/competitors/`
  (until its own tabs land it shows today's Compare). **Work:** Action queue · Citations · Imports.
- **Show spam (N)**: one checkbox, the same words on every list of your links (Links, Anchors, Pages) and on Compare. Off by default,
  one setting for all of them. Off leaves spam out and counts it; on keeps those rows in, each with a red **Spam** chip and the reason on
  hover (you marked it, you judged it toxic, or the API flagged a link). There is no "Hide spam" or "Include spam" any more.
- **Looks like spam** (one spam engine, `src/lib/spam/*`, the same rules and words in the app, the server and the MCP): on YOUR links the
  stricter rules (a template network: the same long anchor on 3+ sites; an SEO-sales anchor; a throwaway or site-checker domain name) only
  **suggest**. Those links are NOT hidden: they stay in Links (every Show) with an amber **Looks like spam** chip (the reason on hover and, on
  Sites, beside it) and there is a **Looks like spam** filter on Sites and on Pages / Links. Two answers: **Confirm spam** (it becomes your mark,
  hidden like any spam, every client) and **Not spam** (dismissed, stored in `spamReview`, never suggested again; it writes no global mark).
  Competitors keep the stricter rules as hiding rules. Suggestions are derived each time, never written onto a link.

*Header buttons*
- **Settings**: the local companion's URL and token with **Test connection**, the index-check service (None, DataForSEO with Standard
  ~$0.003 or Live ~$0.01 a query, or Serper) and its speed, **Check plan usage** (Ahrefs), and the LinkDetective token. **The
  DataForSEO and Ahrefs keys are not here: a note points to Imports → Keys and tokens → API connections** (with a button that opens
  it). Keys managed on the server show as such.
- **Report**: **Download CSV** (one row per link) or **Printable summary** (opens a page to print for the client).
- **Import backlinks**: opens the import dialog.
- **Rebuild** (re-matches the imported rows into domains and links; no API, no cost) moved to Work → Imports.
- Empty state (Your links): **Import backlinks** and **Load sample backlinks**.

*Import backlinks dialog*
- Drop or pick files. Each report is detected (Ahrefs Backlinks / Referring domains, Semrush Backlinks / Referring domains,
  Mangools LinkMiner, GSC Latest links / Top target pages / Top linking sites); you can fix the report type and column mapping.
- **Whose links are these?**: This client, a competitor, or **Another competitor…** (type its domain). A competitor's links go
  to the server's market store, never into the client's own list.
- **Paste links**: a list of URLs Search Console counted but didn't export, or brand-new links, with **Points at** (one of the
  client's pages, optional).

*Your links → Overview*
- Notes when there is no GSC export, or only domain-level reports.
- Tiles: referring domains per tool, **In 2+ tools**, **GSC coverage**; spam domains left out of the counts.
- **Tool overlap** (which tools found which domains), **Classification breakdown** (Confirmed, GSC only, Not in GSC export,
  Indexed · not in GSC export, Linking page not indexed), **Changes since previous import** (links and domains added or
  removed). The Imports list moved to Work → Imports.

*Your links → Links* (one table, three ways to show it: today's Domains and All links, merged)
- **Show: Sites / Pages / Links** (in the address as `&show=`; opens on Sites). **Sites** = one row per linking site (the old Domains tab);
  **Pages** = one row per linking page (the old All links "One per page"); **Links** = every link, one row per linking page → your page
  (the old "Every link"). "One per domain" is Sites. The same **Views**, **filters**, **Columns**, **Export**, search and detail sheet as
  before, and each Show keeps the saved filters and columns its old tab had.
- **Show spam (N)** (see above) and **Enrich** sit in the toolbar. **Enrich** is one menu that replaces the two long bars; each item
  says its price first and acts on the sites or links on screen (so filtering first can only make a purchase smaller):
  - **Free · Check domain rating**: fills in Domain Rating (Ahrefs' free endpoint) and updates matching Marketplace vendors.
  - **10 Ahrefs units a site · Check traffic**: works out the price first (choose Only never checked / Also skip imported figures /
    Check every site again), then **Check traffic**; **Stop** while it runs. (paid: Ahrefs units, asks first)
  - **About $0.0030 a page · Verify indexing**: the crawler-only followed links (found by an API tool, not in Search Console): checks
    the companion, shows the page count and cost, then **Verify indexation**. A checkbox re-checks pages already verified (paid again;
    results are kept 30 days). (paid: ~$0.003 a page standard or ~$0.01 live on DataForSEO, ~$0.001 Serper, asks first)
  - **Free · Collect paid index results**: fetches DataForSEO results already paid for.
- **Views** (Confirmed, Editable (fixable), Ahrefs only, Semrush only, Mangools only, DataForSEO only, GSC only, Not in GSC
  export, Dofollow, Nofollow/UGC, Lost) and **filters** on DR, traffic, UR, AS, Trust/Citation Flow, rel, type, anchor,
  classification, found by, indexation, your verdict, link status, spam, pages and dates.
- Each link row: a **Review** verdict button (Alive, Unclaimed listing, Link removed, Page 404, Site dead, Toxic) and a **Queue for
  indexing** star. Each site row: verdict, **Source** (add to the Source Library), **Work Plan**, and **Mark as spam** / **Not spam**
  (applies to every client).
- When filters match nothing, it offers **Remove "<filter>"** or **Clear all filters**.

*Link detail sheet (click a link)*
- **Queue for indexing** / **Remove from queue** (removing asks first).
- **Verify this link**: index check plus a live check of the page, through the companion. (paid: one index query, ~$0.003–0.01,
  no extra confirm)
- Source, target, presence per tool, verification, why it got its classification, attributes, metrics, timeline, all exported
  columns.

*Your links → Spam*
- **N look like spam — review** (only when there are some; the same N is on the Spam tab): the Sites table of the sites the stricter rules
  suggest, each with the reason and **Confirm spam** / **Not spam**. Confirming moves it to **Spam sites** below.
- **Spam sites**: the Sites table, spam only: why each is spam (you marked it, your toxic verdict, flagged by the API) and **Not spam**
  (puts the site back for every client).
- **Spam pointed at made-up pages** (moved from Compare): sites sending links to pages the client doesn't have, with **Mark all N as spam**
  (asks; applies to every client) and **Show them**.
- **Disavow file** (moved from the Action queue): **Export disavow.txt**: only links marked for disavow review, never the client's own
  domains; it warns that this can hurt rankings and asks before it downloads.
- Domain detail sheet (click a site anywhere): the same buttons, **Add links** (paste URLs from this site), its links with a verdict each,
  and **Live Ahrefs data** with Domain Rating **Check (free)** and Organic traffic **Check (10 units)** or **Reuse (0 units)** when fresh.

*Your links → Anchors*
- **By anchor / By target page** switch, **Show spam (N)**.
- **Anchor profile** bar (branded, naked URL, exact, partial, generic, empty, other); click a type to filter.
- Tables with Export. Opening an anchor shows each link using it with the sentence around it, and **Open in Links** (Show: Links).

*Competitors group* (docs/BACKLINKS-PLAN.md §2.B; `src/views/backlinks/competitors/`; it replaces the old Compare tab's pull form and Link gap)
- A switch under the title (**Your links** / **Competitors**) and, inside Competitors, five tabs: **Overview**, **Links**, **Link gap**, **Spam**,
  **Imports**. Each has its own address: `?screen=backlinks&group=competitors&tab=links&competitor=rival.com`. The competitor choice rides
  in the address so a link opens in a new tab, and survives a reload.
- **Every link is counted once**, however many tools found it (a link Ahrefs and DataForSEO both found is one link). Counts come from the
  server's merged answer (`GET /api/market/backlinks/links`, plan §7); **Spam** is left out of every count and shown on request.
- **One competitor list**: the competitors you chose for the client plus the ones chosen on its active keywords (`competitorsOf`); the
  pull dialog, Keep fresh, Overview, the picker and the gap all use it.
- *Overview*: **You vs each competitor**: linking sites, links, link strength, anchor mix, **Found by** (the five round G·A·S·M·D letters;
  hover says "Found by Ahrefs on 20 Oct 2026"); **Followed**, **Pages with links** and **Spam sites left out** are in the Columns menu.
  Strength, pages and the mix are worked out from each competitor's strongest links (up to 4,000; a hover says when it is fewer than all).
  Click a competitor (or **See links**) to open its Links. A listed competitor with no links yet has a **Get links** link in its row.
  Buttons: **Get links** and **Keep fresh** (dialogs), **Refresh**.
- *Get links* (dialog; moved out of Compare): competitor, **Pull from** (each source with its price first: DataForSEO about $0.06 per 1,000
  rows, Ahrefs about 6 units a row, Semrush 40 units a line, Mangools plan rows with no dollars; greyed without a key), **How many rows**, **One
  per linking site**. The **price is looked up as soon as the choice changes** (free, nothing is called at the provider) and is on the button
  that spends it: **Get links · up to $0.06**, then **Yes, get links · up to $0.06** / Cancel. Mangools still runs in the background with its page
  progress. A paid pull never starts without the second click.
- *Keep fresh* (dialog; moved out of Compare): Off / Monthly, source (price first), rows per competitor, one per linking site; **Save** asks
  "Yes, save · nothing → up to $X a month" when switching on.
- *Links*: the **Competitor** picker (**All competitors**, with a Competitor column, or one competitor's own links), **Show Sites / Links**, **Show spam (N)**
  (off by default; a spam row has a "spam" chip and the reason in its **Spam** column), **Sort by** (domain rating, links from the site, first seen,
  last seen, anchor or site name) and **Filters**: found by (tool), followed / nofollow, rating from–to, their page contains, lost, your links (not
  linking to you / also linking to you), linking to at least N competitors (Sites, All), new in 90 days. The server filters, sorts and pages
  (100 at a time, **Show more**); a filter only the app can apply (also linking to you, at least N competitors) reads the whole list first.
  Columns: linking site (and page), **Their page**, **Your page** (the matching page of the client's: the same rules as before, `src/lib/backlinks/matchPage.ts`;
  "home (no matching page)" when nothing matches; "Page not known" for a linking-sites report, never a guess), anchor, rating, **Found by**,
  last seen (lost marked), and in the Columns menu followed, first seen. The table scrolls inside its own box on a narrow desktop (first
  column sticks); below 1100 px each row is a card. Click a row for a drawer (the link, both pages, who found it and when, or for a site
  every page it links to and a button to **each competitor's Links**). Row actions: **Mark as spam** / **Not spam** (the one global
  domain mark: every client and competitor sees it; saved to the vault first so the server's lists change at once) and **Plan a link**
  (adds a planned link to the matching page, branded anchor, this month; the competitor's page and anchor go in the item's notes as a
  model; nothing is added twice). **Export all** writes every row of the filtered list as CSV (the table's own Export writes the rows read so far).
- *Link gap*: the Links tab pre-filtered to sites that do not link to you, **Sites** first: the same columns, filters and actions, with
  **Linking to at least N competitors** next to the picker. Spam is left out.
- *Spam*: the competitors' spam linking sites with **Why it is spam** (the API flagged it, a template network, SEO-sales anchors, a throwaway or
  checker name, or your mark), the competitors each one links to, links, rating, **Found by**, and **Not spam**. Under the picker:
  spam sites per competitor (click one to open it) and a count per reason.
- *Imports*: on top, the **Coverage** grid: one row per competitor on the client's list, columns **Ahrefs · Semrush · Mangools · DataForSEO** (the
  round tool letters). A filled cell has the rows and the date of the current import ("linking sites" for a Semrush/Ahrefs referring-domains
  report); a faint dashed one means that tool has nothing for that competitor. Each row says "N of 4"; competitors with the most gaps come first;
  **Missing a tool** filters to the ones with a gap. Each cell has **Pull** (**Refresh** when filled), which opens Get links set to that competitor
  and tool with the price first (nothing is spent until its own confirm; off with "No API key — Imports → Keys and tokens → API connections" when the
  tool has no key), and **Upload CSV**, which opens Import backlinks set to that competitor with a one-line hint on where to export it in that tool
  (a warning if the file turns out to be another tool's). DataForSEO has no export file: Pull only. Phone: one card per competitor with the four
  tools in a row. Below the grid, the full list (**Import history**):
  every competitor pull and upload (competitor, tool as its letter and name, links or linking sites, rows, date the data is as of, when added, from the API or the
  file), read-only. **Counted** marks the ones the totals use; an older import of the same competitor, tool and report is **Older** history.
- Links in: **Competitors → a competitor → See their backlinks** opens that competitor's Links; a keyword's **Backlink gap** and **What it
  takes** have **Open in Backlinks** (one chosen competitor → its Links; several → the Link gap for all competitors).
- The old **Compare** tab is gone: its totals are the Overview, its made-up-page spam is under Your links → Spam, its pull form and Link gap are here.

*Your links → Pages* (was "Links to a page")
- Paste a URL or path and **Show links** (or pick from **Most-linked pages**). Shows referring domains, links, dofollow domains,
  new in 90 days, lost, what Google counts, other spellings counted as this page, a redirect warning with **Open that page**,
  the anchor mix, the links (by link or **By domain**), and links planned or bought for it.

*Your links → Fix: Redirects section*
- **Trace N new (free)** and **Re-trace all**: follows where each link target ends up.
- Two numbers: links that stop counting if a redirect is removed, and links already wasted (dead end or loop).
- Issue chips (Dead, Loop, Unreachable, Cross-domain, Redirect chain, Sent to homepage, Temporary redirect, http → https hop,
  www hop) and **Export**.
- **Links by property** (when the client has several domains) and **Trace other URLs** (paste URLs, **Trace these**).

*Your links → Fix: Broken links section* (docs/COMPETITOR-RESEARCH.md; Fix shows Broken links, then Redirects)
- **Find broken links** (paid, price first): pick **Ahrefs** or **DataForSEO**; the price shows beside the button (units or dollars), then
  **Yes, find broken links**. It reads up to 200 links from other sites to pages of this client that now answer 404 or 410, strongest
  sites first, and stores them with the date. RankLens deletes and redirects nothing.
- The table (free, from what is stored): **Linking page** (opens it; under it the site, its Domain Rating and the anchor), **Dead page**
  (with a 404 or 410 chip and "N links to it"), **Redirect it to** and **Add to queue**. The redirect page is the closest live page
  of the client's own site pages (Schema → find pages) by the words in the dead URL ("/ceramic-coating-naples-fl/" → "/ceramic-coating/",
  "shares “ceramic”, “coating”"); when no page shares a word it offers the home page and says "Home page: no closer page". Anchor and
  DR are also in the Columns menu. Cards below 1100 px.
- **Add to queue** (per row) and **Add all N to Action queue** put the links in the **Action queue** as reclaim items (once each: a
  link already queued stays as it is; the row then says "In the queue"). A note says how many were added, with **Open the Action queue**.

*Work → Citations* (was Sources)
- Coverage line (N of M sources present, missing, must-have missing).
- **Client industries** chips (add or remove; universal sources always apply).
- Filters: All / Present / Missing / **In my plan**, All / GMB / Website, category, search.
- Each missing source: **Add to plan** (a to-do citation); once queued, a To do / Submitted / Live control and **Remove from
  plan**. Each source also has archive and remove (remove asks; it is for every client).
- **Add many** (paste domains, pick a category), **Export plan (N)**, **Export list**, **Manage library** (Source Library
  dialog: **Load starter library**, **Add source**, edit, archive, **Delete for all clients**, and suggestions seen across
  clients). Empty state: **Load starter library**.

*Work → Action queue*
- Status chips (All, To do, Submitted, Indexed, Gave up, Dismissed) and **Export**.
- Each queued link: what it was when queued and what it is now ("now Confirmed!"), "Detected in GSC, mark Indexed?", a status
  dropdown, an **Index / Disavow** toggle, a note, and a remove button.
- **Reclaim** items (from Broken links): the linking page, **Dead page: …** and **Redirect it to …** under it, a **Reclaim** label in
  place of the Index / Disavow toggle (it can't be turned into a force-index or a disavow item), and a note saying what to redirect where.
  **Mark for disavow** skips them. Status works as for any item: To do, Submitted (the redirect is made), Indexed, Gave up.
- Select rows for a bulk status, **Mark for disavow** or **Remove**.
- A note when links are marked for disavow review, with **Open Spam**: **Export disavow.txt** moved to Your links → Spam.

*Work → Imports*
- **Your link imports**: every file and API pull stored for this client, with **Delete…** per import (asks; deletes that import's rows
  for real; "not in use" marks one a newer import replaced). **Rebuild** and **Import backlinks** (the one dialog above: files or an API,
  this client or a competitor) are the buttons. Keys: Imports → Keys and tokens → API connections.

*Hard rules in the code*: spam marks are global (every client and competitor). A competitor's links never enter the client's
own tables. "Not in the GSC export" is never written as "Google ignores it".

**How to use it.**
1. Export Backlinks from Ahrefs and Semrush, and Links from Search Console; click **Import backlinks** and drop them all in.
2. Read **Your links → Overview**, then mark obvious junk as spam in **Links** (Show: Sites) and review it in **Spam**.
3. In **Links** (Show: Links), filter to links Google doesn't seem to count and **Queue for indexing** the good ones.
4. Work **Work → Action queue**: set each link to Submitted, then Indexed.
5. Use **Work → Citations** to queue missing citations, and **Competitors → Link gap** to **Plan a link** from sites that link to rivals.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Overview: totals, tools, classification, rel, status | `backlink_overview` | Read |
| All links with filters | `list_backlinks` | Read |
| Referring domains | `refdomain_summary` | Read |
| Links Google likely can't see (force-index candidates) | `backlink_gaps` | Read |
| Index and live checks already run | `verification_results` | Read |
| Anchor profile and top anchors | `anchor_report` | Read |
| Links to one page | `links_to_page` | Read |
| Set a verdict on a link or domain | `set_link_verdict`, `list_link_verdicts` | Write / Read |
| See which sites only look like spam (suggested by the stricter rules, not hidden) | `list_backlinks` / `refdomain_summary` (`looksLikeSpam`, `looksLikeSpamReason`, `looksLikeSpamWhy`), `backlink_overview` (`looksLikeSpam`) | Read |
| Mark spam or not spam, undo it | `set_domain_flag`, `undo_domain_flag`, `list_domain_flags`, `quarantine` | Write / Read |
| Injected spam sites | `injected_domains` (then `set_domain_flag`) | Read |
| Domain Rating, read only (not saved) | `check_domain_dr` | Read |
| Queue links, change status, kind or note | `queue_link_action`, `update_queue_item`, `action_queue` | Write / Read |
| Broken links to the client's pages, with the page to redirect to; read them from an API (dry run, then confirm); queue them as reclaim items | `broken_backlinks` (`pull`, `queue`, `confirm`) | Read (pull spends, queue writes, with confirm) |
| Import a competitor's export file | `import_competitor_backlinks` | Write |
| Pull a competitor's links from an API | `pull_competitor_backlinks` (estimate first, then confirm) | Write (paid) |
| Monthly competitor re-pulls | `set_competitor_pulls` | Write (paid) |
| You vs competitors, link gap, anchor mix | `competitor_backlinks`, `link_gap`, `anchor_compare`, `backlink_gap` (one keyword) | Read |
| Plan a link from a gap site | `create_link_plan_item` | Write |
| Add work about a domain | `create_work_item` (subjectKind: domain) | Write |
| Trace redirects, read traces | `trace_redirects`, `redirect_results` | Write / Read |
| Sources checklist | `source_gap`, `citation_plan` | Read |
| Queue a source, move it, remove it | `queue_citation`, `set_citation_status`, `unqueue_citation` | Write |
| Client industries (Sources) | `update_project` (industry) | Write |

**Not in the MCP yet.**
- Importing the client's own backlink exports, **Paste links**, and **Add links** on a domain (the MCP imports competitors'
  files only).
- **Delete…** an import, **Rebuild** (Work → Imports), **Load sample backlinks**.
- **Report** (CSV and printable summary).
- **Verify indexing** and **Collect paid index results** (Links → Enrich), and **Verify this link** (paid index checks of the client's own links).
- **Check domain rating (free)** that saves the numbers (the MCP's `check_domain_dr` reads only), **Check traffic (paid)** (Links → Enrich), and the
  per-domain **Live Ahrefs data** checks.
- Source Library upkeep: **Load starter library**, **Add source**, **Add many**, edit, archive, delete, and **Source** (add a
  domain to the library).
- **Remove** from the Action Queue (the MCP can only dismiss), **Mark for disavow** and **Export disavow.txt**.
- **Settings** (companion, index-check service, Ahrefs usage).

**Related pages.** Link Plan, Link Marketplace, SERP Tracker (competitors), Imports, Work Plan.

## Link Plan (`linkplan`)

**What it's for.** The links planned and bought for one client, month by month, against that month's budget. Each link carries
its target, anchor, vendor, price, status, the last check of the live page, and its placement kit (the article and author sent
to the vendor). Nothing is deleted: a link not going ahead is "Cancelled".

**Where the data comes from.**
- Links planned by you or by Claude (many arrive from the MCP). **Free.**
- The placement monitor re-checks live paid links weekly. **Free**; its monthly "is it indexed" check is about $0.002 a found
  link, inside the daily limit.
- LinkMap scores and site plans: LinkMap runs on your Mac and posts results back. $0 in RankLens (LinkMap caps its own spend).
- Results: the Search Console store, 28/56/90 days before and after the link went live. **Free.**

**On the page.**

*Header*: **Month** dropdown and **Plan a link**.
*Tracking first* (added 2026-10-23): while the client's tracking is not ready (Client → Setup) and Kalraj has not unlocked it, a banner says "Tracking isn't ready for <client>: missing X, Y. Finish setup →" and **Plan a link** (here, in the Link Marketplace dialog, in Compare's link gap, in AI Sources and in What it takes), **Add**, and **Save kit** for a NEW placement kit are disabled. Reading, checks and kits already saved stay open. MCP: `create_link_plan_item` and `create_placement_kit` refuse with the same sentence.

*Plan a link form*: **Points to** comes first and must be chosen (FIX 16): **Website page**, **Google listing** (the client's own saved listing from Client → Location: no page to pick) or **Both**. A client with no listing saved cannot plan a Google listing or Both link. Then Target page (website and both only; pick the kind first: **Keyword targets** (pages tracked keywords aim at, with those keywords), **Services**, **Locations**, **Blog**, **Main pages**, **Other**, each with its count; then the page, with search and **Show all**; a kind read from the sitemap and not confirmed says "kind guessed"; or type the URL), Anchor type (Branded, Partial, Exact, Naked, Generic), Anchor text, Planned placement (Not
decided, article, sidebar, footer, author bio, other), Vendor domain, Price, Currency, **Add** / **Cancel**. Under the price: the
month's budget, what is planned so far and what is left after this link, with a warning (never a block) when it goes over, and a
note when the price is in another currency than the budget (it is not added in). Free: it only plans the link. The same form
opens from the Link Marketplace (below), started on a vendor.

*Budget card*: **Budget for <month>** with **Save**, Committed (ordered or later, with fees), Left, and everything planned this
month (warns when over the budget), and the month's links split by what they point to (Google listing · Website · Both).

*LinkMap panel*
- **Send to LinkMap** switch: off for every client; turning it on asks **Yes, turn it on** / **Cancel**. Only changes from then
  on are sent.
- Job counts (queued, claimed, done, failed), **Check for changes now**, and per job **Cancel** or **Retry**.

*Site plan (inside the LinkMap panel)*
- **Plan these pages…** opens a form: pages (one per line) or a pattern, and why, then **Ask LinkMap**. LinkMap plans keep /
  improve / merge / delete with a 301.
- One card per page: click to approve (green) or reject (red). A page with clicks or backlinks to lose wears a red band and needs
  a second click. An approved page becomes one Work Plan item; nothing changes on the site.
- **Copy redirect list (N)** and **Verify redirects** (free trace of each approved 301).

*Table controls*: who made it (everyone / Claude), **Points to** (all / Website page / Google listing / Both, with counts), **Show cancelled**, search, Filters, Columns, **Export**.

*Table*: Target page (click to see its backlinks; a Google listing link says "Google listing"), **Points to**, Anchor, Vendor, Price, **Status** dropdown (Planned, Ordered, Live,
Verified, Wrong target, Lost, Cancelled), Live URL, Last check (rel, where it lands, anchor match), LinkMap value / ROI (an
estimate), **Open kit**, Work item (**Open**). Moving to Ordered is blocked if the kit has a hard block, and warns if there is
no kit.

*Placement kit sheet (Open kit)*
- **Title**, **Article** (the rich editor, see *The editor* under Monthly PR; the main link is made with the toolbar's Link
  button, and the line under it says which paragraph it sits in, its rel and the word count), Anchor type, Anchor text, Target URL.
- **Author (a saved profile)** and **Byline** (only if different), **Add an author**. The editor gets an **About the author**
  button that adds the saved person's bio.
- **Guest post details**: **Meta title**, **Words asked for**, **Meta description** (with character counts).
- **Links and pictures**: every link in the article (anchor, target, rel, new tab, type) and every picture (alt text, caption,
  featured). A picture saved with the kit but not in the text is listed apart ("Saved with the kit, not in the text") with alt
  text, caption and **Remove**.
- **Copy checks and export**: the checks beside the editor and **Copy as HTML / Copy as text / .html / .docx / Markdown**.
- **LinkMap's edit, use it?**: an edited article LinkMap wrote back, with **Use LinkMap's edit** or **Not now**. Your text is
  kept either way.
- **Before you order**: hard blocks first (the agency's name, an author who isn't a saved profile, the word "disavow"), then
  warnings. Warnings never stop an order.
- **Save kit**, **Mark ready**, **Mark sent** (what goes to the vendor is frozen).
- **Copy for the order form**: a copy button on every field.
- **Author profiles**: add, edit, archive or restore real people (name, bio used word for word, where they were confirmed,
  headshot, social profiles with evidence).
- **Month, work item and what it points to** (FIX 16): move the link to another month (its price leaves one month's budget and joins the other's; the card shows both months' budgets before **Save**), link it to a work item of the same client, or change **Points to**. Nothing is cancelled or re-created; the link keeps its id, status and checks.
- **Where on the page** dropdown (saved at once).
- **Costs**: Price, Fees, Currency, Paid on, Invoice / receipt number (never card or bank details), **Save costs**, **Attach
  invoice (PDF or image)**.
- **LinkMap score** for the planned or live link with **Score with LinkMap** / **Score again**, and its suggestions with **Apply**,
  **Add to Work Plan** or dismiss (each shows what changes and asks a second click).
- **Results**: clicks, impressions and position of the target page before and after the link went live, beside Google updates
  and other work in that window.

**How to use it.**
1. Pick the month and set the **Budget**.
2. Click **Plan a link** (or ask Claude), or use **Plan a link** from Backlinks → Competitors → Link gap, or from a vendor in the Link
   Marketplace.
3. Open the kit: write the article, pick a saved author, add images, and clear every hard block. **Mark ready**.
4. Order from the vendor, set the status to **Ordered**, then **Mark sent**.
5. When it goes live, add the Live URL; the check fills in and the status moves to Verified, Wrong target or Lost.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The month's links, budget, committed and left | `link_plan` | Read |
| Plan a link (a Marketplace vendor's price is filled in when none is given, and the answer says so) | `create_link_plan_item` | Write |
| Change status, live URL, price, anchor, placement, vendor | `update_link_plan_item` | Write |
| Set the month's budget | `set_link_budget` | Write |
| Check a live link and save the result | `verify_link_placement` | Write |
| Re-check live links now | `placement_recheck`, `placement_status` | Write / Read |
| Costs, paid date, invoice number and file | `record_cost` | Write |
| Write, edit, ready or send a kit | `create_placement_kit`, `update_placement_kit`, `get_placement_kit` | Write / Read |
| Author profiles | `list_author_profiles`, `upsert_author_profile` | Read / Write |
| Anchor mix after the planned links land | `anchor_plan_check` | Read |
| Record what the live page says | `record_live_version` | Write |
| Ask LinkMap to score a link, compare options, or plan pages | `request_linkmap_score` | Write |
| LinkMap results, suggestions, revisions | `linkmap_results`, `linkmap_decisions`, `linkmap_workspace` | Read |
| Apply, add or dismiss a suggestion; approve or reject a site plan card | `apply_linkmap_decision` | Write |
| Site plan cards and redirect list | `linkmap_site_plan` | Read |
| Check for changes, cancel or retry a job, verify 301s | `linkmap_scan_now`, `linkmap_job`, `linkmap_verify_redirects` | Write |
| What links cost and did | `placement_report`, `link_spend` | Read |

**Not in the MCP yet.**
- The **Send to LinkMap** switch (the user's own switch, in the app).
- **Use LinkMap's edit** / **Not now** on LinkMap's edited article (the MCP can read revisions only).

**Related pages.** Backlinks (Competitors, Your links → Pages), Link Marketplace, Link spend, Work Plan, Monthly PR.

## Monthly PR (`pr`)

**What it's for.** The client's press release for the month, version by version, and every place it was published. The count
that matters, independent sources, sits beside the total number of placements.

**Where the data comes from.**
- Releases written by you or by Claude. **Free.**
- Placements: URLs recorded here (unchecked, since the browser can't fetch other sites) or by Claude, who checks each one with a
  404 control test. **Free.**
- The placement monitor re-checks live placements weekly (free); its monthly index check is about $0.002 a found link.
- The distribution cost is what you type in.

**On the page.**

*Header*: **Month** dropdown. Version chips with their status; **New version** once the latest is not a draft.
*Tracking first* (added 2026-10-23): while the client's tracking is not ready (Client → Setup) and Kalraj has not unlocked it, a banner says "Tracking isn't ready for <client>: missing X, Y. Finish setup →" and **Start the release**, **New version** and **Approve** are disabled. Editing a draft and recording where a release was published stay open. MCP: `create_pr_release` and `approve_pr_release` refuse with the same sentence.

*No release yet*: **Headline** and **Body** (the editor below), then **Start the release**.

*A draft*
- **Headline**, **Subheadline**, **Dateline** (with **Fill**: the business address's city and state and today's date), **Body**
  (the editor), **Links and pictures** listed from the text, **Checks**, **Export**, **Boilerplate** and **Media contact** (each with
  **Fill from the client record**), **Target keyword**, **Service focus**, **City focus**, **Other links** (links that belong with
  the release but are not in the text, one per line: url | anchor), **Save draft**. Saving changed copy drops its fact check.
- Blockers and warnings from the review show under the buttons.
- **Approved by** (your name) and **Approve**: asks "Approve version N? Its copy is locked from then on." A failed fact check
  blocks approval.

*Fact check*
- Each fact with a pass box, its evidence URL and a note. **Add fact** (a passing fact needs an http(s) evidence URL), **Save
  fact check**. Shows the result, or "Not recorded".

*After approval*
- **Mark sent**, **Mark published** (status only moves forward).
- **Distribution**: Distribution service, Cost, Sent date, **Save**.
- **New version** (the copy is locked, so a change is a new draft with its own fact check and approval).

*Where it was published*
- Totals: placements, live, independent sources (and how many have a live link), how many can't be verified, warnings, and hosts
  that answer 200 to pages that don't exist.
- Table: Page, Status, HTTP, Link, Target, Control test, Indexed, First seen, Last checked, Network.
- **Add URLs (one per line)** with **Organic pickup** and a **Published** date, then **Record**. Placements attach only to an
  approved, sent or published version.

*The editor* (the same one the placement kit uses; it loads when needed, not with the page). Toolbar, left to right: **Heading**,
**Subheading**, **Bold**, **Italic** | **Bulleted list**, **Numbered list**, **Block quote**, **Divider**, **Table** (with add and
remove row, column and table while the cursor is in it) | **Link** (URL or one of the client's own pages, anchor text, rel:
followed, nofollow, sponsored or ugc, open in a new tab, anchor type: exact, partial, brand, naked, generic, read against the client's
keywords when left on Auto), **Picture** (choose a file, drop or paste one into the text, or pick one already stored for the client;
alt text is required; caption, credit, licence, full or half width, left, centre or right, and **featured**; clicking a picture
edits it) | **Map** (the client's own Business Profile map, from its listing id; another location by pasting its Google Maps link
or id), **YouTube video**, **Directions to the shop** | **Details** (name, address, phone, website and hours from the client
record), **About** (the business description from Client → Business), **Contact** (owner, phone, email), **Call to action**
(a button link), **Pull quote** (a saved person: the owner on the client record or a saved author, with a title), **Questions
and answers** | **Undo**, **Redo**. An approved release shows the text without the toolbar.

*Checks* (free; they never stop a save): word count, link count against the distribution service's usual limit of 3, alt text on
every picture, no picture over 1.5 MB, a featured picture, **Check that the links answer** (the server makes a free request to
each address; nothing is spent), a link to the client's own site, the phone in the text is the client's and a details block still
matches the client record, the anchor mix, how much it repeats the client's earlier releases and articles (80% is a repeat), and
the fact check. *Export*: **Copy as HTML**, **Copy as text**, **.html** and **.docx** (pictures inside), **Markdown** (a .zip with
the pictures when there are any).

*Stored*: `bodyHtml` (the editor's copy, cleaned by one sanitizer in the browser, the MCP and the server), `body` (the plain text made
from it), `links` and `images` (read from it). A release made before the editor has no `bodyHtml` and opens as paragraphs of its text.

*Hard rules in the code*: the agency's name and "disavow" are refused in the copy (the HTML included); approval locks the copy
(the HTML included) on the server; a new or changed `bodyHtml` / `copyHtml` that is not clean (a script, an event handler, an
unsafe link, an iframe that is not a Google Maps or YouTube embed) is refused.

**How to use it.**
1. Pick the month and click **Start the release** (or ask Claude to draft it).
2. Write the copy with the editor (links, pictures, the map and the business details come from the toolbar), read the **Checks**,
   and **Save draft**.
3. Fact-check each claim with an evidence URL and **Save fact check**.
4. Enter your name and **Approve**, then send it and **Mark sent**; fill in Distribution.
5. When pickups appear, have Claude record them (it runs the checks), or **Record** them here.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Releases and versions for a client (with `releaseId` or `copy`: the text, `bodyHtml`, boilerplate and contact) | `list_pr_releases` | Read |
| One release in full: every field, the text and HTML, the outline (every block, link and picture with an id) and the editor's checks (`checkLinks` also asks each link's address) | `get_pr_release` | Read |
| Write the first draft, or start a new version (`bodyHtml`, or text plus `blocks`) | `create_pr_release` | Write |
| Edit a draft (every field; `bodyHtml` replaces the copy; `blocks` add a link on words in the text, a picture with alt text, the client's Business Profile map, the business details, a quote, a button, questions and answers, a table, a video, directions or any HTML; `edits` change or take off a link, change a picture, remove or replace a block, all by the ids the outline gives; every write answers with the updated outline and checks), record the fact check and distribution, mark sent or published (needs the user's yes) | `update_pr_release` | Write |
| Approve (preview first, then confirm with the user's yes) | `approve_pr_release` | Write |
| Record placements with the 404 control test and link check | `add_syndication_urls` | Write |
| Placements and independent sources | `pr_syndication_report` | Read |
| Re-check live placements | `placement_recheck`, `placement_status` | Write / Read |
| What PR cost and did | `placement_report` | Read |

**Not in the MCP yet.**
- None found.

**Related pages.** Link Plan, Reports, Costs.

# Part 5 · Plan & deliver

## Game Plan (`gameplan`)

**What it's for.** A short to-do list of the keywords and pages you want to push for one client, plus the citations you queued
from Backlinks → Work → Citations. Set a target, track the status, export it.

**Where the data comes from.**
- Game Plan items: added from a keyword or page's detail drawer ("Add to Game Plan"), or by Claude. Stored in the vault. Free.
- Link building rows: the citations you queued in Backlinks → Work → Citations (the Source Library checked against the client's
  backlinks). Free.
- Nothing on this page spends money.

**On the page.**
- Header
  - **Created by: All / By Claude / By you** filters the keyword and page items by who made them (shown once there are items).
  - **Export CSV** downloads the keyword and page items (type, keyword/page, target page, target position, priority, status,
    notes). Not the link-building rows.
- Progress card: counts of **to do / doing / done** and **% complete**, counting the keyword/page items and the link-building
  rows together.
- Link building section ("N sources from Backlinks → Work → Citations"; only shows when something is queued)
  - Each row: category, a **Present ✓** badge when a backlink tool already sees a link from that site (evidence, not a status),
    and the source name as a link to where to go.
  - **To do / Submitted / Live** sets the citation's status. This is the same record the Sources checklist and the Work Plan show.
  - **Trash icon** (Remove from plan) takes the source off the plan. Nothing is deleted; queueing it again brings it back.
  - **Export for VA** downloads the link-building list as a CSV named after the client (source, domain, category, status, "tool
    sees a link", go-here URL, notes).
- **Difficulty** (2026-10-21): the keyword items have a **Difficulty** column (0–100 with easy / medium / hard) and the same **Get
  difficulty** button as Search Console keywords (DataForSEO or Ahrefs, the price on the button, a second click, the daily spend
  ceiling, 30-day reuse, never scheduled). Page items have none.
- Keyword and page items (sorted: open first, then priority)
  - Badges for type and priority, and a violet badge when Claude made or last changed it. Click the keyword or page to open its
    detail drawer.
  - **todo / doing / done** buttons set the status.
  - **Remove** takes it off the Game Plan (archived, not deleted).
  - **Priority** (high / medium / low), **Target position**, **Target page**, **Notes**: edited in place, saved when you leave
    the box.
- Empty state: tells you to add from a keyword or page ("Add to Game Plan") or from Backlinks → Work → Citations.

**How to use it.**
1. Open a keyword or page anywhere in the app and click **Add to Game Plan**; queue citations in Backlinks → Work → Citations.
2. Open Game Plan and set each item's priority, target position and target page.
3. Write what you plan to do in **Notes** (title rewrite, internal links, content gap).
4. Move items through **todo → doing → done**; move citations through **To do → Submitted → Live**.
5. Hand citation work to a VA with **Export for VA**.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| See the Game Plan items | `game_plan` (archived ones with `includeArchived`) | Read |
| Difficulty of the plan's keywords (read, or price and read) | `keyword_difficulty` | Read; Write (paid, confirm) |
| Add a keyword or page | `create_game_plan_item` | Write |
| Change status, priority, target page/position, notes | `update_game_plan_item` | Write |
| Remove an item (or bring it back) | `update_game_plan_item` with `archive: true` / `false` | Write |
| See the link-building rows | `citation_plan` (or `source_gap` for the full checklist) | Read |
| Queue a citation | `queue_citation` | Write |
| Set To do / Submitted / Live | `set_citation_status` (`todo` / `submitted` / `live`) | Write |
| Remove a citation from the plan | `unqueue_citation` | Write |

**Not in the MCP yet.**
- **Export CSV** of the keyword and page items (Claude can read them with `game_plan`, but cannot produce the file).
- **Export for VA** link-building CSV (Claude can read the rows with `citation_plan`).

**Related pages.** Work Plan (same link-building rows), Backlinks → Work → Citations (where citations are queued), the keyword/page
detail drawer (where items are added).

## Work Plan (`workplan`)

**What it's for.** The work you owe one client over the next three months, and a dated log of what you actually did, so you can
line it up against what the rankings did next.

**Where the data comes from.**
- Work items: added by you, by Claude, from a playbook, from the Link Plan, from LinkMap, or by RankLens itself when it sees
  proof (a verified link, a live press copy, a Google Business Profile change, a redirect that tests good). Stored in the vault.
- "Ready to plan": proposals drafted from the Search Console store, open issues and drop alerts; LinkMap's pending suggestions;
  Source Library citations not yet queued.
- "Did it work?": the Search Console store, plus the server's daily rank checks, map grid and AI Visibility stores.
- All free. Nothing on this page spends money.
- **Work item dates and the report switch.** Open an item to set *Started (month)*, *Report month* (which month's client report shows it; empty means the month it was finished) and *Show in the client report* (off keeps it out of every report). Through the MCP, `create_work_item`, `bulk_create_work_items` and `update_work_item` set `startedOn` / `startedMonth`, `doneOn` / `doneMonth`, `deliveredCount`, `reportMonth`, `reportEligible` and `clientLine` (`dryRun` previews); a day (`doneOn`) always wins over `doneMonth`. Items without these fields behave exactly as before. Work reads show `reportsIn` (the month that report shows it in) and `showsInReport`.

**On the page.**
- Header
  - Subtitle: open count, completed count, client name.
  - **Month** picker: which month the Plan shows first (last month to five months ahead).
  - **Draft from data**: opens the draft panel in "Ready to plan".
  - **Add work**: opens the add form.
  - The sidebar shows a badge on Work Plan with the number of open items planned for this month or earlier.
- *Tracking first* (added 2026-10-23): while the client's tracking is not ready (Client → Setup) and Kalraj has not unlocked it, a banner says "Tracking isn't ready for <client>: missing X, Y. Finish setup →". The kinds that change the website, the Business Profile or build links (every On-page, Content, Google Business and link kind: Link outreach, Citation, Guest post, Paid placement, PR, Citations campaign) show "(after setup)" and cannot be added; **Draft from data** and LinkMap's **Add to plan** skip them; the Link building group's **Add to plan** is off. Still open: Technical (indexing, redirect, speed, sitemap, canonical), Force-index, Disavow clean-up, Monthly SEO report, Client call, Audit. MCP: `create_work_item`, `bulk_create_work_items`, `apply_playbook` and `apply_linkmap_decision` refuse the locked kinds with the same sentence.
- Add work form
  - **Type of work**, grouped by area (On-page, Content, Technical, Off-page, Google Business, Reporting). Disavow is not
    offered.
  - **Which page / Which keyword / Which domain**, depending on the type.
  - For **Redirect**: **Old address** and **New address**. RankLens tests it itself (every few hours, or "Test now") and marks
    it done the day the old address answers 301 to a page that answers 200.
  - **Note (optional)** becomes the title. **Do it in** (month) and **Due day (optional)**, kept inside that month.
  - **Already done** + **On what date**: logs finished work straight into the Log with its real date.
  - **Add** / **Cancel**.
- Progress strip (for the chosen month): **Planned / In progress / Done / Overdue** cards with counts and %, and a bar
  ("6 of 12 done"). Clicking a card filters the list to that status; clicking again clears it.
- Tabs: **Plan** and **Log (N)**.
- Filters: **Search the work**, **Area**, **Status** (Plan tab only: Any, Planned, In progress, Done, Overdue), and
  **Created by: All / By Claude / By you**.
- Plan tab
  - Groups, each folding open/closed: **Overdue**, **This month**, **Next month**, **Month after**, **Other months**,
    **Link building** (queued citations; no month), **Dropped** (closed by default).
  - Each row: task title (click to open), area chip, kind, Claude badge, **Target** (page, keyword, domain or whole site),
    **Why / evidence** (the reason, its source and date), **Priority** menu, **Due** (month, day, red when overdue),
    **Status** menu (Planned, In progress, Done, Dropped), and an arrow to open the row.
  - Choosing **Done** asks **When was it done?** with a date (default today) and **Log it** / **Cancel**, so a week of work is
    not all logged on one day.
  - Opened row
    - Details: kind, date added, notes, the page link, and where it came from ("From the link plan…" or "From the playbook…",
      click to go there).
    - Evidence & source: the reason, source and date, keyword, competitor pages, "Done by evidence" proof. For a redirect item:
      the last test result and **Test now**.
    - After completion (done items, or when a client line exists): **What changed after this** + **Save**; **What the client
      reads about this** (one plain sentence for their report; refused if it breaks a rule) + **Save** or
      **Use the standard wording**; **Did it work?**.
    - Change: **Month** (move it), **Due day** + **Clear**, and **Reopen** (done items; asks first, since it clears the done date
      and proof), **Restore** (dropped items; comes back into this month if its month has passed), or **Drop** (kept in Dropped,
      can be restored).
  - Link building group: the same rows as on the Game Plan: **To do / Submitted / Live** and **Remove from plan**.
- Ready to plan panel (beside the plan on wide screens; folds above it on narrow ones), with a count
  - **From the data** → **Draft from data** opens "Draft a monthly plan": pick **For** (month), press **Draft** (or
    **Draft again**). It reads the last 28 settled Search Console days against the 28 before, open issues and drop alerts, and
    lists proposals with priority, kind and reason, all ticked. Untick what you don't want, then **Add N to (month)**.
    **Show N skipped** lists what it left out and why. **Close**. Without Search Console it can only draft from issues,
    alerts and the monthly report. Nothing is added until you press Add.
  - **From LinkMap · N**: each pending suggestion or page change with its reason, date and evidence pages. Pick a **month**,
    then **Add to plan**, or **Dismiss**. Out-of-date ones can't be added ("score it again"). **Apply it to the planned link
    instead** opens **Apply / Add to Work Plan / Dismiss**; Apply and Add show what will change and wait for **Yes, apply** /
    **Yes, add it**. A page-role decision asks you to pick which page should rank (nothing preselected).
  - **Citations not on the plan · N**: Source Library sources with no link seen and not queued, must-have and core first.
    **Add to plan** queues one. **Show all N** / **Show fewer**.
- Log tab
  - A note: "Done by evidence" items were seen by RankLens on the day shown; other dates and observations are your word.
  - Each finished item: **done date** (editable), title, area, page, "Done by evidence" line, **What the client reads about
    this**, **What changed after this** + **Save**, **Reopen**, and **Did it work?**.
- Did it work? (on done items, read only when clicked)
  - Search Console part: clicks, impressions and position 28, 56 and 90 days before vs after, judged against the whole site,
    with Google updates, notes and other work in the same window. A verdict chip (improved / declined / mixed / too soon …).
  - "Rankings, map and AI" part: the daily rank checks, map grid and AI Visibility before vs after, judged against untouched
    keywords, with readings counts and the control used.
  - **Close**.

**How to use it.**
1. Pick the month at the top. Press **Draft from data**, untick what you don't want, and press **Add**.
2. Add anything else with **Add work** (set the month and, if it matters, a due day).
3. Work down **Overdue** and **This month**; set rows to **In progress**, then **Done** with the real date.
4. In the **Log**, write what changed and the client's one-line sentence.
5. A few weeks later, press **Did it work?** on finished items.
6. Check **Ready to plan** for LinkMap suggestions and missing citations.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| See open work by month | `work_plan` | Read |
| Filter work (status, month, area, overdue, due before, created by) | `list_work_items` | Read |
| See the Log (finished work, newest first) | `work_log` | Read |
| Every client's open work for a month | `work_across_clients` | Read |
| Valid work kinds | `list_work_kinds` | Read |
| Add work (incl. "Already done" and a redirect to test) | `create_work_item` (`status: done` + `doneOn`; `redirect: {from,to}`) | Write |
| Add many at once | `bulk_create_work_items` | Write |
| Change status, priority, month, due day, notes, observed, client line, done date | `update_work_item` | Write |
| Mark done with a date and observation | `complete_work_item` | Write |
| Drop / Reopen / Restore | `update_work_item` (`status: dropped` / `doing` / `planned`; for Restore also set `plannedFor` to this month, as the app does) | Write |
| Draft from data | `draft_monthly_plan`, then `bulk_create_work_items` with the chosen items | Read, then Write |
| LinkMap suggestions: list, add to plan, apply, dismiss | `linkmap_decisions`, `apply_linkmap_decision` (`add` / `apply` / `dismiss`; `choice` for page-role, the owner's pick) | Read / Write |
| Citations not on the plan, and queueing one | `source_gap`, `queue_citation` | Read / Write |
| Link building rows: status and remove | `citation_plan`, `set_citation_status`, `unqueue_citation` | Read / Write |
| Redirect "Test now" (and the proof pass) | `evidence_run_now` | Write |
| Did it work? (Search Console part) | `work_results` | Read |
| Did it work? (rankings, map, AI part) | `change_outcome` | Read |
| Tie a work item to the issue it fixes | `link_issue_to_work_item` | Write |

**Not in the MCP yet.**
- None found.

**Related pages.** Game Plan, Timeline (work marked done shows as a dot), Link Plan (planned links make work items), Campaigns
(playbooks), Issues, Backlinks → Work → Citations, Work · all clients.

## Timeline (`timeline`)

**What it's for.** Two views of one client, as tabs. **Chart**: one chart per client, page or keyword showing what the rankings
did, with a dot for everything that was done or seen, so you can see what happened before a move. **Log**: every change and action
on the client as a list, newest first, with the date and time, who did it, what changed and what followed.

**Where the data comes from.**
- The line: the server's daily Google rank checks (falls back to Search Console average position when there are fewer than
  3 readings), Search Console clicks, the map grid (share of points in the top 3), or AI Visibility (share of answers naming
  the client).
- The notes: your annotations and Claude's (`add_annotation`), read from this browser's own copy of them, drawn by the shared note layer.
- The dots: page-watch changes, work marked done, links live or lost, the client's Google Business Profile
  changes, Google updates, site issues, page patches handed over. The dashed line is the project start date.
- All read from the server's stores. Nothing here spends or fetches.

**On the page.**
- Tabs: **Chart** and **Log**, kept on reload.
- Header: **Log a change** opens the Log a change dialog (pre-filled with the page or keyword you are viewing). Pick what
  changed (Title, Meta description, Content, Schema, Internal links, Google Business Profile, Technical, Other), the date
  (default today), the page, keywords and a note. Only the kind is required. It lands on the timeline as a "Logged change" dot.
- **What the line shows**: **Position / Clicks / Map coverage / AI named-in**.
- **For**: **The whole client**, **A page** (pages with tracked keywords), or **A keyword** (active tracked keywords).
- **How far back**: **6 months / 12 months / 2 years**.
- Chart: the line, coloured dots for events (click one to select its day; click again to clear), the **notes** (a dashed line and a dot
  per note day: hover for the label and note, click for **What changed after**), the "Work started" dashed line, a colour key, and a
  source line saying which store the numbers came from and that a dot is not proof. Click a day, then **Log what we did on 14 Oct** (opens
  Log a change with that day and the chart's page or keyword).
- Events list
  - With no dot picked: the newest 8 events ("Click a dot for what it was").
  - With a dot picked: everything on that day, each with date, source, title, before → after, detail, keywords, page, and a
    **Did it work?** button (not for Google updates) and **What changed after →** (what was done: notes, work, links, page patches).

**How to use it.**
1. Pick the client, then **Position** and **12 months**.
2. Switch **For** to the page or keyword you care about.
3. Click a dot near a rise or drop to see what happened that day.
4. Press **Did it work?** on that event for the before/after reading.
5. When you change something on the site or profile, press **Log a change** so it shows up next time.

### Timeline › What changed after (a note, keyword by keyword)

**What it's for.** "We built links" or "we fixed X" on a date, and then what happened to each keyword. Opens from a note's dot on any
chart, from **What changed after →** in the Timeline's event list, or from a Log entry's drawer. A side panel with a table and a CSV.

**Where the notes show.** One shared layer (`src/components/charts/NoteMarkers.tsx`) draws them the same way on: the Timeline chart,
Today's Focus ("Performance over time"), the keyword and page drawer's trend, and AI Visibility → Overview's trend. Each chart shows the
notes that concern it: the client's, its page's, its keyword's. The SERP Tracker's keyword panel (Overview → Position over time) carries them too: a dashed line and a dot per note day over the computer and phone lines, and **Log what we did** under the chart.

**Who is in the table** (a note's scope; written so an old note reads the same):
- a note with a **page** (url): that page. Rows = the tracked keywords aimed at it, the keywords the note names, and the keywords
  Search Console says the page ranks for (up to 60);
- a note with **keywords and no page**: those keywords only (one or several; never the whole client);
- a note with **neither**: the whole client. Rows = every tracked keyword.

**The columns.** Google position before → after, **computer and phone apart** (a keyword with checks on only one device shows one);
Maps position (the map check's rank, 100+ = not in the top 100); Search Console position, clicks and impressions; a short **Result**.
Below 1100 px each keyword is a card.

**The windows (one set, here and in the Log's "Result so far").** The 28 days **before** the day against the first **28, 56 or 90 days
after** (switch at the top; the day itself is in neither side). A window not over yet reads **as far as it has got** ("so far: 14 of
28 days"); under 7 days is **too soon**. A position is the middle of the days' checks; clicks and impressions compare the daily average.
A keyword with too few readings is **too few to tell**, with too few clicks (under 30 in all) **too few clicks to tell**; nothing stored
says so. Google ranks are judged **beyond a control**: tracked keywords nobody changed near the day (the same rule as "Did it work?").
Maps, Search Console and the counts are not adjusted. The other changes near the day are listed under the table: **indicative, not
proof**.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Log what was done (page, keywords, kind, date) | `add_annotation` | Write |
| The same table for a note or change id (or a day and a scope), all three windows or one | `change_results` | Read |

### Timeline › Log tab

**What it's for.** What was done on this client, when, by whom, what it cost and what followed. One client at a time, never the
whole fleet. It replaces the old Claude-only activity screen (that route now opens this tab). Free; nothing here changes anything
and nothing in it can be deleted.

**Where the data comes from** (merged; one record is never listed twice):
- the vault's **activity log**: every change Claude made through the MCP, the server's own passes (the link monitor), and **your
  own edits in the app** (below), each with the row before and after;
- the records themselves: rows marked as Claude's from before the log existed, logged changes, work marked done, links that went
  live or were lost, imported files;
- the **spend ledger**: each paid run, who caused it, the balance before and after;
- the **market store**: SERP checks, Google Maps checks, More businesses checks, map grid scans and competitor imports, each with its
  source (schedule, a button, Claude, an imported report);
- the weekly **page watch** (before → after), the client's own **Business Profile changes** RankLens saw, and the page patches
  **LinkMap** handed over.

**What each entry says.**
- **When**: the date and time in your time zone with its label ("Thu 15 Oct, 2:29 PM PDT"). A change that only knows its day (work
  marked done, a change logged for a date) shows the date alone.
- **Who**: **You** (a person in the app), **Claude** (the MCP), **Schedule** (the server's own passes), **LinkMap**, or **Seen by
  RankLens** (a change RankLens only noticed: a page or a profile that changed).
- **Kind**: Business Profile; Site and pages; Backlinks and links; Rankings and checks; Imports; Settings and tracking; Spend;
  Notes and work.
- **What**, and **what changed** (before → after where the record has it). A pass of checks is one entry ("SERP check: 18
  keywords"); many like changes at once (an import of keywords) are one entry with a count.
- **Cost**, if it was paid (a check or scan carries what it cost; other spend is its own entry, with the balance before and after).
- **Result so far**: the average rank, clicks or map coverage since it, read exactly as the **What changed after** table reads it (the 28
  days before against the days since, as far as the 28, 56 or 90-day window has got; "too soon" under 7 days; "too few readings to tell";
  "no readings" when nothing is stored). It sits beside the change; it is not proof the change caused it. A change typed later for an
  earlier day is read from the day it names. **What changed after →** in the drawer gives it keyword by keyword.
- **Chart**: opens the Chart on this entry's line, page or keyword and day (a dashed line marks it).

**Controls.** **Kind**, **Who** (each with a count), **From / to** dates (whole days in your time zone), search, Columns, Export,
**Refresh**, **Show more** (100 at a time). Click a row for the drawer: every before → after, the cost, the result, **See on the Chart**
and **Open the record**. Below 1100 px each row is a card.

**What your own edits record.** Every change you make in the app to a client's settings, Business Profile facts, hours, categories,
tracked keywords, competitors, schedules and switches, work, logged changes, issues, links, press, services, imports: who ("You"),
when, the client, and only the fields that changed (before → after; a nested field by its path, "business.hours"). A remove is kept
with what was removed. It is written from this browser a few seconds after the edit to the server's activity log, so Claude's reads
see it too. Edits made by a background process (a timer, a sync) are not logged as yours: only a change within 30 seconds of a click
or key press counts.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| The same Log: one client, filter by kind, who and dates, local time and zone on every entry | `change_log` (`project`, `since`, `until`, `kind`, `who`, `limit`, `cursor`) | Read |

**For Claude (MCP), the Chart.**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Events and the chart's line (metric, scope, range) | `client_timeline` (`metric`, `scope`, `value`, `since`, `until`, `source`) | Read |
| Did it work? on an event | `change_outcome` (`day`, `scope`, `value`, `event`); `work_results` for finished work items | Read |
| Log a change | `add_annotation` (`kind`, `date`, `label`, `url`, `keywords`, `note`) | Write |
| Fix a logged change (date, label, kind, page, keywords) | `update_annotation` | Write |
| List logged changes | `list_annotations` | Read |
| Search Console line with annotations | `gsc_history` | Read |
| Rank line | `rank_history` | Read |
| Page-watch changes | `page_changes` | Read |
| The start date the dashed line uses | `get_project`, `client_baseline` | Read |

**Not in the MCP yet.**
- None found.

**Related pages.** Work Plan (work done), Client → Business (start date), SERP Tracker (rank checks), GMB (map grid), AI Visibility,
Reports, Costs (spend), Imports (the time zone).

# Part 6 · Client setup

## Client (`client`)

**What it's for.** The client's record: the business, the shop's pin, the owner, the services they sell, the profiles they
hold, and what they wrote in their intake form. Every other page reads it.

**Where the data comes from.**
- What you type here, imported records files, intake files, and Claude. Stored in the vault.
- Services: the page list comes from the site crawl (Schema page); link counts from the imported backlinks; keyword state from
  the SERP Tracker roster.
- Location: the client's Google listing found in map checks already stored (free), or one paid map check.
- Baseline: written by the server from its own stores when the start date is saved.
- Paid: only **Find my listing** on the Location tab (one Google Maps check, about $0.002, asks first).
- Not on this page: the Search Console connection (Imports), the "Send to LinkMap" switch (Link Plan), rank and map schedules
  (SERP Tracker and the local screens).

**On the page.**
- Header
  - **Fill from intake** (when intake answers exist): lists fields it can fill from the client's answers, each with the answer
    it read. Tick or untick, then **Apply N**. "Answers it will not guess at" are listed for you to place. Blocked while
    Business/Owner edits are unsaved. **Close**.
  - **Import records**: pick a JSON file or paste it, then **Import**. A records file (keyed by domain, for all clients) fills
    blanks only. An intake file (keyed by client name) replaces an answer whose text changed. Clients it couldn't match show
    a card: **Choose a client…**, then **Attach N answers** (or **Replace**, which deletes another client's answers; asks
    twice). **Close**.
- **Pinned links** (above the tabs, so on every tab; added 2026-10-19): the client's important links (Google Drive folders of
  GBP photos, docs, sheets, any page) as a row of buttons, each opening in a new tab. **Pin a link** (link, name, what it is:
  guessed from the address, note). Each link's **⋯** menu: **Edit**, **Unpin** (kept). **Unpinned (N)** lists them with **Pin
  again**. Nothing is deleted; a link already pinned and a 31st pinned link are refused. MCP: `pinned_links`, `pin_link`.
- Empty-record prompt: **Prefill from project** (name, website, US) and **Seed N profiles**.
- Save bar (Business and Owner tabs): says if changes are unsaved, **Discard**, **Save**. Leaving the tab or client with unsaved
  changes asks first.
- Tabs: **Setup** (first; reads "Setup · 3 to go" or "Setup · Unlocked" until tracking is ready), **Business**, **Location** (reads
  "Location · confirm" until the pin is confirmed), **Owner**, **Services**, **Service areas**, **Profiles (N)**, **Intake (N)**.
- **Setup** tab (added 2026-10-23; "tracking first", `docs/ONBOARDING-PLAN.md` Part 1): is tracking ready for this client? Kalraj's rule
  of 2026-10-22: no PR, backlinks or site work until the tracking that will measure it is set up. Read-only except Unlock/Lock.
  - Top line (three cards): **Tracking** ("Ready since 23 Oct" once it has read ready, or "3 of 14 to go"), **Costs a month** (every switch
    that is on, as set) and **Onboarding** (the phase, 0 to 12, and its status).
  - **Work on <client> is locked until tracking is ready** (shown while it is not ready and Kalraj has not unlocked it): says what stays
    off (Monthly PR, Link Plan, buying links, placement kits, website and Business Profile work in the Work Plan) and what stays open
    (setup, research, reports, imports, urgent fixes). **Unlock anyway** opens a box: "Why unlock it now?" (a reason is required; **Unlock
    <client>**, **Cancel**). The unlock is saved on the client's record (so it syncs and is backed up) with who, when, the reason and
    what was missing, and the Change Log shows it ("Tracking setup: unlocked by Kalraj: <reason> (missing then: …)"). Once unlocked the
    card becomes a note with **Lock again**. Only Kalraj, in the app: the MCP cannot unlock, and the server refuses a tool write that
    touches it.
  - **Onboarding profile** (added 2026-10-23, `docs/ONBOARDING-PLAN.md` Part 2 #6): Kalraj's defaults, saved once, applied to this client
    with ONE confirm. Shows "<Profile> applied by <who> on <date>, $X a month then" (or "No profile has been applied to this client yet"),
    a **Standard / Light** switch, and **Apply profile…**, which opens a preview: every switch (Google checks, Google Maps checks, City
    keywords, Map grid, Business Profile reading, AI visibility (Core), AI per keyword, Keyword volumes) with a chip (**Changes**, **Already
    so**, **Not set**), "now → set to" and what each costs a month, then **Whole monthly cost** as the roster stands (now → after), what it
    comes to once the filed keywords are tracked and 16 AI prompts are saved, and what it never does. **Set N switch(es) · $X a month** then
    **Yes, set…** sets them all in one go. It never connects Search Console or Google Analytics, never starts a backfill, never tracks a
    filed keyword, never chooses the grid's keywords (gate 8) and never writes the AI prompts (gate 10). Business Profile reading is left
    as it is until Google Maps checks are stored. **Edit profiles** (a box): per profile, Google cadence, results per check, devices, city
    keyword cadence, the grid's starting size / miles / zoom, "Size the map grid from results" with "Strong on the map grid means" (default 80% of points)
    and "Keywords scanned per Core service" (default top 3), the Business Profile cap, and ticks for Maps, Business Profile reading, reviews, posts, AI
    visibility, AI per keyword and keyword volumes (read once). Standard = computer and phone, weekly, depth 20, Maps the same, city keywords every 2
    weeks, grid starting at 7×7 / 2 mi / zoom 12 and sized from results, Business Profile reviews and posts (chosen competitors only, cap 15), AI Core weekly and each keyword
    asked of AI Mode, ChatGPT, Gemini and Copilot, keyword volumes ON but read once. Light = computer only, reviews only for up to 6 businesses, no
    AI per keyword (grid and volumes as Standard). The preview shows one-time costs apart from the monthly total (the volumes pull, the first map grid scans).
  - **Grid sizes and the pipeline** (2026-10-23): a keyword already on the grid keeps its size unless Kalraj says otherwise; new grid keywords start at the
    profile's size. To change the client's default for new keywords only, `set_grid_schedule` with `keepExisting: true`; one keyword's size is `keywordGrid`
    (both in the MCP instructions and `skills/ranklens-onboarding/SKILL.md`, phase 8). City keywords (phase 6): home and office queries are kept when the client
    offers that service (its services, serviceTerms or industry say home, residential, commercial, office, flat glass or architectural film) and otherwise come
    back in `city_keyword_candidates`' `homeAndOffice` group, which Claude shows to Kalraj and never files on its own.
  - **Map grid size by service** (added 2026-10-23, under the profile): per Core service the size it settled on and why ("weak at 7×7: it keeps 7×7", "strong at
    7×7 and not at 9×9: it settles on 9×9") and how many scheduled keywords it is used for. Read-only: Claude scans each step with its price shown first
    (`grid_size_plan`) and records the result on the client. The profiles are kept on the server (cost store file, backed up daily); the use is recorded in `project.onboarding.profile`
    (which, who, when, the monthly total) and `onboarding_status` shows it. Data: `GET/PUT /api/onboarding/profiles`. MCP:
    `apply_onboarding_profile` (dry run, then `confirm: true`).
  - **The 14 things** (table; cards on a phone): each with its status (**Done**, **Missing**, **Waiting for data** (switched on, first result not stored yet), **Not
    needed**), one plain line on what is there or what is missing, what it costs a month, and **Set it up** (opens the screen and tab that
    does it; **Open** when done). Click a row to open it. **Read again** re-reads from the stores now (otherwise the server keeps an answer
    a minute). They are measured from stored data, never ticked by hand, and "switched on" is not enough where a first stored result is
    the "before" every report measures against: 1 Search Console (connected, switched on, a first day stored); 2 start date and its
    baseline written; 3 shop pin confirmed; 4 services with pages, Core picked, a main keyword each; 5 Google rankings (keywords tracked,
    the schedule on, the main keywords tracked, a first check of each stored); 6 Google Maps (on, a first Maps result); 7 City keywords
    (only when the site has location pages: filed, a live top-50 check stored, the passes tracked with a first check; otherwise "Not
    needed"); 8 competitors (website competitors chosen, map competitors on each Core main keyword); 9 map grid (a keyword scheduled and
    a scan stored, imported ones count); 10 Business Profile (tracking on and a first profile read stored); 11 AI visibility (prompts, on,
    a first cycle of answers); 12 AI per keyword (on, a first keyword answer); 13 demand (a volume stored for every tracked keyword);
    14 Google Analytics (connected; **recommended, never blocks**).
  - **Kalraj's decisions** (table; cards on a phone): the ten gates of the onboarding (start date and pin, Core services, page kinds,
    service keyword table, tracking schedule, city keywords, competitors, grid keywords, Business Profile reading, AI prompts), each
    with who decided, when, what, and what he approved to spend. Claude records them through `onboarding_set` as he decides.
  - Data: `GET /api/onboarding/status?client=` (the 14 items, the lock, the phase, the gates, the override), `GET /api/onboarding/summary`
    (every client, for Portfolio). The state is one column on the client's record (`project.onboarding`).
  - MCP: `onboarding_status` (read it first when onboarding or continuing a client; it also shows the profile applied) and `onboarding_set` (the phase and the gates; never
    an unlock), `apply_onboarding_profile` (the profile: dry run, then confirm) and `build_ai_prompts`. Locked MCP writes refuse with "Tracking isn't ready for <client>: missing X, Y".
  - **The pipeline** (2026-10-23): `onboarding_next(project)` (read, free) is what a session calls first and after every step: from
    the stored data it answers the phase (0 to 12), what is done, the exact calls to make now, the gate that needs Kalraj with its one
    question and the free calls that bring its evidence, what only he can do (connect Search Console, confirm the pin) and the price of
    the next paid step (read from the tools' own dry runs). "Onboard <client>. Run the RankLens onboarding pipeline." starts it from any
    session with the ranklens MCP (the section "THE ONBOARDING PIPELINE" of the MCP instructions, and the Claude Code skill
    `skills/ranklens-onboarding/SKILL.md`). `onboarding_set` also takes `phases: [...]` (several phases in one call, to catch the record
    up). The Setup tab reads what the pipeline records. Pure planner: `src/lib/onboarding/next.ts`; acceptance check:
    `test/onboarding_pipeline_check.mjs`.
- **Service areas** tab (added 2026-10-20): every filed keyword no service holds, under the page it targets, with the same **Money**
  and **Track** switches as Services (one keyword list for all of RankLens). **City pages**: one card per location page from the
  sitemap ("Milton", with its service pages nested under it), each with its keywords, an add box (files the keyword on that page,
  untracked) and **×** (takes it off the page: it moves to No page yet; nothing is deleted). **No page yet**: keywords with no page and
  on no service ("car ceramic coating atlanta"), each with **Put on a page…**, and a link to Local → Possible new targets. **Other
  pages**: keywords aimed at the home page, a blog post or the FAQ, or a page the sitemap no longer lists ("not in the sitemap").
  No city pages stored: **Open Schema** to read the sitemap (free).
- Business tab
  - **Project start date**: the day the SEO work began. Saving it makes the server write a locked baseline (Search Console,
    rankings, map, AI answers, reviews, links). Changing it asks first; the old baseline is kept. **Write the starting point
    now** writes it at once (otherwise within a few minutes). Shows when it was locked and any earlier ones kept.
  - **Matched domain**: the site every rank, SERP, AI, map and backlink check matches the client on, and where it came from.
    Changing it asks first.
  - Identity: **GMB name**, **Legal name**, **Type of business** (Window tint, Auto detailing, PPF / wraps, Auto body, Car wash,
    Auto repair, Other), **Website**.
  - Contact: **Phone**, **Email**, **Price range**, **Logo URL**, **Disambiguating description**, **Service radius (miles)**.
  - Address: **Street**, **Suite / unit**, **City**, **State**, **ZIP**, **Country**, **Latitude**, **Longitude** (or paste the
    "lat, lng" pair from Google Maps).
  - **Business Profile primary category** (Google shows the category that fits the search, so the listing's is the one it shows most
    often, "on 8 of 10 Google Maps checks"; suggestions from the categories nearby businesses use) and **Additional categories**
    (chips). Google's category for the client's own listing (from the daily Google Maps checks, free): **Use it** when none is
    saved; when a saved one differs, a warning names both with **Use Google's**. Google's extra categories not saved: **Add them**.
  - **Opening hours**: per day, opens / closes, and a "Closed all day" tick. **Apply {Day}'s hours to all days** (to every day not
    ticked Closed). **Fill from your Google listing** when nothing is saved; when saved hours differ from the listing's, a warning
    names the days and **Compare with your Google listing** shows both side by side (the days that differ marked):
    **Keep RankLens's hours** or **Use Google's hours** (then Save). Never replaced silently.
- Location tab ("Where rankings are checked from")
  - A warning until the pin is confirmed: the map pack and the map grid are checked from the middle of the city.
  - Map with the pin, the listing's name and address, and the coordinates.
  - **Confirm this is the shop** (only you can do this), **Move pin** → drag → **Save this position** / **Cancel**,
    **Use another listing** (click a grey dot), **Stop using this pin**.
  - With no listing found: **Find my listing** → shows the cost → **Yes, look for it ($X)** / **Cancel**
    (paid: ~$0.002, asks first). **Use the coordinates saved under Business**. Or type **Latitude** / **Longitude** and
    **Place the pin**.
  - **Keyword location** card: where the client's keywords are checked by default. **Local (city)** (the default, pre-filled
    from the business address: "Wilmington, NC"), **State** or **Nationwide**, with the place it resolves to (or an error), and
    **Save keyword location**. New keywords (SERP Tracker star, Keywords $, Services, the MCP's `add_tracked_keyword`) take it;
    keywords with their own location keep it. After a save: **Use Wilmington, NC for N** (the keywords with no location) and **Move N
    to …** / **Keep them** (the keywords on the old default). Free. Per-service locations are not built (see the SERP Tracker
    section).
  - **Check location** card (2026-11-03): where the client's Google checks are made from, one choice for **Searches for {city}** (default **The city name**) and one for **“Near me” searches** (default **The shop pin**, because a city-name near-me check came back statewide), each **The city name**, **The shop's ZIP code** (a ZIP field, default the business postal code, **Save**) or **The shop pin**. Other cities are always asked by name; the map pack, Local Finder and map grid always use the pin. Changing it starts a new baseline in the change log. MCP: `set_check_location`. Evidence and test plan: docs/RANK-ACCURACY.md.
- Owner tab: **First name**, **Last name**, **Goes by**, **Role** (Owner, Founder, CEO, Other), **Job title shown**,
  **Photo URL**, **Phone**, **Email**, **Gender** (for your reference only), **Date of birth**, **Education**, **Occupation**,
  **Disambiguating description**, **Short bio**.
- Services tab
  - **Add a service** box + **Add service**. **Add N from the crawl** (when crawled service pages have no service yet): makes
    them with names proposed from the URLs, shown as "proposed" until confirmed.
  - Each service card (click to open) shows links / referring domains to its page, keyword count and money keywords, a
    **Core** badge, and tiers count.
  - Opened card
    - **Service name** (editing it confirms it) and **Confirm** for a proposed name.
    - **Page**: pick from the crawled pages (service pages first), with a link out.
    - **Brands**: **Add a brand…** from the catalogue; **New** adds a brand or film line (name, official site, category) to
      the catalogue.
    - **Core service** tick: one the client most wants to win. LinkMap and Market read it.
    - **Main keyword**: one of the active tracked keywords; competitors for this service are chosen on it.
    - **Target keywords**: add comma-separated, Enter. Each chip has **$** (mark or unmark as a money keyword; marking also
      tracks it), **●** (track in the SERP Tracker, or retire it), **×** (remove from this service).
    - **Tiers & pricing**: **+ add tier**, then tier name, price (with the currency read back), warranty, notes, trash.
    - **Notes**.
    - **Remove service** (asks first; tiers, brands and keywords go with it).
- Profiles tab
  - "N of M live · N never checked" and **Add missing defaults** (seeds the standard rows, never overwrites).
  - Three tables: **Business**, **Owner**, **Ops / Access**. Each row: **Platform**, **Have it** (the client controls it),
    **Status** (Live (verified) / Not created / Unknown — needs check), **Profile URL**, **Links back** (bio links to the
    site), **In sameAs** (already in the live site's schema), **Checked** (date), and a trash icon (remove).
  - **+ add** / **+ Add a platform…**: type a name, Enter to add (a duplicate name is refused), Esc to close.
- Intake tab (the client's own words; shown, never edited)
  - **Search the answers…**, counts, and **Wrong client?** → **Delete all N?** → **Delete** / **Keep** (removes every answer
    filed against this client, for a misfiled import).
  - Each answer, by section: a tick (you have acted on it), the question, the answer word for word, its field id, date,
    **copy**, where it was carried to, and a suggested target with the value it read: **Use it** / **Write again** (a service
    target asks **which service?**). Blocked while Business/Owner edits are unsaved.
  - **Your note** box beside each answer (saved when you leave it).

**How to use it.**
1. Business tab: set the **Project start date** first, then check the **Matched domain**.
2. Fill the business facts and hours (or **Fill from intake** / **Import records**), then **Save**.
3. Location tab: confirm the shop's pin, or find it and confirm.
4. Owner tab: fill the person behind the business, then **Save**.
5. Services tab: add each service, pick its page, keywords, main keyword, tiers; tick **Core** for the ones they most want.
6. Profiles tab: **Seed** the rows, then fill URLs and status as you check each one.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Read the whole record and what is missing | `get_project` | Read |
| Business and owner facts, hours, coordinates, service radius | `update_project` (`business`, `owner`) | Write |
| Project start date | `update_project` (`startedAt`, the owner's date; never guess) | Write |
| Read the baseline | `client_baseline` | Read |
| Matched domain | `set_project_domain` (or `update_project` `domain`) | Write |
| Prefill from project | `update_project` with the name and website | Write |
| Shop pin: show it, suggest one, find the listing | `set_home_point` (`listing` or `lat`/`lng`; `find: true` + `confirm: true` spends ~$0.002) | Read / Write |
| A keyword's location (the client default has no tool: see below) | `update_tracked_keyword` (`location`); `add_tracked_keyword` gives new keywords the client default | Write |
| List services | `list_services` | Read |
| Add or change a service (name, confirm, page, brands, keywords, tiers, notes, Core, main keyword) | `upsert_service` | Write |
| Pages to pick from | `list_site_pages` | Read |
| Track a keyword / mark money | `add_tracked_keyword` (`tier: money`), `update_tracked_keyword` | Write |
| City keyword candidates for every location page in one call (queries naming the city and a service of the client's, 5+ impressions over all stored days; flags: already on the roster, ranking on the wrong page; home and office queries kept and flagged `homeOffice` when the client offers that service, else held in a separate `homeAndOffice` group for Kalraj, 2026-10-23) | `city_keyword_candidates` (then `add_tracked_keywords` with `track: false`, then `qualify_keywords`) | Read |
| What the client's paid switches cost over 30 days, per switch and in total | `tracking_cost_summary` (the same lines `onboarding_status` reads for its monthly costs) | Read |
| Retire a tracked keyword | `update_tracked_keyword` (`status: retired`) | Write |
| Read profiles | `profile_entries` | Read |
| Seed the standard profile rows | `seed_profiles` | Write |
| Add or change a profile row | `upsert_profile` | Write |
| Read intake answers | `intake_answers` | Read |
| Tick an answer or add a note | `update_intake_answer` (`applied`, `notes`) | Write |
| Carry an answer into the record ("Use it") | `carry_intake_answer` | Write |

**Not in the MCP yet.**
- **Import records** (records file or intake file) and **Attach / Replace** for unmatched intake clients.
- **Wrong client?** (delete every intake answer filed against a client).
- **Fill from intake** as one reviewed batch (Claude can only carry answers one by one with `carry_intake_answer`, giving the
  value itself).
- **Write the starting point now** (the server writes it on its own within about 10 minutes).
- **Confirm this is the shop** and **Stop using this pin** (confirming is the owner's alone, by rule; `set_home_point` only
  suggests).
- Owner **Date of birth** and **Gender** (app only, by rule).
- **Remove service**.
- **Add N from the crawl** in one click (Claude can add services one at a time with `upsert_service`).
- **New** brand into the brand catalogue (with its official site and category).
- **Remove** a profile row (trash icon).
- The client's **Keyword location** (Client → Location): no tool sets it (the SERP Tracker brief kept the MCP as it was);
  `update_tracked_keyword` sets one keyword's location.

**Related pages.** Imports (Search Console, files, keys), Schema (crawl and page kinds the Services tab uses), SERP Tracker
(tracked keywords), Link Plan (LinkMap switch), Reports (baseline, "Since we started").

## Imports (`imports`)

**What it's for.** Where data comes in: connect Google Search Console, upload exports, bring in backlinks, and manage the API
keys, integration tokens and backups.

**Where the data comes from.**
- Google Search Console through the RankLens companion (free; Google's API costs nothing).
- Files you upload: Search Console exports (ZIP, CSV, Excel), backlink exports (Ahrefs, Semrush, Mangools, Search Console Links).
- Backlink APIs: DataForSEO, Ahrefs, Semrush (paid; each fetch shows its cost first and stays inside the server's daily spend
  limit).
- Backups: Cloudflare R2 (free up to 10 GB across both RankLens buckets).

**On the page.**
- Header: **Load sample data** makes (or opens) an "Acme Plumbing (Sample)" client with two snapshots.
- Connect Google Search Console
  - Only the owner connects Search Console. Claude never does it on its own.
  - If the companion is off or its token is wrong: **Companion settings**. If signed out: **Sign in again**.
  - One-time setup: paste a Google OAuth **Client ID** and **Client secret** (instructions and the redirect address are shown),
    **Save**.
  - **Connect Google Search Console** (or **Reconnect…** when Google stopped accepting the saved connection).
  - Connected: **Switch account**, **Disconnect**, **Refresh properties**.
  - **Property** picker for this client, with a warning when the property's site isn't the client's, and a tip to prefer a
    Domain property (sc-domain:).
  - On a local (not hosted) setup only: **Start date**, **End date**, **Coverage** (all keywords + keyword×page, or keywords
    only).
  - **Sync now**: saves the property for this client and syncs. A new property, or one on another site, asks first. Hosted,
    the first sync stores all 16 months, then the server adds new days on its own every six hours.
- Import a file (GSC export)
  - Drop zone (or click): ZIP, CSV or Excel; the Queries / Pages / Dates tables are detected.
  - **Snapshot label**, **Range start / Range end (optional)**, **Consolidate URLs** tick (merge www/non-www, drop tracking
    and trailing slashes), **Import snapshot**, **Cancel**. A file for another domain asks first.
  - Progress bar with **Cancel**. Result: "Import complete" + **Go to Today's Focus →**, or "Import problem".
- Snapshots in this project: each with label, source, search type, "top 1,000 (GSC cap)" badge, range and counts, and a trash
  icon (delete; asks first).
- Search Console data in this browser
  - **Review** counts each client's snapshots and rows.
  - **Keep** ticks per client, and "Kept clients keep only one snapshot each".
  - **Delete for unchecked clients** → type **DELETE** → **Delete** / **Cancel**. Deletes here and on the server copy; can be
    re-synced from Google.
- Backlinks
  - **Whose links**: this client, a saved competitor, or **Another competitor…** (type the domain).
  - Export files: **Upload files** opens the import dialog (CSV, Excel, ZIP from Ahrefs, Semrush, Mangools, or Search Console's
    Links report for the client; column mapping; a paste-a-list option).
  - Fetch through an API: pick **DataForSEO / Ahrefs / Semrush** ("no key yet" ones are greyed; **Mangools** is offered only for a
    competitor, in the background, in plan backlink rows rather than dollars), **up to N** rows
    (250 to 20,000), **one per referring domain**. **Estimate for (domain)** → **Yes, fetch (cost)** / **Cancel**
    (paid: DataForSEO ~$0.024 + $0.000036 a row; Ahrefs and Semrush in units; asks first). A competitor fetched here is added
    to the client's competitor list.
- API connections (DataForSEO, Ahrefs, Semrush, Mangools)
  - API keys are typed here only, kept on the server only, and never shown again (only the last four characters).
  - **Add key / Replace key** → fields → **Save and test**. **Test connection** (free). **Remove** (keys saved in the app). Mangools: the
    token from its API token page; Test connection proves the key and reads "N backlink rows left this month (of 1,200,000), resets in
    N days" from its limits.
- Integration tokens (for LinkMap and other apps)
  - **Name**, scope ticks (**read**, **jobs**, **results**), **Make a token**. The token shows once: **Copy**, **Done**.
  - Each token: scopes, made, last used, and **Revoke** (asks first).
- Sign-ins (on the same tab)
  - Every sign-in and every wrong password (the last 300): result, time, browser, where from. Last 30 days counted at the top.
  - **Sign out every device** (asks first): every browser and Claude's MCP must sign in again; the one that clicked stays in.
    A new password in hPanel also signs every device out.
- Time zone (on the same tab)
  - **Show times in**: the one zone every date and time is shown in (default Pacific). Saved on change, once, on the server (not
    per browser); the Log, the header clock, "last checked" lines and Claude's reads all use it. The server itself keeps UTC.
- Backups
  - Last backup, what is in it, what is kept, last restore test, space in R2, size on the server.
  - **Change the cap** → GB → **Save** (over 10 GB asks first, it can cost money). **Back up now**,
    **Run the restore test now**, **Check sizes now**.

**How to use it.**
1. Open the client. In **Connect Google Search Console**, pick its **Property** and press **Sync now** (you do this, not
   Claude).
2. To bring in links, choose **Whose links**, then **Upload files** or **Estimate** → **Yes, fetch**.
3. Add or replace API keys under **API connections** and press **Test connection**.
4. For LinkMap, make a token under **Integration tokens** and copy it once.
5. Glance at **Backups** to see the last backup and restore test.

**For Claude (MCP).**

| Task | Tool(s) | Read/Write |
|---|---|---|
| Search Console state for every client | `gsc_status` | Read |
| Pick a property for a client (only when the user asks, and after their yes) | `connect_gsc_property` (preview, then `confirm: true`) | Write |
| Sync now (client already connected) | `gsc_sync_now` | Write |
| Keep syncing on or off | `gsc_track` | Write |
| What Search Console data is stored | `list_snapshots`, `gsc_history` | Read |
| Hide pages from Search Console numbers | `set_exclusions` | Read / Write |
| Store sizes | `storage_usage` | Read |
| Competitor backlink export upload | `import_competitor_backlinks` | Write |
| Competitor backlink API fetch | `pull_competitor_backlinks` (estimate, then `confirm: true`; spends) | Write |
| Read the client's own backlinks and imports | `backlink_overview`, `list_backlinks`, `refdomain_summary` | Read |
| Which API keys are set, and today's spend | `spend_status` (true/false only, never a key) | Read |
| Backup status | `backup_status`, `offsite_backup_status` | Read |

**Not in the MCP yet.**
- Search Console OAuth setup, **Connect**, **Reconnect**, **Switch account**, **Disconnect**, and **Companion settings** (the
  owner's, by rule).
- Import a Search Console export file as a snapshot (label, range, Consolidate URLs).
- Delete a snapshot.
- **Load sample data**.
- Search Console data in this browser: **Review** and **Delete for unchecked clients**.
- Upload the client's own backlink exports (incl. Search Console Links and the paste-a-list option).
- Fetch the client's own backlinks through an API (`pull_competitor_backlinks` is for competitors only).
- API keys: **Add / Replace / Remove / Test connection** (keys are entered only in the app, by rule).
- Integration tokens: **Make a token** and **Revoke**.
- Sign-ins: the log and **Sign out every device** (in the app only, by rule).
- The **time zone**: set in the app only (Claude reads it: every time it gives has a local twin).
- Backups: **Back up now**, **Run the restore test now**, **Check sizes now**, **Change the cap**.

**Related pages.** Client (the matched domain the checks use), Backlinks (Overview, Competitors, Sources), Today's Focus, Link Plan
(LinkMap, which uses the integration token), Costs (spend).

# Part 5: Agency pages (all clients) and pages outside the sidebar

These pages sit under **All clients** at the bottom of the sidebar. They belong to no one client, so they stay open when you switch
client. After them come the screens and dialogs you reach without the sidebar.

Most tables here share one toolbar: a **search box** (with a **regex** toggle), **Filters**, **Columns** (show or hide columns) and
**Export** (the rows on screen to a CSV file). Through the MCP, Claude gets the same rows as data instead of a file.

---

# Part 7 · All clients and the agency

## Link Marketplace (`marketplace`)
**What it's for.** One directory of sites that sell links, shared by every client: price, metrics, contacts, tags and your decision
on each site.

**Where the data comes from.**
- Vendor rows you keep in the vault (free).
- Ahrefs exports you download yourself and drop in: referring domains, DR, traffic (free here).
- Sellers' price sheets as CSV (free).
- LinkDetective's API for prices and seller contacts (paid: 1 LinkDetective quota per domain sent).
- Ahrefs' API for a live check on one vendor: Domain Rating is free (0 units); organic traffic costs 10 Ahrefs units. Values are shared
  with Backlinks for 30 days, so a fresh one is reused for free.

**On the page.**
- Header
  - **Verify settings** (shield icon): opens the Verification settings dialog: local companion URL and token, index-check provider
    (none, DataForSEO, Serper) and its keys and mode, the Ahrefs API key, the LinkDetective API token. Same dialog as on Backlinks.
  - **Import** menu, three choices:
    - **Referring domains (Ahrefs CSV)**: pick a file, or drop one anywhere on the page. Nothing is written until you confirm.
    - **Price sheets (CSV)**: one or more sellers' lists of domains, prices and contacts. Adds or updates vendors. Free.
    - **Ahrefs data for your vendors**: any Ahrefs exports. Updates DR and traffic on vendors already here and logs a backlink-scan
      date from the file name. Never adds vendors. Free.
  - **Look up domains**: paste domains, one per line. New ones are added and priced on LinkDetective. Has its own **Force re-check**
    tick. Opens the confirm dialog below (paid: 1 quota per domain, asks first).
  - **Refresh from LinkDetective** (reads "Refresh filtered…" when a tab, search or filter narrows the list): checks exactly the
    vendors on screen. Without Force re-check it only sends vendors LinkDetective was never asked about (paid: 1 quota per domain,
    asks first).
  - **Add vendor**: type a domain, then the vendor's panel opens so you can fill in the rest.
- **Force re-check** tick (under the header): also spend quota on domains that are already priced or already answered. Rejected
  vendors are never re-priced.
- **Confirm dialog** (every paid LinkDetective path goes through it)
  - Shows the quota this run will spend in large type, the quota left as last seen, and what is left after the run.
  - For a file: rows in the file, unusable rows, duplicates, and what happens to each group (priced already: metrics and tags only;
    no price and never asked: will be priced; new: added, then priced).
  - **Also re-ask** tick for vendors LinkDetective answered before with no price (adds their count to the cost).
  - **Tags to apply to every vendor this import touches.**
  - **Skip pricing lookups**: import metrics and tags only, spend nothing. Switched on for you if the cost is more than the quota
    last seen.
  - **I understand this spends N LinkDetective quota**: must be ticked when a run is over 1,000 domains or more than the quota left.
  - **Run — spend N quota** (or **Run — no quota spent**), or **Cancel**.
- While a run goes: a progress panel with **Stop after this batch**. Everything already priced is saved.
- After a run: a result line, **Retry N failed domains** (goes back through the confirm dialog), and lists of domains not found or
  matched with **Copy list**, **Download .csv** and dismiss.
- **Resume banner** for an unfinished run: **Resume** (asks again before spending) or **Discard** then **Yes, discard** / **Keep
  it**. A run is never resumed by itself.
- **Plan a link** (on a row, and in the vendor panel): opens the Link Plan's own Plan a link form on that vendor, as a dialog.
  - **Client** (the one selected in the app; asks which when none is) and **Month** (that client's month picker).
  - The form starts with the vendor's domain and its lowest price (else average) in the vendor's currency; **Vendor's price** switches
    to the average or median; the price can still be typed. The month's budget left sits beside the price, with a warning (not a
    block) when the link goes over. Pick the target page, anchor and placement, then **Add**. Free: nothing is ordered.
  - After **Add**: "Planned for <client> · <month>", **Open in Link Plan**, **Plan another**, and, only if you click, **Shortlist it**
    or **Mark contacted** (the vendor's status never changes by itself).
- **Status tabs**, each with a live count: **All**, **Available**, **Shortlisted**, **Contacted**, **Purchased**, **Rejected**, and
  **Needs data** (no price and no decision yet: your research queue). A rejected vendor shows only under Rejected.
- **Tag filter**: pick tags (a vendor matching any of them shows), or **No tags**. It says how many vendors match.
- **Table**: **star** (shortlist; stops working once a vendor is Contacted or Purchased), **thumbs-down** (reject, works at every
  status), **Link Plan** (the **Plan a link** button, and beside it "Planned for <client> · <month>" once a link is planned through
  that vendor, "+ N more" for several; no button on a rejected vendor), Domain (a "needs data" badge when there is no price), Status, Min price, Avg price, Median, DR, Traffic, Ref domains,
  Sellers, Contacts, Last backlink scan, Tags, Notes. A starred row stays in place until you change tab, so the next click lands
  where you aimed.
- **Vendor panel** (click a row)
  - Star and reject buttons, **Status** dropdown, **Tags**.
  - **Link Plan**: the links already planned through this vendor (client, month, status) and **Plan a link**.
  - **Live Ahrefs data**: Domain Rating and Organic traffic, each with **Check**, or when a fresh value exists **Reuse (0 units)** and
    **Re-check** (traffic: paid, 10 Ahrefs units; the price is on the button, no extra prompt; the daily spend limit applies).
  - **Pricing**: Min price, Avg price, Median price, Sellers (editable), and when LinkDetective was last asked.
  - **Link profile (from import)**: last backlink scan, ref. domains, backlinks, keywords, top traffic country, DNS error and Google
    News badges.
  - **Contacts**: add an email or URL with an optional label; remove one.
  - **Notes**: saved when you leave the box.

**How to use it.**
1. Export a competitor's referring domains from Ahrefs and drop the CSV on the page.
2. Read the confirm dialog. Tick **Skip pricing lookups** if you only want the domains and metrics, or let it price the new ones.
3. Work the **Needs data** tab: star the good ones, reject the junk.
4. For sites with no LinkDetective price, email them and type the price into the vendor panel.
5. Use **Shortlisted** to pick vendors for a client's Link Plan, then click **Plan a link** on a vendor to plan it for the selected client.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| Search the directory (tag, status, needs data, DR, traffic, price, country) | `list_vendors` | Read |
| One vendor in full, with the Link Plan items that used it | `vendor_detail` | Read |
| Add a vendor, or set price, tags, contacts, notes, status | `upsert_vendor` | Write |
| Plan a link through a vendor (its lowest price is filled in when none is given; the answer says where it came from) | `create_link_plan_item` | Write |
| Star, contact, buy or reject a vendor | `update_vendor_status` | Write |
| Quick DR look-up for up to 50 sites (free; saves nothing) | `check_domain_dr` | Read |
| See today's Ahrefs units used and which keys are set | `spend_status` | Read |

**Not in the MCP yet.**
- Importing an Ahrefs referring-domains CSV (the classified plan and the pricing run).
- Importing sellers' price sheets in bulk (`upsert_vendor` does one vendor per call).
- Importing "Ahrefs data for your vendors": DR, traffic and the backlink-scan date. `upsert_vendor` cannot write DR or traffic.
- Any LinkDetective lookup: **Look up domains**, **Refresh from LinkDetective**, Force re-check, and Stop, Resume, Discard or Retry
  of a run.
- The live Ahrefs **Check** / **Re-check** on a vendor that saves DR or traffic. `check_domain_dr` reads DR only and saves nothing;
  there is no traffic check.
- The Verify settings dialog (companion, index-check provider, Ahrefs key, LinkDetective token).

**Related pages.** Link Plan (buys a vendor's link for a client), Backlinks (shares the DR/traffic checks and Verify settings), Link
spend.

---

## Link spend (`linkspend`)
**What it's for.** What links cost and which ones are working now, per client or per vendor.

**Where the data comes from.**
- Every client's Link Plan items (free): price plus fees, paid date, status, and the last placement check.
- A link counts once it is ordered or later. Cancelled and not-yet-ordered links are not spend. Months are the month a link is
  planned for.
- Money is never added across currencies.

**On the page.**
- **By client / By vendor** switch.
- Range: **This month**, **3 months** (default), **12 months**, **All**.
- Four figures: **Committed**, **Paid**, **Verified links now**, **Per verified link (all-in)**.
- Table: Client (or Vendor), Committed, Paid, Unpaid (hidden by default), Links (hidden), Verified, Lost/wrong, Per verified, Per
  verified (only) (hidden). "Verified" means the last check found the link live, dofollow and on the planned page. "All-in" is every
  committed dollar divided by verified links; "only" is what the verified links cost divided by their number.
- **By client**: click a row to open that client's Link Plan. By vendor rows do not open anything.
- Shared table toolbar (search, Filters, Columns, Export).

**How to use it.**
1. Leave it on **By client** and **3 months**.
2. Sort by **Per verified** to see which clients pay most for each working link.
3. Look at **Lost/wrong** and click the client to fix the links in its Link Plan.
4. Switch to **By vendor** to see which sellers deliver links that stay live.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| The same table, by client, vendor or both, for any range or one client | `link_spend` | Read |
| One client's links for a month, with budget and what is left | `link_plan` | Read |
| Record price, fees, paid date, invoice on a link | `record_cost` | Write |
| Change a link's status, live URL, price or vendor | `update_link_plan_item` | Write |
| Set a client's link budget for a month | `set_link_budget` | Write |

**Not in the MCP yet.**
None found.

**Related pages.** Link Plan (where the numbers are entered), Link Marketplace, Costs (Link Plan links are counted there as measured
cost).

---

## Costs (`costs`)
**What it's for.** What SEO management costs each month, on what and per client, and what RankLens and CloudPush save against buying
the same tools. Internal: it never goes in a client's report.

**Where the data comes from.**
- **Measured** (counted by RankLens, free to read): the daily spend log (DataForSEO dollars, AI runs, Ahrefs and Semrush units, Mangools backlink rows), rank
  and map checks, grid scans, area pulls, keyword tasks, screenshots, AI answers, LinkMap jobs, and Link Plan links (price plus
  fees). **DataForSEO is the exception from the day the spend ledger began** (see **DataForSEO spend** below): its months hold what
  DataForSEO **charged**, call by call, not a count times the list price. Months before the ledger keep the counted figure, and the
  DataForSEO spend tab says "expected only (before the ledger)" for them.
- **Entered** (typed by you, or by Claude from a document you point to): subscriptions and fees on the Ledger, and the CloudPush
  platform amounts.
- Comparison prices for the tools RankLens replaces (first five from review sites, research of 2026-10-09).
- Every figure carries a **Measured** or **Entered** chip. Shared costs are split evenly across the clients active that month.

**On the page.**
- Tabs: **Overview**, **DataForSEO spend**, **API usage**, **Ledger**, **Platforms**, **Comparison**.
- **Overview**
  - **Month** picker (last 24 months; this month says "so far").
  - Four figures: the month's total, **Against last month** (says "so far" while the month runs), **Measured by RankLens** (with what
    was entered by hand), **Saved against other tools** (a range, never one number).
  - **The last 12 months**: one bar per month, measured and entered stacked.
  - **By category** and **By vendor** tables (total, measured, entered).
  - **What RankLens measured**: each feature, its vendor, cost and how it was worked out, plus the daily spend log line (Ahrefs and
    Semrush in units, Mangools in backlink rows, not dollars).
  - **Cost per client**: own costs, share of shared costs, total.
  - **Which clients share the shared costs** (fold-out): a tick per client. Sample projects and "My First Project" are always left
    out.
  - **Money saved**: what the other tools would cost, less what was spent on the matching features, with each tool's price basis
    and source.
- **Ledger**
  - **Add cost**: Vendor (suggestions offered), Category, Repeats (every month, every year shown as 1/12 a month, once), Amount,
    Currency, Month or first month, For (one client, or Shared), Note, Invoice number, Invoice file (PDF or image). A card or bank
    number is refused.
  - Table: Vendor, Category, Amount, Repeats, Months, For, Note (with "added by you" or "added by Claude"), Invoice.
  - **Change** on a line, four choices:
    - **Correct a month**: one month's amount; other months keep the line's own.
    - **Stop it** (recurring lines only): the last month it is charged.
    - **Details**: note, invoice number, who it is for.
    - **Void it**: needs a reason. It stops counting but stays on record.
    - **History of this line** (fold-out) lists every change.
  - **Show N voided** tick. Nothing is ever deleted.
- **Platforms** (CloudPush cloud platforms)
  - **Month** (opens on last month), **Currency for new amounts**, **Month grid / One platform** switch.
  - **Platforms** button: rename, **Retire** or **Restore**, and **Add a platform**. Nothing is deleted.
  - The grid: a row per active client plus a **Shared** row, a column per platform. Type an amount and press Tab or Enter to save;
    Escape cancels. An empty cell is "not entered", never $0. Shows "N of M entered" and the totals.
- **Comparison**
  - **Add a row** and **Edit** on each row: tool, stands in for (RankLens or CloudPush), priced per (client, location, keyword,
    flat), monthly price low and high, currency, quantity (empty: count them), which of our costs stand against it, which feature it
    replaces, where the price came from, date checked, **Counts in the saving** tick, note.
  - A price checked more than 90 days ago shows in amber.
- Nothing on this page spends money.
- **The spend day** (changed 2026-10-23): the server's "today" total and the daily ceilings (DataForSEO, Ahrefs, Semrush, Mangools, AI) count a **Pacific** calendar day, rolling over at midnight America/Los_Angeles (daylight saving included), not UTC, so the total no longer drops at 5 pm or 4 pm Pacific. Only the day's label moved: stored timestamps are UTC as before. The daily spend log's days (kept forever) are Pacific days from 23 Oct 2026; earlier ones were UTC days.

**How to use it.**
1. Once, on **Ledger**, add every subscription you pay (Ahrefs, Semrush, hosting, Claude) as a monthly or yearly line, shared unless
   it is for one client.
2. At the start of a month, open **Platforms**, pick last month and type each platform's bill per client.
3. Open **Overview** for the month: total, change against last month, cost per client.
4. Keep the **Comparison** prices current so the saving range stays honest.
5. When a price changes, **Stop** the old line and add a new one.
6. Open **DataForSEO spend** to check what DataForSEO really charged (below).
7. Open **API usage** to see how much of the Ahrefs, Mangools and Semrush plans each client used (below).

**DataForSEO spend (a tab on Costs).** What DataForSEO really **charged**, set against what RankLens **expected** from the list price,
and what the account balance did. Nothing here makes a paid call.
- **How it is kept.** Every DataForSEO request leaves through one wrapper (`server/dfsClient.mjs`); the answer's own `cost` is written to
  the spend ledger (`server/spendLedger.mjs`, tables `dfs_call`, `dfs_run`, `dfs_balance` in the cost store's SQLite file: kept for good and in
  the daily off-server backup). One row per task: time, client (or "agency"), feature, endpoint, task id, what was asked, depth, **who asked**,
  expected, charged, status (ok, failed but charged, failed not charged, retried) and run.
- **Runs and the balance.** A run is one scheduler pass, one button (Check now, Check again…), one Claude tool, one map grid scan or one AI pass.
  DataForSEO's free `user_data` call reads the balance just before the run's first paid call and just after the run; the fall is set against
  what the run's calls charged. A run is **shared** (not judged) when another run's call, or a call outside any run, landed while it was open. The
  balance is also read once an hour. **A rise is a top-up**, never negative spend. **Unexplained** = what left the account minus everything the
  ledger charged, shown **by the hour and the day**: another tool or a script on the same DataForSEO login, or a call around the wrapper, lands there.
- **Who asked.** `schedule` (the server's own passes), `person` (a button in the app), `claude-mcp` with the tool's name (`run_serp_check`, `grid_scan`…:
  the MCP sends it on every request), `linkmap-request` with the job id (RankLens spending for LinkMap), `linkmap-reported` (LinkMap's own calls, via the
  PROPOSED contract §17 `POST /api/v1/spend`, behind a switch that is OFF until the LinkMap PM agrees).
- **Red flags.** A call or run **charged over expected** by more than 10% and at least $0.0005 (an AI API answer whose price is an estimate is never
  judged); a run whose **balance fell** more than $0.002 beyond what its calls charged (not shared); a day with more than $0.01 **unexplained**; a client's
  month **over its plan** by more than 15% (the plan is what its Tracking setup switches should cost a month, compared with what was charged on those
  lines). Each red number carries a one-line reason; a red flag also shows on Today's Focus and in the MCP `alerts`.
- **On the tab.** Month by month (calls, expected, charged, balance fell, unexplained, topped up; the account balance now), by client (with its plan, and
  its features when you click the name), by feature, who asked, the calls behind any number (filter by client, feature, who asked, status, red only,
  keyword or task id; **CSV**), the runs with their balance before and after, and unexplained by the hour.
- **The Costs report.** From the day the ledger began, DataForSEO items in the Overview are the charged figures; the older counted ones become the
  "expected" column here.

**API usage (a tab on Costs).** How much of the three plan-based data APIs each client used: **Ahrefs API units**, **Mangools backlink rows** and
**Semrush API units**. They stay in those units: nothing turns them into dollars (the plans are paid by the month; Costs has no per-unit price, so none is
shown). Nothing here makes a paid call.
- **How it is kept.** Every place that spends one of the three writes one row to the usage log (`server/apiUse.mjs`, table `api_use` in the cost store's SQLite
  file: kept for good and in the daily off-server backup): when, month, **client** (or "agency" when the use belongs to none), the API, the **feature**, the
  units or rows, **how the figure was got**, what it was for, **who asked** (the same answers as DataForSEO's) and the run. The client and who asked come
  from the run the work belongs to (`server/dfsClient.mjs` context), so a spender names only the API, the feature and the amount. The spend guard's day
  totals (`daily_spend`, which stop a runaway day) are unchanged and still count every unit.
- **Where it is written.** Backlinks pull (`server/backlinkPull.mjs`: Ahrefs, Semrush and Mangools, including the Mangools background job and the monthly
  competitor re-pull, logged as "Backlinks pull (monthly)"); Domains traffic (`companion/server.mjs`, the job the Backlinks and Link Marketplace checks
  start: a vendor check names no client, so it is the agency's); Keyword difficulty (`server/keywordDifficulty.mjs`); Competitor research
  (`server/research.mjs`: Keyword gap, Top pages, Authority history and its monthly re-pull, Broken backlinks). The free Domain Rating check uses no units and
  writes nothing.
- **How the figure was got.** **Read back**: Ahrefs' own usage counter (`limits-and-usage`) read before and after, the real number. **Counted**: worked out
  from what came back (Mangools: one row a link returned; Semrush: 40 units a line; Domains traffic: 10 units a domain that was read). **Estimated**: the
  price list's figure when the counter could not be read; it shows a "~" and the tab says so. Mangools serves a repeat of the same request within 24 hours
  from its cache for no rows, so a repeated pull is counted at what came back.
- **On the tab.** A **Month** picker; four figures for the month across all clients (Ahrefs units, Mangools backlink rows, Semrush units, and DataForSEO's
  dollars); **By client** (the three units and DataForSEO's charge side by side; click a client for its features, biggest first); **Month by month** (each
  month across every client; click one to open it). Counting began on the day of the first row; earlier use is not in it.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| The Overview for a month (totals, measured vs entered, per client, trend, saving) | `cost_report` | Read |
| Costs for a month or range, grouped or filtered; the ledger lines with ids | `list_costs` (`ledger: true`) | Read |
| Add a cost line | `add_cost` | Write |
| Correct a month, stop, void or edit a line | `update_cost` | Write |
| The comparison table and the month's saving | `cost_comparison` | Read |
| Add or edit a comparison row | `set_comparison_price` | Write |
| The platform list | `list_platforms` | Read |
| Add, rename, retire or restore a platform | `set_platforms` | Write |
| The month's client × platform grid and what is missing | `platform_costs` | Read |
| Fill grid cells from a billing report | `set_platform_costs` | Write |
| Today's DataForSEO, Ahrefs and AI spend against the daily ceilings (the day rolls over at midnight Pacific, America/Los_Angeles, not UTC; stored timestamps are unchanged) | `spend_status` | Read |
| What DataForSEO charged for a month, by client, feature and who asked, the red flags, and the calls behind them | `dataforseo_spend` | Read |
| Each run with the account balance before and after it, its drop, what it charged and its flag | `dataforseo_runs` | Read |
| Charged against expected for DataForSEO, inside the month's report | `cost_report` (`dataforseoChargedVsExpected`) | Read |
| Ahrefs units, Mangools backlink rows and Semrush units per client and feature for a month, the uses behind them, and this month across clients | `api_usage`; also `cost_report` (`apiUsage`) | Read |

**Not in the MCP yet.**
- **Which clients share the shared costs** (the ticks that leave a client out of the split).
- **History of this line**: the list of changes to one ledger line. `list_costs` shows corrected months and voided lines, not the
  change history.

**Related pages.** Link spend (the link part of the measured cost), Reports (the CEO report's "Costs and savings" section reads the
same numbers), Imports → API connections.

---

## Requests (`requests`)
**What it's for.** The team's requests and handoffs from @RankLens in Slack. Slack is their
window into RankLens; they do not need app access. See `docs/SLACK-BOT.md` and
`docs/SLACK-BOT-PLAN.md` for the full workflow and setup.
*Sidebar: all clients, under Costs.*

- **Intake:** log a Request, summarize stored client data, attach a draft snapshot and save a
  named missing list. Ask once a day, at most five times; stop when filled or closed. Details
  supplied by the asker in the thread are saved for Kalraj to check and shown in this screen.
- **Routing:** Does notes pick routine website/content/client handoffs; SEO decisions stay
  with Kalraj. Kalraj gets a DM copy. “What's waiting for me?” reads the asker's requests and work.
- **Documents:** snapshot, audit, action plan/timeline, exact page task sheet, content brief,
  client update draft or a topic, as PDF/.md. Stored facts and dates only. Draft reports can
  be refreshed free through the same build path as the app; approved reports stay locked.
- **Digests and alerts:** local 9 AM DMs (Karachi defaults for Ali/Naveed), Kalraj's Pacific
  morning review queue and Carlos's Monday queue. Stored ranking/grid wins and drops, GBP
  changes, failed tracking and spend alerts go to #ranklens-alerts by default. Settings has
  each switch, the channel and a time zone per person. SQLite prevents repeated sends.
- **Monthly:** on the 1st Pacific, build eligible clients' prior-month drafts free. Kalraj gets
  a count and review/approve buttons. Signed interactivity allows only his pinned Slack id;
  it uses the app's approval checks and refuses changed drafts. App or Slack approvals send
  the approved PDF plus a message draft to Ali, once. The bot never sends to a client.
- **Own work:** explicit “done: exact task, proof link” may close the person's own website or
  content item when it fits Does. SEO data, keywords, tracking and reports remain locked.
  Proof is self-reported; Kalraj sees it in his queue.
- **Requests screen:** Status / Asked by / Client filters, status counts, original words,
  missing/supplied details and notes. Accept, Mark done, Decline, Reopen and Save note only
  preserve history; done/declined are posted in the original Slack thread. No delete.
- **MCP:** `list_requests` keeps its existing fields and adds missing/supplied details;
  `update_request` stays Kalraj's action only, with a dry-run preview.
- **Settings → Slack bot:** setup URLs, model, draft-PDF switch, digest/alert switches,
  alerts channel, Team ids/names/roles/Does/time zones. Add or update only; unknown people
  are team. Keys stay in Keys and tokens. OpenAI usage stays under the existing daily guard
  and is recorded in `slack_ai_usage`. No paid tool, Google connection or arbitrary write is
  reachable. Owners may receive app links; the team receives files.
- **Bot v2 (2026-11-15, `docs/SLACK-BOT.md`):** every action tool returns a proof (what changed, before → after, the job) and an exactReply; a
  refresh with no data change says "nothing changed" and quotes the stored build time and count; "are you sure" re-reads the stored state; a claimed
  action with no tool result in the same turn is never posted. The default model is gpt-4.1 (1,500 output tokens, up to 10 model calls). 20 more read tools
  (rankings and changes, map grid rivals, Google listing, AI visibility, Search Console, links, alerts, GA4, change log). **Settings → Slack bot → What the bot
  did** lists the last 100 answers with the tools each called (read-only; the table is insert-only, reads show 90 days); MCP `slack_trace` reads the same. The
  owner asking "what did you do?" in a thread gets that thread's trace.
- **Jobs v1 (2026-11-13, `docs/JOBS.md`):** a report PDF, a report build and build-all are jobs in one list
  (`jobs` table in `reports.sqlite`): one PDF and one report build at a time, people before the schedule, the same
  ask joins the open job, a restart re-queues free work once (and tells the thread), nothing that spends is ever
  re-run by itself. `report_pdf` answers at once with the hold line and "N ahead"; the file follows in the thread;
  **"stop that"** (the asker, or an owner) cancels at the next step boundary. This replaced `slack_pending` and
  `serialPdf`. The app's PDF route, Build and Build all use the same list. No Jobs screen yet; read it with MCP `jobs`.

---

## What worked (`whatworked`)
**What it's for.** Which kinds of change were followed by a ranking gain, and what happened to pages after links went live. Patterns,
not proof.

**Where the data comes from.**
- The daily Google rank checks already stored (paid when they ran; reading them here is free).
- The changes on record: work done, logged changes, page changes the weekly watch saw, links live from the Link Plan.
- Each change is judged against keywords nobody touched in the same weeks.

**On the page.**
- **Read for**: **All clients** or **<this client> only**.
- Tab **What works**: a row per kind of change (title rewrites, content, internal links, schema, profile changes, links going live…)
  with Measured, Followed by a gain (and how many fell), Typical size of the gain, Not measurable yet. Fewer than 5 measured says
  "too few to say".
- Tab **Links**: three tables of pages grouped by links gained in the month, by kind of link and by anchor type, with the median
  position change 30, 60 and 90 days later (negative means up). Under 5 pages says "too few to say".
- **One page, month by month** (Links tab, one client only): pick a page; each month shows links live, position before, and position
  30, 60 and 90 days later.

**How to use it.**
1. Leave **Read for** on **All clients** and open **What works**.
2. Look for kinds of change with enough measured and a high share followed by a gain.
3. Open **Links** to see how many links a month go with a real move.
4. Switch to one client and pick a page to see its own months.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| The What works table and the links table, all clients or one | `what_works` (`part: playbook / links / both`) | Read |
| One page's links month by month | `what_works` (`project`, `page`) | Read |
| The outcome of one dated change, 28/56/90 days before vs after | `change_outcome` | Read |
| Search Console before vs after for finished work items | `work_results` | Read |

**Not in the MCP yet.**
None found.

**Related pages.** Timeline (each client's changes), Work Plan (the work being measured), Link Plan.

---

## Work · all clients (`workacross`)
**What it's for.** Every client's open work for a month in one list, so nothing is missed. Reading only: changes happen in the
client's Work Plan.

**Where the data comes from.**
- Work Plan items of every client not in the trash (free).

**On the page.**
- Subtitle: how many open items across how many clients.
- **Month** picker (last month to three months ahead).
- Filters: **Search the work**, **Area**, **Status** (any, planned, in progress, overdue), **Priority**, **Client**.
- Groups: **Next up** (the top 5), **Overdue**, **Today**, **This week**, **Later this month** (or "In <month>").
- Click a row to open that item in the client's Work Plan.

**How to use it.**
1. Open it at the start of the day.
2. Do **Overdue** and **Today** first.
3. Narrow by **Area** or **Client** when you work one kind of job.
4. Click an item to mark it done in its Work Plan.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| The same groups for a month, with area, status, priority and client filters | `work_across_clients` | Read |
| One client's open work | `work_plan` | Read |
| Change status, priority, month or due day | `update_work_item` | Write |
| Mark an item done with a date | `complete_work_item` | Write |

**Not in the MCP yet.**
- The free-text **Search the work** box (`work_across_clients` has no text filter).

**Related pages.** Work Plan (where items change), Campaigns, Today's Focus.

---

## Campaigns (`campaigns`)
**What it's for.** One playbook (a list of monthly steps) applied to every client, shown as one grid, so a missed step is an empty
cell.

**Where the data comes from.**
- Playbooks and the Work Plan items made from them (free).

**On the page.**
- With no playbook: **Start from this month's plan** makes a starter playbook.
- **Playbook** picker (Claude's playbooks say "by Claude", with their evidence) and **Month** picker (last month plus the next three).
- **New playbook**: makes "Monthly SEO push — <month>" with the starter steps.
- **Edit steps** (then **Done editing**): **Playbook name**, **Add a step** + **Add**, a remove icon on each step, **Archive
  playbook** (asks first; work already made stays in each Work Plan).
- **Apply to all N**: makes this month's items for every client. Only what is missing is made; finished steps are never reset, so
  it is safe to press again.
- **Clients shown**: **Applied to** or **All clients** (not-applied cells are hatched).
- The grid: a row per client, a column per step.
  - Click a cell: planned → doing → done. Done stays done (reopen it from the client's Work Plan, Log tab).
  - Right-click a cell: drop the step.
  - Click a client's name: open its Work Plan.
  - Footer **Still to do**: open steps per column, or "all done", or "not applied".

**How to use it.**
1. Make or pick the playbook for this month.
2. Pick the month and press **Apply to all**.
3. Click cells as work gets done.
4. Read the **Still to do** footer to see who is short.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| List playbooks | `list_playbooks` | Read |
| Make a playbook | `create_playbook` | Write |
| Rename, add or retire steps, archive | `update_playbook` | Write |
| Apply a playbook for a month (all clients or a list) | `apply_playbook` | Write |
| The grid, or only clients with a step not done | `campaign_grid` | Read |
| Steps outstanding per step | `campaign_status` | Read |
| Advance or drop one cell | `update_work_item` | Write |
| The work kinds a step can use | `list_work_kinds` | Read |

**Not in the MCP yet.**
None found.

**Related pages.** Work · all clients, Work Plan.

---

## Issues · all clients (`fleetissues`)
**What it's for.** Open problems on every client's site, counted per client, worst first.

**Where the data comes from.**
- Each client's issue register (free): issues recorded in the app, by Claude through the MCP, or by LinkMap's crawl. Clients in the
  trash are left out.

**On the page.**
- Severity strip: open **critical**, **high**, **medium**, **low**, then fixed, won't fix and total recorded.
- Table: Client, Critical, High, Medium, Low, Open, Fixed, Newest issue. Sorted by critical, then high, then open.
- Click a row to open that client's Issues page.
- Shared table toolbar (search, Filters, Columns, Export).

**How to use it.**
1. Look at the top rows: the most critical issues.
2. Click a client to see and fix its issues.
3. Come back to see the counts drop.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| Counts per client, worst first (no `project`) | `issue_summary` | Read |
| One client's issues, filtered | `list_issues` | Read |
| What happened to a client's issues in a month | `issues_month` | Read |
| Change or verify an issue | `update_issue`, `verify_issue` | Write |
| Every client on one page, open issues included | `fleet_overview` | Read |

**Not in the MCP yet.**
None found.

**Related pages.** Issues (one client's register), Portfolio.

---

# Part 8 · Outside the sidebar

## Pages and controls outside the sidebar

### Claude activity (`activity`, `fleetactivity`) → the Log
Folded into **Timeline → Log** (2026-10-15): the Log lists everything done on the client, Claude's changes with before → after
among them, so a second list of the same records is gone. The **clock-history icon** in the top bar and the old routes open the
current client's Log. There is no all-clients list any more. `list_activity` (Claude's changes only, one client or all) is kept
and now also gives the time in your zone.

### Page keywords (`pagekeywords`)
**What it's for.** Every keyword one page gets clicks or impressions for.

**Where the data comes from.** Search Console's keyword × page data from an API sync (free). File imports do not include it.

**On the page.**
- Opened from a page's detail panel: **Open full list →** under "Keywords this page ranks for". **Back to Pages**.
- Header: the page's clicks, impressions, CTR, position and keyword count.
- Table: Keyword, Clicks, Impressions, CTR, Position, Opportunity, and an **add to plan** button per row (adds the keyword to the
  Game Plan). Shared table toolbar.

**How to use it.**
1. Open a page from Pages and go to its keywords.
2. Sort by Opportunity and add the best keywords to the Game Plan.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| A page's keywords for a date range | `keywords_for_page` | Read |
| The pages one keyword shows on | `pages_for_keyword` | Read |
| Add a keyword to the Game Plan | `create_game_plan_item` | Write |

**Not in the MCP yet.** None found.

**Related pages.** Pages, Game Plan.

### Keyword page (`keyword`)
**What it's for.** Everything RankLens holds about ONE keyword on a single page, so there is no going back and forth between the Search Console
drawer, the SERP Tracker panel, GMB, AI Visibility, the Map grid and the Timeline (asked for on 2026-10-20). It reads what is stored; **nothing on it
spends** by itself. A paid action (a grid scan, asking the AI tools) is a link to the screen that already shows the price and asks twice; the one
exception is **Check again** in the Google part (2026-10-23), which shows its price on the button and asks a second click, like SERP Explorer.

**How to get there.** Every keyword opens it: the **›** at the end of a SERP Tracker row (a click on the rest of the row still opens the quick
view, which now has **Open the full page**), **Open the keyword page** in the Search Console keyword drawer, **Keyword page** beside a keyword in
Search Console keywords, a sample search in a Local cell, a keyword in AI Visibility → Keywords, **Keyword page** beside the Map grid's keyword picker,
the keyword rows on Client → Services and Service areas, and the command bar (Cmd-K: Search Console keywords and tracked keywords). It is a real
link (Cmd/Ctrl+click opens a new tab). The address is `?client=…&screen=keyword&kw=ceramic+coating+alpharetta`; Back and Forward move between keywords. A keyword
that is not tracked still opens: Search Console, AI and the grid show what exists, and **Track** is on the page.

**Where the data comes from.** The same reads as the screens it gathers, with the same functions, so the numbers match them: Search Console's stored days
(Search Console keywords), the stored Google checks per device (SERP Tracker), the map checks and the Local Finder, the Map grid scans, AI Visibility's keyword
board, the competitor lists and the note layer. One read per part; the parts load in parallel and each has its own loading, empty and error state.

**On the page, top to bottom.** Under the header a sticky **section bar** jumps to each part (Overview · Search Console · Google · Maps · Map grid · AI · Competitors · Notes · Settings; it scrolls sideways inside itself on a phone). Every part is one card; a part with nothing to show is one line with its link; long lists (Google's top 5, the pages that show, notes) start short with **Show all**; from 1280 px Google and Maps sit side by side.
- **Header.** The keyword, its service, where it is checked from, the **Money** and **Tracked** buttons (the same as Client → Services), the target page, and a
  one-line summary: "Google #4 on computer, #11 on phone · Maps #3 · Search Console 34.7 · 120 impressions in the last 28 days · named by 2 of 4 AI tools". A part
  with nothing stored says so in its own words ("not checked on phone"), never a number. When its difficulty has been read, **Difficulty 52 · medium** (0–100) shows beside the target page; this page never buys it (Search Console keywords or the Game Plan does).
- **Position over time.** One chart: Search Console's daily average, Google on a computer and on a phone, the Google Maps position (squares; hide it to read the
  others closer, it counts to 100) and the notes (a dashed line and a dot per note day; click one for What changed after). It follows the report period picker.
- **Search Console.** Clicks, impressions, CTR and average position for the period and the period before, and the pages that show for it (a click opens the page).
  Devices and countries are stored for the whole site only, so they are not split out here.
- **Google results now.** The latest check on each device: position and move, the page that ranks, the 3-pack, ads, when it was checked, the top 10 (Show all). **Check now in SERP Explorer** opens it with this keyword ticked.
  **Check history** (under it, added 2026-10-23; the paid DataForSEO checks only, never Search Console): a **chart** of where the client stood in each
  check, a computer line and a phone line (30 d / 90 d / 6 m / All past 60 days), Google Maps as an optional third line (hidden to start: it counts to 100);
  a check that did not find the client is a hollow dot on a strip at the bottom, "Not in the top 20", not a gap. Hover or arrow to read a point, click
  (Enter, or a second tap) to open that check. A **Check** list of every stored check (date, device, results read, place, where the client stood), newest
  to start, and under it that check read the way the latest one is (position and its move since the check before, the page that ranks, 3-pack, ads, the
  top results with Show all). **Check again** shows its price first ("Check again (2) · about $0.012", two when the keyword is checked on both devices),
  asks a second click, then runs the same background job as SERP Tracker's keyword panel → Checks → Check again; the new check lands in the list and the
  chart. It re-runs each device's newest search (its place and depth), never an old place. Checks that failed (nothing came back) are counted, not drawn.
- **Google Maps.** The Maps position (1 to 100) per device and its move, the Local Finder place when that is on, the last map checks, and the map competitors (chosen like the organic ones).
- **Map grid.** The latest scan (picture, the four numbers, change since the scan before, who owns the map) with older scans to pick; "Not scanned yet" links to GMB → Map grid.
- **AI Visibility.** Named in X of Y AI tools, cited or not, the competitors they named, Google's AI Overview; a click on a tool opens its answer. A keyword the AI tools are not asked says how it gets measured.
- **Competitors.** The chosen competitors' positions in the latest checks and check by check, the picker, **What it takes** and the **Backlink gap**.
- **Notes and changes.** The notes for the keyword, its page and the site, newest first, each with **What changed after →**, and **Log what we did**.
- **Settings.** One card, two groups: **Where it's checked** (location with its one Save, checked from) and **How it's checked** (device, results read with its cost, how often, priority), then the note (the same note as on the Game Plan). Long explanations sit behind the "i".

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| Everything about one keyword, the page as JSON | `keyword_overview` | Read |
| One part in depth | `rank_history`, `gsc_history`, `grid_results`, `ai_keyword_visibility`, `what_it_takes`, `backlink_gap`, `change_results` | Read |
| The Check history's list of checks (every stored check of the keyword, results included) | `list_serp_checks` | Read |
| Check history's Check again | `run_serp_check` (price first, `confirm: true`) | Write (paid) |

**Not in the MCP yet.** Nothing: the page has no control the tools lack.

**Related pages.** SERP Tracker, Search Console keywords, GMB, AI Visibility, Timeline.

### Client switcher menu (top of the sidebar)
**What it's for.** Pick a client and manage the client itself.

**On the page.**
- **Search client or domain** (Enter opens the first match). A red or amber dot means Search Console is not linked or never pulled.
- **New project**: name and client domain.
- **Rename project**: name and client.
- **Enrichment rules**: Brand terms, Services, Service-area cities, Competitor business names, **Suggest from SERP checks** (names seen
  in this client's map-pack results; click one to add), **Save & re-tag** (re-tags every keyword of the client).
- **Local grid places**: the client's real service area (place and state) that the Local grid trusts.
- **Export for MCP (JSON)**: downloads the client's data as a file.
- **Delete project**: moves it to the trash. Nothing is deleted; it is purged after 30 days unless restored.
- **Trash** section: **Restore**, or **Delete permanently now** (asks first; cannot be undone).

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| List clients | `list_projects` | Read |
| Read a client's record | `get_project` | Read |
| Make a client | `create_project` | Write |
| Rename, brand and service terms, cities, competitor names, local places | `update_project` | Write |
| Who ranks for the client's keywords (competitor names) | `suggest_competitors` | Read |

**Not in the MCP yet.**
- **Save & re-tag**: the app re-tags the stored keywords when you save the rules; `update_project` changes the lists only.
- **Delete project** (move to trash) and **Restore** from the trash.
- **Delete permanently now**.

**Related pages.** Client (the full client form), GMB.

### Sync status (bottom of the sidebar)
**What it's for.** Says whether your changes are saved to the shared vault: Synced, Saving, Syncing, Backup failed (retrying), Signed
out, Save refused, Backup unavailable, or New version.

**On the page.**
- **Hover** (2026-10-27) for the detail, one line on top: "Everything saved · 2 min ago", "3 tables waiting · 1,204 rows", "Saving now ·
  1,204 rows", "Offline · 3 tables waiting" or "Save refused: the save was too large for the server". Under it: **Each data type**
  (per table: rows and size already on the server, rows waiting, rows uploading now, and when a change of it was last saved), the
  **Backlinks store** (imports on the server and rows, and which imports are only in this browser, from `/api/backlinks/state`), the
  size of a save, the last good save and the last refusal with what to do. The per-table numbers are read only while the card is
  open and once after each finished save (the change log's pending count, the server's `/__vault/meta?tables=1`, the backlinks
  state): nothing polls.
- **Reload** when a new version is deployed (the tab stops saving until you reload).
- **Review** when a save would remove many rows: OK saves it, Cancel keeps it on hold.

**For Claude (MCP).** Not needed: every MCP write goes straight to the vault.

**Not in the MCP yet.**
- **Review** (approving a save that removes many rows).

### Command bar (Cmd-K or Ctrl-K, or the search box in the top bar)
**What it's for.** Jump to any screen, keyword or page.

**On the page.** One search box with four groups: **Go to** (every screen, and **Search Console keywords → By city**, the old Local → Demand), **Keywords** (Search Console's), **Tracked keywords** (tracked ones Search Console has no row for yet) and **Pages**. A keyword opens the Keyword page; a page opens its drawer.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| Find keywords by text | `search_keywords` | Read |
| Top pages for a range | `top_pages` | Read |

**Not in the MCP yet.** None found.

### API connections and Integration tokens (cards on Imports)
**What it's for.** The DataForSEO, Ahrefs, Semrush and Mangools keys the server uses, and the tokens LinkMap uses to reach RankLens.

**On the page.**
- Per provider: **Test connection** (a free call: balance, plan, units left, or Mangools' backlink rows left this month), **Add key** or **Replace key**, **Save and test**,
  **Remove**. Keys stay on the server; only the last four characters show.
- Integration tokens: a name and what it may do (read, jobs, results), **Make a token** (copy it once), **Revoke**.
- Sign-ins: every sign-in and wrong password (result, time, browser, where from), **Sign out every device**.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| Which provider keys are set (true/false only) | `spend_status` | Read |

**Not in the MCP yet.**
- Adding, replacing, testing or removing an API key (on purpose: only Kalraj types keys).
- Making or revoking an integration token.

### Backups (card on Imports)
**What it's for.** The off-server copy of all RankLens data in R2.

**On the page.** Last backup, what is in it, what is kept and for how long, last restore test, size on the server, the space cap with
**Change the cap** (asks first above 10 GB, since R2 can then cost money), **Back up now**, **Run the restore test now**, **Check
sizes now**.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| The backup record, sets kept, restore test, alerts | `backup_status` | Read |
| Whether the off-site copy is set up and running | `offsite_backup_status` | Read |
| Sizes of every store | `storage_usage` | Read |

**Not in the MCP yet.**
- **Back up now**, **Run the restore test now**, **Check sizes now**.
- **Change the cap**.

### Search Console data in this browser (card on Imports)
**What it's for.** How much Search Console data each client holds in this browser, and a way to keep it only for the clients you
pick.

**On the page.** **Review** (counts per client), ticks per client, **Delete for unchecked clients**, then type DELETE and **Delete**.
Only this browser's copy is removed; it can be downloaded again from Google.

**For Claude (MCP).**
| Task | Tool(s) | Read/Write |
|---|---|---|
| Sizes of the server's stores (not the browser's) | `storage_usage` | Read |

**Not in the MCP yet.**
- Reviewing or deleting the Search Console data held in a browser.

---

# What Claude can't do yet

Everything the app can do that the RankLens MCP can't, page by page, as of 2026-10-14. Some are **app-only on purpose** and stay that way:
- connecting Google Search Console;
- typing API keys and integration tokens;
- approving a report;
- confirming the shop's pin;
- the owner's date of birth and gender;
- permanent deletes;
- anything disavow.

The rest are candidates for new MCP tools. Ask SEO Claude to rank them by how often a Claude session needs them.

### The app shell
- Delete project (move to trash), Restore from trash, and Delete permanently: `update_project` says trash, restore and delete are app only.
- Export for MCP (JSON): no tool downloads the client file (the MCP reads the hosted vault directly, so it is not needed for Claude).
- The two suggestion helpers: Enrichment rules' "Suggest from SERP checks" and Local grid places' "Suggest places from address & site
  pages". Claude can read the inputs and write the lists with `update_project`, but there is no tool that makes the same suggestions.
- The backup line's **Review** (save a refused shrink anyway) and **Reload**: they act on one browser's copy, which the MCP can't see.

### Portfolio (`portfolio`)
- Removing Search Console history that no client uses ("Remove for good").
- "Check my Google account" for every unconnected client in one go: the MCP does it one client at a time with the `connect_gsc_property`
  preview.

### Today's Focus (`today`)
- Nothing removes a note: by rule notes are never deleted, in the app or the MCP.

### Reports (`reports`)
- **Approve**: not in the MCP on purpose. Every report tool says approving is the owner's click.
- The private link: **Make a private link**, **New link**, **Turn the link off** (on current and earlier reports).
- **Write the starting point now** as one step: the MCP can only set the start date (`update_project` startedAt) and wait for the server
  to write it.

### SERP Tracker (`ranktracker`)
- **Pull history / Pull more / Stop** on Compare around a date: these fill this browser's own copy. Claude reads the server's
  Search Console store instead (`gsc_history`, `rank_movers`; `gsc_sync_now` refreshes a connected client), so the numbers are
  there, but the browser copy can't be filled from the MCP.
- **Export** (CSV file) of the tracked table and the comparison table. The MCP returns the same rows as data, not a file.
- The Tracking setup's one-call total before → after: each switch's own cost is there (`rank_schedule`, each `set_*` dry run).

### SERP Explorer (`serp`)
- **DataForSEO balance** and its **Refresh**: no tool reads the account balance (`spend_status` gives today's spend against the
  daily ceiling, not the balance).
- **Decline** a LinkMap check request: `linkmap_workspace` only reads the requests.
- **Stop** a running check, and **Forget it** / **Dismiss** for a check collected from an earlier run.
- **DataForSEO settings** dialog (companion, keys, standard or live mode). Keys stay the owner's, by rule.
- **Export** (CSV file) of the "Show every check" table. The MCP returns the rows as data.

### Competitors (`competitors`)
- **Ask Jev again** on Gap by keyword: `request_linkmap_score` takes `score_placement`, `score_page`, `compare_options` and
  `site_plan`, not this profile-decision job.
- **Watch** on All shops nearby (add one website to the client's competitor list on its own). `choose_competitor` and
  `set_keyword_competitors` add it only as part of choosing it for keywords.

### Search Console keywords (`keywords`)
- Tags on a keyword (add or remove).
- The free-text note on a keyword.

### Pages (`pages`)
- Tags on a page (add or remove).
- The free-text note on a page.

### Cannibalisation (`cannibal`)
- None found.

### Issues (`issues`)
- "What the crawl found": the list of affected pages and the fix that LinkMap stored for a crawl issue.

### Schema (`schema`)
- **Clear** (remove the whole page list).
- **Resolve** service areas on Wikidata.
- Picking a place match, or undoing a pick.
- **Build schema**, **Download**, **Copy** (generating the markup).
- **This site runs Rank Math** switch.
- **Check live schema** (the live audit).

### Backlinks (`backlinks`)
- Importing the client's own backlink exports, **Paste links**, and **Add links** on a domain (the MCP imports competitors'
  files only).
- **Delete…** an import, **Rebuild**, **Load sample backlinks**.
- **Report** (CSV and printable summary).
- **Verify indexation**, **Collect paid results**, and **Verify this link** (paid index checks of the client's own links).
- **Check DR (free)** that saves the numbers (the MCP's `check_domain_dr` reads only), **Check traffic (paid)**, and the
  per-domain **Live Ahrefs data** checks.
- Source Library upkeep: **Load starter library**, **Add source**, **Add many**, edit, archive, delete, and **Source** (add a
  domain to the library).
- **Remove** from the Action Queue (the MCP can only dismiss), **Mark for disavow** and **Export disavow.txt**.
- **Verify settings** (companion, providers, keys, Ahrefs usage).

### Link Plan (`linkplan`)
- The **Send to LinkMap** switch (the user's own switch, in the app).
- **Use LinkMap's edit** / **Not now** on LinkMap's edited article (the MCP can read revisions only).

### Monthly PR (`pr`)
- None found.

### Game Plan (`gameplan`)
- **Export CSV** of the keyword and page items (Claude can read them with `game_plan`, but cannot produce the file).
- **Export for VA** link-building CSV (Claude can read the rows with `citation_plan`).

### Work Plan (`workplan`)
- None found.

### Timeline (`timeline`)
- None found.

### Client (`client`)
- **Import records** (records file or intake file) and **Attach / Replace** for unmatched intake clients.
- **Wrong client?** (delete every intake answer filed against a client).
- **Fill from intake** as one reviewed batch (Claude can only carry answers one by one with `carry_intake_answer`, giving the
  value itself).
- **Write the starting point now** (the server writes it on its own within about 10 minutes).
- **Confirm this is the shop** and **Stop using this pin** (confirming is the owner's alone, by rule; `set_home_point` only
  suggests).
- Owner **Date of birth** and **Gender** (app only, by rule).
- **Remove service**.
- **Add N from the crawl** in one click (Claude can add services one at a time with `upsert_service`).
- **New** brand into the brand catalogue (with its official site and category).
- **Remove** a profile row (trash icon).

### Imports (`imports`)
- Search Console OAuth setup, **Connect**, **Reconnect**, **Switch account**, **Disconnect**, and **Companion settings** (the
  owner's, by rule).
- Import a Search Console export file as a snapshot (label, range, Consolidate URLs).
- Delete a snapshot.
- **Load sample data**.
- Search Console data in this browser: **Review** and **Delete for unchecked clients**.
- Upload the client's own backlink exports (incl. Search Console Links and the paste-a-list option).
- Fetch the client's own backlinks through an API (`pull_competitor_backlinks` is for competitors only).
- API keys: **Add / Replace / Remove / Test connection** (keys are entered only in the app, by rule).
- Integration tokens: **Make a token** and **Revoke**.
- The **time zone** (set in the app only; Claude reads it).
- Backups: **Back up now**, **Run the restore test now**, **Check sizes now**, **Change the cap**.

### Link Marketplace (`marketplace`)
- Importing an Ahrefs referring-domains CSV (the classified plan and the pricing run).
- Importing sellers' price sheets in bulk (`upsert_vendor` does one vendor per call).
- Importing "Ahrefs data for your vendors": DR, traffic and the backlink-scan date. `upsert_vendor` cannot write DR or traffic.
- Any LinkDetective lookup: **Look up domains**, **Refresh from LinkDetective**, Force re-check, and Stop, Resume, Discard or Retry
  of a run.
- The live Ahrefs **Check** / **Re-check** on a vendor that saves DR or traffic. `check_domain_dr` reads DR only and saves nothing;
  there is no traffic check.
- The Verify settings dialog (companion, index-check provider, Ahrefs key, LinkDetective token).

### Costs (`costs`)
- **Which clients share the shared costs** (the ticks that leave a client out of the split).
- **History of this line**: the list of changes to one ledger line. `list_costs` shows corrected months and voided lines, not the
  change history.

### Work · all clients (`workacross`)
- The free-text **Search the work** box (`work_across_clients` has no text filter).

### Pages and controls outside the sidebar › Client switcher menu (top of the sidebar)
- **Save & re-tag**: the app re-tags the stored keywords when you save the rules; `update_project` changes the lists only.
- **Delete project** (move to trash) and **Restore** from the trash.
- **Delete permanently now**.

### Pages and controls outside the sidebar › Sync status (bottom of the sidebar)
- **Review** (approving a save that removes many rows).

### Pages and controls outside the sidebar › API connections and Integration tokens (cards on Imports)
- Adding, replacing, testing or removing an API key (on purpose: only Kalraj types keys).
- Making or revoking an integration token.

### Pages and controls outside the sidebar › Backups (card on Imports)
- **Back up now**, **Run the restore test now**, **Check sizes now**.
- **Change the cap**.

### Pages and controls outside the sidebar › Search Console data in this browser (card on Imports)
- Reviewing or deleting the Search Console data held in a browser.

## MCP tools with no page
These tools work across the app rather than on one page:

| Tool | What it does |
|---|---|
| `add_google_update` | Records a Google ranking update announced after RankLens's built-in list (source: Google's own pages only). It feeds the timelines and "Did it work?". |
| `backfill_project_domains` | Writes the website domain onto every client missing one (from its client field, Search Console property or business website). |
| `upload_file` | Stores a file from this computer (image or PDF, up to 10 MB) in RankLens's file storage, for a record to point at. `file_link` opens it. |
| `fleet_keywords` | What people search for across every client with Search Console, added up by keyword, by pattern ({city}) and by service. |

The full list of 247 tools, with every input, is in `docs/MCP-TOOLS.md` (generated from the server: `node mcp/list-tools.mjs > docs/MCP-TOOLS.md`).

## How to ask SEO Claude
Useful questions to start a Claude session with this blueprint:

- **What's missing:** "Read docs/RANKLENS-BLUEPRINT.md. Which 'Not in the MCP yet' items would you use weekly? Rank them, and say what each would let you do for a client."
- **Learning a page:** "Using the blueprint, walk me through the SERP Tracker page for So Fresh So Clean: what to look at first, and what to do next."
- **Doing the work:** "For So Fresh So Clean, use the MCP tools listed under Market to read the overview, then draft this week's moves into the Work Plan (dry run first)."
- **Keeping it true:** "Check the blueprint's section for <page> against the code and docs/MCP-TOOLS.md, and list anything out of date."

## Tracking is the owner's switch (2026-10-16)
- Client → Services → target keywords: **Money** only labels a keyword; **Track** (✓ Tracked when on) is the only thing that starts
  tracking. Claude files keywords with `add_tracked_keyword` and `track: false`; a service's main keyword may be any listed keyword.
- SERP Tracker → Tracking setup → SERP rankings: **N of M tracked keywords checked on this schedule**, **Tick all** / **None** /
  **Pick keywords**; an unticked keyword is paused (its own cadence Off, history kept). Saved with the form, cost before → after.
- SERP Tracker table: a mark on each keyword not found ("not in Google's top 20", "not in Maps' top 100", **not ranking** = neither
  Google's nor Maps' top 100), a bar with **Show** filters per kind, and **Re-check Google deeper (N) · top 50/100**, which opens SERP
  Explorer → Check now with exactly those keywords ticked at that depth (price first). Maps checks always read the top 100.

### Monthly report layout v2 (approved 2026-11-04)

This replaces the older monthly skin, grouping, short strip defaults and glossary placement described above. Other report kinds retain their existing renderers. `src/lib/report/layoutV2.ts`, `layoutV2Css.ts` and `layoutV2Fonts.ts` draw the same self-contained page in Reports, private links, HTML exports and PDF downloads. The source of truth is SEO-Main `_Review/report-sample/407-october-REPORT-LAYOUT-v2-for-CEO.html`. Preview notices, example badges and fake publication rows are not copied.

Default order (Kalraj, 2026-11-12; `V2_ORDER` in `layoutV2.ts`): cover and two-column contents; inherited CEO note; black **Part 1** bar; 1 `overview` (At a glance: four tiles), 2 `onpageWork` (Progress We Made For You), 3 `next` (Our next priorities: three numbered priorities with date pills, goals nested), 4 `analytics` (Visits and leads from Google), 5 `search` (What Google sent you), 6 `honest` (What went down, and what we are doing: amber cards with Why / What we do), 7 `wins` (What got better / Where you are winning: up to three green cards), 8 `baselineSetup` (Your core services); grey **Part 2** bar, printed once; 9 `marketShare` (Results by service and city), 10 `rankings` (Where you show up on Google: phone and map badges in one table), 11 `mapGrid` (The map), 12 `pr` (Your press release and new links, with a nested `links` copy scope), 13 `gbp` (Your Google listing), then the AI sections (`ai`, `aiKeywords`); final visible-term glossary; closing panel.

**Numbers and parts come from position.** A section's printed number is its final position among the shown sections (1, 2, 3 ...), never a stored value, so a client's or draft's own `order` and any hidden section number correctly with no gap or repeat (`numberSections`, applied in `renderV2` after `layOut`). Part 1 / Part 2 also comes from position: the first N shown numbered sections are Part 1, where N is how many of the eight default Part 1 sections are shown, and the "Part 2 · The details" band prints once, before the next one. Saved orders, hidden and pinned sections, notes, blocks and draft edits keep working.

**"Progress We Made For You" (`onpageWork`)** lists every done work item whose *report month* is the report's month and whose show-in-report switch is not off: cloud links, citations, press releases, page and schema work, Google listing work. The report month is the item's `reportMonth`, else its finish month (`doneOn`'s month, or `doneMonth`); items without the new fields behave as before (`src/lib/work/months.ts`). Rules: cloud links read "Added cloud links that tell Google who you are and what you do." (no count; the number stays on the record), and the press section does not repeat any work line; tracking setup is ONE line in the client's starting month only ("Saved your starting point and started checking where you show up on Google and the map.") and in later months internal tracking housekeeping (roster additions, settings updates, stored monitoring) never reaches the client; dates are month-only and written in full ("October 2026"), a range when the work started in an earlier month ("October to November 2026"). Every line and its date has a stable editable id (`work.<work item id>` and its `span.work-date`); a typed date is shown as typed (an abbreviation is written in full); a draft can add its own lines (`edit_report_draft.extraWork`); a sentence that would print twice (for example an old manual line typed over a tracking row) is shown once (`dedupeWorkList`). "Our next priorities" reads the Work Plan for the next month and also respects the show-in-report switch.

**AI in the client report (Kalraj, 2026-11-13, Fix 11).** Only Foundation, Clarity and Growth clients see AI data. The package setting **AI in report** (Client → Package, and in the package catalog; `aiInReport` on a package or on a client's overrides; `save_package` / `set_client_package`) is on or off, and a blank one follows the package name (Foundation, Clarity, Growth on; Level 1, 2, 3, 4 and any other name off). **Package not set** is off. The answer is `aiInReport` on `get_client_package` (with `aiInReportBasis`: set on the package, from the package name, or package not set). It holds in every month, **including months before the package start date** (October 2026): it is the one package rule that does not wait. When it is off, the report is built without AI (`reportFor` turns the AI sources off for that build only; the saved report settings do not change) and the search visibility score is worked out without the AI places (`withoutPlaces` in `src/lib/market/share.ts`: each market and the overall, this month and last, from Google, map and grid only), and the page takes out every trace of AI (`src/lib/report/aiOff.ts`, then a last guard `stripAiHtml` in `content.ts`): the two AI sections, the "named you" tile, the headline line, AI win cards and honest cards, the "AI answers" column of Results by service and city, AI work lines and AI priorities, the AI glossary words, the AI goal rows and the "AI" in the search visibility line ("Blends your Google and map results"). The opening note may still say people use ChatGPT. Hand edits keep their other sentences; only the AI sentences go. A draft built before this rule shows no score until it is rebuilt. `scripts/ai-in-report-check.mjs --month=yyyy-mm` (read-only) lists each client, its package, AI on or off and the AI words still on the stored page.

**More "Progress We Made For You" lines (Fix 10).** A line is made only from a work item that is **done** (never planned) and has no client line of its own: blog → "Published a new blog post: [title].", location page → "Launched a new location page for [city].", service page, copy, headings or title and description → "Optimized your [service] page: headings, content and internal links.", schema → business details line, internal links, redirect, canonical or indexing → "Fixed broken pages and redirects ...", FAQ → "Prepared answer-style content (FAQs) ..." (AI clients; others read "Added questions and answers to your service pages."), listing categories or services, photos, posts (two or more in the month: "Published weekly updates ..."; one: "Published an update ..."), and the new work kinds `ai-sources`, `ai-compare` (AI clients only) and `map-report` ("Delivered your visual local area map report."). The title, city and service come from the item; when it names none the line leaves it out. Website lines are only for packages with website work: a **Google Maps only** package (from its start date) also takes website lines out of this list, not just priorities and the plan (`src/lib/report/progressLines.ts`, `src/lib/packages/report.ts`).

**Press releases are one work item each.** When a release's copies are seen live, the evidence reconciler completes the client's Work Plan `pr` item for that campaign (planned for the campaign month) instead of making a second one, and creates one only when there is none. The item is linked to the release (`prReleaseId`), starts in the campaign month (`startedMonth`; the owner-attested `campaignMonth`, else the release month), finishes on the first live day, and its `reportMonth` is the campaign month, so an October campaign that goes live in November shows in the October report as "October to November 2026"; the following month it appears only in the press results section, not again as new work. Default client line: "Wrote and sent your press release about <service in city>. It went live on <top outlets> and local TV news sites." (`src/lib/pr/pressLine.ts`; no placement count). Section IDs stay stable for the existing tools. Existing order, hide/show, notes, blocks, KPI blocks, source settings, selection and per-item content overrides still apply. Explicitly edited headlines appear beneath the overview tiles, with the `short` copy scope. Goals remain under priorities. Brand and optional prepared-by credit appear only in the footer. Brand metadata preserves approved-page freezing.

**One template, package-aware, never an empty part (Kalraj, 2026-11-13, Fix 15).** There is one report template with rules; nothing is printed empty. A section, part, card, table column, table row or line with no real data this month is **left out**: no "Not available yet", no "Not checked" rows across a table, no empty column, no heading with nothing under it, no section that only says "no data". (The one exception is a "Where you show up" platform card, which may say "Not measured this month".) What is left out re-flows everything: the section numbers run 1, 2, 3 over the sections that print, the contents list on the cover names exactly those sections (`TOC_NAMES` in `layoutV2.ts`), "Words used" lists only words that are still on the page (and is not printed at all when none is), and a row of cards or tiles fills its width (`data-count` / `data-n`; the phone wraps two across). The helpers are in `src/lib/report/neverEmpty.ts` (`cleanTable`, `cleanTiles`, `pruneBody`, and `dropEmptyColumns`, the last pass over the finished page: later steps such as the work-volume guard blank some cells on purpose, so a column that ends empty in every row goes, which is why "Posts" and "Photos added" in Your Google listing never print). Package rules: AI parts only for Clarity, Growth and Foundation (the Fix 11 "AI in report" setting; the AI card in "Where you show up" follows it); website work lines, blog, location page and website priorities are not for Level 1 "Google Maps only" from the package start date; the report type (Short/Full) and Chosen sections work as before. **For the owner only:** the Reports screen has a card "Left out of this report" (`report.leftOut`, from `reportLeftOut()` in `layoutV2.ts`; also on `client_report`) that lists each section or part left out and why ("AI: package Level 2", "Map: no valid scan", "Visits and leads from Google: the whole section: No Google Analytics property is connected for this client."). It is never in the client's page.

**Your Google listing (Fix 13).** The agency never replies to Google reviews; only the shop owner does. The listing table's column is "Reviews you replied to" (the owner's own numbers). No work line, priority, win, headline or note may say or suggest that we replied or will reply (`sayWeReplied` in `neverEmpty.ts`, applied in `packageReport` and when the month's work list is built). "Ideas from the top shops" lines are complete ("Photos: 2 of 3 shops."); a line with no count is left out, and so is the whole block when none is left. "Website visits from your profile link" prints only when visits were measured; without them the part is left out (it never says "tagged profile sessions" or "does not prove").

`cards.ts` derives wins and honest cards from the same measured figures shown in the details. Daily-average traffic changes use the stored change, rather than comparing unequal month totals. Every displayed decline gets an amber explanation/action, including leads, engagement, visibility and AI losses; causes are stated as unknown when not recorded. Hidden sections do not feed these cards. `phoneView.ts` prevents desktop ranks in older stored reports being relabelled as phone ranks. It derives phone counts from stored phone rows or shows a missing-phone-data state. Structured check-origin locations remain internal evidence and are never printed. `queryArea.ts` filters the displayed Search Console query table using saved client areas and recognized place names; source notes explain that full account totals still cover all searches.

New `edit_report_draft` fields (one draft only, retained in edit history):

- `wins: [{number, title, sentence}]` (maximum three).
- `drops: [{title, why, whatWeDo}]` (maximum 100).
- `priorities: [{text, date}]` (exactly three).

Each field can be `null` to restore the latest automatic cards. Every supplied string passes the existing plain-words/no-agency/no-long-dash/no-promises guard; card sentences stay under 15 words. Numbers in win/drop text must already exist in the report evidence. Priority dates are author-supplied, never generated. Monthly measured card overrides deliberately do not become reusable client defaults; reusable wording remains editable through `set_report_preferences.content`. `report_layout.cards` lists automatic, effective and draft values. Its `editable` catalog lists every generic copy ID, including card internals, labels, table cells/columns, captions, legends and sources. Generic edits and `{auto:true}` retain their existing meaning. `numberStrip` now also accepts `visibility`; its default order is clicks, leads, visibility, AI. Explicitly selected review figures remain suppressed.

Fonts: embedded Orbitron (titles, red labels, Part bars), Exo 2 700/800 (big numbers), Inter 400/600/700 (body). Free font licenses are in `docs/REPORT-FONTS-LICENSES.txt`. Colors follow the approved red/green/amber/blue palette; purple is reserved for AI bars. Mobile rules are `@media screen and (max-width:760px)`: two-column tiles/cards and wrapped tables, without horizontal scrolling. Map cards stay two per row; matched before/after scans sit within one card. Pairing requires equal size, spacing, source and depth. An odd card count adds a map-reading box.

Print: Letter, zero page margins, exact colors, repeated table headers. Trend arrows and checklist ticks are CSS shapes, so server exports never depend on missing symbol fonts. Part bars, rankings, maps and glossary start new pages. Cards, rows, checklist profile box, glossary items, source/legend groups and closing panel stay together. Dense ranking tables use slightly tighter print rows to retain all tracked searches on one page. No mobile styles run in print.

`GET /api/reports/pdf?client=<id>&month=yyyy-mm` is authenticated and read-only. PDF dependencies load only for a PDF request, so an unavailable browser cannot prevent the Reports service starting. Export failures return a plain message and authenticated diagnostic details. If the optional Reports service fails to start, its authenticated 503 response includes the startup diagnostic; public health remains limited to readiness flags. It prints the same presented HTML through headless Chrome (`server/reportPdf.mjs`), waits for embedded fonts, blocks remote requests and page scripts, returns an attachment and always closes the temporary browser. Concurrent exports receive 429 rather than starting extra browsers. The supported CommonJS Puppeteer entry avoids accessing Passenger’s unavailable input socket; a native regression test reproduces that host constraint. Linux uses bundled free Chromium copied with its graphics libraries to a private versioned cache under the existing state directory, because shared-host temporary folders cannot execute binaries; macOS uses installed Chrome; an operator may set `RANKLENS_CHROME_PATH`. The monthly **Download PDF** action now downloads a PDF directly, including from full screen. Other report kinds retain their existing print action. Downloads never approve or send.

`client_reports` adds optional `formats:["html","pdf"]` with `outDir`. The old call still exports HTML by default; rows add `pdf` when requested. `build_client_report` remains a free draft rebuild from stored inputs, preserves owner edits and refuses approved reports. Neither MCP exports nor card edits can approve or send. A9 release scoring remains **outside RankLens, not done**, in its separate app.

Validation: `test/report_layout_v2_check.ts` covers default order, empty states, print CSS, source filtering, grid compatibility, sent/live publication filters, unique copy IDs and structured/generic card edit/revert. `test/report_layout_v2_server_check.mjs` covers persisted draft isolation, dry runs, rebuilds, numeric validation, reverts, PDF request guards and approved locks. `scripts/preview-report-layout-v2.mjs` uses GET-only remote inputs, an isolated report store, and the real `client_reports` handler to export review HTML/PDFs without changing live client data.

Linux disables GPU/WebGL/Vulkan initialization: reports use text and SVG and need no graphics device. Both platforms use Puppeteer's supported control interface over a private process pipe, without opening a loopback debugging port. Bundled font configuration and disabled shared-memory/crash services avoid host-specific startup failures. Browser commands have a 30-second protocol limit, PDF printing a 45-second limit, and closing a 10-second limit with forced cleanup. `GET /api/reports/pdf/status` is an authenticated owner diagnostic with phase, elapsed time, busy state and the last error. Browser dependency failures return HTTP 424 so the hosting proxy does not automatically restart the failed job; concurrent exports remain 429. The optional direct command-line mode is tested with full local Chrome and used for local review copies. The bundled server shell requires the control interface, as described in [its package documentation](https://github.com/Sparticuz/chromium). Both print paths and a deliberately stalled child are covered by `test/report_pdf_engine_check.mjs`.
