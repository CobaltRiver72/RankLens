# Backlinks page: the reorganisation plan (2026-10-22)

Written by the PM session ("RankLens General Builder") from a full inventory of the page (11 tabs, ~11,400 lines in
`src/views/Backlinks.tsx` and `src/views/backlinks/*`) after Kalraj asked: "We have competitor backlinks from DataForSEO, Ahrefs and
Mangools: where do I see them? We have a spam system: I should be able to see it. The page is messy: plan it deeply."

## 1. What is wrong today

1. **No competitor link browser.** Every competitor link is stored (`bl_link`: source page, target page, anchor, follow, DR, first and
   last seen, lost, spam score, placement; `bl_import`: tool, date). The page only shows totals (Compare) and the link gap. Compare even
   downloads every competitor link and throws them away after drawing an anchor bar.
2. **Competitor spam is invisible** except as chips inside the link gap. ceramiccoatingandppf.com: 3,762 linking sites hidden, 244 shown,
   with no way to see which or why.
3. **Totals likely double-count.** A link found by Ahrefs and DataForSEO counts twice in "You vs your competitors"
   (`server/marketStore.mjs` ~1449). Links are never merged across tools for competitors.
4. **Two spam rules.** Competitors: API flag, template networks, SEO-sales anchors, throwaway and checker names, your marks. Your own
   links: API flag and your marks only (and the column says "Ahrefs spam flag" though DataForSEO sets it too). Wording flips between
   "Hide spam" (Compare) and "Include spam" (Anchors, Links to a page); All links has no way to show spam at all.
5. **Your links and competitors' links are mixed in one tab bar** with work tools (Action queue, Sources) and fix-it tools (Redirects,
   Broken links): 11 flat tabs, no grouping.
6. **Compare stacks four unrelated things:** the totals table, YOUR injected spam ("made-up pages"), the pull and schedule form, the gap.
7. **Same thing in many places:** the pull form (Compare, Imports, What it takes, MCP); API keys (Verification settings AND Imports → API
   connections); paid DR/traffic and paid index checks as long stateful bars on top of two different tabs; import history only at the
   bottom of Overview (client's imports only; competitor imports have no history anywhere).
8. **Small:**
   - the Tools column lost its G·A·S·M·D icons (Oct 8 cleanup);
   - the header says "Search Console, Ahrefs and Semrush" (Mangools and DataForSEO missing);
   - "Keys and tokens" points nowhere;
   - the report's CSV and summary mix spam in and out;
   - the competitor list for "Pull now" (`project.competitorDomains`) differs from the monthly re-pull's (competitors on active keywords);
   - clicking a competitor row does nothing;
   - nothing links Competitors ↔ Backlinks;
   - Broken links lives in a third store; disavow is two tabs away from Spam.

## 2. The new shape

One page, three groups. The group is a segmented switch under the title. The tabs inside it are short. Every tab keeps its own address
(`?screen=backlinks&tab=…`), and old addresses redirect.

### A. Your links
| Tab | What it is | From today |
|---|---|---|
| **Overview** | Headline counts by tool, tool overlap, changes since the last import, link status. | Overview, minus the Imports card (moves to Imports, below). |
| **Links** | ONE table with a "Show" switch: **Sites / Pages / Links**. Sites = today's Domains; Links = today's All links (with Every link / One per page). The same filters, views, columns and detail sheet pattern in each. | Merges All links + Domains. |
| **Anchors** | As today. | Unchanged, with the shared Show spam toggle. |
| **Pages** | One page's links (renamed from "Links to a page"). Most-linked pages when none is picked. | Links to a page. |
| **Fix** | Dead ends and redirects in one place: **Broken links** (paid find, reclaim) and **Redirects** (trace, at risk) as two sections. | Merges Redirects + Broken links. |
| **Spam** | Your spam sites, why each is spam, Not spam, **plus** "Spam pointed at made-up pages" (moved from Compare) and **Export disavow.txt** (moved from Action queue). | Spam tab + Compare's injected list + disavow export. |

### B. Competitors (new group)
| Tab | What it is |
|---|---|
| **Overview** | You vs each competitor: linking sites, links, followed, pages with links, strength, anchor mix, **counted once across tools**; which tools have data for each competitor and when (G·A·S·M·D icons with dates). Click a competitor → its Links tab, filtered. Buttons: **Get links** (opens the pull dialog: competitor, source with price, rows, one per site, price first) and **Keep fresh** (the monthly re-pull settings, also in a dialog). |
| **Links** (new) | **Browse one competitor's backlinks, or all of them.** Show: Sites / Links. Columns: linking site and page, anchor, **their page** it points to, **your matching page**, DR, followed, first and last seen, lost, **Found by** (G·A·S·M·D), spam reason. Filters: competitor, tool, followed, DR range, target page, new in 90 days, lost, links to you too / not to you. Row actions: **Mark as spam / Not spam**, **Plan a link**. Export. |
| **Link gap** | Today's gap (sites linking to N competitors, not to you), moved to its own tab. It is the Links tab pre-filtered to "not to you", so it has the same columns and actions. |
| **Spam** (new) | Competitors' spam linking sites, with the reason for each (the API flag, a template network, SEO-sales anchors, a throwaway or checker name, your mark), how many competitors each hits, and **Not spam**. Count per competitor. |
| **Imports** (new) | Every competitor pull and upload: competitor, tool, rows, date, file or API. Read-only, like the client's. |

### C. Work
| Tab | What it is |
|---|---|
| **Action queue** | Force index, reclaim, disavow review (the disavow export also on Spam). |
| **Citations** | Today's Sources tab, renamed so it isn't confused with "sources" meaning tools. |
| **Imports** | Your link imports (moved from the bottom of Overview) and **Import backlinks** for you or a competitor (the one dialog: files or API). |

### Header (whole page)
**Import backlinks** · **Report** · **Settings**. Settings holds Verification (helper app, index-check speed) and **points to
Imports → API connections for keys** instead of a second key form. The DR, traffic and index-check actions become one **Enrich** menu on
the Links tab (Check domain rating · free, Traffic · price, Verify indexing · price), each with price first. No more two long stateful
bars.

## 3. Rules across the whole page
1. **Spam is always visible on request.**
   - One control on every list: **Show spam (N)**, off by default. Spam rows show a "Spam" chip with the reason.
   - Same words everywhere: no more Hide/Include mix.
   - Your links and competitors' links use the **same rule engine**. For YOUR links the extra competitor rules (template network,
     SEO-sales anchor, throwaway or checker name) start as **"Looks like spam"**: they are suggested, not hidden, until you confirm
     (decision 2).
2. **Tools show as G·A·S·M·D icons** (Search Console, Ahrefs, Semrush, Mangools, DataForSEO) in every Tools / Found by column and
   sheet: filled when found, faint when not, the date on hover, using the design-system colour tokens.
3. **Counted once.** A link found by several tools is one link, with all its tools. That applies to competitor totals, gap counts and
   anchors.
4. **One competitor list.** "Your competitors" = `project.competitorDomains` ∪ the competitors chosen on keywords. It is the same list for
   Get links, Keep fresh, Overview and the gap.
5. **Everything links:**
   - Competitors page → "See their backlinks";
   - a keyword's Backlink gap / What it takes → "Open in Backlinks";
   - a gap row → the competitor's Links tab;
   - a link → your matching page's Pages tab.
6. **Plain words, no stacked paragraphs.** Help text in an (i) hover; one-line section intros.
7. **Nothing is deleted** (no delete features); imports are listed read-only. Phone cards for every table. No sideways scroll at
   1280/800/390. `docs/DESIGN-SYSTEM.md` and `test/ui_consistency_check.mjs` with no new allowlist entry.

## 4. Server and data work
1. **`GET /api/market/backlinks/links` grows** (additive):
   - links **merged across imports** (key: source page + target page), each with `tools[] {tool, asOf}`, `spam` score, `rank`, `traffic`,
     `lastSeen`, `linkType`;
   - server-side paging, sort and filters (competitor, tool, follow, DR, target, lost, new);
   - `view=sites` to group by linking site.
   - The app type `CompetitorLink` adds the dropped fields.
2. **Competitor totals counted once** (`competitorSummaries`): the same merge.
3. **`GET /api/market/backlinks/imports?client=`**: the competitor import list.
4. **The spam engine as one module** (`src/lib/spam/*`) used by both sides. Client-side "suggested" results are stored apart from
   confirmed marks.
5. **MCP (additive):**
   - `competitor_backlinks` gains `links` mode (merged, tools, spam reason) and `includeSpam`;
   - a `competitor_spam` read.
   - The 14 LinkMap-frozen tools are untouched; `/api/v1/…/competitors/links` keeps its shape (fields added only).

## 5. Build order (sessions on Sonnet; the PM tests, merges and deploys each)
1. **Quick wins** (one small session, ~1 h):
   - the G·A·S·M·D icons back;
   - header and copy names all five tools;
   - "Keys and tokens" → "Imports → API connections";
   - the report CSV and summary leave spam out consistently, with a "with spam" export option;
   - "Ahrefs spam flag" → "Flagged by the API".
2. **Server** (one session): §4.1–4.3 + §4.5, with tests, including the double-count fix. The app is untouched except the
   `CompetitorLink` type.
3. **Competitors group** (one session, after 2): Overview, Links, Link gap, Spam, Imports tabs, plus the Get links / Keep fresh dialogs.
4. **Your links + Work regroup** (one session, can run beside 3; different files):
   - the group switch;
   - Links (Sites/Pages/Links);
   - Fix;
   - Spam (+ injected + disavow);
   - Citations rename;
   - Imports tab;
   - Settings;
   - the Enrich menu;
   - old-address redirects.
5. **The shared spam engine** (§4.4 + rule §3.1, after 3 and 4): the "Looks like spam" suggestions for your links.
6. **Close-out (PM):**
   - every tab at 1280/800/390;
   - the blueprint (`docs/RANKLENS-BLUEPRINT.md` Backlinks section);
   - `docs/MCP-TOOLS.md`;
   - Kalraj walks through it.

## 6. Decisions for Kalraj
1. **The three groups** (Your links / Competitors / Work) as above, or keep one flat tab bar with fewer tabs?
2. **Your own links and the stricter spam rules:** suggest only (you confirm, recommended), or hide automatically like competitors?
3. **Merge All links + Domains** into one Links tab with a Sites/Pages/Links switch (recommended), or keep them as two tabs?
4. **Competitor list:** one list (chosen competitors ∪ keyword competitors, recommended), or only the chosen nine?

**Decided by Kalraj, 2026-10-22:**
1. Three groups.
2. Your links: the stricter rules **suggest only**.
3. Merge All links + Domains into one Links tab.
4. **One combined competitor list.**
5. **Competitors → Links shows both ways (Kalraj, 2026-10-22).**
   - A **competitor picker at the top**: "All competitors" (one combined list, with a Competitor column showing whose link each is) or
     any ONE competitor (that competitor's own backlinks).
   - Clicking a competitor anywhere (Overview row, gap sheet, Competitors page) opens Links already set to that competitor.
   - The choice is in the address (`&competitor=`), so it can open in a new tab.
   - Competitors → Spam has the same picker.

## 7. Server side built (step 2, 2026-10-22; branch `claude/backlinks-server`)
- **Which imports count:** the CURRENT ones (newest complete import per competitor + tool + report; a refdomains import is retired by a newer
  links import of the same tool). Merge key per competitor: source page + target page (`canonicalUrlKey`); the Nth listing of one page→target pair
  in one tool matches the Nth in another (two anchors on a page stay two links). Referring-domains rows join as site-only links, unless the
  competitor already has page-level links from that domain. Code: `server/competitorLinks.mjs`; spam and "client has a link": `server/competitorSpam.mjs`.
- **`GET /api/market/backlinks/links`**: with only `competitor` it answers as before (one row per import, now with `tool`, `traffic`, `rank`,
  `spamScore`). With `merge=1` or any of `view, includeSpam, spamOnly, tool, followed, minDr, maxDr, target, newDays, lost, notToClient, sort, dir,
  cursor`, or with no/`all` competitor, it answers merged: `{mode, competitor, competitors[{competitor, listed, hasData, tools}], view, total,
  nextCursor, includeSpam, hiddenSpam, spamInList, spamLinksByCompetitor, spamSitesByCompetitor, spamSitesByReason, items, warnings?}`. Spam is
  hidden unless `includeSpam=1`; `spamOnly=1` lists only spam. App fetchers: `competitorLinkPage`, `competitorSitePage`, `competitorImports`
  (`src/lib/market/backlinks.ts`).
- **`competitorSummaries` / `competitorDomains`** count each link once (field names kept; summaries add `tools[]`).
- **`GET /api/market/backlinks/imports?client=[&competitor=]`**: every complete competitor import, newest first, `current` marks the ones the totals use.
- **One competitor list:** `competitorsOf(project, keywords)` in `src/lib/market/pullSchedule.ts` (project.competitorDomains ∪ active keywords'
  competitors): the monthly re-pull, its cost, the schedule list, the MCP schedule tools, the Compare pull list and the new routes read it.
- **MCP:** `competitor_backlinks` mode `links` / `sites` (+ filters, `cursor`), new read `competitor_spam`.

## 8. Your links + Work built (step 4, 2026-10-22; branch `claude/elegant-wozniak-b78e64`)
- **Address:** the page's place is one screen-tab string, `"<group>/<tab>?show=…"`, turned into `&group=yours|competitors|work&tab=…&show=…&competitor=…`
  by `src/lib/navHistory.ts` (code: `src/lib/backlinks/nav.ts`). Every old `tab=` redirects (`OLD_BACKLINK_TABS`): all → `yours/links?show=links`,
  domains → `yours/links?show=sites`, page → `yours/pages`, redirects + broken → `yours/fix`, sources → `work/citations`, queue → `work/queue`,
  compare → `competitors/overview`. Other screens open a tab with `setScreenTab(placeFor(group, tab, params))`.
- **Competitors slot:** `src/views/backlinks/competitors/CompetitorsGroup.tsx`, props `{projectId, tab, competitor, onPlace}`; the group draws its own tab bar, the shell only keeps the place. Today it renders Compare.
- **Links:** Show = Sites (old Domains) / Pages (old All links, one per page) / Links (every link); "One per domain" is Sites. Saved filter keys unchanged.
- **Show spam (N):** one setting (`filters.backlinksShowSpam`), off by default, on Links, Anchors, Pages and Compare; rule in `src/lib/backlinks/spamView.ts`.
- **Enrich menu** (`Enrich.tsx`) replaces the DR/traffic bar and the index-check bar. Spam tab = Spam sites + made-up pages (from Compare) + disavow export (from the Action queue).

## 9. Competitors group built (step 3, 2026-10-22; branch `claude/quizzical-wozniak-3614f2`)
- `src/views/backlinks/competitors/`: `CompetitorsGroup` (draws its five tabs; props `projectId, tab, competitor, onPlace`), `Overview`, `Links` (also the Link gap:
  `mode="gap"`), `Spam`, `Imports`, `GetLinksDialog` (price looked up when the choice changes, on the button that spends), `KeepFreshDialog`, `LinkSheets`,
  `useLinkList` (server paging), `shared`, `place` (`competitorsPlace(tab, competitor)` for links in from other screens), `OpenInBacklinks`.
- The place is the screen's tab string `competitors/<tab>?competitor=<domain>` (step 4's `src/lib/backlinks/nav.ts`).
- Compare.tsx is deleted (old tab=compare redirects to competitors/overview): totals → Overview, made-up-page spam → Your links → Spam (step 4), pull form → Get links / Keep fresh, gap → Link gap.
- Links in: Competitors page drawer → "See their backlinks"; keyword Backlink gap and What it takes → "Open in Backlinks"; the site drawer in Links / Link gap has a
  button per competitor.
- Tests: `test/competitor_links_ui_check.mjs` (real Chrome: every tab, counted once, picker in the address and after a reload, Show spam, Not spam, Get links price first,
  1280/800/390), `test/linkgap_ui_check.mjs` (Link gap, moved), `test/competitors_place_check.ts`.

## 10. The shared spam engine built (step 5, 2026-10-22; branch `claude/backlinks-spam-engine-e7f893`)
- **One engine, `src/lib/spam/`:** `signals.ts` (the text signals: template anchor, SEO-sales anchor, throwaway / site-checker name; moved from `src/lib/market/spam.ts`,
  which is gone), `engine.ts` (the reasons, ONE set of sentences `SPAM_REASON_LABEL` and short words `SPAM_REASON_SHORT`, `markReason`, `spamVerdict(domain, ctx, "own" | "competitor")`,
  `competitorSpamReasons`), `own.ts` (`ownSpamResult`: your marks and your suggestions). Pure; the server and the MCP import the `.ts` files directly.
- **Callers:** the app's `useCompetitorSpam`, `mcp/tools/competitorBacklinks.mjs`'s `spamReasons` (which `server/competitorSpam.mjs` calls for the links routes), `lib/backlinks/quarantine.ts`
  (`quarantineReason` = `markReason`; its hover words are the engine's) and `mcp/anchors.mjs` (`linksWithQuarantine`) all take the rule from there.
- **Your links:** the stricter rules (and only those: not the API flag or your marks, which hide as ever) give `suggestedSpam` = `network` | `seo-spam` (a competitor's `source` score never applies to
  your own links). The link stays in every list; the chip, the filter and the buttons are on Links (Sites / Pages / Links) and Spam (`SpamTab`: "N look like spam — review", also the count on the Spam tab).
  **Confirm spam** = `setDomainFlag(spam)`; **Not spam** = a `spamReview` row (global, keyed by domain, `status: "dismissed"`; taking it back writes `"open"`; Dexie v29, synced like the other
  tables, `PATCHABLE_TABLES` knows it). Suggestions are never stored: only your answer is, apart from `domainFlag`.
- **MCP (fields added only):** `list_backlinks` and `refdomain_summary` rows gain `looksLikeSpam`, `looksLikeSpamReason`, `looksLikeSpamWhy` (only when suggested); `backlink_overview` gains `looksLikeSpam`
  `{domains, links, byReason}`. Defaults that filter rows out are unchanged (a suggested link is still listed and counted), so the 14 LinkMap-frozen tools (contract §18) keep their shape.
  `competitor_spam` and `/api/v1` are untouched. The "ahrefs" reason's sentence is now "the API flagged its links to this client" on competitor lists too.
- **Tests:** `test/spam_engine_check.ts` (one verdict both sides, same words, suggestions not hidden, Confirm / Not spam stored apart and sticking), `test/spam_engine_server_check.mjs`
  (real server + MCP: suggestions, overview counts, confirm and dismiss over the vault, and the competitor totals / hidden count / reasons / link gap pinned on a fixture, with the same literals
  as before the engine moved).
