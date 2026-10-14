# RankLens UI audit

A code audit of every page in `src/views` and the shared parts they use, against `docs/DESIGN-SYSTEM.md` (2026-10-14, design-system session "DS"). Nothing was run in a browser: anything that can only be judged by eye is marked **[PM: check by eye]**. File and line numbers are from the commit this audit was written against; a page that another session has changed since will have drifted lines, so find the code by its text.

**How to use it:** each page has a table of findings (`file:line | rule | severity | what is wrong | one-line fix`). `rule` is a section of the guide, or `bug` for a plain front-end defect. A fix session works through its group's pages (`docs/PROMPT-UI-FIX-A.md`, `-B.md`, `-C.md`), fixes the **high** and **med** rows first, and runs `node test/ui_consistency_check.mjs --shrink` after each page.

## The 10 worst problems across the app

1. **No height rule, no phone cards, no loading or empty state on almost every table.** Tables fill the window or sit in `calc(100vh …)` / `max-h-[…]` boxes (Keywords, Pages, Page keywords, Issues, Cannibalisation, All links, Domains, Link Marketplace, Link Plan, Link spend, Portfolio), loading looks like an empty table, and nothing becomes cards below 1100 px (so wide tables scroll sideways in a phone). `TableFrame` + `PhoneCards`.
2. **About 38 hand-built `<table>`s and card lists standing in for tables**, with `py-1`/`py-2` rows: Backlinks Compare ×3 and Redirects ×2, Costs ×9, Client Profiles ×3, Who moved, Area shops, Business profiles, Action queue, the Sources checklist, the Work Plan grid, Market scoreboard, SERP Explorer History, Schema inventory. Convert to `DataTable` (editable grids and matrices follow §3).
3. **Paid actions with no cost on the button and no second click:** Backlinks "Verify this link" and "Check (N units)" (DetailSheet), Domains traffic check, Link Marketplace vendor "Check (10 units)", the import "Resume — spend up to N quota", Business profiles "Save options" (turns on a paid backfill), and `window.confirm` for a cost in BackupsCard and Campaigns. `ConfirmCost`.
4. **Boxes that scroll inside the page:** every Competitors tab, the AI Visibility question and keyword grids, the Reports client list and its iframe, the Work Plan list, Backlinks Compare (a `max-h-64` box inside an amber box inside a card), the GSC storage card, Link Marketplace.
5. **92 bare `<select>`s in about 49 files**, drawn many ways, including a select per row (Schema inventory, Work Plan chip-selects). `Select`.
6. **Loud, off-palette colour:** 559 palette-colour classes and 207 `dark:` variants in views; solid or uppercase badges repeated on every row (Issues, Activity, the competitor pill, "Needs data", Work Plan's rainbow areas). Meaning tokens + `Chip`.
7. **The same information repeated on every row:** five chip columns that give the same answers on every link (All links), category/applies-to/priority badges on every Sources row, a pill restating the list on every competitor card, "checked 12 Oct" under every check. Say it once above the table.
8. **Hand-built tabs, filter pills and headers:** the Local tab bar sits above the header outside the page width, Link Marketplace's seven status pills, Monthly PR's version tabs, tab bars not kept by `useScreenTab`. `Tabs`, `PresetChips`.
9. **Sideways page-scroll risks at 375 and 800 px:** SERP Explorer History's own widths, the Sources `w-[17rem]` status column, Monthly PR's 1,024 px table between 768 and 1100, Client Profiles' tables clipped by `overflow-hidden`, a 90-date-column matrix. 
10. **Money, dates and numbers formatted four ways:** raw ISO ranges ("2026-09-01 → 2026-09-28"), `toLocaleString` and `toFixed` in views, four money formatters. `fmtMoney`, `fmtDate`, `fmtRange`, `fmtAgo`, `fmtInt`.

## Done already in the design-system commit

- **SERP Tracker** (`RankTracker.tsx`, `rank/TrackedPanel.tsx`) is the worked example: `Tabs`, `StatCard`/`StatGrid`, `Note`, `Chip`, `TableFrame`, `PhoneCards`, `SearchInput`, `COL_W`/`ROW_H`, `MoveMark`, meaning tokens and the shared money and date helpers. Rows marked ✅ below are done; the rest of its rows are group C's.
- **Shared parts** fixed from the audit: `DataTable` (`density`, keyboard rows, h-9 toolbar, plurals), `Field` (label wired to its control), `Dialog` (scrolls its own body, edge margin), `Card` parts and `KpiCard`/`ActionCard` (p-4), `ViewContainer` (one `gap-6`, no sideways page scroll), `EmptyState` (`compact`), `ClaudeBadge`/`Badge` (tokens), `confirmLabel`, `PhoneCards`, `Tabs`; new `Textarea`, `CheckRow`, `MoveMark`, `Button size="xs"`, `fmtRange`, `MAP_H`. Rows marked ✅ in "Shared components" are these.
- The guide answered the audit's notes (matrix and editable-grid tables, estimate-first costs, non-money costs, sheets and dialogs, tabs in sheets, categorical colours): §3, §7.3, §8, §13.

## The three fix groups

Each page's files stay inside one group. A group is about the same size by issue count.

| Group | Pages | Issues |
|---|---|---|
| Group A — Link building | Backlinks, All links, Action queue, Sources, Import, Detail sheet, Report, Shared columns, Link Marketplace, Link Plan, Link spend, Monthly PR | 411 |
| Group B — Client, visibility and money | Imports, Costs, Client, Competitors, Local, Market, AI Visibility, Schema, Issues, Cannibalisation | 407 |
| Group C — Tracking, plans, home and shell | SERP Tracker, SERP Explorer, Search Console keywords, Pages, Page keywords, Game Plan, Work Plan, Work all clients, What worked, Activity, Campaigns, Timeline, Portfolio, Today's Focus, Reports, App shell | 502 |
| Design-system session (shared parts) | shared components | 31 (21 fixed) |

Group C's count includes the 115 SERP Tracker rows of which 24 are already done (✅).

## Per-page totals (from the audit agents)

| page | files read | high | med | low |
|---|---|---|---|---|
| Backlinks (shell, 10 tab files, 4 shared buttons) | 15 | 17 | 77 | 39 |
| All links | 3 | 3 | 16 | 8 |
| Action queue | 1 | 5 | 9 | 3 |
| Sources | 3 | 5 | 15 | 5 |
| Import | 1 | 1 | 7 | 7 |
| Detail sheet | 1 | 2 | 3 | 6 |
| Report | 1 | 0 | 1 | 4 |
| Shared columns (Domains) | 1 | 0 | 4 | 1 |
| Link Marketplace | 11 | 9 | 44 | 27 |
| Link Plan | 13 | 3 | 42 | 20 |
| Link spend | 1 | 1 | 5 | 3 |
| Monthly PR | 1 | 2 | 11 | 6 |
| Imports | 8 | 3 | 28 | 15 |
| Costs | 7 | 6 | 19 | 11 |
| Client | 8 | 1 | 45 | 32 |
| Competitors | 8 | 11 | 30 | 21 |
| Local | 4 | 5 | 17 | 11 |
| Market | 12 | 4 | 17 | 11 |
| AI Visibility | 11 | 7 | 21 | 18 |
| Schema | 2 | 3 | 12 | 8 |
| SERP Tracker | 15 | 7 | 62 | 46 |
| SERP Explorer | 8 | 7 | 25 | 16 |
| Issues | 5 | 6 | 18 | 5 |
| Cannibalisation | 1 | 3 | 11 | 8 |
| Search Console keywords | 7 | 2 | 19 | 8 |
| Pages | 2 | 2 | 5 | 4 |
| Page keywords | 2 | 3 | 7 | 3 |
| Game Plan | 2 | 2 | 8 | 4 |
| Work Plan | 12 | 12 | 35 | 15 |
| Work all clients | 1 | 3 | 1 | 2 |
| What worked | 1 | 5 | 5 | 4 |
| Activity | 1 | 1 | 5 | 3 |
| Campaigns | 1 | 4 | 8 | 3 |
| Timeline | 2 | 1 | 9 | 7 |
| Portfolio | 3 | 4 | 17 | 6 |
| Today's Focus | 9 | 0 | 26 | 13 |
| Reports | 3 | 2 | 24 | 15 |
| App shell | 9 | 0 | 25 | 17 |
| Shared components | 32 | 3 | 13 | 15 |

## What the guard counts today (`node test/ui_consistency_check.mjs --report`)

```
breaks per kind: {
  'raw-height': 12,
  'inline-height': 2,
  'second-table': 38,
  'bare-select': 92,
  'old-claude-badge': 12,
  'palette-colour': 559,
  'dark-variant': 207,
  'off-scale-text': 79
}
    45  src/views/backlinks/SourceGapRow.tsx
    35  src/views/backlinks/Compare.tsx
    33  src/views/workplan/parts.tsx
    31  src/views/PrReleases.tsx
    24  src/views/LinkPlan.tsx
    24  src/views/Schema.tsx
    22  src/views/Portfolio.tsx
    20  src/views/backlinks/PageLinks.tsx
    18  src/views/costs/Overview.tsx
    18  src/views/rank/TrackingSetup.tsx
    17  src/views/local/MapGrid.tsx
    16  src/views/Reports.tsx
    15  src/views/Campaigns.tsx
    15  src/views/Cannibalisation.tsx
    15  src/views/ai/Keywords.tsx
```

The per-file counts are the allowlist in `test/ui_consistency_allowlist.json`; fix sessions lower it with `--shrink`.

---

# Group A — Link building

## Backlinks — `src/views/Backlinks.tsx` (133 issues)
Files read: src/views/Backlinks.tsx, src/views/backlinks/{Overview,Domains,Anchors,Compare,Redirects,Overlap,PageLinks,VerifySettings,badges,presets}.tsx, src/components/{AddDomainWorkButton,AddToSourcesButton,SpamToggleButton,VerdictButton}.tsx. Not audited here (other tabs): All Links, Sources, Action Queue, DetailSheet, columns, the import and report dialogs.

| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Backlinks.tsx:162 | §2.2 | med | Draws its own tab bar with Radix `Tabs.Root/List/Trigger` and `tabsListClass` instead of the `Tabs` component; the open tab is kept in two places (`useScreenTab` plus `filters.backlinks.tab`, synced by an effect at :75). | Use `<Tabs tabs value onChange>` and render the open panel from `tab`; drop the filter copy. |
| 2 | src/views/Backlinks.tsx:37 | §10 | low | Tab labels in Title Case ("All Links", "Action Queue"); ten tabs wrap to a second row on a phone [PM: check by eye at 375]. | "All links", "Action queue"; keep labels to one or two words. |
| 3 | src/views/Backlinks.tsx:89 | §9 | med | Failures use `window.alert` with the raw `e.message` (also at :102); the alert box is not an inline Note and the text is a code-style message. | Show a `Note tone="bad"` under the header buttons: "Couldn't rebuild. Try again." |
| 4 | src/views/Backlinks.tsx:156 | §9 | low | The loading state swaps the label to "Loading…" with no spinner. | Put `Loader2 animate-spin` in the button and keep the label. |
| 5 | src/views/Backlinks.tsx:173 | §2.5 | med | Each tab brings its own scroll rule inside a FillView that already scrolls: Overview and Redirects use `TabScrollView` (`overflow-auto`), PageLinks has its own `overflow-y-auto`, Compare has none, Domains/Anchors fill the height. The page can scroll twice. [PM: check by eye] | Pick one rule for tab bodies (the page scrolls once; only tables scroll inside `TableFrame`). |
| 6 | src/views/Backlinks.tsx:112 | §10 | low | Subtitle is jargon ("Reconcile GSC, Ahrefs & Semrush — every row from every tool, nothing hidden"). | "Every link to this site, from Search Console, Ahrefs and Semrush, in one place." |
| 7 | src/views/backlinks/Overview.tsx:110 | §4.1 | med | `StatTile` is a hand-built `Card p-5` with a `text-sm` label, placed in an own `grid gap-4` (:224) instead of `StatCard` in `StatGrid`; seven "ref. domains" tiles. | Use `StatCard` (label, value, meta) in `StatGrid cols={5}`. |
| 8 | src/views/backlinks/Overview.tsx:151 | §1.3 | low | Cards use `p-5` (also :250, :255, :286, :112) and card titles are `font-semibold tracking-tight` with no size. | `p-4` and `text-sm font-semibold` (or wrap in `Section`). |
| 9 | src/views/backlinks/Overview.tsx:32 | §1.1 | med | Bucket bar colours are palette classes (`bg-emerald-500`, `bg-amber-500`, `bg-blue-500`, `bg-red-500`) and the legend uses the old `Badge` (:277). | Map to `bg-good`, `bg-warning`, `bg-info`, `bg-bad`, `bg-primary`; legend as a dot plus words. |
| 10 | src/views/backlinks/Overview.tsx:90 | §1.1 | med | `text-emerald-600` and `text-red-600` (:102) for "new" and "reported lost". | `text-good` / `text-bad`. |
| 11 | src/views/backlinks/Overview.tsx:211 | §9 | med | Two hand-built alert boxes in amber and blue palette colours (`bg-amber-50 text-amber-800`, `bg-blue-50 text-blue-800`, :218). | `Note tone="warning"` and `Note tone="info"`. |
| 12 | src/views/backlinks/Overview.tsx:165 | §7.3 | med | Deleting an import is a free, hard-to-undo action with its own inline confirm ("Delete…" then "Delete" plus Cancel) instead of `ConfirmCost variant="destructive"`. | `<ConfirmCost label="Delete" variant="destructive" size="sm" />`. |
| 13 | src/views/backlinks/Overview.tsx:166 | §2.5 | high | The confirm group is `flex shrink-0` (a long sentence plus two buttons) next to a `min-w-0` name, so on a phone the row is wider than the card and can push the page sideways. [PM: check by eye at 375] | Let the row `flex-wrap`, or put the confirm under the name. |
| 14 | src/views/backlinks/Overview.tsx:86 | §2.5 | med | `ChangeRow` is one non-wrapping flex line (label, "+N new", "N not in newer export", "N reported lost"); it breaks mid-phrase on a phone. [PM: check by eye] | `flex-wrap gap-x-3 gap-y-1`. |
| 15 | src/views/backlinks/Overview.tsx:185 | §9 | med | Delete failure shows the raw error message in `text-destructive` (:143 stores `e.message`). | `Note tone="bad"`: "Couldn't delete that import. Try again." |
| 16 | src/views/backlinks/Overview.tsx:209 | §2.5 | med | `TabScrollView` is a `h-full overflow-auto` scroller inside the FillView that already scrolls. [PM: check by eye] | See #5. |
| 17 | src/views/backlinks/Overview.tsx:297 | §10 | low | The diff line prints raw dates (`{diff.prevAsOf} → {diff.curAsOf}`); "Loading…" (:289) is bare text. | `fmtDate` for both dates; a skeleton line for loading. |
| 18 | src/views/backlinks/Overview.tsx:225 | §10 | low | "ref. domains" abbreviation on five tiles and "Classification breakdown (referring domains)" (:258) are jargon. | "Linking sites", "Links by status". |
| 19 | src/views/backlinks/Domains.tsx:583 | §3.1 | high | `DataTable` sits in `div.min-h-0.flex-1` of a `h-full` column (it stretches to the window) instead of `TableFrame`; no `rowHeight`/`density`, so two rows sit in a tall empty box. | `<TableFrame rows={tf.filtered.length} density=...>` around the table. |
| 20 | src/views/backlinks/Domains.tsx:584 | §3.6 | high | No phone cards below 1100 px; the wide column set (from `buildDomainColumns`) scrolls sideways at 375 and 800. | `useMediaQuery(TABLE_MEDIA)` and `PhoneCards` with the same columns, search and Open. |
| 21 | src/views/backlinks/Domains.tsx:584 | §3.7 | med | No loading, error or empty state: the table is drawn while the live queries load and shows "No rows" for a client with no domains. | Pass `loading` / `empty` to `TableFrame` (EmptyState with "Import backlinks"). |
| 22 | src/views/backlinks/Domains.tsx:596 | §3.4 | low | Rows open a drawer but there is no "Click a row to open it" hint under the table. | Add the hint line. |
| 23 | src/views/backlinks/Domains.tsx:282 | §7.3 | high | A paid action (Ahrefs units) confirms with a plain "Run check" button with no cost on it; "Check traffic (paid)" (:218) says "paid" instead of the amount; cost appears only as "N Ahrefs units" in a line beside (:267). | After the estimate: `<ConfirmCost label="Check traffic" cost={`about ${n} Ahrefs units`} />`. |
| 24 | src/views/backlinks/Domains.tsx:249 | §2.6 | med | Mode chooser (three long labels) is hand-drawn `<button>`s (`px-2 py-1 text-xs`, about h-6) with no `type` or `aria-pressed`. | `Select` (long labels) or `Segmented size="sm"`. |
| 25 | src/views/backlinks/Domains.tsx:227 | §1.1 | med | Palette text colours for notices: `text-amber-700` (:65, :227, :272, :288, :369), `text-emerald-700` (:272, :348). | `Note` with `tone`, or `text-warning` / `text-good`. |
| 26 | src/views/backlinks/Domains.tsx:143 | §9 | med | Raw `e.message` is shown to the user (:143, :158, :168, :193 into `drError`/`trafficError`). | Say what happened in words and what to do. |
| 27 | src/views/backlinks/Domains.tsx:201 | §4.3 | med | The metrics bar is a hand-built `rounded-lg border bg-card px-3 py-2` box with another `rounded-md border bg-muted/30` box nested in it (:240). | `Toolbar` above the table and `Note` for the result; no box in a box. |
| 28 | src/views/backlinks/Domains.tsx:209 | §10 | low | "Check DR (free)", "units", "DR" are jargon. | "Check domain rating · free". |
| 29 | src/views/backlinks/Anchors.tsx:185 | §3.1 | high | Both `DataTable`s sit in `div.min-h-0.flex-1` (fills the window), no `TableFrame`, no `rowHeight`; cells use `line-clamp-2` (:353, :452) so rows need `twoLine`. | `TableFrame` with `density="twoLine"` (or truncate plus `title`). |
| 30 | src/views/backlinks/Anchors.tsx:187 | §3.6 | high | No phone cards for either table (anchors, by target page). | `PhoneCards` below `TABLE_MEDIA`. |
| 31 | src/views/backlinks/Anchors.tsx:187 | §3.7 | med | No loading or empty state in the table; "Reading anchors…" (:170) is bare `p-6` text; no row hint for row click (:192, :204). | `TableFrame` states; add "Click a row to open it". |
| 32 | src/views/backlinks/Anchors.tsx:350 | §3.3 | med | `ANCHOR_COLUMNS` sizes 340, 120, 100, 80, 90, 80, 150, 60, 100 are off `COL_W` (:361-414). | `COL_W.primary/status/number/narrow`. |
| 33 | src/views/backlinks/Anchors.tsx:418 | §3.3 | med | `TARGET_COLUMNS` sizes 300, 100, 80, 80, 180, 100 (:418-442) are off `COL_W`. | Use the presets. |
| 34 | src/views/backlinks/Anchors.tsx:353 | §3.4 | med | `line-clamp-2` anchor text and top-anchors (:452) inside default 44 px rows: the second line is squeezed. [PM: check by eye] | `truncate` plus `title`, or `twoLine` rows. |
| 35 | src/views/backlinks/Anchors.tsx:399 | §3.4 | med | "Found by" packs up to four tool names with counts ("Ahrefs 12 · Semrush 3 · …") in a 150 px cell with no truncation or `title`. | Truncate with `title`; or show the tool count once. |
| 36 | src/views/backlinks/Anchors.tsx:412 | §3.4 | low | "Lost" shows blank for 0 (should be `—`); first/last seen (:413-414) print raw dates, left-aligned. | `—`, `fmtDate`, right-align dates. |
| 37 | src/views/backlinks/Anchors.tsx:59 | §1.1 | med | `TYPE_COLOR` is a seven-colour rainbow of palette classes (emerald, sky, rose, amber, violet, slate, with a `dark:` variant at :66), reused by Compare and PageLinks. | Token steps (primary shades / grey); no `dark:`. |
| 38 | src/views/backlinks/Anchors.tsx:313 | §1.2 | med | Percent in the type tiles is `text-lg font-semibold`, off the type scale; the tiles are hand-built buttons (:304) with no `type` or `aria-pressed`. | `text-2xl` via `StatCard`, or `text-sm font-semibold`; add `aria-pressed`. |
| 39 | src/views/backlinks/Anchors.tsx:280 | §10 | med | Percentages use `toFixed(1)` and `Math.round(x*100)` (:369, :443, :535) in the view. | `fmtPct`. |
| 40 | src/views/backlinks/Anchors.tsx:248 | §2.5 | med | Toolbar is `flex items-center gap-3` with no wrap: Segmented (h-9) plus the "Include spam" checkbox can overflow a phone. [PM: check by eye] | `Toolbar left={…}` or `flex-wrap`. |
| 41 | src/views/backlinks/Anchors.tsx:595 | §5 | med | Sheet rows show up to four old `Badge`s (Image link, Sitewide, Spam, Lost, :595-598, plus :391 "+n") next to `RelBadge` and `ToolChips`. | One `Chip` at most per row; say the rest in words. |
| 42 | src/views/backlinks/Anchors.tsx:537 | §10 | low | Raw dates "first seen …" (:537, :599, :600) and `Math.round` percent (:535). | `fmtDate`, `fmtPct`. |
| 43 | src/views/backlinks/Anchors.tsx:527 | §1.3 | low | Sheet header and body use `p-5` (:557); the amber `mark` (:585) is palette with `dark:`; a three-line paragraph is `text-[11px]` (:321). | `p-4`; tokens; `text-xs`. |
| 44 | src/views/backlinks/Compare.tsx:494 | §3 | high | The "You vs your competitors" grid is a raw `<table>` with `py-1.5` rows of two lines (about 54 px), `text-xs`, `min-w-[40rem]` inside `overflow-x-auto` (scrolls sideways between 640 and about 720 px); phone cards are hand-built and only below `sm` (:475), not 1100. | `DataTable` in `TableFrame` (`twoLine`) plus `PhoneCards` below 1100. |
| 45 | src/views/backlinks/Compare.tsx:554 | §3 | high | Second raw `<table>` (made-up pages) in a `max-h-64 overflow-auto` box (:553) inside an amber box inside the card: three boxes deep, `py-1` rows, `text-[11px]`. | `DataTable` in `TableFrame`, in its own `Section`. |
| 46 | src/views/backlinks/Compare.tsx:609 | §3 | high | Third raw `<table>` (link gap): `max-h-[28rem] overflow-auto` box (:608) in the card, `min-w-[36rem]` (sideways scroll on a phone), `py-1.5` rows, capped at 300 rows (:620), no sort or search, no phone cards. | `DataTable` + `TableFrame` + `PhoneCards`. |
| 47 | src/views/backlinks/Compare.tsx:628 | §3.4 | med | "Links to" lists every competitor in plain text, unbounded and repeated on each row; no truncation or `title`. | Say the competitors once above the table; truncate with `title`. |
| 48 | src/views/backlinks/Compare.tsx:634 | §3.4 | med | Last column holds a spam label, a tiny "Not spam"/"Spam" text button (`text-[11px]`) and the "Plan a link" button on one right-aligned nowrap line, so its width and the row change with state. | Spam as one `Chip` in its own column; one `size="sm"` action. |
| 49 | src/views/backlinks/Compare.tsx:133 | §6 | high | Three bare `<select>`s (:133, :140, :148), drawn `h-8 rounded-md border bg-background px-2`, with the label "Pull from an API:" beside the controls. | `Field` + `Select size="sm"`, labels above. |
| 50 | src/views/backlinks/Compare.tsx:212 | §6 | high | Three more bare `<select>`s (:212, :218, :225) in AutoPulls, with "Keep competitors fresh:" beside them. | `Field` + `Select`. |
| 51 | src/views/backlinks/Compare.tsx:596 | §6 | med | Bare `<select>` for "Linking to at least", label to its left. | `Field` + `Select`. |
| 52 | src/views/backlinks/Compare.tsx:159 | §7.3 | med | Backlink pull (paid): the first button says "Estimate", the cost shows only in the confirm "Yes, pull (cost)" which turns primary; not the `ConfirmCost` shape (cost after a dot on both). | Estimate first, then `ConfirmCost label="Pull" cost={estimate.label}`. |
| 53 | src/views/backlinks/Compare.tsx:239 | §7.3 | med | Switching on the monthly auto-pull confirms with "Yes, {cost}" only; a recurring spend must show the monthly total change, before then after. | Show "$0 a month to $X a month" on the button. |
| 54 | src/views/backlinks/Compare.tsx:362 | §7.3 | med | A global, cross-client "Mark all N as spam" is guarded with `window.confirm` (reserved for the unsaved-changes guard). | Inline `ConfirmCost` (destructive) with the same sentence as help. |
| 55 | src/views/backlinks/Compare.tsx:116 | §10 | med | Money is built by hand: `$${…toFixed(3)}`. | `fmtMoney`. |
| 56 | src/views/backlinks/Compare.tsx:122 | §9 | med | Raw `e.message` / `r.stopped ?? r.message ?? "refused"` shown (:114, :122, :204, :255, :452 "couldn't be read: {error}"). | Plain sentence plus what to do. |
| 57 | src/views/backlinks/Compare.tsx:169 | §9 | med | Results and errors are bare `<p>` in palette colours (`text-emerald-700 dark:text-emerald-300`, `text-rose-600`, :255, :452). | `Note tone="good"` / `"bad"`. |
| 58 | src/views/backlinks/Compare.tsx:538 | §9 | med | Hand-built amber alert box (`border-amber-300 bg-amber-50 text-amber-950` plus `dark:` variants) holding the table. | `Note tone="warning"` with actions; table below it. |
| 59 | src/views/backlinks/Compare.tsx:453 | §4.3 | med | Both sections are `rounded-lg border bg-card p-4` (no `shadow-soft`, wrong radius); the first holds the comparison, two notes, an alert, the pull form and the schedule form: several subjects and boxes in boxes. | `Section` per subject, `Card` `p-4`. |
| 60 | src/views/backlinks/Compare.tsx:479 | §1.1 | low | "You" row tinted with `bg-emerald-50/50 dark:bg-emerald-950/20` and `text-emerald-700 dark:…` (:480, :509, :511). | `bg-accent`, `text-primary`. |
| 61 | src/views/backlinks/Compare.tsx:70 | §1.2 | low | `text-[10px]` (:70, :481, :514) and `text-[11px]` paragraphs (:535, :536, :661). | `text-[11px]` for labels only, `text-xs` for sentences. |
| 62 | src/views/backlinks/Compare.tsx:503 | §10 | med | Jargon: "External Authority v0 (ea-v0)", "log10", "Weight (est.)", "Dofollow", "DR" in headers, tooltips and the :535 paragraph. | One plain sentence: "A rough score of how strong each site's links are." |
| 63 | src/views/backlinks/Compare.tsx:434 | bug | med | `plan()` has no try/catch or busy state and is called with `void`: a rejected write is an unhandled rejection and the button stays clickable. | try/catch, disable while saving, `Note` on failure. |
| 64 | src/views/backlinks/Compare.tsx:360 | bug | low | `markInjected` loops awaited writes in `try/finally` with no `catch`: a failure is an unhandled rejection with nothing shown. | Catch and show a `Note`. |
| 65 | src/views/backlinks/Compare.tsx:97 | bug | low | `pullSources()` effect and `go()` set state after an await with no unmount guard. | `live` flag in the effect, as the other effects here do. |
| 66 | src/views/backlinks/Compare.tsx:451 | §2.5 | med | Root is a bare `space-y-4` with no scroll wrapper (Overview wraps in `TabScrollView`); it depends on the FillView to scroll. [PM: check by eye] | Same rule as #5. |
| 67 | src/views/backlinks/Compare.tsx:468 | §9 | low | "No competitor links yet" is a paragraph, not an `EmptyState` with the next step as a button; loading (:442) is a spinner line. | `EmptyState` with "Import backlinks". |
| 68 | src/views/backlinks/Compare.tsx:160 | §7.2 | low | Spinners and `Loader2` hand-sized `mr-1 h-3 w-3` inside `Button` (:160, :545); Button sizes its own icon. | Drop the classes. |
| 69 | src/views/backlinks/Redirects.tsx:294 | §3 | high | Main table is a raw `<table>` with `py-2 text-sm` rows (about 37 px, under 44), header `py-2` (not 36), all rows rendered, no sort or search, no "Click a row to open it" hint (rows toggle a detail row). | `DataTable` in `TableFrame` and a detail drawer. |
| 70 | src/views/backlinks/Redirects.tsx:294 | §3.6 | high | Seven columns with `max-w-0` truncation, no phone cards: the target and "Now resolves to" cells collapse to a sliver at 375. [PM: check by eye] | `PhoneCards` below 1100. |
| 71 | src/views/backlinks/Redirects.tsx:356 | §3 | high | "Links by property" is a second raw `<table>` in `overflow-x-auto` with one "From {host}" column per owned domain, so it scrolls sideways on a phone; `py-2` rows. | Small `DataTable`, or one row per property as `StatCard`s. |
| 72 | src/views/backlinks/Redirects.tsx:256 | §3.4 | low | The property table shows for a single property (`flow.rows.length > 0`) although the comment says only when there is more than one: one row with the same number twice. | Show it only when `flow.rows.length > 1`. |
| 73 | src/views/backlinks/Redirects.tsx:183 | §2.4 | low | Hand-built toolbar box (`rounded-lg border bg-card px-3 py-2 shadow-soft`). | `Toolbar`. |
| 74 | src/views/backlinks/Redirects.tsx:220 | §4.1 | med | Two hand-built stat boxes (`rounded-lg p-3`, `text-xl`, `text-amber-700` at :224, `text-destructive` at :228) in `gap-2`. | `StatCard tone="warning"/"bad"` in `StatGrid cols={2}`. |
| 75 | src/views/backlinks/Redirects.tsx:235 | §3.5 | med | Filters are a local `Chip` (:407, pill buttons, clashes with `ui/chip`) instead of `PresetChips`; Export is inside this block so it disappears when there are no issues. | `PresetChips`, Export in a `Toolbar` that is always there. |
| 76 | src/views/backlinks/Redirects.tsx:262 | §6 | med | A bare `<textarea>` (`text-xs px-2 py-1.5`) with a `<p>` as its label, inside a hand-built card without `shadow-soft`. | `Field label="Trace other URLs"` and the shared Input style. |
| 77 | src/views/backlinks/Redirects.tsx:450 | bug | med | Expandable row is a `<tr onClick>` with no role, `tabIndex`, key handler or `aria-expanded`; the chevron (:455) is not a button. | Put a real `<button aria-expanded>` in the first cell. |
| 78 | src/views/backlinks/Redirects.tsx:494 | §5 | med | Old `Badge`s: a warning "→ host" badge in the resolves-to cell and one danger/warning badge per issue (:507), repeated in the detail row (:568). | One `Chip` per cell; the issues said once, in words. |
| 79 | src/views/backlinks/Redirects.tsx:476 | §9 | med | Raw `t.error` printed in the cell (:477), in the detail (:558) and as the run note (:172 `e.message`). | A plain label ("Couldn't reach it") with the detail in `title`. |
| 80 | src/views/backlinks/Redirects.tsx:498 | §1.1 | med | Palette colours: `text-amber-700` (:476, :498, :541), `text-emerald-700` (:542), `text-destructive` (:501, :539). | `text-warning`, `text-good`, `text-bad`. |
| 81 | src/views/backlinks/Redirects.tsx:211 | §9 | low | The result sentence (:217) is a bare `<p>`; progress and result share one state. | `Note tone="good"`. |
| 82 | src/views/backlinks/Redirects.tsx:576 | §10 | med | `new Date(t.checkedAt).toLocaleString()`. | `fmtAgo` / `fmtDate`. |
| 83 | src/views/backlinks/Redirects.tsx:401 | §10 | low | "/ N dom" abbreviation, "Hops", "dead end or loop", "cross-domain" are jargon. | "N linking sites", "Redirects", "Goes nowhere". |
| 84 | src/views/backlinks/Overlap.tsx:247 | §8 | med | Tool bars use `bg-blue-500/70`, `bg-amber-500/70`, `bg-violet-500/70`, `bg-cyan-500/70`: a rainbow (§8). | `primary`, `info`, grey steps. |
| 85 | src/views/backlinks/Overlap.tsx:152 | §8 | low | Venn has `max-w-[380px]` and a 320x300 viewBox (about 356 px tall) inside a card, where a panel chart is 220. [PM: check by eye] | Fit to `CHART_H.panel`. |
| 86 | src/views/backlinks/Overlap.tsx:229 | §3.2 | low | Seven-row matrix rows are `py-1.5` (about 32 px) and the shared-count tiles (:329) `py-1`. | 44 px rows. |
| 87 | src/views/backlinks/Overlap.tsx:351 | §8 | low | No-data is a bare line, not an `EmptyState` in a box the chart's height; the same two-sentence explainer is repeated in both branches (:359, :375) and is jargon. | `EmptyState`; "How many linking sites each tool found." once. |
| 88 | src/views/backlinks/PageLinks.tsx:269 | §3.1 | high | `div.min-h-[20rem].flex-1` fixes a height around the `DataTable` instead of `TableFrame`: two rows sit in a 320 px box. | `TableFrame`. |
| 89 | src/views/backlinks/PageLinks.tsx:271 | §3.6 | high | No phone cards for either table (by domain, every link). | `PhoneCards` below 1100. |
| 90 | src/views/backlinks/PageLinks.tsx:271 | §3.7 | med | No loading, error or empty state for the tables; "Reading links…" is bare text (:93, :148). | `TableFrame` states. |
| 91 | src/views/backlinks/PageLinks.tsx:377 | §3.3 | med | `DOMAIN_COLUMNS` sizes 90, 70, 80, 260, 100, 150 are off `COL_W`. | Presets. |
| 92 | src/views/backlinks/PageLinks.tsx:406 | §3.3 | med | `LINK_COLUMNS` sizes 320, 80, 200, 100, 120, 100, 170, 110 are off `COL_W`. | Presets. |
| 93 | src/views/backlinks/PageLinks.tsx:388 | §3.4 | med | `line-clamp-2` anchors and linking-page URLs (:408, :415) in 44 px rows; `break-all` links with no `title` on the domain (:379). [PM: check by eye] | `truncate` plus `title`, or `twoLine`. |
| 94 | src/views/backlinks/PageLinks.tsx:389 | §3.4 | low | "First seen" (:389, :418) prints raw dates, left-aligned; the status cells (:396, :439) differ in size (`text-sm` vs `text-xs`) and the column is named "State" in one table and "Status" in the other (:392, :434). | `fmtDate`, one name, one size. |
| 95 | src/views/backlinks/PageLinks.tsx:439 | §1.1 | med | Status is plain text in palette colours with `dark:` variants (:338-341, :396, :439-443). | `Chip good/warning/bad` with words. |
| 96 | src/views/backlinks/PageLinks.tsx:179 | §4.1 | med | Hand-built `Stat` (`rounded-lg p-3`, uppercase 11 px label, `text-xl`, `text-amber-700 dark:…`) in `gap-2` (:232). | `StatCard` in `StatGrid cols={4}`; `tone="warning"`. |
| 97 | src/views/backlinks/PageLinks.tsx:142 | §9 | med | Amber alert boxes made by hand: an error card with `text-amber-700` (:142) and a redirect notice with `bg-amber-50 … dark:` (:213). | `Note tone="warning"` with an action. |
| 98 | src/views/backlinks/PageLinks.tsx:246 | §4.3 | low | Three loose boxes `rounded-lg border bg-card p-3` (:246, :316, :347), no `shadow-soft`. | `Card p-4` or `Section`. |
| 99 | src/views/backlinks/PageLinks.tsx:160 | §3.2 | med | "Most-linked pages" is a list with `py-1.5` rows (about 32 px) and "N domains · M links" repeated on every row. | Small `DataTable` (right-aligned counts, headers say what they are). |
| 100 | src/views/backlinks/PageLinks.tsx:356 | §10 | med | Planned list: `py-1` rows and the raw status word ("wrong-target", "cancelled") from data. | Plain words in a `Chip`; 44 px rows. |
| 101 | src/views/backlinks/PageLinks.tsx:99 | §2.5 | med | Root has its own `overflow-y-auto` inside the tab (FillView scrolls too) plus the 20 rem table box: scroll inside scroll. [PM: check by eye] | Page scrolls once; table in `TableFrame`. |
| 102 | src/views/backlinks/PageLinks.tsx:329 | §10 | low | `toFixed(0)%` and counts typed raw (`${s.domains} domains` at :120, :168). | `fmtPct`, `fmtInt`. |
| 103 | src/views/backlinks/PageLinks.tsx:129 | §7.2 | low | Icon-only clear button is a default-size Button (wide, `px-4`), with `aria-label` but no `title`. | `size="icon"` plus `title`. |
| 104 | src/views/backlinks/VerifySettings.tsx:281 | §6 | high | Two bare `<select>`s (:281, :330) styled with a local `selectClass`. | `Select`. |
| 105 | src/views/backlinks/VerifySettings.tsx:245 | §6 | med | Fields are hand-made `<label><span text-xs muted>` with `text-[11px]` help (:262, :315, :371, :425) instead of `Field label help`. | `Field`. |
| 106 | src/views/backlinks/VerifySettings.tsx:122 | §6 | med | Every keystroke is saved straight to storage with no signal (the keys and tokens included); "Done" just closes. | Draft plus Save, or a `Note` "Saved" on change. |
| 107 | src/views/backlinks/VerifySettings.tsx:123 | bug | low | `update()` calls `setVerifyConfig` inside the state updater: a side effect in an updater (runs twice in StrictMode). | Call it from an effect or from the handler. |
| 108 | src/views/backlinks/VerifySettings.tsx:43 | §1.1 | med | Palette colours for notices: emerald box (:43), `text-amber-700` (:191, :405), `text-emerald-700` (:201), `text-amber-500` (:222, :230), `text-emerald-600` (:434). | `Note good/warning`, `text-good`. |
| 109 | src/views/backlinks/VerifySettings.tsx:223 | §9 | med | Raw `status.error`, `(${status.error})` and `e.message` (:157) shown; instructions in a terminal. | One sentence in words a shop owner reads. |
| 110 | src/views/backlinks/VerifySettings.tsx:62 | bug | med | The show and clear buttons (:62, :71) are icon-only with `title` but no `aria-label`. | Add `aria-label`. |
| 111 | src/views/backlinks/VerifySettings.tsx:168 | §10 | med | Jargon throughout: "companion process", "bearer token", "SERP provider", "index checks", "site: queries carry a 5x operator surcharge", "v2 endpoint returns 403" (:168, :274, :359, :413, :439). | Plain words; move detail to a help link. |
| 112 | src/views/backlinks/VerifySettings.tsx:335 | §10 | low | Prices typed in strings ("~$0.003/query", "~$3 per 1,000 URLs", "10 units/domain") and a raw date slice (:401). | `fmtMoney`, one source for the prices; `fmtDate`. |
| 113 | src/views/backlinks/VerifySettings.tsx:167 | §10 | low | Dialog is "Verification settings"; the buttons that open it say "Verify settings" (Backlinks.tsx:119, Domains.tsx:222). | One name. |
| 114 | src/views/backlinks/badges.tsx:85 | §5 | med | `ToolChips` draws five round chips (G A S M D) on every row, present or dashed ghost: the same information on every row, and five chips in one cell; letters need a tooltip to be read. | Show only the tools that found it, as words ("Ahrefs, Semrush"); say counts once. |
| 115 | src/views/backlinks/badges.tsx:53 | §1.1 | med | Per-tool tints are palette colours (blue, amber, violet, cyan, emerald); `Live`/`Lost` (:253, :261) are hand-built `bg-emerald-50`/`bg-red-50` pills at `text-[10px]` (also :71). | `Chip good/bad/neutral`; no per-tool colours. |
| 116 | src/views/backlinks/badges.tsx:137 | §5 | med | Rel, classification and verification all use the old `Badge` (palette `success/warning/danger`); "Indexed ✓ · 12 Mar 2026" (:237) is a long loud badge. | `Chip`; the date as meta text. |
| 117 | src/views/backlinks/badges.tsx:197 | §10 | med | `toLocaleDateString` for the verified date. | `fmtDate`. |
| 118 | src/views/backlinks/badges.tsx:184 | §10 | med | Tooltip says "Verification runs in the Verify step (Phase 3)": roadmap wording shown to the user. | "Not checked yet." |
| 119 | src/views/backlinks/badges.tsx:35 | bug | low | Each `Tip` builds its own `Tooltip.Provider`, so a table of 1,000 rows mounts five providers per row. | One provider at the app root. |
| 120 | src/views/backlinks/badges.tsx:164 | §5 | low | "Dofollow" text repeats on every row where it is the norm. | Mark only the exceptions (nofollow, UGC, sponsored). |
| 121 | src/components/AddDomainWorkButton.tsx:43 | §7.2 | med | Hand-built bordered button (`px-2 py-1 text-xs`, about h-7), "in plan" state in `border-emerald-300 bg-emerald-50 … dark:` palette. | `Button variant="outline" size="sm"`; `text-good`. |
| 122 | src/components/AddDomainWorkButton.tsx:61 | §1.2 | low | `text-[11px]` and `text-[10px] uppercase` ("added", :79). | Scale sizes; no uppercase. |
| 123 | src/components/AddDomainWorkButton.tsx:71 | §9 | low | `void addDomainWork(…)` shows no result or failure beyond the button flipping; "Plan" / "In plan" (:51) reads as Link Plan. | `Note` on failure; "Work Plan" / "In Work Plan". |
| 124 | src/components/AddToSourcesButton.tsx:99 | §5 | med | Trigger is a bordered pill tinted per category by `categoryTone` (palette), on every row; `px-2 py-1 text-xs`. | Neutral `Chip variant="tag"`. |
| 125 | src/components/AddToSourcesButton.tsx:210 | §6 | med | Bare `<input>` (`h-7`, no label or `aria-label`) and a hand-drawn "Use" `<button>` (:225) in the menu. | `Input` (h-9 or sm) with `aria-label`; `Button size="sm"`. |
| 126 | src/components/AddToSourcesButton.tsx:137 | §1.1 | low | `text-amber-600`, `text-[10px] uppercase` (:185, :258, :267), `text-[11px]` (:131, :164); "VA" (:138) is jargon. | Tokens, scale, plain words. |
| 127 | src/components/AddToSourcesButton.tsx:150 | §7.3 | low | Removing from the library (every client) uses a custom "Click again to remove" item, not the shared two-click; and writes (:74, :145, :157) are `void`ed with no failure note. | Keep in the menu but follow the `ConfirmCost` wording; add a `Note`. |
| 128 | src/components/SpamToggleButton.tsx:46 | §1.1 | med | Emerald and red palette classes with `dark:` variants (:46, :64, :81). | `text-good` / `text-bad`, no `dark:`. |
| 129 | src/components/SpamToggleButton.tsx:80 | §7.2 | med | Buttons are `px-1.5 py-0.5 text-[11px]` (about h-5); the spam control is an icon-only skull at `text-muted-foreground/50` (:84), almost invisible and a small target. | `Button variant="ghost" size="sm"` with a word ("Spam"). |
| 130 | src/components/SpamToggleButton.tsx:42 | §9 | low | One click flips a mark that applies to every client; no inline result or failure (also :60, :75). | `Note` "Moved to Spam for every client" with Undo. |
| 131 | src/components/VerdictButton.tsx:18 | §1.1 | med | `TONE` is emerald, amber and red palette with `dark:` variants. | `good`, `warning`, `bad` tokens. |
| 132 | src/components/VerdictButton.tsx:74 | §10 | med | `new Date(row.checkedAt).toLocaleDateString()` in the tooltip. | `fmtDate`. |
| 133 | src/components/VerdictButton.tsx:83 | §7.2 | low | Trigger is `px-2 py-1 text-xs` (about h-7); menu hints `text-[10px]` (:121) and `text-[11px]` (:98); `void setVerdict(…)` (:112) shows no failure. | `Button size="sm"`; scale sizes. |

`src/views/backlinks/presets.tsx`: no issues (data only, not rendered; kept on purpose for the parity test).

## All links — `src/views/backlinks/AllLinks.tsx` (27 issues)
Files read: AllLinks.tsx, columns.tsx (link columns), QueueButton.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/AllLinks.tsx:611 | §3.1 | high | The links `DataTable` is not in `TableFrame`. It sits in `h-full flex-1` wrappers (:611, :613), so a short list is a tall empty box and a long one is as tall as the page. There is also no loading or error state: `rawAll` is `[]` until Dexie answers, so the table renders empty first. [PM: check by eye] | Wrap the table in `<TableFrame rows={data.length} density="compact" loading={…} empty={…}>` and drop the `h-full`/`flex-1` wrappers. |
| 2 | src/views/backlinks/AllLinks.tsx:648 | §3.6 | high | No phone cards below 1100px. The default-visible columns (columns.tsx:66-472) add up to about 2,160px, so the table scrolls sideways on a phone and on a narrow laptop. | Render `PhoneCards` under `TABLE_MEDIA`: referring page as title, a 2-column grid of target, DR, traffic and rel, then "Open". |
| 3 | src/views/backlinks/columns.tsx:137 | §5, §3.4 | high | Five chip columns on every row: Tools (up to 5 chips, :137), Rel (:163), Type (:178), Classification (:213), Verified (:221). Most rows repeat the same answer ("dofollow", "content", "GSC + Ahrefs"), which is the packed, loud, repeated look Kalraj dislikes. | Show only what differs: one status chip per row and the rest in the detail sheet or behind the Columns menu (`defaultHidden`). |
| 4 | src/views/backlinks/columns.tsx:116 | §3.4 | med | Two Target columns are visible by default and say the same thing. "Target (your page)" (:116, mono path) and "Target" (:393, `targetPath`) both show the target's path. | Keep one Target column and make the other hidden by default or remove it. |
| 5 | src/views/backlinks/columns.tsx:119 | §3.3 | med | Column widths off the scale: 260 (:119), 152 (:149), 130 (:187), 190 (:217), 90 (:224, :243, :260, :273, :286, :299), 120 (:331, :429, :440), 220 (:396), 200 (:413), 96 (:452), 64 (:464). | Use `COL_W`: narrow 72, number 110, status 140, text 240; one `primary` column first (the referring page, 360). |
| 6 | src/views/backlinks/columns.tsx:97 | §5, §1.2 | med | The "Web 2.0" chip uses palette `bg-sky-100 text-sky-900` plus `dark:` variants and `text-[10px]`. The "×N" chip beside it (:103) is also `text-[10px]`. One cell can hold the URL plus two chips. | Use `Chip variant="neutral"` (11px, no `dark:`), and fold ×N into the title or the sheet. |
| 7 | src/views/backlinks/columns.tsx:199 | §5, §1.1 | med | The Type chip is a hand-built `border-emerald-500/30 bg-emerald-50 text-emerald-700` pill. Editable links get a green chip and the rest a grey one, on every row. | Use `Chip variant="good"` only for "Editable" and show nothing for the rest. |
| 8 | src/views/backlinks/columns.tsx:252 | §1.1, §1.2 | med | The live-check dot is `text-[10px] text-emerald-600` "●" in the DR cell (:252) and Traffic cell (:322); the Domains table has the same dot at :652 and :692. It is an unlabelled colour-only signal on a palette colour. | Use a `text-good` dot with a visible "live" word or icon, and keep the `title`. |
| 9 | src/views/backlinks/columns.tsx:433 | §10 | med | First seen and Last seen print the raw stored string (`{v}`), not `fmtDate`, so formats follow whatever each tool exported (:433, :444). | `fmtDate(v)`. |
| 10 | src/views/backlinks/columns.tsx:417 | §3.4 | low | An empty anchor shows "(none)" instead of "—". The anchor is also cut by hand at 30 characters (:420) on top of `truncate`. | Show "—" and rely on `truncate` plus `title`. |
| 11 | src/views/backlinks/columns.tsx:383 | §5 | low | The hidden Spam column uses the old `Badge variant="danger"`. | `Chip variant="bad"`. |
| 12 | src/views/backlinks/columns.tsx:485 | §10 | low | The `title` text uses `toLocaleDateString()`. | `fmtDate`. |
| 13 | src/views/backlinks/AllLinks.tsx:670 | §2.6, §7.2 | med | Own icon-only three-way switch (Every link / One per page / One per domain) instead of `Segmented`. Its buttons are `h-6 w-7`, off the h-8/h-9 scale. Its labels are only `aria-label`/`title`, so nothing is readable on screen. | Use `<Segmented size="default" options=… label="Rows shown">` with 2-3 word labels. |
| 14 | src/views/backlinks/AllLinks.tsx:668 | §2.5, §3.4 | med | `toolbarLeft` is `flex-nowrap overflow-x-auto shrink-0`, a scroller inside the toolbar. Its own comment says the pinned dropdowns "scroll out of sight". Toolbars should wrap as a whole. [PM: check by eye at 800 and 375] | Use `flex-wrap`, no `overflow-x-auto`, and let the search box wrap below. |
| 15 | src/views/backlinks/AllLinks.tsx:229 | §7.3 | med | The indexation check (DataForSEO) puts no cost on either click. "Verify indexation" (:229) and "Run check" (:255) are plain buttons; the price is in a sentence at :247. The confirm is a hand-built panel (:243) instead of `ConfirmCost`. | `<ConfirmCost label="Verify indexation" cost="about $x.xx">` and show "Yes, verify · about $x.xx" on the confirm. |
| 16 | src/views/backlinks/AllLinks.tsx:248 | §10 | med | The cost is printed with `estimate.estUsd.toFixed(2)`, and "est $" is glued to it. | `fmtMoney(estimate.estUsd)`. |
| 17 | src/views/backlinks/AllLinks.tsx:270 | §1.1, §9 | med | Notices use palette `text-amber-700` (:270, :276). The whole bar (:208) is a hand-built `rounded-lg border bg-card` box, not `Note`. | Use `Note tone="warning"` for these lines and drop the palette classes. |
| 18 | src/views/backlinks/AllLinks.tsx:304 | §1.1 | med | The done line is `text-emerald-700` or `text-amber-700`, and the error icon is `text-amber-500` (:327). | `text-good`/`text-warning` tokens, or `Note` with tone good/warning. |
| 19 | src/views/backlinks/AllLinks.tsx:119 | §9, §10 | med | Failures show raw `e.message` or `firstError` (:119, :140, :177, :316 "Why: …"). The words "companion" and "Verify settings" are unexplained jargon. | Map to one plain line ("The checker isn't running. Start it, then try again.") and keep the raw text in a `title`. |
| 20 | src/views/backlinks/QueueButton.tsx:38 | bug, §7.2 | med | The icon-only star button has `title` but no `aria-label` or `aria-pressed`. It is `h-7 w-7`, off the h-8/h-9 scale. | Add `aria-label` and `aria-pressed={queued}`, and use `Button size="icon"` or `sm`. |
| 21 | src/views/backlinks/QueueButton.tsx:50 | §1.1 | med | The queued state is palette `bg-amber-50 text-amber-600`. | Use `text-warning` on `bg-warning-soft`, or `secondary` for an "on" toggle. |
| 22 | src/views/backlinks/QueueButton.tsx:26 | §7.3 | med | Removing a link from the queue uses `window.confirm`, which is for the unsaved-changes guard only. It deletes notes and progress. | `ConfirmCost variant="destructive"` ("Remove from queue" then "Yes, remove"). |
| 23 | src/views/backlinks/AllLinks.tsx:620 | §10 | low | `relaxation.rows.toLocaleString()` for a count. | `fmtInt`. |
| 24 | src/views/backlinks/AllLinks.tsx:640 | §9 | low | The domain-only EmptyState description is three sentences with quoted report names. | One sentence plus the existing action. |
| 25 | src/views/backlinks/AllLinks.tsx:592 | bug | low | `window.__rlFilters = …` is assigned during render (DEV only). | Move it into a `useEffect`. |
| 26 | src/views/backlinks/AllLinks.tsx:642 | §2.2 | low | "See the Domains tab" switches tab by writing `setFilter("backlinks", { tab })` and relies on the shell's effect, not `setScreenTab`. | Call the screen-tab setter through a prop, or `setView(x) && setScreenTab(y)` if it ever changes screen. |
| 27 | src/views/backlinks/AllLinks.tsx:648 | §3.4 | low | No "Click a row to open it" hint under the table, though a row click opens the sheet. | Add the hint line under the table. |

## Action queue — `src/views/backlinks/ActionQueue.tsx` (17 issues)
Files read: ActionQueue.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/ActionQueue.tsx:269 | §3 | high | The queue is a hand-built list of card rows (`QueueRow`), not a `DataTable`. There are no column headers, sorting, search or export-from-table. Status, kind, date, note and remove are crammed into one flex row. | Build it as a `DataTable` in `TableFrame` (`twoLine` rows) with columns: link, status, kind, date, note, remove. |
| 2 | src/views/backlinks/ActionQueue.tsx:654 | §2.5 | high | The row list is `min-h-0 flex-1 overflow-auto` inside a page that already scrolls (`FillView`), so a box scrolls inside a box. | Show the rows in a `TableFrame` (it scrolls itself past 12 rows) and remove the `overflow-auto` list. |
| 3 | src/views/backlinks/ActionQueue.tsx:269 | §2.5, §3.6 | high | Each row is a no-wrap flex line: checkbox, URL (`flex-1`), status column, a `w-40` note input (:373), and a 32px button, all `shrink-0`. At 375px the URL collapses to nothing and the row overflows sideways. [PM: check by eye] | Below 1100px render phone cards (`PhoneCards`) with the same fields. |
| 4 | src/views/backlinks/ActionQueue.tsx:302 | §3.4, §5 | high | Every row repeats chips. The bucket at queue time, an arrow, the bucket now (:302-311), a status pill, a kind pill and a date, so up to five elements say the same on most rows. | Show the bucket chip only when it changed ("now Confirmed"), and show status and kind as table columns. |
| 5 | src/views/backlinks/ActionQueue.tsx:136 | §6, §1.1 | med | `StatusSelect` and `BulkStatusSelect` (:185) are hand-built Radix Selects styled as pills, with palette `bg-emerald-50 text-emerald-700` (:76). `SourceGapRow.tsx:104` has a third copy. | Use the shared `Select` (h-8 in a row) and `Chip` variants for the tints. |
| 6 | src/views/backlinks/ActionQueue.tsx:218 | §3.5 | med | The status filters are an own `FilterChip` (`px-3 py-1`) with counts, not `PresetChips` or `Segmented`. | Use `PresetChips` or `Segmented` with "All" first. |
| 7 | src/views/backlinks/ActionQueue.tsx:366 | §6 | med | Bare `<input>` with a placeholder only, with no label or `aria-label`. It saves on blur with no signal ("Never save on blur with no signal"). It is uncontrolled (`defaultValue`), so it will not follow a change made elsewhere. | `Input` (h-9) with `aria-label="Note"`, and a small "Saved" note or an explicit Save. |
| 8 | src/views/backlinks/ActionQueue.tsx:376 | §7.3, bug | med | The trash button deletes the queue item, with its notes and status, in one click. It has `title` but no `aria-label`, and is a raw `h-8 w-8` button. `QueueButton` asks first; this one does not. | `ConfirmCost variant="destructive" size="icon"` with an `aria-label`. |
| 9 | src/views/backlinks/ActionQueue.tsx:636 | §7.3 | high | The bulk "Remove" deletes every selected item (and their notes) in one click with no confirm. | Two-click destructive confirm showing the count ("Yes, remove 12"). |
| 10 | src/views/backlinks/ActionQueue.tsx:313 | §1.1, §5, §10 | med | "now Confirmed!" is a hand-built emerald pill with an exclamation mark, and the "mark Indexed?" link (:324) is `text-emerald-700` palette. | `Chip variant="good"` with "Now confirmed", and a `link`-variant button. |
| 11 | src/views/backlinks/ActionQueue.tsx:339 | §5, §10 | med | The kind toggle is a hand-built pill with `text-[11px]` and `bg-destructive/10`. Its labels "Index" and "Disavow" are unclear and it looks like a status. | A `Segmented` or Select "Force index / Disavow review" column. |
| 12 | src/views/backlinks/ActionQueue.tsx:566 | §7.3 | med | The disavow confirm is a hand-built panel, not `ConfirmCost`. The first button toggles the panel and the second downloads. Cancel and Download are the right shape, but the panel pushes the list down. | `ConfirmCost variant="destructive"` on the button, with the explanation as a `Note`. |
| 13 | src/views/backlinks/ActionQueue.tsx:594 | §10 | med | The user-facing text contains an internal changelog sentence ("the old behaviour of exporting everything queued produced a disavow.txt of the links you WANT Google to count"). | Say what to do: "Mark links for disavow first; only marked links are exported." |
| 14 | src/views/backlinks/ActionQueue.tsx:527 | §9 | med | The empty state is titled "Action Queue", the page name, with no action button. `useLinkActions` is `[]` while loading, so it flashes before the data arrives. [PM: check by eye] | Title "Nothing queued yet", with an action that goes to All links, and a loading state. |
| 15 | src/views/backlinks/ActionQueue.tsx:613 | §3.4 | low | The select-all/bulk bar is a hand-built bordered box whose content changes height when a selection is made (text becomes two buttons and a select). [PM: check by eye] | Use `Toolbar` with a fixed h-9 row. |
| 16 | src/views/backlinks/ActionQueue.tsx:89 | §10 | low | A local `fmtDate` (ISO slice) shadows the shared helper name. | Import `fmtDate` from `src/lib/ui/format.ts`. |
| 17 | src/views/backlinks/ActionQueue.tsx:655 | §9 | low | A plain centred `<p>` is used for "No links with this status." | `EmptyState` (small) or the table's empty state. |

## Sources — `src/views/backlinks/Sources.tsx` (25 issues)
Files read: Sources.tsx, SourceGapRow.tsx, SourceLibraryDialog.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/Sources.tsx:639 | §3, §3.8 | high | The checklist is hand-built: one card per category with a `divide-y` list of `SourceGapRow` divs (`py-2.5`), not a `DataTable` with `groupBy`. There are no headers, sorting or table search, and no phone cards. | A `DataTable` in `TableFrame` with `groupBy` category (heading `${name} · ${n}`) and phone cards. |
| 2 | src/views/backlinks/SourceGapRow.tsx:199 | §5, §3.4 | high | Each row carries a category badge, an applies-to badge, a priority badge (must-have is red), then a Present or Missing badge, up to 5 tool chips and two icon buttons. The category is also the group heading right above, so every row repeats it. | Drop the category chip (the group says it). Show priority only when must-have, and applies-to only when it is not "both". |
| 3 | src/views/backlinks/SourceGapRow.tsx:215 | §2.5 | high | The status block is a fixed `w-[17rem]` and the row also holds a `w-12` DR, a library menu and the name. At 375px the name collapses and the row overflows sideways. [PM: check by eye] | Phone card layout below 1100px. |
| 4 | src/views/backlinks/Sources.tsx:438 | §2.5 | high | The header button group is `flex items-center gap-2` with no `flex-wrap`: Add many, Export plan (n), Export list, Manage library is about 600px wide and runs past 375px. [PM: check by eye] | `flex-wrap`, and move the exports into one "Export" menu. |
| 5 | src/views/backlinks/Sources.tsx:443 | §7.1 | med | "Export plan" is the one primary button, but an export is not what people came here to do. The two exports are named confusingly ("Export plan" vs "Export list"). | Make all outline, and name them "Export my plan" and "Export all sources". |
| 6 | src/views/backlinks/Sources.tsx:106 | §3.5, §2.6, §5 | med | An own `Chip` component (name clash with the shared `Chip`) draws three stacked filter groups, plus search: 13+ category chips, Status (:586) and Applies-to (:593). That is more than one filter bar. | Category as `Select`, Status and Applies-to as `Segmented`, all in one `Toolbar`. |
| 7 | src/views/backlinks/Sources.tsx:599 | §3.4 | med | An own search input (`h-8`, own icon and clear button) instead of `SearchInput`. | Use `SearchInput` at the right of the `Toolbar`. |
| 8 | src/views/backlinks/Sources.tsx:479 | §6 | high | A bare `<select>` ("Mark all of them as"). The new-category field (:515) is a bare `<input>` and the paste box (:556) a bare `<textarea>`. | `Field` plus shared `Select` and `Input`. |
| 9 | src/views/backlinks/Sources.tsx:472 | §9, §6 | med | The "Add many" panel is hand-built. Its result line is `text-emerald-700` (:568) for a failure too, because the error text is put in the same slot (:243, raw `e.message`). | Use `Note` (good or bad tone, `role="status"`) with a plain failure line. |
| 10 | src/views/backlinks/Sources.tsx:464 | §9 | med | A hand-built dashed notice box ("No referring-domain data…"). | `Note tone="info"`. |
| 11 | src/views/backlinks/Sources.tsx:409 | §4.1, §1.1 | med | The summary is a sentence with bold numbers and a `text-amber-700` clause (:417) and a hand-built bar (:420), not `StatCard`/`StatGrid`. | A `StatGrid` of Present, Missing, Coverage, and "Must-have missing" with tone warning. |
| 12 | src/views/backlinks/Sources.tsx:172 | §6 | med | In `IndustryRow` the add field is a bare borderless `h-6` `<input>` that adds the tag on blur with no signal (:181). The label sits beside it. The tag chips are hand-built (:157). | `Field` plus `Input` with an Add button, and `Chip variant="tag"`. |
| 13 | src/views/backlinks/Sources.tsx:323 | bug | med | `onLoadStarter` uses `try/finally` with no `catch`: a failure stops the spinner and nothing says why (unhandled rejection). The same gap is in `SourceLibraryDialog.tsx:176`, `:209`, `:223`. | Catch and show a `Note tone="bad"`. |
| 14 | src/views/backlinks/Sources.tsx:361 | §10 | low | Title Case "Build your Source Library" (also the dialog title, SourceLibraryDialog.tsx:252). | Sentence case: "Build your source library". |
| 15 | src/views/backlinks/Sources.tsx:69 | §10 | low | "GMB" is shown as a filter label and as a badge (SourceGapRow.tsx:67, SourceLibraryDialog.tsx:55). The page elsewhere says Google Business Profile. | "Google profile". |
| 16 | src/views/backlinks/Sources.tsx:637 | §1.3 | low | `space-y-5` is off the spacing scale (1, 2, 3, 4, 6). | `space-y-6`. |
| 17 | src/views/backlinks/SourceGapRow.tsx:97 | §1.1 | med | The citation status pill uses palette `bg-emerald-50 text-emerald-700`. The 12 category hues (`CATEGORY_TONE`, :301) and 10 custom hues (`CUSTOM_TONES`, :347) are palette colours with `dark:` variants, and they reach the Domains table via `AddToSourcesButton`. | Use meaning tokens and a neutral `Chip variant="tag"` for categories. |
| 18 | src/views/backlinks/SourceGapRow.tsx:262 | §7.2 | med | "Add to plan" is a raw `h-7` button with hand-written classes, not `Button size="sm"` (h-8). The icon-only buttons are `h-6 w-6` (:237, :254, :421, :430). | `Button size="sm" variant="outline"`; icon buttons h-8 w-8 with `aria-label` and `title`. |
| 19 | src/views/backlinks/SourceGapRow.tsx:391 | §7.3, §1.2 | med | "Delete for all" (removes a source for every client) is a hand-built `text-[10px]` confirm that cancels itself after 4s (:384), not `ConfirmCost`. | `ConfirmCost variant="destructive"` ("Delete for all clients" then "Yes, delete for all"). |
| 20 | src/views/backlinks/SourceLibraryDialog.tsx:405 | §2.5 | med | Two stacked scroll boxes in one dialog: the library list is `max-h-[40vh] overflow-y-auto` and the suggestions (:471) `max-h-40 overflow-y-auto`. The dialog itself does not scroll (`DialogContent` has no max height), so on a short window the form plus both lists can run off the screen. [PM: check by eye] | Page the list, or give the dialog one scrolling body. |
| 21 | src/views/backlinks/SourceLibraryDialog.tsx:414 | §3, §5, §10 | med | The library is a list of card rows (each `shadow-soft`) with three badges. The priority and applies-to badges print the raw stored word (`{e.priority}`, `{e.appliesTo}`: "must-have", "gmb"). The "Active"/"Archived" ghost button (:437) shows the state, not the action. | A `DataTable`, with display labels from the existing maps and an "Archive" button. |
| 22 | src/views/backlinks/SourceLibraryDialog.tsx:512 | §6 | med | A local `Field` has its hint in brackets inside the label (:528), not under the control, and a local `PickSelect` (:536) copies the shared `Select`. "Domain key" and "Aliases" are jargon. | Use `Field` and `Select` from `field.tsx`; "Website" and "Other web addresses". |
| 23 | src/views/backlinks/SourceLibraryDialog.tsx:629 | §7.3, §1.2 | med | The delete confirm is a custom two-step with `h-7 text-[11px]` buttons and a 4s timer (:608), not `ConfirmCost`. | `ConfirmCost variant="destructive"`. |
| 24 | src/views/backlinks/SourceLibraryDialog.tsx:446 | bug | low | The Edit (:445) and Delete (:614) icon buttons have `title` but no `aria-label`. | Add `aria-label`. |
| 25 | src/views/backlinks/SourceLibraryDialog.tsx:269 | §9 | low | `loadMsg` is a plain grey `<span>`, not a `Note` with `role="status"`. | `Note tone="info"`. |

## Import — `src/views/backlinks/ImportBacklinksDialog.tsx` (15 issues)
Files read: ImportBacklinksDialog.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/ImportBacklinksDialog.tsx:454 | §6 | high | A bare `<select>` ("Whose links are these?"), with its label beside it (:451). Also bare `<input>`s (:360 with a datalist, :464) and a bare `<textarea>` (:345). | `Field` (label above) with shared `Select` and `Input` (h-9). |
| 2 | src/views/backlinks/ImportBacklinksDialog.tsx:752 | §3 | med | A raw `<table>` for the column-mapping grid: an unbounded number of columns, `p-2` rows (about 32px, under 44), a `min-w-40` per column, and it scrolls sideways (:751) inside a dialog. It is not a short fixed grid. | `DataTable` with a few sample rows, or a vertical list "column → field" with a Select per column (no sideways scroll). |
| 3 | src/views/backlinks/ImportBacklinksDialog.tsx:396 | bug | med | The drop zone is a clickable `div` (`onClick` opens the file picker) with no `role`, `tabIndex` or key handler, so the keyboard cannot reach it. | Make it a `<button>` or add `role="button" tabIndex={0}` with Enter/Space. |
| 4 | src/views/backlinks/ImportBacklinksDialog.tsx:312 | bug, §9 | med | On failure `pasteResult` is set to `e.message`, and it renders in `text-emerald-700` (:388): an error shown in the success colour, raw text. | `Note` with tone bad and a plain line. |
| 5 | src/views/backlinks/ImportBacklinksDialog.tsx:593 | §9, §1.1 | med | The error banner is hand-built `border-red-200 bg-red-50 text-red-800` and prints the raw `error` string (:597). Success (:555, :568) and warnings (:580) are also palette boxes (`emerald-50`, `amber-50`). | `Note` tones bad, good and warning with plain wording. |
| 6 | src/views/backlinks/ImportBacklinksDialog.tsx:487 | §1.1 | low | Status icons are `text-amber-500` and `text-emerald-500`. | `text-warning`, `text-good`. |
| 7 | src/views/backlinks/ImportBacklinksDialog.tsx:500 | §10 | med | The file row prints the stored report code: `${TOOL_SHORT[f.tool!]} · ${f.reportType}` ("ahrefs_backlinks"). "couldn't read: <parse note>" (:497) is raw text. | Use the human label from `REPORT_OPTIONS`. |
| 8 | src/views/backlinks/ImportBacklinksDialog.tsx:504 | §5 | med | Up to four old-style `Badge`s per file row (mapped, not backlinks / unrecognized, truncated, capability). | One status `Chip` per file; move the capability text into the row's second line. |
| 9 | src/views/backlinks/ImportBacklinksDialog.tsx:474 | §2.5 | med | The file list is `max-h-[60vh] overflow-y-auto`, with the owner box above and the footer below, inside a dialog that has no max height. On a short window the dialog can run off the screen. [PM: check by eye] | Give the dialog one scrolling body, or limit the list. |
| 10 | src/views/backlinks/ImportBacklinksDialog.tsx:637 | §6 | low | A second copy of the local `PickSelect` (the first is in SourceLibraryDialog), `text-xs` and `py-1`, about 28px tall. | Shared `Select`. |
| 11 | src/views/backlinks/ImportBacklinksDialog.tsx:438 | §1.3 | low | The progress card is `p-5` (cards are `p-4`). | `p-4`. |
| 12 | src/views/backlinks/ImportBacklinksDialog.tsx:330 | §4.3 | low | The "Or paste a list of links" block is a hand-built bordered box with a toggle button, then a nested form. | A `Section` with a toggle. |
| 13 | src/views/backlinks/ImportBacklinksDialog.tsx:620 | §10 | low | "View reconciliation" and "reconciled into N links" (:309) are jargon. | "View links". |
| 14 | src/views/backlinks/ImportBacklinksDialog.tsx:441 | §1.2 | low | The progress percentage has no `tabular-nums`, so the number jitters while it counts. | Add `tabular-nums`. |
| 15 | src/views/backlinks/ImportBacklinksDialog.tsx:727 | §7 | low | The "Map columns" toggle is a raw full-width `<button>`, `text-xs`. | `Button variant="ghost" size="sm"`. |

## Detail sheet — `src/views/backlinks/DetailSheet.tsx` (11 issues)
Files read: DetailSheet.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/DetailSheet.tsx:164 | §7.3 | high | "Verify this link" runs index checks plus live checks with `verifyLinks(…, "both")`, and the index check is the paid DataForSEO step. The button shows no cost and one click starts it. | `ConfirmCost label="Verify this link" cost="about $x.xx"`. |
| 2 | src/views/backlinks/DetailSheet.tsx:422 | §7.3 | high | "Check (10 units)" and "Re-check (N units)" (:431, :444) spend Ahrefs units on the first click. There is no second click, and the cost is in "units", not money. | `ConfirmCost` with "about $x" (or "N units · about $x"), then "Yes, check". |
| 3 | src/views/backlinks/DetailSheet.tsx:194 | §9, §1.1 | med | The error is a raw `e.message` in `text-destructive`. Also :517 and :542 (`text-amber-700` "Check failed") and :572 (`role="alert" text-amber-700` with `res.firstError`). | `Note tone="bad"` or "warning", plain line, raw text in `title`. |
| 4 | src/views/backlinks/DetailSheet.tsx:403 | §1.1 | med | Palette `text-emerald-700` for the "already on file" line (:403) and the status note (:567). | `text-good` or `Note tone="good"`. |
| 5 | src/views/backlinks/DetailSheet.tsx:353 | §10 | med | `checkedAtLabel` uses `toLocaleDateString(...)`, `agoLabel` is a local "N days ago", and Timeline dates (:327-328) print the raw string. | `fmtDate` and `fmtAgo`. |
| 6 | src/views/backlinks/DetailSheet.tsx:745 | bug, §1.3 | low | The pin button is icon-only with `title` but no `aria-label` or `aria-pressed`, `p-1` (tiny hit area), bare `rounded`. | `Button size="icon"` (or sm) with `aria-label` and `aria-pressed`. |
| 7 | src/views/backlinks/DetailSheet.tsx:627 | §6 | low | A bare `<textarea>` in `AddLinksBox`, and its result note (:636) is a truncated grey `<span>`, so an error message may be cut off with no `title`. | `Input`/`Textarea` and a `Note`. |
| 8 | src/views/backlinks/DetailSheet.tsx:312 | §5 | low | The old `Badge variant="danger"` for Spam. | `Chip variant="bad"`. |
| 9 | src/views/backlinks/DetailSheet.tsx:42 | §6, §4.3 | low | Local `Field` (label left, value right) and `Section` (`h4 uppercase`) share names with the shared parts but are different components. | Rename to `DetailRow`/`DetailSection`, or use the shared ones. |
| 10 | src/views/backlinks/DetailSheet.tsx:678 | §4.3 | low | "Track work for this domain" is a hand-built bordered bar holding two buttons. | A heading plus the two buttons inside a `Section`. |
| 11 | src/views/backlinks/DetailSheet.tsx:420 | §10 | low | "Reuse (0 units)" and "Re-check (N units)" are jargon. | "Use saved result" and "Check again · about $x". |

## Report — `src/views/backlinks/ReportModal.tsx` (5 issues)
Files read: ReportModal.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/ReportModal.tsx:147 | §9 | med | `window.alert` is used when the browser blocks the report tab. | An inline `Note tone="warning"` in the dialog. |
| 2 | src/views/backlinks/ReportModal.tsx:315 | §7 | low | The two options are hand-built clickable cards (`p-4 shadow-soft`), not buttons or `ActionCard`. The disabled state is only opacity, and nothing explains why until a line shows below (:352). | `Button` rows or `ActionCard`. |
| 3 | src/views/backlinks/ReportModal.tsx:158 | §10 | low | The coverage percentage is `Math.round(x * 100)%` (not `fmtPct`) and the date is a local ISO `today()`. | `fmtPct`, `fmtDate`. |
| 4 | src/views/backlinks/ReportModal.tsx:256 | §10 | low | The client-facing report uses internal words: "Backlink reconciliation report", "Portfolio at a glance" (for one client), "crawler link(s)", "force-indexing", and snake_case CSV headers (:69-90). | Plain headings: "Backlink report", "At a glance"; "tools" instead of "crawler"; Title-style CSV headers. |
| 5 | src/views/backlinks/ReportModal.tsx:301 | §9 | low | There is no loading line while `linksLive` is undefined: both buttons are just disabled. | Show "Loading links…". |

## Shared columns for the Domains tab — `src/views/backlinks/columns.tsx` (5 issues)
Files read: columns.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/backlinks/columns.tsx:499 | §3.3 | med | Domain column widths off the scale: 260 (:499), 320 (:546), 152 (:592), 90 (:610, :640, :669), 100 (:621, :631), 76 (:719, :779), 96 (:747), 112 (:759), 190 (:701). | `COL_W` presets; one primary column first. |
| 2 | src/views/backlinks/columns.tsx:725 | §5, §1.1 | med | The Spam chip is a hand-built `border-red-300 bg-red-50 text-red-700` with `dark:` variants, placed next to a toggle button in the same cell. | `Chip variant="bad"` and put the toggle in the row menu or detail sheet. |
| 3 | src/views/backlinks/columns.tsx:745 | §3.4 | med | Four action columns per domain row (Checked, Source, plan, and the Spam toggle in the Spam column), each a small button or pill (width 96/112/76/76). The row is packed and the buttons repeat on every row. | One "Actions" column with a menu; keep the status in a separate column. |
| 4 | src/views/backlinks/columns.tsx:764 | §5, §1.1 | med | `AddToSourcesButton` draws a category chip from the 12-hue `categoryTone` palette (see Sources #17) in every row, so the Domains table shows a rainbow of coloured chips. | Neutral `Chip variant="tag"`. |
| 5 | src/views/backlinks/columns.tsx:512 | §3.4 | low | The domain with no usable link has no `title` for its truncated host. | Add `title={host}`. |

## Link Marketplace — `src/views/LinkMarketplace.tsx` (80 issues)
Files read: LinkMarketplace.tsx, marketplace/columns.tsx, marketplace/VendorDetailSheet.tsx, marketplace/ImportConfirmDialog.tsx, marketplace/ImportRunPanel.tsx, marketplace/ImportDropZone.tsx, marketplace/TagFilterBar.tsx, marketplace/TagPicker.tsx, marketplace/VendorPricingEditor.tsx, marketplace/VendorReject.tsx, marketplace/VendorStar.tsx (plus the guide, shared parts and RankTracker for reference)

### The page (src/views/LinkMarketplace.tsx)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/LinkMarketplace.tsx:1473 | §3.6 | high | The vendor table has about 1,260 px of visible columns and no phone cards below 1100 px, so at 800 and 375 it scrolls sideways inside its box; the domain column is not `sticky`, so the name scrolls away from the numbers. | Below `TABLE_MEDIA` render `PhoneCards` (domain title, 2-col stats, Open); at least make the domain column sticky. |
| 2 | src/views/LinkMarketplace.tsx:1473 | §3.7 | high | The DataTable is not inside `TableFrame`: no loading skeleton (`all` is `[]` until `useVendorRows` lands, so a first load looks like an empty table), no `EmptyState` with an import action for "no vendors yet", no error line. | Wrap in `TableFrame` with `loading={liveRows === undefined}` and `empty={{ …, action: Import }}`. |
| 3 | src/views/LinkMarketplace.tsx:1473 | §3.1 | high | Table height is whatever is left of the window (`min-h-0 flex-1`), not "as tall as its rows up to 12": with 3 vendors (or a filtered tab with 2) it is a tall empty box, with banners showing it is squeezed. [PM: check by eye at 1280x800 on a small tab and at 800 with a result and a resume banner showing] | `TableFrame` gives the height; drop `flex-1`, let the page scroll. |
| 4 | src/views/LinkMarketplace.tsx:1430 | §2.2 / §3.5 / §2.6 | high | The seven status filters (All, Available, Shortlisted, Contacted, Purchased, Rejected, Needs data) are hand-built pill buttons: not `Tabs`, `Segmented` or `PresetChips`. The choice is kept through `setFilter`, not `useScreenTab`, so back/forward do not follow it; the buttons have no `aria-pressed`. | Use one shared control (PresetChips-style with "All" first and counts, or `Tabs` with `useScreenTab`) and add `aria-pressed`/`role="tab"`. |
| 5 | src/views/LinkMarketplace.tsx:1452 | §1.1 | med | The "Needs data" pill is amber palette (`border-amber-400 bg-amber-100 text-amber-800`, `border-amber-200 bg-amber-50`) and set apart with `ml-1`. | Use `warning`/`warning-soft` tokens inside the shared filter control. |
| 6 | src/views/LinkMarketplace.tsx:1391 | §9 | med | The result report of a run is a bare grey `div role="alert"` at `text-xs`, one run-on paragraph, the same look for success and failure; a success is announced as an alert. | Use `Note` (good/info/bad, `text-sm`), one or two sentences, put the detail behind the domain list. |
| 7 | src/views/LinkMarketplace.tsx:912 | §9 | med | Raw `err.message` is shown to the user in the result line (also 977, 1023, 1100, 1147, 1195), prefixed "Import failed:". | Say what to do ("That file couldn't be read. Check it is an Ahrefs CSV and drop it again.") and keep the raw text in `title`. |
| 8 | src/views/LinkMarketplace.tsx:1350 | §7.3 | med | "Force re-check — also spend quota on domains already priced…" is a loose `text-xs` checkbox floating between the header and the filters; it is a spending switch for two buttons far from it, and the same checkbox is shown again in the Look up dialog (L460) and mentioned in the confirm dialog. | Show it once, inside the Refresh/Look up dialog beside the cost. |
| 9 | src/views/LinkMarketplace.tsx:1328 | §2.1 / §10 | med | Header has five controls (Verify settings, Import, Look up domains, Refresh…, Add vendor); the Refresh label changes with state and reads "Refresh filtered from LinkDetective", so the header wraps to two lines. [PM: check by eye at 1280 and 800] | Move Refresh and Look up into the Import-style menu, or shorten to "Refresh prices". |
| 10 | src/views/LinkMarketplace.tsx:1216 | bug | med | The refresh label puts the raw tab key into the dialog title and the run's stored source name: "Refresh from LinkDetective (needsData) — filtered"; the retry label is `retry-2026-10-14` (L1410). | Use the pill's label ("Needs data") and a plain "Retry of failed domains". |
| 11 | src/views/LinkMarketplace.tsx:386 | §2.5 | high | The expanded domain list is a box scrolling inside the page (`max-h-40 overflow-auto`) with `bg-white` and `font-mono text-[11px]`; a long not-found list (thousands of domains) is read through a 160 px window. | Show a count with Copy / Download only, or page the list; drop the inline scroller. |
| 12 | src/views/LinkMarketplace.tsx:279 | §1.1 / §9 | med | `DomainListBanner` is its own alert box coloured by a palette table (amber-/emerald- border, bg, text, hover) instead of `Note`. | Render with `Note tone="warning"` / `"good"` and `actions`. |
| 13 | src/views/LinkMarketplace.tsx:363 | §7.2 / §1.3 | med | Copy list / Download .csv are hand-built `rounded border px-2 py-1` buttons (bare `rounded`, not h-8), and the Dismiss X (L376) has no hit area. | `Button variant="outline" size="sm"` and `size="icon"` for dismiss. |
| 14 | src/views/LinkMarketplace.tsx:335 | bug | low | `setTimeout(() => setCopied(false), 2000)` has no cleanup, so it can set state after the banner is gone. | Keep the id in a ref and clear it in an effect cleanup. |
| 15 | src/views/LinkMarketplace.tsx:249 | §6 | med | The Add a vendor input has only a placeholder (no `Field` label), the error is a bare `text-xs text-destructive` under it. | `Field label="Domain" error={error}` around `Input`. |
| 16 | src/views/LinkMarketplace.tsx:453 | §6 | med | The Look up textarea is hand-styled (`rounded-md border bg-background px-3 py-2`) with no label or help text slot. | `Field` + a shared textarea style; help text under it. |
| 17 | src/views/LinkMarketplace.tsx:446 | §10 | low | Dialog description is four sentences with "quota" and "Force re-check"; a hint is one sentence. | "One domain per line. New ones are added; known ones are skipped." |
| 18 | src/views/LinkMarketplace.tsx:495 | §10 | low | Result copy is jargon and hedged plurals: "domain(s)", "batch(es)", "row(s)", "sheet(s)", "quota remaining", "DR/Traffic value(s) shared with Backlinks as imported data" (also 525, 534, 959, 1095, 1127-1139), joined into one long sentence. | Real plurals, one fact per sentence, say "lookups left" not "quota". |
| 19 | src/views/LinkMarketplace.tsx:1325 | §7.3 | low | Look up domains and Refresh spend LinkDetective quota but neither button shows a cost; the cost appears only in the next dialog, in "quota" not money, and the second click is the dialog's Run. The guard works; the format differs from `ConfirmCost`. | Move to `ConfirmCost` when touched; show "N lookups" on the first button once the plan is known. |
| 20 | src/views/LinkMarketplace.tsx:1248 | §1.4 | low | Icons given `className="h-4 w-4"` inside `Button` (1248, 1293, 1295, 1326, 1338, 1344, 475); a Button sizes its own. | Drop the classes. |
| 21 | src/views/LinkMarketplace.tsx:1235 | §2.3 | low | The page root applies `fillViewClass` to its own `div` instead of `<FillView>`. | Use `FillView`. |
| 22 | src/views/LinkMarketplace.tsx:1473 | §3.4 | low | Rows open a sheet but there is no hint under the table ("Click a row to open it"). | Add the hint line. |

### Table columns (src/views/marketplace/columns.tsx)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 23 | src/views/marketplace/columns.tsx:156 | §5 / §3.4 | med | Status uses the old `Badge` (variants `default` = solid primary for Shortlisted, `warning`, `success`, `danger`) on every row; in every tab but All the whole column says the same word (all "Shortlisted", all "Rejected"). | `Chip`, and hide or mute the column when a single status tab is open. |
| 24 | src/views/marketplace/columns.tsx:137 | §5 / §1.2 | med | A second badge in the domain cell: "needs data", `text-[10px]` amber-100/amber-700, lowercase, on every row of the Needs data tab (repeats the tab name) and beside the Status chip elsewhere. | Show it only outside the Needs data tab, as `Chip variant="warning"` or a muted line. |
| 25 | src/views/marketplace/columns.tsx:202 | §1.1 / §3.4 | med | The "live check" mark is a `●` in `text-[10px] text-emerald-600` appended after the number (also 221): colour is the only signal (meaning only in a hover title), and it shifts the digits of live rows left of non-live rows in a right-aligned column. [PM: check by eye] | Put a fixed-width mark before the number (or a "Checked" column) in `text-good`, with words in the title. |
| 26 | src/views/marketplace/columns.tsx:27 | §10 | med | Money and dates are formatted with `toLocaleString` / `toLocaleDateString` (27, 49, 267), "N days ago" is rebuilt by hand (44-50). | `fmtMoney`, `fmtDate`, `fmtAgo`. |
| 27 | src/views/marketplace/columns.tsx:89 | §3.3 | med | Star and Reject columns are `size: 56` (also 112); `COL_W.narrow` is 72. | `size: COL_W.narrow`. |
| 28 | src/views/marketplace/columns.tsx:120 | §3.3 | med | Domain (the main column) is `size: 220` and third in order behind two icon columns; a table's one `primary` column is first and 360. Notes (322) is 220, Tags (288) 180. | Domain first at `COL_W.primary`, tags/notes `COL_W.text`; the star pair after it. |
| 29 | src/views/marketplace/columns.tsx:153 | §3.3 | med | Other widths off the scale: Status 120, Min/Avg/Median/Ref domains 100, DR/Sellers/Contacts 90 (lines 153, 163, 172, 181, 192, 230, 239, 248). | `COL_W.status` for Status, `COL_W.number` for the numbers. |
| 30 | src/views/marketplace/columns.tsx:82 | §1.1 | med | Header icons are palette colours (`fill-amber-600 text-amber-600`, `fill-red-600 text-red-600` at 108), always filled so the header reads as a legend. | Tokens (`text-warning` / `text-bad`) or plain muted icons with the label in the title. |
| 31 | src/views/marketplace/columns.tsx:250 | §3.4 | med | Contacts shows `0` when a vendor has none; an empty value is `—`. | `row.original.contacts.length \|\| undefined` into `fmtNum`. |
| 32 | src/views/marketplace/columns.tsx:309 | §5 / §1.3 | low | Tag chips are hand-built (`rounded bg-secondary px-1.5 py-0.5 text-[11px]`, bare `rounded`). | `Chip variant="tag"`. |
| 33 | src/views/marketplace/columns.tsx:135 | §3.4 | low | The domain truncates but the span has no `title` with the full text (the title is on the badge only). | `title={unicodeHost(v.domain)}`. |

### Vendor detail sheet (src/views/marketplace/VendorDetailSheet.tsx)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 34 | src/views/marketplace/VendorDetailSheet.tsx:542 | §6 | high | Bare `<select>` for Status with its own `selectClass` (L33). | `Select` from `ui/field` inside a `Field`. |
| 35 | src/views/marketplace/VendorDetailSheet.tsx:151 | §7.3 | high | "Check (10 units)" spends Ahrefs units on one click (also "Re-check (10 units)", L138): cost is on the button but there is no second click, and the cost is "units", not money. | `ConfirmCost` with the cost in dollars (units in `title`). |
| 36 | src/views/marketplace/VendorDetailSheet.tsx:98 | §10 | med | Jargon on buttons and notes: "Reuse (0 units)", "Re-check (free)", "N units saved", "reusing it costs nothing". | "Use saved value" / "Check again · about $x"; one meaning per button. |
| 37 | src/views/marketplace/VendorDetailSheet.tsx:290 | §9 / §1.1 | med | Check result and error are bare `text-xs` paragraphs in `text-emerald-700` / `text-amber-700`; the error is the raw `e.message` (L208). | `Note tone="good"` / `"bad"` with a plain sentence. |
| 38 | src/views/marketplace/VendorDetailSheet.tsx:344 | §9 | med | Tag save failure prints "Couldn't save tags — {raw message}" in `text-destructive` (raw error also at L337). | `Note tone="bad"`: "Couldn't save the tags. Try again." |
| 39 | src/views/marketplace/VendorDetailSheet.tsx:419 | bug | med | The remove-contact icon button has `title` but no `aria-label`, a 14 px hit area, and deletes at once with no second click. | `aria-label`, `size="icon"`, two-step (`ConfirmCost variant="destructive"`). |
| 40 | src/views/marketplace/VendorDetailSheet.tsx:439 | bug | med | The add-contact `+` is an icon-only `Button` with no `aria-label` or `title`. | Add both, or label it "Add". |
| 41 | src/views/marketplace/VendorDetailSheet.tsx:431 | §2.5 / §6 | med | Add-contact row is `flex gap-2` with a `w-28 shrink-0` input, an input and a button, no `flex-wrap`, labelled by placeholders only; it can run past the sheet at 375. [PM: check by eye at 375] | `flex-wrap`, `Field` labels, stack on a phone. |
| 42 | src/views/marketplace/VendorDetailSheet.tsx:534 | §10 / §1.1 | med | Top of the sheet carries a three-sentence amber-700 paragraph for every no-price vendor ("nothing to outreach on…" plus `needsDataBucketNote`, L457-462), repeated on each one and already said by the table. | One sentence in a `Note tone="warning"`, or nothing. |
| 43 | src/views/marketplace/VendorDetailSheet.tsx:599 | §5 / §1.1 | med | DNS error / Google News are hand-made chips in `bg-red-50 text-red-700` / `bg-emerald-50 text-emerald-700` (the contact badge at L390 is `text-[10px]` emerald-100, same problem). | `Chip variant="bad"` / `"neutral"`. |
| 44 | src/views/marketplace/VendorDetailSheet.tsx:621 | §6 | med | Notes is a bare hand-styled `<textarea>` that saves on blur with no "Saved" signal (Status and Tags also write instantly with no signal). | `Field` + shared textarea, a visible "Saved" note after the write. |
| 45 | src/views/marketplace/VendorDetailSheet.tsx:36 | §2.4 / §6 | med | The file defines its own `Section` and `Field` (Field puts the label left and the value right) beside the shared ones; the pricing editor does the same. | Use the shared `Section` / `Field`. |
| 46 | src/views/marketplace/VendorDetailSheet.tsx:531 | §10 | med | Dates use `toLocaleDateString` (L60, L531, no format at 531) and "3 days ago" is rebuilt by hand (L64). | `fmtDate`, `fmtAgo`. |
| 47 | src/views/marketplace/VendorDetailSheet.tsx:592 | §10 | low | "Ref. domains" here, "Ref domains" in the table. | One spelling. |
| 48 | src/views/marketplace/VendorDetailSheet.tsx:133 | §1.4 | low | Spinners with `h-4 w-4` inside `Button` (133, 146, 159, 440). | Drop the classes. |

### Import confirm dialog (src/views/marketplace/ImportConfirmDialog.tsx)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 49 | src/views/marketplace/ImportConfirmDialog.tsx:207 | §1.2 | med | The cost figure is `text-3xl` (expensive) or `text-xl`, both off the type scale. | `text-2xl font-semibold tabular-nums`. |
| 50 | src/views/marketplace/ImportConfirmDialog.tsx:178 | §1.1 | med | The "expensive" state is all amber palette: `border-2 border-amber-400` dialog, `bg-amber-50` box (205), amber ack box (372), amber hint (396), and the Run button forced to `bg-amber-100 text-amber-900` (407). | `warning` tokens / `Note tone="warning"`; keep the Run button a normal variant. |
| 51 | src/views/marketplace/ImportConfirmDialog.tsx:203 | §10 / §1.2 | med | Seven stacked boxes and about fifteen sentences with "upstream call", "throughput", "quota", "overdraw", "batch", much of it `text-[11px]` paragraphs (212, 222, 229, 317). The one fact that matters (what it will spend, from what is left) is buried. | Lead with one line "This uses N lookups; M left"; fold the file breakdown into a small `table`/list and the rest behind one "Details". |
| 52 | src/views/marketplace/ImportConfirmDialog.tsx:413 | §7.3 | low | The paid Run is `Run — spend N quota` plus a separate acknowledge checkbox above it: not the `ConfirmCost` pair, and the cost is in quota, not money. | Keep the guard; word it `Run · N lookups` and use `ConfirmCost` when touched. |
| 53 | src/views/marketplace/ImportConfirmDialog.tsx:295 | §1.3 | low | Checkboxes are `h-3.5` (301) in one place and `h-4` (338, 378) in another, and the re-ask label uses bare `rounded border-dashed`. | One checkbox size; `rounded-lg`. |
| 54 | src/views/marketplace/ImportConfirmDialog.tsx:51 | §10 | low | `relativeTime` is rebuilt by hand. | `fmtAgo`. |
| 55 | src/views/marketplace/ImportConfirmDialog.tsx:352 | §1.2 | low | A whole sentence ("Tags to apply to every vendor this import touches") is set as an uppercase group heading. | Sentence case `text-sm font-medium` label. |

### Import progress, resume and failure panels (src/views/marketplace/ImportRunPanel.tsx)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 56 | src/views/marketplace/ImportRunPanel.tsx:277 | §7.3 | high | "Resume — spend up to N quota" spends on a single click (`onResume` starts the run); no second click. | `ConfirmCost` ("Resume · up to N lookups" → "Yes, resume"). |
| 57 | src/views/marketplace/ImportRunPanel.tsx:347 | §2.5 | high | The failed-batch list is a box scrolling inside the page (`max-h-32 overflow-auto`). | Show the first few and "and N more", or a count only; no inner scroller. |
| 58 | src/views/marketplace/ImportRunPanel.tsx:234 | §1.1 / §9 | med | Resume banner and failure summary are hand-built amber boxes (`border-amber-300 bg-amber-50 text-amber-900`, 342, button overrides 273, 290, 364, text 184); the resume offer is `role="alert"`, so it is announced on every page load. | `Note tone="warning"` with `actions`. |
| 59 | src/views/marketplace/ImportRunPanel.tsx:195 | §10 | med | The progress line shows "p50 3.2s/batch, p95 …" with `.toFixed(1)`: statistician's jargon for a shop owner. | "About 3 seconds a batch", via a shared number helper, or drop it. |
| 60 | src/views/marketplace/ImportRunPanel.tsx:99 | §9 / §1.2 | med | Progress panels are four to six lines of `text-xs` with long sentences (L121, L198) in a tinted box that is neither a `Note` nor a card. | One line of status, a bar, one meta line. |
| 61 | src/views/marketplace/ImportRunPanel.tsx:151 | §10 | low | "batch(es)", "domain(s)", "client-side", "ACTIVE in another tab" (151, 246, 251, 258, 359). | Plain plurals and words. |
| 62 | src/views/marketplace/ImportRunPanel.tsx:285 | §7.3 | low | Discard is a hand-built two-step with "Yes, discard" / "Keep it" and an outline button, not `ConfirmCost variant="destructive"` ([Yes, discard] [Cancel]). | Use `ConfirmCost`. |

### Drop overlay, tag filter, tag picker, pricing editor, star and reject
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 63 | src/views/marketplace/TagFilterBar.tsx:149 | §7.2 / §10 | med | "clear" is a hand-built `rounded border px-2 py-1 text-xs` button, lowercase, bare `rounded`. | `Button variant="ghost" size="sm"` "Clear". |
| 64 | src/views/marketplace/TagFilterBar.tsx:84 | §7.1 | low | An active tag filter uses the primary `default` variant, a second solid primary on a screen whose header already has "Add vendor". | `variant="secondary"` for the "on" state. |
| 65 | src/views/marketplace/TagPicker.tsx:82 | §5 | med | Every preset and every tag in use is shown as a hand-built toggle pill (`rounded-full border px-2.5 py-1 text-xs`, a contrast hack on the border); the list is unbounded, so in the import dialog and the sheet it can run to dozens of pills. [PM: check by eye with a vendor set that has 30+ tags] | Presets as `Chip`/`Segmented`, the rest behind a search or a `Select`. |
| 66 | src/views/marketplace/TagPicker.tsx:124 | bug | med | The add-tag `+` is an icon-only `Button` with no `aria-label` or `title`. | Add both. |
| 67 | src/views/marketplace/TagPicker.tsx:129 | §5 / §1.2 | low | A "Selected" row repeats the tags already highlighted above (hand-built `rounded` chips at `text-[11px]`, uppercase `text-[11px]` label) and the Input is `h-8 text-xs` where inputs are h-9 (L122). | Show selected only once; `Chip variant="tag"` with a remove control; default Input size. |
| 68 | src/views/marketplace/VendorPricingEditor.tsx:112 | §6 | med | Each price field has its label beside the input (`flex justify-between`) and an `h-8 w-28` input. | `Field` with the label above, default input height. |
| 69 | src/views/marketplace/VendorPricingEditor.tsx:142 | §9 / §6 | low | Error is `text-[11px] text-destructive`; a write failure shows the raw `err.message` (L102) and logs `console.error` (L103). | `Field error="…"`; plain message. |
| 70 | src/views/marketplace/VendorPricingEditor.tsx:107 | bug | low | `justSaved` is computed from `Date.now()` during render and nothing re-renders after 2 s, so "Saved." stays until something else changes. | Clear it with a timeout (with cleanup). |
| 71 | src/views/marketplace/VendorPricingEditor.tsx:149 | §10 | low | Two-sentence help in `text-[11px]` ("Enter or click away to save; Esc cancels. Clearing a box sets it back…"). | One sentence, `text-xs`. |
| 72 | src/views/marketplace/VendorReject.tsx:116 | §1.1 | med | A failed save changes the thumb to red and puts the message only in `title`/`aria-label`: colour is the only visible signal. | Show a short visible note beside the row or in the sheet. |
| 73 | src/views/marketplace/VendorReject.tsx:123 | §1.1 | med | The rejected state is `text-red-600 hover:text-red-700` / `hover:text-red-600` and the error `text-destructive`. | `text-bad`. |
| 74 | src/views/marketplace/VendorReject.tsx:114 | §1.3 | low | Bare `rounded` (also VendorStar.tsx:195). | `rounded-md`. |
| 75 | src/views/marketplace/VendorStar.tsx:197 | §1.1 | med | Same as Reject: a failed save is only a colour change; the message lives in the tooltip. | A visible note. |
| 76 | src/views/marketplace/VendorStar.tsx:210 | §1.1 | med | The starred state is `text-amber-600 hover:text-amber-700` / `hover:text-amber-600`; no token means "shortlisted" (the ★ token `main` means main keyword). | Add a token for it (guide note) or use `text-warning`. |
| 77 | src/views/marketplace/VendorStar.tsx:164 | bug | low | Handled save failures also call `console.error` (also VendorReject.tsx:99), noise for a state the row already shows. | Drop the logs. |
| 78 | src/views/marketplace/ImportDropZone.tsx:230 | §1.1 | low | The "N files selected" warning is `text-amber-700`. | `text-warning`. |
| 79 | src/views/marketplace/ImportDropZone.tsx:221 | §1.4 | low | The drop icon is `h-8 w-8`; the largest on the scale is 24. | `ICON.empty`. |
| 80 | src/views/marketplace/ImportDropZone.tsx:158 | §10 | low | Refusal and hint copy: "pre-flight", "quota cost", a three-sentence `text-xs` hint (224-228). | One plain sentence each. |

## Link Plan — `src/views/LinkPlan.tsx` (65 issues)
Files read: src/views/LinkPlan.tsx, src/views/linkplan/{ChecksList,KitAuthors,KitCopy,KitData,KitPanel,LinkCosts,LinkResults,LinkmapRevisions,PlannedPlacementField}.ts(x), src/components/{LinkmapPanel,LinkmapScore,SitePlan}.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/LinkPlan.tsx:404 | §3.1, §3.7 | high | The DataTable is not in `TableFrame`; it sits in a `min-h-0 flex-1` div (:396) under a budget card, two LinkMap cards, a form and a filter row, so its height is whatever is left of the FillView (can shrink to nothing or leave a tall empty box). No loading state: while `items` is undefined the page shows "No links planned" (:397). [PM: check by eye] | Wrap in `TableFrame rows={rows.length} density="twoLine" loading={!items} empty={...}` and drop the flex-1 wrapper. |
| 2 | src/views/LinkPlan.tsx:412 | §3.2 | high | `rowHeight={60}` is not a preset. Target page (path + evidence line), Anchor (text + type), Last check (two lines) and the LinkMap cell (value, ROI, caveats: up to 3 lines, :421 of LinkmapScore.tsx) all need a second line. [PM: check by eye whether the LinkMap cell overflows 60 px] | `rowHeight={ROW_H.twoLine}` and `density="twoLine"` on the frame. |
| 3 | src/views/LinkPlan.tsx:404 | §3.6 | high | Ten columns (about 1,700 px of `size:`) and no phone cards below 1100 px, so the table scrolls sideways on a phone. | Add `PhoneCards` below `TABLE_MEDIA` with the same columns, search and an "Open" button. |
| 4 | src/views/LinkPlan.tsx:163 | §3.3 | med | Column sizes 270, 200, 150, 90, 140, 170, 260, 190, 90, 100 are off the scale (72/110/140/240/360). The first column should be the one primary column. | Use `COL_W.primary` (target), `COL_W.text`, `COL_W.number`, `COL_W.status`, `COL_W.narrow`. |
| 5 | src/views/LinkPlan.tsx:223 | §6 | med | Bare `<select>` for Status in every row, hand-sized `h-7` and coloured by `STATUS_TONE`. | Use `Select size="sm"` (or a `Chip` plus a menu); one colour meaning per status. |
| 6 | src/views/LinkPlan.tsx:344 | §6 | med | Bare `<select>` for the month in the page header. | `Select` from `ui/field`. |
| 7 | src/views/LinkPlan.tsx:531 | §6 | med | Two more bare selects in AddLinkForm (:531 anchor type, :545 placement), hand-styled `h-9 rounded-md border bg-background`. | Use `Select`. |
| 8 | src/views/LinkPlan.tsx:524 | §6 | med | AddLinkForm is one long wrapping row of eight fields with hand-built label spans (no `Field`, no help or error text) and "Cancel" as an outline button next to a primary Add. | Use `Field` in a `grid sm:grid-cols-2 gap-3`, Cancel as `ghost`, a foot bar with Add on the right. |
| 9 | src/views/LinkPlan.tsx:568 | bug | med | `onClick` does `try { await addLinkPlanItem(...) } finally {...}` with no `catch`: a failed add is an unhandled promise rejection and nothing is shown. | Catch and show a `Note tone="bad"` saying what to do. |
| 10 | src/views/LinkPlan.tsx:60 | §1.1 | med | `STATUS_TONE` uses palette colours (`sky-100`, `indigo-100`, `emerald-100`, `amber-100`, `rose-100`) and `dark:` variants; `cancelled` is a strike-through pill. | Map statuses to `Chip` variants (good/warning/bad/info/neutral). |
| 11 | src/views/LinkPlan.tsx:88 | §1.1 | med | `LastCheck` colours text with `text-amber-700`, `text-rose-700`, `text-emerald-700` (:88, :89, :94, :96). | Use `text-warning`, `text-bad`, `text-good` or a `Chip`. |
| 12 | src/views/LinkPlan.tsx:81 | §10 | med | Money uses `toLocaleString(... currency)` (:81-82) and the last-check date `toLocaleDateString()` (:87); Budget card repeats `money()`. | Use `fmtMoney` and `fmtDate`. |
| 13 | src/views/LinkPlan.tsx:378 | §9 | med | Own alert box for the order warning, palette `rose-*`/`amber-*` with `dark:`, and a hand-built underlined "Dismiss". | Use `Note tone="bad"` or `"warning"` with a ghost Dismiss in `actions`. |
| 14 | src/views/LinkPlan.tsx:481 | §1.1 | med | BudgetCard: `text-rose-600` (:481), `bg-rose-500` (:494, :501), `text-amber-700` (:503) as palette colours. | Use `text-bad`, `bg-bad`, `text-warning`. |
| 15 | src/views/LinkPlan.tsx:449 | §4.3 | low | BudgetCard (and AddLinkForm :524) is a hand-built `rounded-lg border bg-card p-4 shadow-soft` box, not a `Card` (`rounded-xl`). | Use `Card` with `p-4`. |
| 16 | src/views/LinkPlan.tsx:337 | §2.2 | med | The page stacks four subjects (budget, LinkMap switch and queue, Site plan cards, the planned-links table) in one FillView; the table, the thing most people came for, is the last and smallest. | Keep the table first; move LinkMap and Site plan to `Tabs` (`useScreenTab`) or below it. |
| 17 | src/views/LinkPlan.tsx:388 | §3.4 | low | Filters (`ByFilterSwitch`, "Show cancelled") sit in their own flex row above the table instead of the table's `toolbarLeft`. | Pass them as `toolbarLeft` (or `Toolbar left`). |
| 18 | src/views/LinkPlan.tsx:290 | §3.4 | low | "Open kit" repeats in every row and "Open" in the Work item column is a text link: two near-empty columns saying the same thing on each row. | One "Open" action column, or a row click that opens the kit with a hint under the table. |
| 19 | src/views/LinkPlan.tsx:260 | §1.4 | low | Icon sizes off the scale or hand-sized in buttons: `ExternalLink h-3 w-3` (:260), `Plus h-4 w-4` in a Button (:357), `Loader2 h-3 w-3 mr-1` (LinkmapPanel.tsx:134, LinkmapScore.tsx:327 and :372, SitePlan.tsx:188 and :211, LinkCosts.tsx:94), `ClipboardCopy h-3 w-3` (SitePlan.tsx:208), card heading icons `h-4 w-4` (LinkmapPanel.tsx:98, SitePlan.tsx:163). | `ICON.inline` in rows, `ICON.card` for card headings, let `Button` size its own icon. |
| 20 | src/views/linkplan/KitPanel.tsx:216 | §6 | med | Bare selects for anchor type (:216) and author (:244). | Use `Select` inside `Field`. |
| 21 | src/views/linkplan/KitPanel.tsx:211 | §6 | med | Hand-styled bare `<textarea>` (also KitAuthors.tsx:56, SitePlan.tsx:176); labels are bare spans, not `Field`. | Add a shared `Textarea`/`Field` use. |
| 22 | src/views/linkplan/KitPanel.tsx:322 | §9 | med | Save result is a coloured text span (`text-emerald-700` / `text-rose-700`) in the button row, and several lines use `text-amber-700` (:199, :259, :306). | `Note` with tone, one sentence, above the buttons. |
| 23 | src/views/linkplan/KitPanel.tsx:291 | §7 | med | "Add an image" is a hand-built `<label>` styled `rounded-md border px-2 py-1 text-xs` (not h-8). | A `Button size="sm" variant="outline"` that triggers the hidden file input. |
| 24 | src/views/linkplan/KitPanel.tsx:318 | §7.3 | med | "Mark sent" turns the kit into a record that cannot be edited (said at :199) but is one click. | Use `ConfirmCost variant` two-click ("Mark sent" then "Yes, mark sent"). |
| 25 | src/views/linkplan/KitPanel.tsx:311 | §6 | med | Long form (title, HTML article, images, author) has Save kit / Mark ready / Mark sent in a plain row at the end of the scroll; `dirty` is known (:188) but closing the sheet (:33) discards the draft without asking. | Sticky `border-t bg-card p-3` bar with "Unsaved changes" on the left, and a leave guard. |
| 26 | src/views/linkplan/KitPanel.tsx:196 | §10 | low | Raw `item.month` ("2026-10") and raw `stored.status` ("draft") are shown as words. | `monthLabel(item.month)` and a sentence-case label. |
| 27 | src/views/linkplan/KitPanel.tsx:100 | bug | low | `URL.createObjectURL` runs inside `useMemo` (a side effect in render); the cleanup effect (:101) revokes URLs that the memo will not recreate (React StrictMode, or a re-run), so previews can turn blank. | Create and revoke the URLs in one effect keyed on `images`. |
| 28 | src/views/linkplan/KitPanel.tsx:35 | §1.3 | low | Sheet body uses `p-5` and an extra `pr-4` on the editor and again on the footer block (:37, :192): odd double gutter. | `p-4`; drop the `pr-4`s. |
| 29 | src/views/linkplan/ChecksList.tsx:26 | §5 | med | The summary is a bare `rounded` chip with palette colours (`emerald-100`, `rose-100`, `dark:`). | `Chip variant="good"`/`"bad"`. |
| 30 | src/views/linkplan/ChecksList.tsx:32 | §9 | med | Block, warning and not-checked rows are three hand-built alert boxes in palette colours (`rose-300/50/900`, `amber-300/50/900`), plus `text-emerald-600` (:57). A kit with many checks is a stack of loud boxes. | Use `Note` (bad/warning/neutral), one per finding. |
| 31 | src/views/linkplan/KitAuthors.tsx:141 | bug | med | `new URL(s.url).hostname` throws for a profile URL typed without `https://`, which crashes the whole kit sheet during render. | Wrap in try/catch and fall back to the raw text. |
| 32 | src/views/linkplan/KitAuthors.tsx:99 | §9 | med | `text-rose-700` raw `e.message` (and :76 the same for the headshot upload). | `Note tone="bad"` with a plain sentence. |
| 33 | src/views/linkplan/KitAuthors.tsx:66 | §6 | low | Unstyled native `<input type="file">` for the headshot (browser button look). | Hidden input behind a `Button`. |
| 34 | src/views/linkplan/KitCopy.tsx:35 | §7.2 | med | `CopyButton` is a hand-built `h-6 rounded border` button, `text-[11px]`, `border-emerald-400 text-emerald-700` once copied, repeated on every field. | `Button size="sm" variant="ghost"` (h-8) with `text-good` for "Copied". |
| 35 | src/views/linkplan/LinkCosts.tsx:96 | §7 | med | "Attach invoice" is a hand-built `<label>` button (`px-2.5 py-1.5 text-xs`), not h-8. | `Button size="sm" variant="outline"` plus a hidden input. |
| 36 | src/views/linkplan/LinkCosts.tsx:107 | §9 | med | Save result as a coloured text line (`text-rose-600`, `text-emerald-700 dark:`), and `e.message` shown raw (:40, :54). | `Note`. |
| 37 | src/views/linkplan/LinkResults.tsx:49 | §3.1, §3.2 | med | Raw `<table>` with `py-1.5` rows (about 32 px, under 44), inside `overflow-x-auto`; each cell is "12 -> 20 (+40%)" so three columns are wide for a sheet at 375 px. It is a short fixed grid, but it breaks the row height. [PM: check by eye at 375] | Same classes as DataTable rows (44 px) or stack each window as a labelled mini-card on a phone. |
| 38 | src/views/linkplan/LinkResults.tsx:65 | §1.1 | med | `text-emerald-600` / `text-rose-600` for change colours (:65, :71), `text-rose-600` for the error (:150), `bg-amber-50 text-amber-900 dark:` label (:158). | `text-good` / `text-bad` / `Note`. |
| 39 | src/views/linkplan/LinkResults.tsx:43 | §10 | low | Local `fmtPct`/`fmtPos` shadow the shared helpers; clicks and impressions are raw numbers (:65, :68); ISO dates shown raw (:148, :171). | `fmtInt`, `fmtPct`, `fmtPos`, `fmtDate`. |
| 40 | src/views/linkplan/LinkmapRevisions.tsx:78 | §1.1, §9 | med | The whole card is a palette box (`border-sky-300 bg-sky-50 dark:...`), with `text-amber-700` / `text-emerald-700` messages (:101, :106). | `Note tone="info"` with actions; `Note` for the message. |
| 41 | src/views/linkplan/LinkmapRevisions.tsx:92 | §2.5 | med | `<pre className="max-h-64 overflow-y-auto">` is a box scrolling inside a box (inside the sheet's own scroller). | Show the text whole, or let only the sheet scroll. |
| 42 | src/views/linkplan/LinkmapRevisions.tsx:10 | §10 | low | `n.toFixed(2)` for a score in a view. | Use a shared number helper. |
| 43 | src/views/linkplan/LinkmapRevisions.tsx:41 | bug | low | `load()` sets state after the sheet may have closed (no cleanup flag). | Add a `live` guard in the effect. |
| 44 | src/views/linkplan/PlannedPlacementField.tsx:14 | §6 | med | Bare `<select>` (hand-sized `h-9`) that saves on change with no sign that it saved (only an error shows). | `Select` and a short `Note` "Saved". |
| 45 | src/views/linkplan/PlannedPlacementField.tsx:36 | §9 | med | `text-red-700` raw `e.message`. | `Note tone="bad"`. |
| 46 | src/components/LinkmapPanel.tsx:117 | §5 | med | Hand-built status pills with palette `TONE` (:23-29): four count pills in the header (queued / claimed / done / failed) plus one per job row (:148) is more than one chip per cell and loud. | One sentence ("3 done, 1 failed") and `Chip` only for a failure. |
| 47 | src/components/LinkmapPanel.tsx:129 | §9 | med | Error, note and job error are coloured text lines (`text-rose-600`, `text-emerald-700`, `text-rose-700`) and :163 prints the job's raw `j.error`. | `Note` with a plain sentence. |
| 48 | src/components/LinkmapPanel.tsx:19 | §10 | low | Local `ago()` (also LinkmapScore.tsx:39) and `toLocaleTimeString()` (:164). | `fmtAgo`, `fmtDate`. |
| 49 | src/components/LinkmapPanel.tsx:143 | §3, §4.3 | low | Up to 20 jobs as bordered rows inside the card (a list of boxes in a box), each with a chip and Cancel/Retry. | A short `DataTable` or fewer rows with "Show all". |
| 50 | src/components/LinkmapPanel.tsx:137 | §7 | low | "Show the queue" is a hand-built text button. | `Button variant="link"`. |
| 51 | src/components/LinkmapScore.tsx:33 | §1.1, §5 | med | `VERDICT_TONE` palette (`emerald-100`, `amber-100`, `rose-100`, `dark:`) on hand-built pills (:129, :150). | `Chip good/warning/bad`. |
| 52 | src/components/LinkmapScore.tsx:149 | §1.2 | med | `text-lg font-semibold` for the value (off the scale), and `text-[10px] uppercase` on a change-type chip (:251). | `text-2xl` (or plain `text-sm font-semibold`) and `Chip` / `text-[11px]`. |
| 53 | src/components/LinkmapScore.tsx:211 | §2.5 | med | Draft text in `<pre className="max-h-40 overflow-auto">` and `max-h-60` (:216): boxes scrolling inside a box inside the sheet. | Show whole (sheet scrolls). |
| 54 | src/components/LinkmapScore.tsx:183 | §9 | med | `text-rose-600` / `text-amber-700` coloured lines (:140, :154, :183, :316, :330, :361, :375, :426) and the raw failure text `state.failed.error` (:183, :320). | `Note` with a plain sentence. |
| 55 | src/components/LinkmapScore.tsx:39 | §10 | low | Duplicate `ago()`, and `toFixed(2)` for scores (:49). | `fmtAgo`; shared number helper. |
| 56 | src/components/LinkmapScore.tsx:204 | §1.3 | low | Bare `rounded` on the draft `<details>` (and `rounded` at :251). | `rounded-lg` / `rounded-md`. |
| 57 | src/components/SitePlan.tsx:30 | §1.1 | med | `ACTION` tones and card state use palette colours: `rose-100`, `amber-100`, `sky-100` (:31-33), `border-emerald-500 bg-emerald-50` / `border-rose-500 bg-rose-50` (:224), `text-emerald-700`, `text-rose-700`, `text-amber-700`, `text-amber-950` (:235, :236, :248, :260, :289, :298). | Meaning tokens and `Chip`. |
| 58 | src/components/SitePlan.tsx:251 | §5 | med | A solid `bg-rose-600 text-white` band (with a white ring when armed) on each risky page: the loudest element on the screen. | `Note tone="bad"` inside the card, with the second-click text on the button. |
| 59 | src/components/SitePlan.tsx:240 | §1.2 | med | `text-[12px]` (:240, :242) is off the scale. | `text-xs`. |
| 60 | src/components/SitePlan.tsx:176 | §6 | med | Bare hand-styled `<textarea>` and two bare `<input>`s (:180, :184), labels as spans. | `Field` with `Input` and a shared textarea. |
| 61 | src/components/SitePlan.tsx:197 | §9 | med | `text-rose-600` / `text-emerald-700` lines for error and note; error is the raw `e.message` (:57, :124, :138, :151). | `Note`. |
| 62 | src/components/SitePlan.tsx:217 | §4.3 | low | One bordered `rounded-lg` card per page inside the section Card (cards in a card), unpaged: a client with 100 pages is 100 cards. [PM: check by eye with many pages] | Plain rows with a divider, paged; or a `DataTable`. |
| 63 | src/components/SitePlan.tsx:225 | bug | low | A `<button>` that contains `<p>` and `<div>` (invalid HTML); the whole card is one big button. | Use a `div role="button"` pattern or put only the title text in the button. |
| 64 | src/components/SitePlan.tsx:207 | bug | low | `navigator.clipboard.writeText(...).then(...)` has no `catch`/fallback (unhandled rejection on an insecure origin); `CopyButton` has a fallback. | Reuse `CopyButton`'s fallback. |
| 65 | src/components/SitePlan.tsx:27 | §10 | low | `toLocaleString()` for counts (:27) and `toLocaleDateString()` (:291-294). | `fmtInt`, `fmtDate`. |

## Link spend — `src/views/LinkSpend.tsx` (9 issues)
Files read: src/views/LinkSpend.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/LinkSpend.tsx:122 | §3.1 | high | `h-[calc(100dvh-7rem)] min-h-[24rem]` around the DataTable: a pixel/viewport height, so two clients leave a tall empty box. | `TableFrame rows={rows.length} density="compact"`. |
| 2 | src/views/LinkSpend.tsx:41 | §3.3 | med | Column sizes 180 (name), 120, 100, 100, 60, 70, 90, 140 are off the scale; the name column should be the one primary column. | `COL_W.primary` / `number` / `narrow`. |
| 3 | src/views/LinkSpend.tsx:107 | §4.1, §1.2 | med | Four hand-built stat boxes (`rounded-lg border bg-card px-3 py-2`) with `text-lg`. | `StatGrid` + `StatCard`. |
| 4 | src/views/LinkSpend.tsx:124 | §3.7 | med | `EmptyState` is drawn outside a `TableFrame`, and while `projects`/`items` load the rows are empty so "No committed links in this range" flashes. | `TableFrame loading={!items} empty={...}`. |
| 5 | src/views/LinkSpend.tsx:126 | §3.6 | med | Up to nine columns, no phone cards below 1100 px. | Add `PhoneCards`. |
| 6 | src/views/LinkSpend.tsx:133 | bug | med | `setProjectId(r.key); setView("linkplan")`: when `setView` refuses (unsaved-form guard) the client has already been switched. | `if (setView("linkplan")) setProjectId(r.key)` (or switch first only after it returns true). |
| 7 | src/views/LinkSpend.tsx:131 | §3.4 | low | Rows are clickable by client but nothing says so; the vendor view has no click. | Hint under the table: "Click a row to open its Link Plan." |
| 8 | src/views/LinkSpend.tsx:99 | §2.1 | low | Subtitle is two long sentences (not one line). | One short sentence; move the rule to a hint. |
| 9 | src/views/LinkSpend.tsx:111 | §10 | low | `String(total.verifiedLinks)` and the plain count columns (:71-73) skip `fmtInt`; money via `formatMoney` instead of `fmtMoney`. | `fmtInt`, `fmtMoney`. |

## Monthly PR — `src/views/PrReleases.tsx` (19 issues)
Files read: src/views/PrReleases.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/PrReleases.tsx:468 | §3 | high | The placements list is a raw `<table>` (ten columns, `min-w-[64rem]`, `py-1.5` rows under 44 px, `align-top`, no sort/search/export, empty case handled by hiding it). Same facts repeated on every row ("independent", "not run", status). | Use `DataTable` in `TableFrame` with `COL_W`, one status chip, and show repeated values once above the table. |
| 2 | src/views/PrReleases.tsx:467 | §3.6, §2.5 | high | The table shows from `md` (768 px) but is 1024 px wide, so at 800 px it scrolls sideways inside its box; the phone list only covers below 768. | Switch at `TABLE_MEDIA` (1100) with `PhoneCards`. |
| 3 | src/views/PrReleases.tsx:424 | §3.6 | low | The phone list is hand-built (`p-2.5`, a nine-row `dl`) instead of `PhoneCards` (title, 2-column grid, "Open"). | Use `PhoneCards`. |
| 4 | src/views/PrReleases.tsx:126 | §2.2 | med | Version switch is a row of hand-built bordered buttons with a chip inside each, not `Tabs`/`Segmented`; the open version is not kept via `useScreenTab`. | `Tabs` (label "Version 2", status in the content, not a chip in every tab). |
| 5 | src/views/PrReleases.tsx:32 | §1.1, §5 | med | `STATUS_TONE` palette (`emerald-100`, `sky-100`, `indigo-100`) on bare `rounded` chips showing raw lowercase "draft/approved" (:133, :212). | `Chip` with a sentence-case word. |
| 6 | src/views/PrReleases.tsx:40 | §1.1 | med | `STATE_LABEL` and other text colours are `text-emerald-700`, `text-amber-700`, `text-rose-700` (:41-47, :258, :287, :288, :318, :324, :417, :421, :451, :453, :506, :507). | `text-good`, `text-warning`, `text-bad`. |
| 7 | src/views/PrReleases.tsx:219 | Claude mark | med | Old text badge "written by Claude". | `<ClaudeBadge row={release} />` (✦). |
| 8 | src/views/PrReleases.tsx:277 | §7.3 | med | Approve locks the copy for good but asks with `window.confirm`. | `ConfirmCost` two-click ("Approve" then "Yes, approve") with the warnings above it. |
| 9 | src/views/PrReleases.tsx:110 | §6 | med | Bare `<select>` for the month. | `Select`. |
| 10 | src/views/PrReleases.tsx:70 | §6 | med | Own `label()` helper and a `field` class constant for five hand-styled `<textarea>`s (:160, :228, :233, :237, :522); no help/error placement. | `Field` and a shared textarea. |
| 11 | src/views/PrReleases.tsx:241 | §6 | med | One card has three Save buttons (Save draft :243, Save fact check :354, Distribution Save :384), none in a foot bar; `dirty` is tracked but leaving the page discards edits silently. | One sticky Save bar with "Unsaved changes" and `registerNavGuard`. |
| 12 | src/views/PrReleases.tsx:528 | §6 | med | "Published" label sits beside its date input (label beside control). | `Field` with the label above. |
| 13 | src/views/PrReleases.tsx:162 | §9 | med | Errors are `text-rose-700` raw `String(e?.message ?? e)` (:167, :187, :192, :207, :289, :539) and the result note is plain muted text (:545), a very long sentence (:536). | `Note` with a plain sentence. |
| 14 | src/views/PrReleases.tsx:163 | bug | med | "Start the release" (:163) and "New version" (:180) have no busy state: a double click creates two releases/versions. | Disable while the promise is pending. |
| 15 | src/views/PrReleases.tsx:216 | §10 | low | `toLocaleDateString()` for dates (:216, :309, :441, :455, :457, :501, :508, :509). | `fmtDate`. |
| 16 | src/views/PrReleases.tsx:411 | §1.2, §4.1 | low | Summary counts are inline `<b>` (bold) rather than `StatCard`s; counts not via `fmtInt`. | `StatGrid`. |
| 17 | src/views/PrReleases.tsx:152 | §1.3 | low | Cards are `rounded-lg` (:152, :210, :407) not `rounded-xl`; the NewRelease card has no `shadow-soft`. | `Card`. |
| 18 | src/views/PrReleases.tsx:451 | §10 | low | Jargon: "Control test", "answers 200 to anything", "redirects missing pages", "soft-200". | Plain words: "Fake-page check", "Says yes to pages that don't exist". |
| 19 | src/views/PrReleases.tsx:170 | §1.4 | low | `Plus`/`Check` icons `h-4 w-4` placed in Buttons (:170, :190, :280); `ExternalLink h-3 w-3` (:321, :434, :493). | Let `Button` size its icon; `ICON.inline` in rows. |

---

# Group B — Client, visibility and money

## Imports — `src/views/Imports.tsx` (46 issues)
Files read: src/views/Imports.tsx, src/components/{ApiConnections,BacklinkImports,BackupsCard,GscConnect,GscStorageCard,IntegrationTokens,PropertyPicker}.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Imports.tsx:219 | §2.2, §2.4 | med | Eight unrelated cards (Search Console connect, file import, snapshots, Search Console storage, backlinks, API keys, tokens, backups) in one long scroll with no tabs and no `Section`s; the cards are all different widths of padding and style. | `Tabs` (Search Console, Files, Backlinks, Keys and tokens, Backups) with `useScreenTab`, each card in a `Section`. |
| 2 | src/views/Imports.tsx:237 | bug | med | The dropzone is a `div` with `onClick`, no `role`, no `tabIndex`, no key handler: unreachable by keyboard. | Make it a `<button>` or add `role="button" tabIndex={0}` + Enter/Space. |
| 3 | src/views/Imports.tsx:378 | bug, §7.2 | med | Icon-only delete button (`Trash2`) with no `aria-label` or `title`. | `aria-label="Delete snapshot"` and `title`. |
| 4 | src/views/Imports.tsx:147 | §7.3 | med | Deleting a snapshot (removes its rows) uses `window.confirm` (also :108 for another-domain import). | `ConfirmCost variant="destructive"` two-click. |
| 5 | src/views/Imports.tsx:329 | §9, §1.1 | med | Result banners are palette boxes (`border-emerald-200 bg-emerald-50 text-emerald-800`, `border-red-200 bg-red-50`) with `p-4`; the error prints the raw message (:345), and a failed delete is shown as "Import problem" (:158). | `Note tone="good"` / `"bad"`; plain wording. |
| 6 | src/views/Imports.tsx:363 | §3, §4.3 | med | The snapshot list is one `rounded-xl border bg-card p-4 shadow-soft` card per snapshot, unbounded (cards stacking, repeating the same "x queries, y pages, z days" line). | A `DataTable` in `TableFrame` (label, source, range, counts) with a delete column. |
| 7 | src/views/Imports.tsx:368 | §5 | low | Up to three old `Badge`s per row (:271 file names too): source type, search type, cap. Source ("CSV") is the same on most rows. | `Chip`; show a chip only when it differs. |
| 8 | src/views/Imports.tsx:276 | §6 | med | `<label>` elements are not tied to their `Input`s (no `htmlFor`, not wrapping), so clicking a label does nothing and screen readers read no name; no help or error placement. | Use `Field`. |
| 9 | src/views/Imports.tsx:268 | §1.3 | low | `p-5` cards (:268, :309; also GscConnect.tsx:337, GscStorageCard.tsx:58). | `p-4`. |
| 10 | src/views/Imports.tsx:351 | §2.4, §1.2 | low | Own `<h2 className="text-sm font-semibold">` for the snapshots part instead of `Section`. | `Section title="Snapshots in this client"`. |
| 11 | src/views/Imports.tsx:355 | §3.7 | low | `?? []` means the "No snapshots yet" empty state shows while the list is still loading. | Loading skeleton while `undefined`. |
| 12 | src/views/Imports.tsx:44 | bug | low | `snapshots.sort(...)` sorts the live-query array in place during render. | `[...snapshots].sort(...)`. |
| 13 | src/views/Imports.tsx:373 | §10 | low | ISO range dates shown raw; "GSC" in the subtitle (:211). | `fmtDate`; say "Search Console" in prose. |
| 14 | src/components/GscConnect.tsx:356 | §9, §1.1 | med | Eight hand-built alert boxes in palette colours (`amber-200/50/800` at :356, :369, :463, :502, :574; `emerald` at :482 and :592; `red` at :598), plus `text-amber-700` (:519, :526). | `Note` with tones. |
| 15 | src/components/GscConnect.tsx:543 | §6 | med | Bare `<select>` for coverage (hand-styled). | `Select`. |
| 16 | src/components/GscConnect.tsx:487 | §7, §7.3 | med | "Switch account", "Disconnect" (`text-emerald-900`) and "Refresh properties" are hand-built text buttons; Disconnect is one click with no confirm. | `Button variant="ghost" size="sm"`; `ConfirmCost variant="destructive"` for Disconnect. |
| 17 | src/components/GscConnect.tsx:264 | §7.3 | low | `window.confirm` to switch a client's property. | `ConfirmCost`. |
| 18 | src/components/GscConnect.tsx:351 | §10, §9 | med | "companion" jargon ("Checking companion...", "Companion settings", :374-380) and raw `companion.error` / `error` text (:359, :577, :600). | Plain words ("the helper app on your Mac") and a one-line sentence. |
| 19 | src/components/GscConnect.tsx:337 | §4.3, §6 | low | The card heading is `h3 font-semibold leading-tight` (not `text-sm`), labels are bare spans (:428, :438, :508, :533), a label wraps the property picker popover (:508). | Card title style; `Field`. |
| 20 | src/components/GscStorageCard.tsx:79 | §2.5, §3.1 | high | `max-h-80 overflow-auto` around a raw table: a box scrolling inside the card. | Show all rows (page scrolls) or `TableFrame`. |
| 21 | src/components/GscStorageCard.tsx:80 | §3 | high | Raw `<table>` with `py-1.5` rows (under 44 px) and a sticky header, one row per client. | `DataTable` with a checkbox column in `TableFrame`. |
| 22 | src/components/GscStorageCard.tsx:149 | §9, §1.1 | med | Confirm, done and error boxes are palette (`red-200/50/800`, `emerald-*`) and `bg-white` (:168). | `Note`. |
| 23 | src/components/GscStorageCard.tsx:26 | bug | med | `load()` has no try/catch: if `gscHoldings()` throws, the card stays on "Counting..." with an unhandled rejection. | Catch, set `phase="error"` and show a `Note`. |
| 24 | src/components/GscStorageCard.tsx:140 | §10 | low | "client(s)" and `<b>` bold (:153, :159, :160). | Plural helper; `font-medium`. |
| 25 | src/components/PropertyPicker.tsx:93 | §1.2 | med | `text-[10px]` for "domain". | `Chip variant="neutral"` or `text-[11px]`. |
| 26 | src/components/PropertyPicker.tsx:38 | bug | low | The trigger has no `type="button"`, `aria-haspopup`/`aria-expanded`, and options have no `role`. | Add the attributes. |
| 27 | src/components/BacklinkImports.tsx:100 | §6 | med | Three bare selects (:100 whose links, :124 API, :132 rows) and a bare `<input>` (:109). | `Select` / `Input`. |
| 28 | src/components/BacklinkImports.tsx:145 | §7.3 | med | Paid fetch built by hand: the first button ("Estimate for X") shows no cost, the cost appears only on "Yes, fetch (...)" after an extra step; size is hacked (`h-auto min-h-8 whitespace-normal text-left`); no Escape. | `ConfirmCost label="Fetch" cost={estimate}`. |
| 29 | src/components/BacklinkImports.tsx:97 | §6 | med | "Whose links" label sits beside its select. | `Field` with the label above. |
| 30 | src/components/BacklinkImports.tsx:157 | §9 | med | Result is a coloured text line (`text-emerald-700`, `text-rose-600`) with a very long sentence and the raw message (:80). | `Note`. |
| 31 | src/components/BacklinkImports.tsx:170 | §10 | med | `toFixed(3)` for money. | `fmtMoney`. |
| 32 | src/components/BacklinkImports.tsx:113 | §4.3 | low | Card `rounded-lg p-4` (:87) with two inner `rounded-md border bg-background p-3` boxes: cards in a card; same pattern in ApiConnections.tsx:79 and IntegrationTokens.tsx:115. | Divider and headings inside one card; `rounded-xl shadow-soft` on the outer. |
| 33 | src/components/ApiConnections.tsx:83 | §1.1, §5 | med | Connected state is a coloured dot (`bg-emerald-500`) plus gray text; colour is the signal. | `Chip variant="good"` "Connected" / `neutral` "No key". |
| 34 | src/components/ApiConnections.tsx:117 | §6 | med | Bare hand-styled `<input>` for the key (labels in spans). | `Field` + `Input`. |
| 35 | src/components/ApiConnections.tsx:100 | §7.3 | med | "Remove" deletes a saved key with one click and no confirm. | `ConfirmCost variant="destructive"`. |
| 36 | src/components/ApiConnections.tsx:133 | §9 | med | `text-emerald-700` / `text-rose-600` result lines and raw errors (:72, :156). | `Note`. |
| 37 | src/components/IntegrationTokens.tsx:73 | §7.3 | med | Revoke (kills whatever uses the token) uses `window.confirm`. | `ConfirmCost variant="destructive"`. |
| 38 | src/components/IntegrationTokens.tsx:95 | §9, §1.1 | med | The "copy it now" notice is a palette box (`amber-300/50/900`) with `bg-white/70` code (:98). | `Note tone="warning"`. |
| 39 | src/components/IntegrationTokens.tsx:136 | §6 | med | Bare `<input>` (h-8, hand-styled) for the token name. | `Input`. |
| 40 | src/components/IntegrationTokens.tsx:33 | §10 | low | `toLocaleString()` for dates; scope names "read, jobs, results" and `<strong>` (:148). | `fmtDate`/`fmtAgo`; plain words. |
| 41 | src/components/IntegrationTokens.tsx:102 | bug | low | A failed clipboard write silently sets `copied=false`: no signal to the user. | Show "Couldn't copy: select it and copy by hand". |
| 42 | src/components/BackupsCard.tsx:69 | §7.3 | high | `window.confirm` warns that more than 10 GB "can cost money": a cost question in the browser's box. | `ConfirmCost` showing the cost beside the button. |
| 43 | src/components/BackupsCard.tsx:21 | §1.1 | med | Palette colours: `TONE` (`emerald-700`, `rose-700`), alerts `bg-rose-50 border-rose-300` (:102), bars `bg-rose-500`/`bg-emerald-500` (:174, :180), `text-rose-600` (:92, :230). | Meaning tokens; `Note` for alerts. |
| 44 | src/components/BackupsCard.tsx:192 | §6 | med | "Cap [ ] GB" label beside a bare hand-styled `<input>`. | `Field`/`Input` with label above. |
| 45 | src/components/BackupsCard.tsx:187 | §7.2 | low | `h-7 px-2 text-xs` size override on a Button. | `size="sm"`. |
| 46 | src/components/BackupsCard.tsx:210 | §10 | low | `toLocaleString()` for counts; ISO dates raw (:141, :154). | `fmtInt`, `fmtDate`. |

## Costs — `src/views/Costs.tsx` (36 issues)
Files read: src/views/Costs.tsx, src/views/costs/{ui,Overview,Ledger,AddCost,Comparison,Platforms}.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Costs.tsx:54 | §2.2 | med | Own tablist built from `tabsListClass`/`tabsTriggerClass` and raw buttons. | `<Tabs label="Costs" tabs value onChange>`. |
| 2 | src/views/Costs.tsx:73 | §6 | med | Bare `<select>` (hand class `selectClass`) with the label beside it, shown only on Overview so the header changes shape between tabs. | `Select` in the same place on every tab (or inside the Overview). |
| 3 | src/views/Costs.tsx:65 | §2.3 | low | FillView for a page with no table filling the height; each tab adds its own `pb-6` (Overview :155, Ledger :195, Comparison :172, Platforms :234) to patch the bottom. | `ScrollView`. |
| 4 | src/views/Costs.tsx:68 | §2.1 | low | Subtitle is two sentences (about 150 characters). | One line. |
| 5 | src/views/Costs.tsx:86 | §9, §3.7 | med | `text-rose-600` raw `e.message`; the loading state is a bare 16 px spinner (:88; also Ledger :213, Comparison :182, Platforms :263). | `Note` and a skeleton. |
| 6 | src/views/costs/ui.tsx:45 | §3 | high | `TableBox` + `th`/`td` classes are a second table kit: every Costs table is a raw `<table>` with `py-2` rows (under 44 px, `align-top`) and `overflow-x-auto`. | Replace with `DataTable` in `TableFrame` (see the per-table rows). |
| 7 | src/views/costs/ui.tsx:9 | §4.1, §1.2 | med | Hand-built `Stat` card (`rounded-lg border bg-card px-3 py-2`, `text-lg`). | `StatCard`/`StatGrid`. |
| 8 | src/views/costs/ui.tsx:33 | §5, §1.2 | med | `SourceChip`: palette (`sky-100`, `amber-100`, `dark:`) and `text-[10px]`; the repeat of "measured/entered" is legend text (Overview.tsx:276). | `Chip variant="info"/"warning"`. |
| 9 | src/views/costs/ui.tsx:19 | §2.4 | low | A local `Section` (text-sm title, `space-y-2`) duplicates the shared `Section` (text-base, `space-y-3`). | Import `ui/section`. |
| 10 | src/views/costs/ui.tsx:53 | §10 | low | `monthShort`/`monthLong` own date formatter. | `dateWords`/`fmtDate`. |
| 11 | src/views/costs/Overview.tsx:174 | §3, §3.6 | high | Five raw `<table>`s (:174 by category, :187 by vendor, :209 measured, :228 per client, :256 savings), `py-2` rows, `max-w-[14rem]`/`[16rem]` ad-hoc widths, empty state as a table row ("Nothing yet."), each scrolls sideways inside its box on a phone. Per-client and by-vendor can run past 10 rows. [PM: check by eye at 375] | `DataTable` + `TableFrame` + `PhoneCards`. |
| 12 | src/views/costs/Overview.tsx:55 | §8 | med | The 12-month chart is a hand-drawn bar chart with its own height `h-28` (not `CHART_H`), palette fills `bg-amber-400/70` / `bg-sky-500/80`, a static legend that does not toggle (:89), no axis; the tooltip is the standard one. | `CHART_H.panel`, `hsl(var(--primary))`/`--info` bars, `ChartLegend`. |
| 13 | src/views/costs/Overview.tsx:70 | §1.2 | low | `text-[10px]` for month labels (also Platforms.tsx:281, :292, :341). | `text-[11px]`. |
| 14 | src/views/costs/Overview.tsx:166 | §4.3 | low | `rounded-lg border bg-card p-3` boxes (:128, :163, :166, :248) instead of `Card p-4`; the empty state is a plain paragraph (:163) not `EmptyState`. | `Card` / `EmptyState`. |
| 15 | src/views/costs/Overview.tsx:243 | §1.1 | med | `text-rose-600` (:145) and `text-amber-700 dark:text-amber-300` (:243, :275). | `text-bad`, `text-warning`. |
| 16 | src/views/costs/Overview.tsx:221 | §10 | low | `toLocaleString("en-US")` for counts; raw `checkedOn` dates (:264). | `fmtInt`, `fmtDate`. |
| 17 | src/views/costs/Ledger.tsx:216 | §3 | high | The ledger is a raw `<table>` (9 columns, `py-2` rows, `max-w-[12rem]`/`[10rem]`/`[16rem]`, no search/sort/export), unbounded as the years pass, scrolls sideways on a phone; a two-line note cell. | `DataTable` in `TableFrame` with a Search and `PhoneCards`. |
| 18 | src/views/costs/Ledger.tsx:241 | Claude mark, §3.4 | high | The text "added by Claude" / "added by you" plus a date at `text-[10px]` is repeated on every row (and "added by you" says nothing). | `<ClaudeBadge row>` only for Claude rows; date in its own column. |
| 19 | src/views/costs/Ledger.tsx:144 | §6 | med | Bare `<select>`. | `Select`. |
| 20 | src/views/costs/Ledger.tsx:165 | §7.3 | med | "Void this line" is destructive but one click. | `ConfirmCost variant="destructive"`. |
| 21 | src/views/costs/Ledger.tsx:250 | §3.7 | med | Empty state is a table row of text; spinner while loading (:213). | `TableFrame empty={...}`. |
| 22 | src/views/costs/Ledger.tsx:162 | §9 | med | `text-rose-600` lines (:162, :211) with raw `e.message`. | `Note`. |
| 23 | src/views/costs/Ledger.tsx:19 | §10 | low | `toLocaleDateString` (:19) and `toLocaleString("en-US")` count (:212); raw ISO months (:18, :39). | `fmtDate`, `fmtInt`. |
| 24 | src/views/costs/AddCost.tsx:92 | §6 | med | Three bare selects (:92, :98, :118) via `selectClass`. | `Select`. |
| 25 | src/views/costs/AddCost.tsx:133 | §7 | low | "Attach" is a hand-built label button (`h-9 text-xs`). | `Button variant="outline"` + hidden input. |
| 26 | src/views/costs/AddCost.tsx:140 | §9 | med | `text-rose-600` with raw `e.message` (:68). | `Note`. |
| 27 | src/views/costs/Comparison.tsx:185 | §3 | high | Raw `<table>` (7 columns, `max-w-[16rem]`/`[18rem]`, two-line cells) scrolling sideways on a phone; empty case is a table row. | `DataTable` in `TableFrame`, `PhoneCards`. |
| 28 | src/views/costs/Comparison.tsx:205 | §3.4 | med | "Monthly price" is a number column but left-aligned (header and cell). | `meta: { align: "right" }`. |
| 29 | src/views/costs/Comparison.tsx:95 | §6 | med | Two bare selects (:95, :102). | `Select`. |
| 30 | src/views/costs/Comparison.tsx:209 | §1.1 | med | `text-amber-700 dark:text-amber-300` for stale prices; `text-rose-600` (:146, :181); raw dates. | `text-warning`; `Note`; `fmtDate`. |
| 31 | src/views/costs/Platforms.tsx:274 | §3, §3.6 | high | Two raw `<table>`s (:274 month grid, :329 one-platform): rows are about 36 px (`py-1` + `h-7`), widths `min-w-[11rem]`/`w-[5.75rem]`, and the grid scrolls sideways inside its box on a phone (many platforms). [PM: check by eye] | `DataTable` with an editable-cell column, or a phone layout per client. |
| 32 | src/views/costs/Platforms.tsx:93 | §6, §1.2 | med | Hand-built amount `<input>` (`h-7 rounded border text-xs`, `placeholder:text-[10px]`, a `text-[9px]` currency tag at :98) and `border-rose-500` (:94). | `Input size`, `text-[11px]`, `border-bad`. |
| 33 | src/views/costs/Platforms.tsx:242 | §6 | med | Two bare selects (:242 month, :318 platform) with labels beside them (:316). | `Select` inside `Field`. |
| 34 | src/views/costs/Platforms.tsx:262 | §9, §3.7 | med | `text-rose-600` raw `e.message` (:170, :262); spinner only while loading. | `Note`; skeleton. |
| 35 | src/views/costs/Platforms.tsx:256 | §7.2 | low | An `sm` (h-8) "Platforms" button sits beside `h-9` selects and Segmented in the same row. | `size="default"`. |
| 36 | src/views/costs/Platforms.tsx:236 | §10 | low | Four-sentence help paragraph and "ledger line", "grid" wording. | One sentence; move detail to a hint. |

## Client — `src/views/Client.tsx` (78 issues)
Files read: Client.tsx, client/FillFromIntake.tsx, client/Intake.tsx, client/KeywordLocation.tsx, client/Location.tsx, client/MatchedDomain.tsx, client/Services.tsx, client/StartDate.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Client.tsx:332 | §2.2 | med | Own tab bar built from Radix `Tabs.List` + `tabsListClass` (imported at :21/:55); counts and "Location · confirm" are baked into the label strings (:335-339). | Use `<Tabs>` with `count`, keep `useScreenTab`; show the "confirm" as a Chip or Note in the tab, not in the label. |
| 2 | src/views/Client.tsx:291 | §2.4 | med | The Save bar sticks to the TOP, above the tab bar, and only exists on 2 of 6 tabs, so the tab bar jumps down when you switch to Business/Owner. The guide wants it at the bottom of the form (`border-t bg-card p-3`, note left, Save right). | Move it to the foot of the Business and Owner forms as a sticky-bottom bar. |
| 3 | src/views/Client.tsx:295 | §1.1 | med | Dirty state uses `border-amber-300 bg-amber-50/90`, the error text uses `text-red-700` (:298). | `bg-warning-soft` / `text-bad` (or a `Note`). |
| 4 | src/views/Client.tsx:231 | bug | med | `return null` when there is no client or while the query settles: the page is completely blank (no header, no "Pick a client"), unlike Competitors which shows an EmptyState. | Render PageHeader plus an EmptyState for "no client", a skeleton while loading. |
| 5 | src/views/Client.tsx:264 | §9 | low | The "Nothing recorded yet" prompt is a hand-drawn dashed box with `mb-3` instead of EmptyState/Note. | Use `Note tone="info"` with the two buttons as `actions`. |
| 6 | src/views/Client.tsx:332 | §2.4 | low | Gaps are mixed: `mb-3` on the prompt, Save bar and tab bar on top of ScrollView's `space-y-6`, `space-y-4` between Location cards (:353), `mb-4` cards in StartDate/MatchedDomain (StartDate.tsx:59, MatchedDomain.tsx:51), `space-y-4` inside tabs. Three different gaps between the same kind of card. | Drop the `mb-*`, wrap each tab body in `space-y-6`. |
| 7 | src/views/Client.tsx:206 | bug | low | `setTimeout(() => setJustSaved(false), 2000)` has no cleanup (sets state after unmount / on a quick second save). | Keep the timer id in a ref and clear it in an effect cleanup. |
| 8 | src/views/Client.tsx:198 | §9 | low | A failed Save shows the raw `e.message` ("Not saved: ...") in the bar. | Say what to do in plain words ("Couldn't save. Your changes are still here, try again"). |
| 9 | src/views/Client.tsx:541 | §9 | med | Import result is one long grey text blob joined with " · " (matched counts, "WARNING: removed N answers", "NOT imported", raw errors at :430/:483) in a small `text-xs` span, not a `Note`. A destructive warning reads like a routine line. | Show one `Note` per outcome (good/warning/bad) with the warnings as separate lines. |
| 10 | src/views/Client.tsx:503 | §6 | low | Import panel uses a bare `<input type="file">` and a bare `<textarea>` (:516, `font-mono text-[11px]`); the panel itself opens inside the PageHeader actions (`w-full max-w-xl`, :498) and pushes the page down. [PM: check by eye] | Put the import in its own Section (or a dialog) under the header; use the shared file/textarea styling. |
| 11 | src/views/Client.tsx:655 | §6 | med | Bare `<select>` (h-8, `text-xs`) for "Choose a client" in AttachOrphan. | Shared `Select size="sm"`. |
| 12 | src/views/Client.tsx:674 | §7.3 | med | "Replace" deletes another client's answers behind an own inline confirm (`text-destructive` sentence + Replace/Cancel), not the shared two-click pattern. | `ConfirmCost variant="destructive"` ("Replace · deletes 55 answers"). |
| 13 | src/views/Client.tsx:706 | §6 | med | The page defines its own `Field` (the label wraps the control, `text-xs font-medium text-muted-foreground` label, `text-[11px]` hint) and every form field uses it. It does not match the shared `Field` (label `text-sm font-medium`, help `text-xs`). | Delete the local `Field`/TextField wrapper and use `@/components/ui/field`. |
| 14 | src/views/Client.tsx:770 | §6 | med | Bare `<select>` for "Type of business" (`bg-background px-2`, no `shadow-sm`). | Shared `Select`. |
| 15 | src/views/Client.tsx:938 | §6 | med | Bare `<select>` for Owner "Role". | Shared `Select`. |
| 16 | src/views/Client.tsx:805 | §6 | low | Three bare `<textarea>`s drawn by hand (:805, :985, :993): `rounded-md border bg-background px-2 py-1.5`, `focus:ring-1`, no shadow. | One shared textarea style (same focus ring as Input). |
| 17 | src/views/Client.tsx:764 | §4.3 | low | One card holds four subjects (Identity, Contact, Address, Opening hours) split by `<h3 text-sm>` plus `pt-1`; the Owner card the same. A 25-field form in a single card. | One Section/card per subject (Identity, Contact, Address, Hours). |
| 18 | src/views/Client.tsx:767 | §10 | low | Jargon in labels/hints: "GMB name", "Legal name ... Ltd/LLC", "E.164 travels best", "Disambiguating description" (:802, :982), "In sameAs" (:1085), "Links back", "Matched domain". | Plain words: "Google Business Profile name", "Phone (with country code)", "One-line description", "Listed on the site's profile links". |
| 19 | src/views/Client.tsx:887 | bug | low | Hours row: raw checkbox with only a `title`, and the word "closed" is a separate `<span>` (:893), so clicking the word does nothing and a screen reader gets an unnamed checkbox. | Wrap in a `<label>` or add `aria-label="Closed on Monday"`. |
| 20 | src/views/Client.tsx:898 | §6 | low | Time inputs are `h-8 w-28` inside an `h-9` form. | `Input` default height (h-9), 7 rows. |
| 21 | src/views/Client.tsx:1061 | §3.6 | high | Profiles: three raw `<table>`s (one per owner group), 8 columns with fixed widths `w-56 w-20 w-44 w-24 w-24 w-32` (about 930 px plus the URL column) inside an `overflow-hidden` box. At 800 and 375 the right-hand columns are clipped with no way to reach them (no sideways scroll, no phone cards). [PM: check by eye] | One `DataTable` in `TableFrame` with `groupBy` owner and `PhoneCards` below 1100 px. |
| 22 | src/views/Client.tsx:1051 | §3.8 | med | The same 8-column header is printed three times, once per group box (`rounded-lg border`, not the card style), instead of one table with group headings. | `groupBy` on one DataTable (heading "Business · 9"). |
| 23 | src/views/Client.tsx:1065 | §3.2 | med | Header row is `py-1.5 text-[10px] uppercase`; body rows are `py-2` around `h-8` inputs (about 48 px), not 44/56/74; the extra "Add a platform" row is `py-1.5` (:1105). | Use ROW_H.standard (56) rows and the DataTable header (36). |
| 24 | src/views/Client.tsx:1054 | §7.1 | low | Two bare text buttons do the same thing: "+ add" in the group header and "+ Add a platform..." in the foot row (:1147), plain `text-xs` links with no Button styling. | One `Button variant="ghost" size="sm"` per group. |
| 25 | src/views/Client.tsx:1139 | §1.1 | med | `text-amber-700 dark:text-amber-400`: a palette colour plus a `dark:` variant (the guide says no `dark:`). | `text-warning`. |
| 26 | src/views/Client.tsx:1182 | §6 | med | A bare `<select>` (h-8, `px-1.5 text-xs`) in every profile row for Status. | Shared `Select size="sm"`. |
| 27 | src/views/Client.tsx:1174 | bug | low | Three raw checkboxes per row (Have it / Links back / In sameAs, :1174, :1202, :1210) carry only a `title`, no `aria-label`; the header cell is the only name. | `aria-label={`${e.platform}: links back`}` etc. |
| 28 | src/views/Client.tsx:1226 | §7.3 | med | The trash icon deletes a profile instantly (no second click) and has `title` but no `aria-label`; hover colour `text-destructive`. | `ConfirmCost variant="destructive" size="sm"` with `aria-label`. |
| 29 | src/views/Client.tsx:1217 | §3.3 | low | `<Input type="date" h-8>` sits in a `w-32` (128 px, 104 px after padding) cell; a date input is about 130 px wide so it is likely clipped. [PM: check by eye] | Give the "Checked" column `COL_W.number` (110) with a narrow date style or show the date as text. |
| 30 | src/views/client/FillFromIntake.tsx:98 | §2.1 | med | The review panel (every field it will write, up to dozens, `w-full max-w-3xl`) opens inside the PageHeader `actions` slot, so the header grows to the height of the list. [PM: check by eye] | Open it as a Section below the header (or a sheet). |
| 31 | src/views/client/FillFromIntake.tsx:148 | §5 | med | Own pill (`rounded-full bg-primary/10 px-1.5 text-[10px] text-primary`) for "creates it". | `<Chip variant="info">creates it</Chip>`. |
| 32 | src/views/client/FillFromIntake.tsx:127 | §1.1 | med | `text-amber-600 dark:text-amber-400` (:127) and `text-amber-600` icon (:170). | `text-warning`, or a `Note tone="warning"`. |
| 33 | src/views/client/FillFromIntake.tsx:84 | §9 | low | Results and errors are 11 px grey text (:84, :132) and show `String(e.message)` raw (:46, :72); "field(s)" / "change(s)" wording (:62, :104). | `Note` with a plain sentence and real plurals. |
| 34 | src/views/client/FillFromIntake.tsx:35 | bug | low | `look()`/`run()` await a plan then `setPlan` with no guard: if the client is switched while it runs, the old client's list appears under the new one (the effect at :30 clears only once). | Ignore the result when `projectId` changed (alive flag). |
| 35 | src/views/client/Intake.tsx:111 | §3.4 | low | Own toolbar: bare `Input w-64 pl-7` with a 14 px search icon plus the "Wrong client?" button in the same row, instead of `Toolbar` + `SearchInput`. | `Toolbar left={SearchInput} right={...}`. |
| 36 | src/views/client/Intake.tsx:131 | §7.3 | med | "Wrong client?" deletes every answer through an own confirm (`text-destructive` "Delete all N?" + Delete/Keep). | `ConfirmCost variant="destructive"` ("Delete all 55 answers"). |
| 37 | src/views/client/Intake.tsx:254 | §1.2 | med | `text-[10px]` on the field id, the date, the copy button and the carried-to line (:254, :256, :262, :272): off the type scale. | `text-[11px]` (micro) or `text-xs`. |
| 38 | src/views/client/Intake.tsx:265 | §1.1 | med | Palette colours: `text-emerald-600` (:265), `text-emerald-700` (:272), `bg-emerald-50 text-emerald-800 dark:...` (:290), `text-amber-600 dark:...` (:322). | `text-good` / `bg-good-soft` / `text-warning`. |
| 39 | src/views/client/Intake.tsx:294 | §6 | med | Bare `<select>` (h-6, `text-[11px]`) for "which service?". | Shared `Select size="sm"`. |
| 40 | src/views/client/Intake.tsx:307 | §7.2 | med | "Use it" button forced to `h-6 px-2 text-[11px]`: not h-8/h-9. | `size="sm"` unchanged. |
| 41 | src/views/client/Intake.tsx:332 | §6 | med | On every answer row a bare `<input>` (`rounded border-dashed py-1 text-xs`, bare `rounded`, no label, only a placeholder). | Shared `Input` with `aria-label="Your note"`. |
| 42 | src/views/client/Intake.tsx:257 | §10 | low | `new Date(...).toLocaleDateString()` for a date. | `fmtDate`. |
| 43 | src/views/client/Intake.tsx:235 | bug | low | "Mark acted on" checkbox has only a `title` on the wrapping label, no accessible name; the copy button is `text-[10px]`. | `aria-label` on the checkbox. |
| 44 | src/views/client/Intake.tsx:158 | §4.3 | low | Section groups are `rounded-lg border` (no `shadow-soft`) with `text-xs font-semibold` headings; every other card is `rounded-xl shadow-soft` with a `text-sm` title. | Use the Card styling and `text-sm font-semibold`. |
| 45 | src/views/client/Intake.tsx:225 | bug | low | `setTimeout(() => setCopied(false), 1400)` never cleared. | Clear in cleanup. |
| 46 | src/views/client/KeywordLocation.tsx:84 | §1.2 | low | Card title `<h3 class="font-semibold">` has no `text-sm` and a 16 px icon (card icon is 20). The same pattern is in Location.tsx:109. | `text-sm font-semibold`, `ICON.card`. |
| 47 | src/views/client/KeywordLocation.tsx:100 | §6 | med | Bare `<input>` for City/State (`h-8 w-52`, `h-8 w-44`) inline in a radio label; no Field/help/error placement. | Shared `Input` inside `Field`. |
| 48 | src/views/client/KeywordLocation.tsx:144 | §9 | med | The saved note is `text-emerald-700 dark:text-emerald-300` plain text, the error (:146) is `text-destructive` with a raw `e.message`; the blocked-input message is also `text-destructive` (:108). | `Note tone="good"` / `"bad"` with a plain sentence. |
| 49 | src/views/client/Location.tsx:19 | §10 | low | Own `usd` (`toFixed`) and `day` (`toLocaleDateString`) helpers for money and a date. | `fmtMoney`, `fmtDate`. |
| 50 | src/views/client/Location.tsx:118 | §1.1 | med | "Rankings are checked from the middle of the city" box is `border-amber-300 bg-amber-50 text-amber-900 dark:...`. | `Note tone="warning"`. |
| 51 | src/views/client/Location.tsx:193 | §7.3 | med | "Find my listing" shows no cost on the button; the price appears only after the first click as a sentence ("About $0.03") and the confirm reads "Yes, look for it ($0.03)". | `ConfirmCost label="Find my listing" cost="about $0.03"` (fetch the estimate on mount). |
| 52 | src/views/client/Location.tsx:224 | §6 | med | Latitude/Longitude are bare `<input>`s (`h-8 w-28`) with `text-xs` labels wrapped around them. | `Field` + `Input`. |
| 53 | src/views/client/Location.tsx:164 | §7.2 | low | `mr-1 h-4 w-4` on icons inside Buttons (:164, :168, :195, :201); a Button sizes its own icon and gap. | Drop the classes. |
| 54 | src/views/client/Location.tsx:247 | §9 | low | Error is `text-destructive` plain text with the raw message (:48, :63, :81, :95). | `Note tone="bad"` with plain wording. |
| 55 | src/views/client/Location.tsx:43 | bug | low | `load()` sets state after the await with no stale/unmount guard; a slower earlier client's listings can overwrite the current one's. | alive flag in the effect. |
| 56 | src/views/client/MatchedDomain.tsx:37 | §7.3 | med | Uses `window.confirm` to ask about a change that is not the unsaved-changes guard (same in StartDate.tsx:36). | Inline two-click (`ConfirmCost`) next to the field. |
| 57 | src/views/client/MatchedDomain.tsx:51 | §6 | med | Matched domain and Project start date are separate cards that save the moment you leave the box / pick a date, on the same tab as the form below that uses a Save bar and says "All changes saved". Two save models on one tab; the bar's message is wrong for these two. | Put both into the one form/draft, or label them "Saved as you type" with a Note. |
| 58 | src/views/client/MatchedDomain.tsx:67 | §9 | low | Result lines are small grey text (also StartDate.tsx:84), not `Note`. | `Note`. |
| 59 | src/views/client/StartDate.tsx:63 | §6 | med | Bare `<input type="date">` (`h-9 bg-background px-2`) with its own label wrapper. | Shared Input in `Field`. |
| 60 | src/views/client/StartDate.tsx:12 | §10 | low | Two own date formatters using `toLocaleDateString` (:12, :13). | `fmtDate`. |
| 61 | src/views/client/StartDate.tsx:34 | bug | low | `change()` awaits `db.project.update` with no try/catch: a failed write is an unhandled rejection with no message. | try/catch, show a Note. |
| 62 | src/views/client/Services.tsx:114 | §7.2 | med | Add-service bar: `Input h-9` next to `size="sm"` (h-8) buttons, own flex row instead of `Toolbar`; two buttons (primary "Add service" + outline "Add N from the crawl") with different weights; no spinner/error on "from the crawl" (:95). | Default-size buttons, `Toolbar`, busy + Note on the crawl button. |
| 63 | src/views/client/Services.tsx:211 | §5 | med | Each collapsed service row packs up to five facts ("12 links / 4 dom", "5 kw · 2 money", Core badge, "3 tiers" badge) using the old `Badge` (`Core`, `tiers`), abbreviations "dom" and "kw", and a primary-coloured "money". | Plain "12 links · 5 keywords" meta line, `Chip` for Core only. |
| 64 | src/views/client/Services.tsx:211 | §2.5 | med | The stats group is `shrink-0` beside a `min-w-0 flex-1` name inside a `w-full` button; at 375 px the stats (about 280 px with both badges) leave the name almost nothing and may clip inside the card's `overflow-hidden`. [PM: check by eye] | Let the stats wrap under the name below 640 px. |
| 65 | src/views/client/Services.tsx:194 | bug | low | Accordion header `<button>` has no `aria-expanded`; `text-[10px]` "proposed" tag (:205). | `aria-expanded={open}`; `Chip` for "proposed". |
| 66 | src/views/client/Services.tsx:228 | §6 | med | Seven own label patterns (:228, :276, :308, :374, :485, :545, :615: `text-xs font-medium text-muted-foreground` span + control) instead of `Field`; help text is `text-[11px]` (:248, :273, :294, :574, :743, :751). | Use `Field`. |
| 67 | src/views/client/Services.tsx:278 | §6 | med | Bare `<select>` for Main keyword. | Shared `Select`. |
| 68 | src/views/client/Services.tsx:548 | §6 | med | Bare `<select>` for Page (up to 60 URLs). | Shared `Select`. |
| 69 | src/views/client/Services.tsx:642 | §6 | med | Bare `<select>` ("Add a brand...", `h-8 text-xs`). | Shared `Select size="sm"`. |
| 70 | src/views/client/Services.tsx:710 | §6 | med | Bare `<select>` for the new brand's category. | Shared `Select size="sm"`. |
| 71 | src/views/client/Services.tsx:310 | §6 | low | Bare `<textarea>` for Notes. | Shared textarea style. |
| 72 | src/views/client/Services.tsx:319 | §7.3 | med | "Remove service" uses `window.confirm` (it deletes tiers, brands and keywords). | `ConfirmCost variant="destructive"`. |
| 73 | src/views/client/Services.tsx:381 | §5 | med | Hand-built keyword chip with three one-glyph controls ("$", "●", "×") that carry only a `title` (no `aria-label`), `text-emerald-600` for tracked (:403) and a legend line that explains the glyphs (:435). Cryptic and a palette colour. | `Chip` with labelled toggles ("Main", "Tracked") and `text-good`. |
| 74 | src/views/client/Services.tsx:501 | bug | med | Icon-only trash button (tier) has neither `aria-label` nor `title`, and deletes the tier instantly; same for the external-link icon (:569) and the brand "x" (:630). | `aria-label` on each; confirm the delete. |
| 75 | src/views/client/Services.tsx:616 | §5 | med | Brand chips are hand-built `rounded-full bg-primary/10 text-primary` (or dashed), inside a `rounded-md border` box inside the service card; more bordered inner boxes at :268 and :696 (cards in cards). | `Chip variant="tag"`; plain dividers instead of inner boxes. |
| 76 | src/views/client/Services.tsx:801 | §1.1 | med | Price reading under the box is `text-[10px]` and `text-amber-600 dark:text-amber-400`. | `text-[11px] text-warning`. |
| 77 | src/views/client/Services.tsx:497 | §7.2 | low | Tier row inputs are `h-8` with fixed widths (`w-40`, `w-28`, `w-32`) and the "New" button is forced `h-8 px-2 text-xs` (:677, :722) while the rest of the form is h-9. | One input height. |
| 78 | src/views/client/Services.tsx:487 | §7.1 | low | "+ add tier" is a bare `text-xs` link-button. | `Button variant="ghost" size="sm"`. |

## Competitors — `src/views/Competitors.tsx` (62 issues)
Files read: Competitors.tsx, competitors/AreaShops.tsx, competitors/BusinessDrawer.tsx, competitors/BusinessProfiles.tsx, competitors/ChangeLog.tsx, competitors/CompetitorList.tsx, competitors/GbpGap.tsx, competitors/WhoMoved.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Competitors.tsx:46 | §2.2 | med | Own tab bar: Radix `Tabs.Root/List/Trigger` with `tabsListClass`/`tabsTriggerClass`, not `<Tabs>`. | `<Tabs label="Competitors" tabs value onChange>` (keep `useScreenTab`). |
| 2 | src/views/Competitors.tsx:63 | §2.5 | high | The page is a `FillView` (itself `overflow-y-auto`) and two tab bodies add `overflow-auto` (:63, :66), the other three add their own `h-full overflow-auto` roots (ChangeLog.tsx:203, CompetitorList.tsx:212, WhoMoved.tsx:71): every tab is a box that scrolls inside the page scroller. No tab has a table that needs the full height. | Use `ScrollView` and let the page scroll once; remove all inner `overflow-auto`/`h-full`. |
| 3 | src/views/Competitors.tsx:42 | §2.1 | low | Subtitle is three clauses (about two lines). | One line: "Who ranks against this client on Google and in the map pack." |
| 4 | src/views/competitors/AreaShops.tsx:177 | §3 | high | Raw `<table>` for up to 150 shops: not DataTable/TableFrame, `min-w-[44rem]` in `overflow-x-auto` so it scrolls sideways on a phone and a narrow laptop (no phone cards), rows `py-1.5` (about 40 px, under 44), header `text-[11px] uppercase py-1.5`, ad-hoc `max-w-[14rem]`/`max-w-[12rem]` columns with wrapping text instead of truncation, no search/sort/Export. [PM: check by eye] | `DataTable` in `TableFrame` (twoLine rows: shop + website), `PhoneCards` below 1100. |
| 5 | src/views/competitors/AreaShops.tsx:197 | §3.4 | low | Repeated info: a shop with no website says "no website" under its name (:197) and again in the last column (:210); "none" in "Ranks for" repeats per row. | Say it once (the dash in the Watch column, `—`). |
| 6 | src/views/competitors/AreaShops.tsx:109 | §5 | med | On/Off pill beside the heading is hand-built `bg-emerald-100 text-emerald-900 dark:...` `text-[11px] font-semibold`; the "new" pills (:165, :195 `text-[10px]`) the same. | `Chip variant="good"` / `neutral` / `info`. |
| 7 | src/views/competitors/AreaShops.tsx:138 | §7.3 | med | "Pull now..." shows no cost on the button (the price only appears after a first click), and "Switch on" / "Yes, pull now (up to ...)" use an own confirm state instead of `ConfirmCost`; the recurring "Switch on" does not show the monthly total before to after. | `ConfirmCost label="Pull now" cost="up to $0.06"`; show before/after monthly total. |
| 8 | src/views/competitors/AreaShops.tsx:142 | §6 | med | Bare `<select>` (h-8) with the label "Radius" beside it. | `Field` + shared `Select size="sm"`. |
| 9 | src/views/competitors/AreaShops.tsx:172 | §1.1 | med | Colour key and markers use hex and palette (`bg-red-600`, `bg-[#16a34a]`, `bg-[#eab308]`, `bg-[#94a3b8]`; marker colours at :99). Colour alone (with a long caption) tells new / in the map pack / not. | Tokens (`good`, `warning`, muted) for key and markers. |
| 10 | src/views/competitors/AreaShops.tsx:152 | §9 | low | Last-pull / result lines are plain grey text and the error is `text-destructive` with a raw message (:154, :37, :53, :78); `!data` blank `<p>` when an error exists (:158). | `Note` tones with plain sentences. |
| 11 | src/views/competitors/AreaShops.tsx:218 | §3.4 | med | Clicking a shop name shows its detail in a one-line box under the whole table (up to 150 rows below the map), so the click appears to do nothing. [PM: check by eye] | Open the row in a sheet, or highlight and scroll to the line. |
| 12 | src/views/competitors/AreaShops.tsx:16 | §10 | low | Own `money` (`toFixed`) and `day` (`toLocaleDateString`) helpers; reviews shown raw (:201). | `fmtMoney`, `fmtDate`, `fmtInt`. |
| 13 | src/views/competitors/AreaShops.tsx:83 | bug | low | `watch()` has no try/catch or feedback: a failed write is an unhandled rejection and the button just stays "Watch". | try/catch with a Note. |
| 14 | src/views/competitors/BusinessProfiles.tsx:78 | §3.6 | high | Raw `<table>` with up to 10 columns, `min-w-[44rem]` in `overflow-x-auto` (sideways scroll on a phone, no phone cards), rows `py-1.5` with a two-line first cell (name + "N keywords in the map top 10") that is not the 74 px preset, names wrap (`[overflow-wrap:anywhere]`) instead of truncating, no `title` on truncated text. [PM: check by eye] | `DataTable` (twoLine rows, `COL_W` widths) in `TableFrame` + `PhoneCards`. |
| 15 | src/views/competitors/BusinessProfiles.tsx:266 | §7.3 | high | "Save options" (ghost) commits ticks that add cost, including "Also read the last N reviews once (about $X once)" (:236) and posts, with a single click and no monthly before/after. | Make the options part of a `ConfirmCost` ("Save · about $X a month, was $Y"). |
| 16 | src/views/competitors/BusinessProfiles.tsx:263 | §7.3 | med | "Read now..." has no cost on the button (cost appears after the first click) and the confirm is an own state (also "Switch on", :276, and "Read all N", :294). | `ConfirmCost` for all three. |
| 17 | src/views/competitors/BusinessProfiles.tsx:337 | §2.2 | med | Own tab group (`role="tablist"` buttons, `rounded px-3 py-1`, h about 28) for "Compare / Gap by keyword", not kept by `useScreenTab` (resets on reload), no tabpanel association. | `Segmented` (or `Tabs` + `useScreenTab`). |
| 18 | src/views/competitors/BusinessProfiles.tsx:25 | §1.1 | med | The "you trail" cell tint is `bg-amber-100/70 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100`. | `bg-warning-soft text-warning`. |
| 19 | src/views/competitors/BusinessProfiles.tsx:56 | §5 | med | A loud "Fix first" / "Worth fixing" pill on every fix row (`bg-red-100 text-red-900`, `font-semibold`), with the amber icon (:45) and cards-in-card rows (`rounded-md border bg-background`). | `Chip variant="bad"/"neutral"`, drop the inner boxes. |
| 20 | src/views/competitors/BusinessProfiles.tsx:221 | §5 | med | GBP tracking On/Off pill is hand-built emerald (same as AreaShops). | `Chip`. |
| 21 | src/views/competitors/BusinessProfiles.tsx:282 | §1.1 | med | Two amber boxes (`border-amber-300 bg-amber-50 ... dark:...`) at :282 and :362. | `Note tone="warning"`. |
| 22 | src/views/competitors/BusinessProfiles.tsx:139 | §1.1 | low | Claimed icons use `text-emerald-600` / `text-red-600`. | `text-good` / `text-bad`. |
| 23 | src/views/competitors/BusinessProfiles.tsx:107 | bug | low | `className="tabular-nums-none ..."` is not a class that exists, so it does nothing. | Remove it. |
| 24 | src/views/competitors/BusinessProfiles.tsx:21 | §10 | low | Own `money`/`day`/`pct` helpers; `toLocaleString()` for counts (:115) and a date-time (:298). | `fmtMoney`, `fmtDate`, `fmtPct`, `fmtInt`, `fmtAgo`. |
| 25 | src/views/competitors/BusinessProfiles.tsx:326 | §9 | low | Error goes into EmptyState `description` raw; loading is a plain text line (:327). | Plain sentence; skeleton. |
| 26 | src/views/competitors/BusinessDrawer.tsx:225 | §3.1 | high | Inside the sheet (which already scrolls) the 30-day history table sits in `max-h-40 overflow-auto` (a box in a box) and is a raw `<table>` (:226) with `py-1` rows (about 28 px) and ISO dates `{s.day}`. | Show it whole (the sheet scrolls) or cap at 10 rows; `DataTable`/standard rows. |
| 27 | src/views/competitors/BusinessDrawer.tsx:86 | §8 | med | The reviews-per-month bars set their own pixel height (`style={{ height: ...px }}`, max 48) and use `text-[10px]`/`text-[9px]` labels (:85, :87): off both the chart-height and type scales. [PM: check by eye] | Use `CHART_H.panel` frame and `text-[11px]` labels. |
| 28 | src/views/competitors/BusinessDrawer.tsx:43 | §1.1 | med | Star-spread bars and swatch use `bg-amber-400` (:43, :45); review cards `border-amber-300 bg-amber-50 dark:...` (:179). | `bg-warning` / `bg-warning-soft`. |
| 29 | src/views/competitors/BusinessDrawer.tsx:183 | §5 | med | A "Replied" / "No reply" pill (`text-[10px] font-semibold`, `bg-amber-200 text-amber-950`) on each of 12 review rows; every replied row says the same thing. | `Chip` on "No reply" only; replied rows show nothing. |
| 30 | src/views/competitors/BusinessDrawer.tsx:20 | §10 | low | Own `day`; `toLocaleString()` for counts (:47, :150, :239); topic pills hand-built `rounded-full bg-muted` (:207). | `fmtDate`, `fmtInt`, `Chip`. |
| 31 | src/views/competitors/BusinessDrawer.tsx:166 | §9 | low | Error is `text-destructive` with the raw message. | `Note tone="bad"`. |
| 32 | src/views/competitors/BusinessDrawer.tsx:133 | bug | low | `SheetContent` has no `DialogTitle`/description (the title is a plain `<h3>`), so Radix logs an accessibility warning. | Wrap the name in `DialogPrimitive.Title`. |
| 33 | src/views/competitors/ChangeLog.tsx:203 | §2.5 | high | Root is `h-full space-y-4 overflow-auto` (a scroller inside the page's scroller); see Competitors.tsx row 2. | Remove `h-full overflow-auto`. |
| 34 | src/views/competitors/ChangeLog.tsx:204 | §3.4 | med | The filter bar is a bordered `text-xs` card holding a settings control ("Project started" date, also editable on Client) plus two selects and a paragraph. The "Show" 3-way choice is a select. | `Toolbar` with `Segmented` for Show and `Select` for keyword; leave the start date on Client. |
| 35 | src/views/competitors/ChangeLog.tsx:211 | §6 | med | Bare `<select>` for Keyword (h-8 `text-xs`). | Shared `Select`. |
| 36 | src/views/competitors/ChangeLog.tsx:222 | §6 | med | Bare `<select>` for Show. | `Segmented` / shared `Select`. |
| 37 | src/views/competitors/ChangeLog.tsx:44 | §6 | low | Bare `<textarea>` and `<input h-8>` (:45) and bare `<input type="date">` (:207) hand-styled. | Shared Input. |
| 38 | src/views/competitors/ChangeLog.tsx:18 | §1.1 | med | Severity box is `border-rose-300 bg-rose-50 text-rose-900 dark:...`; day card border `border-amber-400` (:113); "Probable Google update" pill `bg-amber-100 text-amber-900 font-semibold` (:117); emerald ticks (:54, :71, :125). | `bad`/`warning` tokens, `Chip variant="warning"`. |
| 39 | src/views/competitors/ChangeLog.tsx:55 | §9 | low | Errors are `text-rose-600` raw messages (:55, :148, :199). | `Note tone="bad"`. |
| 40 | src/views/competitors/ChangeLog.tsx:195 | §7.3 | med | `window.confirm` to change/clear the project start date (not the unsaved guard); `setStart` has no try/catch (:190). | Inline two-click. |
| 41 | src/views/competitors/ChangeLog.tsx:233 | §9 | low | "No changes yet..." is a plain grey line, not an EmptyState with a next step. | `EmptyState`. |
| 42 | src/views/competitors/ChangeLog.tsx:14 | §10 | low | Own date formatting, `toLocaleDateString()` at :54. | `fmtDate` / `dateWords`. |
| 43 | src/views/competitors/CompetitorList.tsx:212 | §2.5 | high | Root `h-full space-y-4 overflow-auto` (box in box); see Competitors.tsx row 2. | Remove. |
| 44 | src/views/competitors/CompetitorList.tsx:29 | §3.4 | high | Every row of every list repeats a pill that restates the list it is in ("Both: main competitor" under "Main competitors: in both", "Organic only", "Map pack only"), loud (`bg-amber-100`/`bg-sky-100`, `text-[11px] font-semibold`). | Delete the per-row pill; the section heading already says it. |
| 45 | src/views/competitors/CompetitorList.tsx:44 | §3 | high | The three lists are stacks of 3-5 line cards (name + domain + "directory" + "matched by name" + pill + best positions + count + Choose, then chips, threat line, rating/category/address, a details toggle) rather than a table: packed, uneven heights, no sort or search, no phone/desktop split. | One `DataTable` (groupBy where it ranks: both / organic / map) with columns Name, Best organic, Best map, Keywords, Choose; `PhoneCards` below 1100. |
| 46 | src/views/competitors/CompetitorList.tsx:56 | §10 | med | Jargon and crammed meta: "organic best #3 · maps best #2 · 4 keywords", "Ahead of you in 3 service x place cells" (:69, :146). | Plain words: "Google #3 · Map pack #2", "Ahead of you for 3 of your services". |
| 47 | src/views/competitors/CompetitorList.tsx:69 | §1.1 | med | `text-red-700 dark:text-red-300` (:69, :146), `text-amber-600` star (:251), rose error (:204, :213). | `text-bad`, `text-warning`. |
| 48 | src/views/competitors/CompetitorList.tsx:229 | §1.1 | med | Map-pack warning is an `amber` box (`border-amber-300 bg-amber-50 text-amber-900`). | `Note tone="warning"`. |
| 49 | src/views/competitors/CompetitorList.tsx:234 | §3.5 | med | The service filter is own pill buttons (`rounded-full border px-2.5 py-1`) with a "Service:" label, not `PresetChips` ("All" first) / `Segmented`. | `PresetChips`. |
| 50 | src/views/competitors/CompetitorList.tsx:207 | §9 | low | A tab with no stored checks shows one grey sentence, not an EmptyState with the next step. | `EmptyState` with a button to Tracking setup. |
| 51 | src/views/competitors/CompetitorList.tsx:27 | §10 | low | Own `money` (`toFixed`). | `fmtMoney`. |
| 52 | src/views/competitors/GbpGap.tsx:29 | §5 | med | "You have it" / "You don't" pill on every item, hand-built `bg-emerald-100`/`bg-amber-100`, `text-[11px] font-semibold` (also "You trail" :46, "Area" tag :212). | `Chip good/warning`. |
| 53 | src/views/competitors/GbpGap.tsx:41 | §4.1 | med | `Metric` is a hand-built stat box (`rounded-md border bg-background p-2`: label, You, Their median, a per-business line). | `StatCard` in a `StatGrid`. |
| 54 | src/views/competitors/GbpGap.tsx:170 | §6 | med | Bare `<select>` with the label "Main keyword" beside it (:168). | `Field` + shared `Select`. |
| 55 | src/views/competitors/GbpGap.tsx:125 | §1.1 | med | `text-amber-800 dark:text-amber-200` (:125, :195, :196). | `text-warning` / `Note`. |
| 56 | src/views/competitors/GbpGap.tsx:110 | §4.3 | low | Cards are `p-3` (:67, :110, :185, :203), not `p-4`; rows `rounded-md border` inside cards (:24, :43, :210). | `p-4`; dividers. |
| 57 | src/views/competitors/GbpGap.tsx:106 | §9 | low | Errors `text-destructive` raw (:106, :131, :178); `toLocaleDateString()` (:120). | `Note tone="bad"`, `fmtDate`. |
| 58 | src/views/competitors/WhoMoved.tsx:71 | §3.1 | high | Raw `<table>` (`w-max`) in `min-h-0 flex-1 overflow-auto rounded-xl border`: the card stretches to the rest of the page height even for 2 rows (a tall empty box), is a second scroller inside the page scroller, uses `py-1` rows (about 28 px) and `text-xs`, and has no TableFrame loading/empty states. [PM: check by eye] | Pivot as a `DataTable` in `TableFrame`; if kept, a short fixed box sized to its rows. |
| 59 | src/views/competitors/WhoMoved.tsx:72 | §3.6 | high | Up to 90 date columns that scroll sideways inside the box, no phone cards. | One card per business with its last moves, below 1100 px. |
| 60 | src/views/competitors/WhoMoved.tsx:17 | §1.1 | med | Up/down is shown only by a tint (`bg-emerald-100`/`bg-rose-100 ... dark:`, own row `bg-emerald-50/60` :85): colour is the only signal and a palette colour. | `bg-good-soft`/`bg-bad-soft` plus an arrow or "up 2". |
| 61 | src/views/competitors/WhoMoved.tsx:55 | §6 | med | Bare `<select>` (h-8) in the toolbar. | Shared `Select size="sm"`. |
| 62 | src/views/competitors/WhoMoved.tsx:88 | §1.2 | low | `text-[10px]` "chosen"; empty cell is "·" not "—" (:92); own date format (:78); `void db;` dead import hack (:48); raw rose error (:65). | `Chip`, `—`, `fmtDate`; delete the dead line. |

## Local — `src/views/Locations.tsx` (33 issues)
Files read: Locations.tsx, local/MapGrid.tsx, local/LocalCellDrawer.tsx, components/PinMap.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Locations.tsx:179 | §2.1 / §2.3 | high | The tab bar is drawn above the page header with its own `px-4 pt-3 sm:px-6` and no `max-w-7xl`, so it sits at the far left on a wide screen while the content below is centred. Each tab then draws its own `PageHeader` titled "Local" (Locations.tsx:76/90/99, MapGrid.tsx:361), so the title appears under the tabs, and twice with the same words across the two tabs. [PM: check by eye] | Render one `PageHeader` in `Locations`, then `Tabs`, then the tab body, all inside one `max-w-7xl` container. |
| 2 | src/views/Locations.tsx:181 | §2.2 | med | Own `role="tablist"` built from `tabsListClass`/`tabsTriggerClass` and a hand-written `.map` instead of `Tabs`. | Use `<Tabs>` with `useScreenTab` (already used). |
| 3 | src/views/Locations.tsx:26 | §3 / §3.2 / §3.6 | high | The Demand list is a hand-built CSS grid of button rows (8 `fr` columns, `py-2.5`, header at line 149), not DataTable. No search, sort, Columns or Export, no TableFrame loading/error states, rows are not 44/56/74 high, and 8 fractional columns have no phone cards, so at 375 px every column is squeezed. | Move to `DataTable` in `TableFrame` (`ROW_H.standard`, `COL_W` sizes), `PhoneCards` below 1100 px. |
| 4 | src/views/Locations.tsx:38 | §1.1 / §1.2 / §5 | med | "outside area" is a hand-built pill with `bg-amber-100 text-amber-900 dark:…` and `text-[10px]`, and it repeats on every outside-area row. | Say it once in the card above (it already does), or `Chip variant="warning"`. |
| 5 | src/views/Locations.tsx:44 | §1.1 | med | Demand arrows use `text-emerald-600` / `text-rose-600`; the arrow is the only signal. | Use `text-good` / `text-bad` and give the number a title ("up from 120"). |
| 6 | src/views/Locations.tsx:58 | §5 / §1.1 / §1.4 | med | Flags are icon-only amber boxes (`bg-amber-100 p-1`, several per row) with just a `title`; no words, no `aria-label`, palette colour with `dark:`. | One `Chip variant="warning"` with the first flag in words ("Close to page 1") and "+2" if more. |
| 7 | src/views/Locations.tsx:63 | §10 | low | `cell.score.toFixed(1)` in a view (also LocalCellDrawer.tsx:135, 207, 209). | Use a shared number formatter. |
| 8 | src/views/Locations.tsx:106 | §9 / §1.1 | med | The places-error alert is a hand-built `border-amber-300 bg-amber-50 text-amber-900` box and prints the raw `report.placesError` inside the sentence. | `Note tone="warning"` with a Retry action and a plain sentence. |
| 9 | src/views/Locations.tsx:116 | §4.3 / §1.3 / §5 | med | "Outside your curated service area" card is `p-3` (card is `p-4`), and its add buttons are hand-built `rounded-full border` chips with an `h-3 w-3` Plus and the abbreviation "impr.". | `Card p-4`; use `Button size="sm" variant="outline"` per place; spell out "impressions". |
| 10 | src/views/Locations.tsx:87 | §3.7 / §9 | med | While the report loads the page is just a header, no skeleton or spinner. | Show the `TableFrame` loading skeleton. |
| 11 | src/views/local/MapGrid.tsx:320 | §2.3 | high | The three early returns (Pick a client at 320, Confirm pin at 321, No tracked keywords at 331) return a bare `EmptyState` with no `ScrollView`, padding, `max-w` or header, so it sits edge to edge under the tab bar. [PM: check by eye] | Wrap the early returns in `ScrollView` (after the shared header). |
| 12 | src/views/local/MapGrid.tsx:366 | §6 | high | Seven bare `<select>`s (keyword 366, grid 374, miles apart 391, scan 400, compare 410, schedule 453, Show 496), hand-styled `bg-background`, mixed `h-9` and `h-8`, with `text-xs` labels wrapped around them. | `Field` + `Select` (h-9; `size="sm"` only beside small buttons). |
| 13 | src/views/local/MapGrid.tsx:363 | §2.4 / §6 | med | One card packs five selects, the Scan button, two confirm flows, a schedule select and a three-line cost paragraph in one wrapping row; `h-9` selects sit beside an `h-8` Scan button. [PM: check by eye] | Split: Toolbar (keyword, scan, compare left; Scan right) and a "Scan settings" Section for grid size, spacing and schedule. |
| 14 | src/views/local/MapGrid.tsx:419 | §7.3 | med | The paid scan is hand-built: first button `Scan now · $0.03`, confirm `Yes, scan for $0.03` (not `Yes, scan now · about $0.03`), no Escape to cancel; `size="sm"` beside h-9 controls. | `<ConfirmCost label="Scan now" cost="about $0.03" />`. |
| 15 | src/views/local/MapGrid.tsx:432 | §7.3 / §7.1 | med | Grid-size and schedule confirms are prose lines with primary buttons ("Yes, use 9 × 9", "Yes, switch it on", 437/447), so two primary buttons can sit beside "Scan now". The schedule ask (445) shows the new monthly cost but not before → after (the size ask at 435 does). | `ConfirmCost` with `cost="about $4 a month, now $2"`; ghost/outline for the first click. |
| 16 | src/views/local/MapGrid.tsx:46 | §4.1 / §1.1 | med | The four numbers are a hand-built local component also named `Card` (`rounded-lg p-3`, 11px uppercase label, own `Delta` in `text-emerald-600`/`rose-600` at line 43) instead of `StatCard` in `StatGrid`. | `StatGrid cols={4}` with `StatCard` (label, value, one meta line, tone). |
| 17 | src/views/local/MapGrid.tsx:480 | §9 / §1.1 | med | Error and partial-scan boxes are hand-built (`border-red-300 bg-red-50 text-red-900 dark:…`, line 492 amber) and show raw `e.message` (set at 194, 240, 314); line 491 is a third plain bordered note. | `Note tone="bad"/"warning"/"info"` with plain sentences. |
| 18 | src/views/local/MapGrid.tsx:561 | §3 / §3.2 / §3.6 | high | "Who owns the map" is a raw `<table>` (8 rows) with `py-1.5` rows (about 33 px), an uppercase 11px header and `min-w-[26rem]` inside `overflow-x-auto`, so it scrolls sideways inside a phone (about 311 px inner). | `DataTable` in `TableFrame` (`ROW_H.twoLine` for name + chips); `PhoneCards` below 1100. |
| 19 | src/views/local/MapGrid.tsx:568 | §5 / §3.4 | med | Each leader row carries up to 3 red/green `CompetitorChips` under its name (the bordered palette chips from market/Chips.tsx). | One neutral line per row, or one `Chip` at most. |
| 20 | src/views/local/MapGrid.tsx:57 | §8 | med | `Trend` is a hand-drawn 300×50 SVG (`h-14`, no axes, no scale, no legend, no range buttons) rather than the charts layer, and its height is not `CHART_H`. It has the tooltip and keys. [PM: check by eye] | Use the charts layer at `CHART_H.panel`, or call it a sparkline and drop the headline. |
| 21 | src/views/local/MapGrid.tsx:35 | §10 | med | Local `money` (`toFixed(3)`/`toFixed(2)`) and `when` (`toLocaleDateString`) are used throughout (22 places) instead of `fmtMoney`/`fmtDate`. | Import `fmtMoney`/`fmtDate`. |
| 22 | src/views/local/MapGrid.tsx:277 | §1.1 | low | Dot colours and the colour key are hard-coded hex (`#16a34a`, `#dc2626`, `#94a3b8`, key at 516-523 incl. `border-red-600`); `text-emerald-700 dark:` at 537. | Take them from `positionBand()`/tokens in one place; `text-good` at 537. |
| 23 | src/views/local/MapGrid.tsx:558 | §1.2 / §4.3 | low | Card titles `h3 className="font-semibold leading-tight"` have no size (inherit 16px; card title is `text-sm font-semibold`) at 558 and 580; the cards are hand-built sections, not `Card`. | `Card` with `text-sm font-semibold` title. |
| 24 | src/views/local/MapGrid.tsx:422 | §7.2 | low | `Loader2`/`RefreshCw` carry `mr-1 h-4 w-4` inside a Button that already sizes icons and spaces them with `gap-2` (also 428). | Drop the classes. |
| 25 | src/views/local/MapGrid.tsx:483 | §3.7 | low | Loading is a line of grey text ("Reading the scans…", 488 "Reading the scan…"). | Spinner or skeleton in the map's box. |
| 26 | src/views/local/LocalCellDrawer.tsx:123 | §1.3 | low | Drawer header and body use `p-5` (also 214 `p-4`); cards are `p-4`. | `p-4`. |
| 27 | src/views/local/LocalCellDrawer.tsx:125 | §5 / §1.1 / §10 | med | "Implicit local" is a hand `rounded-full bg-secondary` pill (jargon) and "Outside service area" an amber-100 pill with `dark:` classes. | `Chip neutral`/`warning`; say "Searches that mean this city without naming it". |
| 28 | src/views/local/LocalCellDrawer.tsx:131 | §1.2 | low | Drawer title is `text-lg font-semibold` (off the type scale). | `text-base font-semibold`. |
| 29 | src/views/local/LocalCellDrawer.tsx:146 | §1.1 | med | `text-amber-600` flag icons and `text-emerald-700`/`text-rose-700 dark:` for "matches / does not match" (177). | `text-warning` / `text-good` / `text-bad`. |
| 30 | src/views/local/LocalCellDrawer.tsx:207 | §10 | low | Score details expose jargon ("demand (log impressions)", "position gap", "page fit", "weighted", "best #") with `toFixed` (135, 209). | Plain sentence: "high demand, ranking below page 1, no matching page". |
| 31 | src/views/local/LocalCellDrawer.tsx:185 | §7.2 | low | "Open in Keywords" is a bare `<button className="text-xs text-primary hover:underline">`. | `Button variant="link" size="sm"`. |
| 32 | src/components/PinMap.tsx:134 | §8 / §2.5 | low | The map height is an inline `style={{ height }}` (also the failure box at 129); MapGrid passes 380, which is on no preset. | Use a fixed `CHART_H.page` class, or add a `MAP_H` preset to the shared sizes. |
| 33 | src/components/PinMap.tsx:91 | §1.1 | low | Marker HTML hard-codes hex colours (`#dc2626`, `#64748b`, `#94a3b8`, `#fff`, 103). | Pass colours from tokens (`hsl(var(--bad))` etc.). |

## Market — `src/views/Market.tsx` (32 issues)
Files read: Market.tsx, market/Coverage.tsx, market/Scoreboard.tsx, market/Owners.tsx, market/Causes.tsx, market/Moves.tsx, market/DidItWork.tsx, market/Chips.tsx, market/format.ts, market/nav.ts, market/choose.ts, market/useMarketOverview.ts
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Market.tsx:37 | §2.3 / §2.4 | med | A long page of six sections uses `FillView` (for a page whose table fills the height), and wraps them in its own `space-y-8 pb-6` (57) instead of the container's `space-y-6`. | `ScrollView`; drop the inner wrapper; each part is a `Section`. |
| 2 | src/views/Market.tsx:40 | §2.1 | low | Subtitle is about 170 characters (two lines on desktop), not one plain line. | "How much of each market the client owns, who is ahead and what to do next." |
| 3 | src/views/Market.tsx:45 | §9 / §1.1 / §1.3 | med | Read failure is a `Card p-6` with `text-red-700` and the raw `{error}` (the hook builds "Market overview: HTTP 500", useMarketOverview.ts:23). | `Note tone="bad"` ("Couldn't read the markets. Try again.") with a Retry button. |
| 4 | src/views/Market.tsx:59 | §9 / §1.1 | med | The sample-data note (dashed `Card`, 59) and the refresh-failed box (`border-red-200 bg-red-50 text-red-800`, 64, raw error) are hand-built cards. | `Note tone="info"` / `Note tone="bad"`. |
| 5 | src/views/Market.tsx:53 | §3.7 | low | Loading is one line of text under the header; the sections have no skeleton. | Skeleton cards at the sections' heights. |
| 6 | src/views/market/format.ts:21 | §10 | med | Market has its own `fmtUsd` (`toFixed(2)` / `Math.round`) and `fmtDay` (`toLocaleDateString`) used in every section, and Scoreboard.tsx:112 formats counts with `toLocaleString("en-US")`. | `fmtMoney`, `fmtDate`, `fmtInt`. |
| 7 | src/views/market/format.ts:41 | §1.1 | med | `CELL_STYLE` is palette classes (`border-emerald-200 bg-emerald-50 text-emerald-900`, amber, red, `slate-100`) and Coverage.tsx:14 dots are `bg-emerald-500` / `bg-amber-500`. | Map win/close/losing/off/hard to `good`/`warning`/`bad`/`muted` tokens. |
| 8 | src/views/market/Coverage.tsx:55 | §2.4 | low | All six sections (Coverage 55, Scoreboard 142, Owners 308, Causes 66, Moves 173, DidItWork 78) hand-build the title block (`h2 text-base font-semibold` + `p`, DidItWork its own actions row). | `<Section title description actions>`. |
| 9 | src/views/market/Coverage.tsx:39 | §7.1 / §7.2 | med | Every card that is "off" gets a primary button (up to six primaries in one grid), and the buttons use `h-auto min-h-8 w-full justify-between whitespace-normal py-1.5` with a two-line label and an 11px cost line (not h-8/h-9). | `variant="outline"` (one primary at most), `size="sm"`, label "Switch on · $12 a month". |
| 10 | src/views/market/Coverage.tsx:42 | §3.4 | low | "you see the estimate first" / "the cost is shown before you confirm" is repeated on every card. | Say it once in the section description (line 58). |
| 11 | src/views/market/Scoreboard.tsx:19 | §3 / §3.2 / §3.7 | high | The scoreboard is a hand-built CSS-grid table (custom `--cols` template, header at 161, rows at 96): rows are `p-4` with 3-4 lines each (roughly 100-140 px, not 44/56/74), no search/sort/export, no TableFrame loading/error/empty. [PM: check by eye] | `DataTable` (market in the primary column, one column per place with a `Chip` and one grey line) in `TableFrame`, `ROW_H.twoLine`; `PhoneCards` below 1100. |
| 12 | src/views/market/Scoreboard.tsx:63 | §5 / §1.1 / §1.3 | med | Every measured cell is its own bordered coloured box (dot + word + line + place name), up to 6 loud boxes per row across every market; `hover:shadow-md` on a cell (shadow-md is for menus). [PM: check by eye] | A quiet `Chip` (good/warning/bad/neutral) plus one grey line; no per-cell border. |
| 13 | src/views/market/Scoreboard.tsx:24 | §3.6 | low | The wide/phone switch is `lg:` (1024 px), not the 1100 px `TABLE_MEDIA`. | Use `useMediaQuery(TABLE_MEDIA)`. |
| 14 | src/views/market/Scoreboard.tsx:101 | §5 | low | Old `Badge variant="muted"` ("Not enough measured"); the same old Badge in Causes.tsx:31, Owners.tsx:68, Moves.tsx:131. | `Chip`. |
| 15 | src/views/market/Scoreboard.tsx:158 | §9 | low | Empty states are one-line `Card p-6 text-sm text-muted-foreground` (also Causes.tsx:72, Moves.tsx:182, Owners.tsx:199/316, DidItWork.tsx:101) with no next step; `p-6` is off. | `EmptyState` with the next action. |
| 16 | src/views/market/Chips.tsx:9 | §5 / §1.1 | med | A second chip component (`Chip`, same name as the shared one) with bordered palette tones (`border-red-200 bg-red-50 text-red-900 dark:…`, emerald), wrapping text and a repeated "Service ·" prefix; used in MapGrid.tsx:568, Owners.tsx:134 and ai/Competitors.tsx:55 (up to 6 per card). | Use `Chip bad/good/neutral` with words ("Ahead of you"); one per cell. |
| 17 | src/views/market/Owners.tsx:22 | §3 / §3.2 / §3.4 | high | "Who owns what" is two more hand-built grid tables (`CompetitorRow` 64, `ServiceRow` 126, headers 214/319): `p-4` rows 4-6 lines tall of free text, no DataTable. "ahead of you" is printed in each place cell AND again in the first column (133), so the same fact is said 2-3 times per row. [PM: check by eye] | `DataTable` (competitor + threat line in the primary column; Google, Map, AI as columns), say "ahead of you" once per row. |
| 18 | src/views/market/Owners.tsx:202 | §2.2 / §2.6 | med | The service switch is a Radix `Tabs` with `tabsListClass`, count as a bare `<span className="text-xs opacity-70">`, state in `useState` (not `useScreenTab`); it filters one table by service, so it is not a tab. | `Segmented` (≤5 services) or `Select`; count in the label. |
| 19 | src/views/market/Owners.tsx:110 | §1.1 | med | "ahead of you" in `text-red-700 dark:text-red-300` at four places (110, 133, 148, 153) and `text-red-700` for errors (265). | `text-bad`. |
| 20 | src/views/market/Owners.tsx:68 | §5 | med | `Badge variant="default"` "Chosen" is a solid primary-tinted pill on each chosen competitor (also 130); the `default` Badge is loud. | `Chip variant="info"` or plain text. |
| 21 | src/views/market/Owners.tsx:265 | §9 | med | Choose-a-competitor errors print raw `e.message` in red text (also Moves.tsx:76, `AddToWorkPlan`). | `Note tone="bad"` with a plain sentence. |
| 22 | src/views/market/Owners.tsx:270 | §4.3 | low | Bordered `rounded-lg border p-3` boxes nested inside the "Chosen-competitor check" Card. | Divider rows (`border-t pt-3`) inside the card. |
| 23 | src/views/market/Owners.tsx:42 | §10 | low | Jargon on screen: "link weight 12", "sites link to it", "Nothing read yet (links and Business Profile not pulled)" (also 97, 170), "Cannibalisation" (Causes.tsx:12), "Whole site, no market's own page" (Causes.tsx:38). | Plain words ("12 sites link to it", "Not read yet"). |
| 24 | src/views/market/Moves.tsx:103 | §3 / §3.4 | high | The ranked moves are cards: each repeats the labels Gain / Cost / Effort (126-144) and a "Helps" row with a badge per market and per place (146-158), and "Helps 3 markets" (130) says it a second time; 6-9 lines per move. | `DataTable` (rank, move + why, gain, cost, effort, action); markets/places in the row's open panel. |
| 25 | src/views/market/Moves.tsx:67 | §7.1 | high | Every move has a primary button ("Add to Work Plan" 67, "Queue citations" 84, "Ask LinkMap" 85, "Answer reviews" 86), so dozens of primaries stack down the page. | `variant="outline"` size sm. |
| 26 | src/views/market/Moves.tsx:131 | §5 / §1.1 | med | Three badge kinds per card: an estimate badge (old `warning`/`success` Badge, palette), one outline badge per market (149) and one `secondary` per place (154). | One `Chip` at most; the rest as text. |
| 27 | src/views/market/Moves.tsx:128 | §1.2 | low | Uppercase tracking-wide on Gain/Cost/Effort labels (uppercase is for group headings only); same at Owners.tsx:51, Scoreboard.tsx:129, DidItWork.tsx:126. | Normal-case `text-[11px]` label. |
| 28 | src/views/market/Causes.tsx:28 | §5 / §3.4 | med | Each cause row has a source badge, a "Hurts" label, a badge per market and a page-count sentence (3+ chips per row; "Hurts" repeated on every row). | Group heading already names the place; one sentence per row; markets as text. |
| 29 | src/views/market/DidItWork.tsx:104 | §8 | med | Chart height is `h-64` (256 px), not `CHART_H` (220 in a card, 280 in a section). | `CHART_H.section` / `CHART_H.panel`. |
| 30 | src/views/market/DidItWork.tsx:19 | §8 / §1.1 | med | Six series in six hex hues (`#2563eb`, `#059669`, `#d97706`, `#7c3aed`, `#0891b2`, `#db2777`), a rainbow; also `#94a3b8` strokes (112, swatches 122). | Primary + info + greys in steps; or a Guide note for >3 non-competitor series. |
| 31 | src/views/market/DidItWork.tsx:89 | §6 | med | Bare `<select>` (h-8) with its label `Market` beside it. | `Select size="sm"`, label above or in the section header. |
| 32 | src/views/market/DidItWork.tsx:134 | §5 | low | Change kind is a hand `rounded-full bg-muted` pill on every list row. | `Chip` neutral, or text. |

## AI Visibility — `src/views/AiVisibility.tsx` (46 issues)
Files read: AiVisibility.tsx, ai/Overview.tsx, ai/Prompts.tsx, ai/Keywords.tsx, ai/Sources.tsx, ai/Competitors.tsx, ai/Discovery.tsx, ai/FanOutIdeas.tsx, ai/Settings.tsx, ai/AnswerDrawer.tsx, components/AnswerText.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/AiVisibility.tsx:51 | §2.2 | med | Own tab bar: Radix `Tabs.Root`/`Tabs.List` with `tabsListClass`/`tabsTriggerClass` instead of `Tabs`. | `<Tabs>` + `useScreenTab` (already used), keep the unsaved-settings guard in `onChange`. |
| 2 | src/views/AiVisibility.tsx:29 | §10 | med | One thing has two names: the tab is "Questions" (key `prompts`) but the page says "prompts" everywhere else ("Open them on the Prompts tab" Overview.tsx:187, "Prompts (n)" Settings.tsx:315, "No prompts yet" Prompts.tsx:47). | Pick one word and use it in the tab and the copy. |
| 3 | src/views/AiVisibility.tsx:47 | §2.1 | low | Subtitle is two clauses, about 150 characters. | One short line. |
| 4 | src/views/AiVisibility.tsx:46 | §2.5 | high | Box in a box: `FillView` already scrolls (`overflow-y-auto`) and every tab body adds its own `h-full overflow-auto pb-6` (Overview.tsx:152, Sources.tsx:86 and 94, Competitors.tsx:41, Settings.tsx:188), plus a third scroller around the two tables (below). [PM: check by eye] | Tab bodies are plain `space-y-4`; let the one page scroller scroll. |
| 5 | src/views/ai/Overview.tsx:161 | §4.1 / §1.1 | med | The platform score cards are hand-built (`section rounded-xl border p-4` with `text-2xl` number, meta, own `Change` at 23, a `dl`, caveat line); heights differ (caveat, "No runs"); `Change` uses `text-emerald-700`/`rose-700 dark:` and the caveat `text-[11px] text-amber-700`. | `StatGrid cols={3}` + `StatCard` (value, one meta line, `tone`). |
| 6 | src/views/ai/Overview.tsx:81 | §8 | med | `Trend` is a hand-drawn SVG (`h-20`, 320×70 viewBox, `max-w-md`) with no axes or scale and not `CHART_H`; tooltip, legend and range buttons are there. [PM: check by eye] | Charts layer at `CHART_H.panel`. |
| 7 | src/views/ai/Overview.tsx:252 | §1.1 | med | Palette text colours: emerald-700/rose-700 for sentiment (252, 254) and changes (269), amber-700 caveats (178). | `text-good` / `text-bad` / `text-warning`. |
| 8 | src/views/ai/Overview.tsx:132 | §9 | med | Errors render raw and red-palette: `<p text-rose-600>{error}</p>` here and in Prompts.tsx:55/85, Keywords.tsx:106, Sources.tsx:82, Competitors.tsx:31, Discovery.tsx:25, FanOutIdeas.tsx:78, AnswerDrawer.tsx:42/163 ("This run failed: {run.error}"), and "Last problem: {error}" at 147. | `Note tone="bad"` with "Couldn't read the answers. Try again." |
| 9 | src/views/ai/Overview.tsx:137 | §9 / §1.3 | low | Empty states are hand-built `p-5` cards (also Prompts.tsx:46, Keywords.tsx:111). | `EmptyState` with the Settings button as its action. |
| 10 | src/views/ai/Overview.tsx:20 | §10 | med | Local formatters: `day()` (`toLocaleDateString`), Keywords.tsx:19-20 (`usd` `toFixed`, `when`), Discovery.tsx:12/67, Settings.tsx:20, AnswerDrawer.tsx:17, Prompts.tsx:82. | `fmtDate` / `fmtMoney`. |
| 11 | src/views/ai/Overview.tsx:154 | §10 | low | Jargon: "cycle", "runs", "4-cycle rolling average", "a small model call", "read through DataForSEO". | Plain words ("check", "average of the last four checks"). |
| 12 | src/views/ai/Prompts.tsx:88 | §3 / §3.2 / §3.7 | high | The prompts × platforms grid is a raw `<table>` (`text-xs`, `py-1.5` / `py-1` cells, no sorting/search/export, no TableFrame loading/error/empty), every prompt rendered. | `DataTable` (prompt primary column, one `COL_W.status` column per platform) in `TableFrame`. |
| 13 | src/views/ai/Prompts.tsx:87 | §2.5 / §3.1 | high | The table sits in `min-h-0 flex-1 overflow-auto rounded-xl border`, filling the remaining window height with its own scroller instead of being as tall as its rows (12 max); with 5 prompts it is a tall empty box. [PM: check by eye] | `TableFrame` (rows → height). |
| 14 | src/views/ai/Prompts.tsx:16 | §5 / §1.1 | med | Every result cell is a solid `bg-emerald-100`/`amber-100`/`rose-100` block (also Keywords.tsx:18) with `text-[10px]` second line: a wall of colour. [PM: check by eye] | Plain cell with a `Chip good/warning/bad` ("2 of 3") and the position in grey. |
| 15 | src/views/ai/Prompts.tsx:65 | §6 / §3.4 | med | Three bare `<select>`s (65, 74, Keywords.tsx:157), `h-8 text-xs`, no visible label; the kind filter and phone platform switch are not in a `Toolbar`. | `Toolbar left={<Select size="sm" …/>}`. |
| 16 | src/views/ai/Prompts.tsx:95 | §1.2 | med | `text-[10px]` in headers, second lines and cells (Prompts 95/110/126, Keywords 82/196/197/207); "API answer" amber caption repeats in every header cell of that platform. | `text-[11px]`; say "API answers may differ" once above the table. |
| 17 | src/views/ai/Prompts.tsx:106 | §1.1 / §1.4 | low | Star uses `fill-amber-400 text-amber-500` (also Settings.tsx:366) and a 14 px hit target; empty cells show "·" instead of "—" (Prompts.tsx:133, Keywords.tsx:76). | Token colour; `—`. |
| 18 | src/views/ai/Keywords.tsx:188 | §3 / §2.5 / §3.1 | high | Same raw `<table>` in a `min-h-0 flex-1 overflow-auto` box (189; `py-1.5` cells, `text-xs`), no DataTable/TableFrame. [PM: check by eye] | `DataTable` in `TableFrame`, as Prompts. |
| 19 | src/views/ai/Keywords.tsx:170 | §7.3 | med | Paid "Ask every keyword now" has no cost on the button; the cost shows only after the first click inside a hand-built bordered span, and the confirm "Ask now" (177) carries no cost; no Escape. | `ConfirmCost label="Ask every keyword now" cost="up to $0.40"`. |
| 20 | src/views/ai/Keywords.tsx:186 | §9 | med | The result/error of a run is a bare grey `<span>` (`setNote(e.message)` at 128/138). | `Note tone="good"/"bad"` in place. |
| 21 | src/views/ai/Keywords.tsx:146 | §9 | low | The "AI Mode and chat assistants are off" explainer is a hand-built `rounded-xl border p-4` card with an outline button. | `Note tone="info"` with the Settings action. |
| 22 | src/views/ai/Keywords.tsx:32 | §1.1 / §1.2 | med | Overview drawer: emerald/rose boxes with `dark:` variants, `text-[15px]` (off scale), amber/emerald name pills (42); `px-6 py-4`. | Tokens; `text-sm font-semibold`; `p-4`. |
| 23 | src/views/ai/Sources.tsx:98 | §3 / §3.4 | high | "Sites the AIs cite" is up to 30 bordered `li` cards (domain, "cited N times · N prompts", a status pill, an "example" link and an Add to Link Plan button on every unlisted row), so the same amber "not listed" pill and button repeat down the page; rows are `p-2 text-xs`. | `DataTable` (site, cited, questions, status, action); show the status only when it is not "not listed". |
| 24 | src/views/ai/Sources.tsx:110 | §5 / §1.1 | med | Status pill is hand-built (`rounded-full px-2 py-0.5`) in emerald-100/sky-100/amber-100 with `dark:` classes (also the "Added to the Link Plan." text, 121). | `Chip good/info/warning`. |
| 25 | src/views/ai/Sources.tsx:83 | §3.7 | low | Loading is a lone spinner with no text (also Competitors.tsx:32); Discovery.tsx:26 returns `null` while loading. | Skeleton / a line saying what is loading. |
| 26 | src/views/ai/Sources.tsx:88 | §7.1 | low | In-sentence action is `<button className="underline">Settings</button>` (also Competitors.tsx:37, Discovery.tsx:58). | `Button variant="link"`. |
| 27 | src/views/ai/Sources.tsx:138 | §7.2 / §1.4 | low | `Loader2 className="mr-1 h-3 w-3"` inside a sm Button (also Discovery.tsx:113, FanOutIdeas.tsx:67, Settings.tsx:317/320/442/469); Button sizes its own icon. | Drop the classes. |
| 28 | src/views/ai/Competitors.tsx:46 | §5 / §4.3 | med | Each competitor card stacks up to 6 `CompetitorChips`, one `rounded-full bg-muted` chip per platform (58, which also repeats "(x%)" from the line above) and a nested list of up to 12 boxed rows (69). | A table: competitor, named, share, one column per platform; "Named where you are not" opens from the row. |
| 29 | src/views/ai/Competitors.tsx:58 | §5 | low | Hand-built `rounded-full bg-muted` chips (also 92, Discovery.tsx:70, AnswerDrawer.tsx:119). | `Chip neutral`. |
| 30 | src/views/ai/Discovery.tsx:101 | §7.3 | med | Paid DataForSEO pull: "Run it now…" and "Yes, pull it" (112) have no cost; the "at most $x" sits in a sentence between them; no Escape. | `ConfirmCost label="Pull it now" cost="up to $0.62"`. |
| 31 | src/views/ai/Discovery.tsx:105 | §9 / §1.1 | low | `text-amber-700` and `text-emerald-700 dark:` result lines (121). | `Note`. |
| 32 | src/views/ai/Discovery.tsx:80 | §4.3 | low | Bordered boxes inside a card (also FanOutIdeas.tsx:45, Competitors.tsx:69). | Divider rows. |
| 33 | src/views/ai/FanOutIdeas.tsx:43 | §3 / §3.4 | med | Up to 20 `p-2 text-xs` boxed rows (query, "ran N times · N prompts", outline Add to Work Plan button on every row), with the inline two-click panel inside the row; "In the Work Plan." in `text-emerald-700` (53). | `DataTable` with the button per row only in its open state. |
| 34 | src/views/ai/Settings.tsx:403 | §2.4 / §6 | high | A ~480-line form whose Save is a mid-page card between the aliases and the price-check cards, not a sticky foot bar; Save is off-screen while editing prompts (363). | Sticky `border-t bg-card p-3` bar: "Unsaved changes" left, Save right. |
| 35 | src/views/ai/Settings.tsx:406 | §7.3 | med | The recurring-spend confirm says "Yes, spend about $X a month" with the new total only; no before → after (`savedCost` is available). | `ConfirmCost cost="$X a month, now $Y"`. |
| 36 | src/views/ai/Settings.tsx:230 | §6 | high | Bare `<input>`s: number inputs `h-7 w-12` (230) and `h-7 w-14` (257), prompt text `h-8` (368), alias inputs `h-8` (392, 397), and bare `<select>`s (246, 369); labels beside controls ("Cycle [ ]", "samples [ ]", "Claude / Perplexity: the [ ] most important prompts"). | `Field` + `Input`/`Select`, labels above. |
| 37 | src/views/ai/Settings.tsx:464 | §7.3 | med | "Run now…" and "Check the price…" (430) show cost only on the confirm button; no cost on the first button, not `ConfirmCost`. "Check for answers now" (478) calls `aiTick`, whose note says "sent N" (172), so it can send queued runs with no cost shown or second click. [PM: check behaviour] | `ConfirmCost` with cost on both clicks; show whether the check can send runs. |
| 38 | src/views/ai/Settings.tsx:415 | §9 / §1.1 | med | Save result ("Saved." in emerald, 417) and errors (rose, raw `e.message`, 416) are bare text under the Save card; server warnings are `text-amber-700` (200, 201). | `Note`. |
| 39 | src/views/ai/Settings.tsx:269 | §10 | low | Section title is 11 words ("Extras, each its own switch (off until you turn them on)"); jargon: "LLM Mentions", "cost pilot", "tier", "samples", "cycle". | "Extras (all off until you switch them on)". |
| 40 | src/views/ai/Settings.tsx:379 | §1.4 | low | The remove-prompt Trash icon has `aria-label` but no `title`; the star (365) is 16 px with no padding. | Add `title`, hit area. |
| 41 | src/views/ai/Settings.tsx:97 | bug | low | `setTimeout(() => void refresh(), 2500)` is never cleared, so it can set state after the tab is left. | Keep the id in a ref and clear on unmount. |
| 42 | src/views/ai/AnswerDrawer.tsx:47 | §1.1 / §5 | med | Palette boxes for named/not named (`border-emerald-200 bg-emerald-50` / rose, `dark:`), name pills in emerald-100/amber-50 (73) and a colour-only key "Green: you. Amber: …" (78), source tiles `emerald-300` (99). | Tokens (`good-soft`, `warning-soft`); `Chip`s with words. |
| 43 | src/views/ai/AnswerDrawer.tsx:62 | §1.2 / §1.3 | low | `text-[15px]` (48; also AnswerText.tsx:169/172/198 `[15px]`/`[13px]`, Keywords.tsx:32) and `px-5 py-4` / `px-6 py-4` (156). | Scale sizes, `p-4`. |
| 44 | src/views/ai/AnswerDrawer.tsx:170 | §2.2 / §2.6 | low | The sample switch is hand-built `role="tab"` buttons (no `data-state`, own ring/hover) with the answer below. | `Segmented size="sm"`. |
| 45 | src/views/ai/AnswerDrawer.tsx:70 | §1.2 | low | `h5 text-xs font-semibold` section headings under an `h3` (levels skipped; same Keywords.tsx:39/51); card title is `text-sm`. | `h4 text-sm font-semibold`. |
| 46 | src/components/AnswerText.tsx:198 | §3 / §2.5 | low | A raw `<table>` for the AI's markdown tables, `min-w-[30rem]` scrolling sideways inside its box on a phone; `<mark>` uses `bg-emerald-200`/`amber-200 dark:` (31). | Allow it as content; tokens for the marks. |

## Schema — `src/views/Schema.tsx` (23 issues)
Files read: Schema.tsx, schema/GeneratePanel.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Schema.tsx:396 | §3 / §3.2 / §3.7 | high | The page inventory (every sitemap URL, often hundreds) is a raw `<table>` rendered whole in `overflow-hidden rounded-lg border`: no search, sort, Columns or Export, no TableFrame states, rows `py-1.5` (under 44 px), header `text-[10px] uppercase` (399), columns `w-10/w-40/w-40/w-44/w-8` off the `COL_W` scale, `break-all` instead of truncate + `title`. | `DataTable` in `TableFrame` (`ROW_H.compact`, path primary column, kind `COL_W.status`, date `COL_W.number`). |
| 2 | src/views/Schema.tsx:396 | §3.6 / §2.5 | high | No phone form: the fixed columns need at least 568 px inside `overflow-hidden`, so at 375 the Listed-in and open-link columns are clipped with no way to reach them. [PM: check by eye] | `PhoneCards` below 1100 px. |
| 3 | src/views/Schema.tsx:423 | §6 | high | A bare `<select h-7>` on every row (hundreds) sets the page kind and writes on change with no signal; unconfirmed guesses are marked only by italic grey. | `Select size="sm"` in a DataTable cell, with a "guess" `Chip` and a visible Confirm. |
| 4 | src/views/Schema.tsx:441 | §3.4 | med | "Listed in" prints the same sitemap file on every row (the helper's own comment at 791 says it is the same for every row); the counts per sitemap are already in the line at 341-346. | Drop the column when there is one sitemap; otherwise a group heading per sitemap. |
| 5 | src/views/Schema.tsx:355 | §3.5 / §5 | med | `KindChip` is a hand-built filter (`rounded-full border`, primary fill when active, amber when "warn" at 717). | `PresetChips` ("All" first). |
| 6 | src/views/Schema.tsx:373 | bug | med | The "unclassified" chip does `setKindFilter("all")` for `k === "unknown"` and can never show as active, so clicking it just shows every page: a dead filter. | Add an `"unclassified"` filter value and use it. |
| 7 | src/views/Schema.tsx:476 | §4.3 / §2.4 / §1.2 | med | Four panels (Live audit 476, Service areas 590, Sitemaps 728, GeneratePanel.tsx:133) are each a hand-built `overflow-hidden rounded-lg border` with a `bg-muted/40` header band and `text-xs font-semibold` titles; cards are `rounded-xl shadow-soft` with `text-sm` titles. | `Section` + `Card` with `text-sm font-semibold` title. |
| 8 | src/views/Schema.tsx:285 | §4.3 / §6 | low | The crawl form is `rounded-lg border p-3` with a hand label above `Input`. | `Card p-4` + `Field label="Website"`. |
| 9 | src/views/Schema.tsx:278 | §7.3 / §10 | med | "Clear" removes every discovered page with `window.confirm` (263) and is an outline button; `window.confirm` is only for the unsaved-changes guard (also the place undo at 653). | `ConfirmCost variant="destructive" label="Clear pages"` (no cost). |
| 10 | src/views/Schema.tsx:322 | §1.1 / §9 | med | Meaning colours are `text-destructive`, `bg-destructive/10`, `bg-amber-500/10 text-amber-700 dark:…`, `text-emerald-600 dark:…` (322, 504, 516, 542-546, 560, 636-640, 717, 748), and messages are raw (note = `e.message` 152/201/238, "Could not read the page: {fetchError}" 553, GeneratePanel.tsx:186 prints the code "NO_PAGES"). | `Note` and `good`/`warning`/`bad` tokens; plain sentences. |
| 11 | src/views/Schema.tsx:533 | bug / a11y | med | Table rows with `onClick` and `cursor-pointer` (audit verdicts 533, generated blocks GeneratePanel.tsx:234) are not reachable by keyboard: no button, role, tabIndex or `aria-expanded`. | Put a `<button aria-expanded>` in the first cell. |
| 12 | src/views/Schema.tsx:529 | §3 / §3.2 | med | Three more raw `<table>`s: live-audit verdicts (up to 40 rows, 529), sitemaps (739), generated blocks (GeneratePanel.tsx:228), all `py-1.5` with expand rows by `colSpan`. | `DataTable` (or, for sitemaps ≤10 rows, a short grid at 44 px rows). |
| 13 | src/views/Schema.tsx:516 | §1.2 | low | `text-[10px]` on the count pills and finding codes (516, 560, GeneratePanel.tsx:214) and an uppercase caption that is not a group heading (GeneratePanel.tsx:194); "INCOMPLETE" in capitals (493). | `text-[11px]`; sentence case. |
| 14 | src/views/Schema.tsx:42 | §10 | low | A local `fmtInt` via `toLocaleString`, a custom date `fmtLastmod` (807), and plural hacks "page(s)", "URL(s)", "error(s)", "block(s)" (134, 250, 258, 263; GeneratePanel.tsx:142). | `fmtInt`/`fmtDate`; real plurals. |
| 15 | src/views/Schema.tsx:269 | §9 | low | `if (!projectId) return null` renders a blank page; other pages show "Pick a client". | `EmptyState` "Pick a client". |
| 16 | src/views/Schema.tsx:622 | §5 / §1.1 / §1.4 | med | Service-area chips are hand-built pills in emerald/amber/destructive/dashed (633-641); the "×" undo (649) is a bare text button with `title` only, no `aria-label`; a `window.confirm` follows. | `Chip good/warning/bad/neutral`; `aria-label="Undo this pick"`. |
| 17 | src/views/Schema.tsx:676 | §10 | med | The place choice buttons show the raw Wikidata ID ("Q…") as the main text (`rounded border px-2 py-1 text-[11px]`, bare `rounded`); a shop owner cannot choose by it. | Show the description and region first, the ID as a `title`. |
| 18 | src/views/schema/GeneratePanel.tsx:161 | §6 | med | The Rank Math checkbox writes to the client record on change with no "saved" signal and silently throws away the built result (`setResult(null)`). | Show a `Note` ("Saved. Build again.") or add it to a form with Save. |
| 19 | src/views/schema/GeneratePanel.tsx:247 | §1.4 / bug | med | The icon-only Copy button has `title` but no `aria-label` and no `type`, a hand-made disabled style, and `text-emerald-600` for the done tick (256). | `Button size="icon" aria-label="Copy this block"`. |
| 20 | src/views/schema/GeneratePanel.tsx:238 | §10 | low | The block list prints the raw page-kind key ("serviceshub", "locindex") instead of `PAGE_KIND_LABEL`. | Use the label. |
| 21 | src/views/schema/GeneratePanel.tsx:263 | §2.5 | low | The JSON preview is `max-h-96 overflow-auto` (a box scrolling vertically inside the page; only sideways scroll is allowed for code). [PM: check by eye] | Show it whole, or sideways scroll only. |
| 22 | src/views/schema/GeneratePanel.tsx:106 | bug | low | `setTimeout(() => setCopied(null), 1500)` is never cleared (state after unmount); `downloadAll` (112) has no `catch`, so a failed zip import shows nothing. | Clear the timer; show a `Note` on failure. |
| 23 | src/views/Schema.tsx:299 | §7.1 | low | Three primary buttons on one page: "Crawl sitemap" (299), "Confirm N" (386), "Build schema" (GeneratePanel.tsx:156). | Outline for the secondary two. |

## Issues — `src/views/Issues.tsx` (29 issues)
Files read: src/views/Issues.tsx, src/views/issues/AddIssue.tsx, src/views/issues/FindingPages.tsx, src/views/issues/IssueAfter.tsx, src/views/issues/IssueHistory.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Issues.tsx:59 | §1.1 | high | Severity badges are loud solid fills (`bg-rose-600 text-white`, `bg-orange-500 text-white`, `amber-200`) with `dark:` variants: palette colours, and the loudest chip in the app | Use quiet `Chip` variants (`bad`, `warning`, `neutral`) and say the level in words |
| 2 | src/views/Issues.tsx:67 | §5 | med | `SeverityBadge` is a hand-built `<span class="rounded px-1.5 py-0.5">` (bare `rounded`), not `Chip`; Cannibalisation draws a second, different one | One shared severity chip built on `Chip` |
| 3 | src/views/Issues.tsx:73 | §10 | med | Local `fmtDate` uses `toLocaleDateString()`; also used in the sheet at 357 | Use `fmtDate` from `src/lib/ui/format.ts` |
| 4 | src/views/Issues.tsx:256 | §3.1 | high | Table sits in `min-h-[18rem] flex-1` with no `TableFrame` / `rowHeight` / `density`: a tall box whatever the row count | Wrap in `TableFrame rows={rows.length}` and drop the height class |
| 5 | src/views/Issues.tsx:257 | §3.7 | med | `(all ?? []).length === 0` shows "No issues recorded" while the query is still loading; no skeleton | Pass `loading={all === undefined}` and `empty` to `TableFrame` |
| 6 | src/views/Issues.tsx:264 | §3.6 | high | 11-column table has no phone cards below 1100 px; it scrolls sideways on a phone | `useMediaQuery(TABLE_MEDIA)` and `PhoneCards` below it |
| 7 | src/views/Issues.tsx:91 | §3.3 | med | Column sizes off the scale: 100, 130 (category), 110 (status), 130 (found by), 190 (verified), 70 (work), 120 (google after); "Recorded by" has no size (lines 91,120,127,134,142,158,185) | Use `COL_W` presets (status 140, number 110, narrow 72) |
| 8 | src/views/Issues.tsx:163 | §3.4 | med | "Recorded by", "Found by" and the ✦ on the title all say who made the row, and the "Recorded by" switch above says it a fourth time | Drop the "Recorded by" column (keep ✦ and the switch) |
| 9 | src/views/Issues.tsx:247 | §2.6 | low | Two `Segmented` switches (4 + 3 options) plus a button crowd the page header; filters belong in the toolbar | Move the two switches to `toolbarLeft` of the table |
| 10 | src/views/Issues.tsx:287 | §4.1 | med | `SeverityStrip` hand-builds stat boxes (`rounded-lg border bg-card px-3 py-2 shadow-soft`) with a badge, number and "open" in each | Use `StatGrid` + `StatCard` (label, number, one meta line) |
| 11 | src/views/Issues.tsx:289 | §1.2 | med | Number uses `text-lg` (off the type scale) | `text-2xl font-semibold tabular-nums` via `StatCard` |
| 12 | src/views/Issues.tsx:314 | §1.3 | low | Sheet header/body use `p-5` (lines 314, 326) | `p-4` |
| 13 | src/views/Issues.tsx:368 | §5 | low | Linked-work row is a hand-built `rounded border` button (bare `rounded`) | `rounded-md` / `Button variant="ghost"` row |
| 14 | src/views/Issues.tsx:372 | §5 | med | Old `Badge` shows the raw status code (`doing`, `planned`) plus the month | `Chip` with `STATUS_LABEL` words |
| 15 | src/views/Issues.tsx:333 | §1.4 | low | Inline link icons are `h-3 w-3` (also 348) | `ICON.inline` (h-3.5 w-3.5) |
| 16 | src/views/Issues.tsx:427 | §3.3 | med | Fleet table: client column 320 (off scale); six count columns have no `size`, so each takes `minmax(180px,1.5fr)` and the numbers float far apart | Client `COL_W.primary`, counts `COL_W.number` |
| 17 | src/views/Issues.tsx:428 | §3.4 | med | "Critical" column shows a loud badge or "—" while High/Medium/Low are plain numbers: inconsistent and repeats the badge on every row | Plain number; tone only through `StatCard`-style colour if it is bad news |
| 18 | src/views/Issues.tsx:434 | §10 | med | "Newest issue" is a raw ISO string, left-aligned in a free-width column | `fmtDate`, `COL_W.number`, right-aligned |
| 19 | src/views/Issues.tsx:474 | §3.1 | high | Fleet table in `min-h-[18rem] flex-1`, no `TableFrame`, no loading state (the empty state shows while `issues` is undefined) | `TableFrame` with `loading` and `empty` |
| 20 | src/views/Issues.tsx:478 | §3.6 | high | Fleet table has no phone cards | `PhoneCards` below 1100 px |
| 21 | src/views/issues/AddIssue.tsx:72 | §6 | high | Bare `<select>` for Category | Shared `Select` inside a `Field` |
| 22 | src/views/issues/AddIssue.tsx:16 | §6 | med | All text controls are bare `<input>`/`<textarea>` with a hand-made `FIELD` class (lines 67,100,104,108,112); no `Field`, no help/error placement, no required mark on Title | `Field` + `Input` |
| 23 | src/views/issues/AddIssue.tsx:82 | §6 | med | Severity is a hand-built pill radio group (4 options) | `Segmented` |
| 24 | src/views/issues/AddIssue.tsx:114 | §9 | med | Error is `text-rose-600` text and `e.message` is shown raw (line 52) | `Note tone="bad"` with a plain sentence |
| 25 | src/views/issues/AddIssue.tsx:133 | §7.2 | med | "Add issue" is `size="sm"` (h-8) in the page header beside h-9 switches | `size="default"` |
| 26 | src/views/issues/FindingPages.tsx:39 | §10 | med | Shows "Rule `rule-id`" and "(snapshot id)" raw: jargon a shop owner cannot read | Say "Found by the site crawl" and hide ids |
| 27 | src/views/issues/IssueAfter.tsx:27 | §1.1 | med | `TONE` uses emerald/rose/amber 700 with `dark:` variants | `text-good`, `text-bad`, `text-warning` |
| 28 | src/views/issues/IssueHistory.tsx:12 | §10 | med | `toLocaleString(...)` for the event time | `fmtDate` / `fmtAgo` |
| 29 | src/views/issues/FindingPages.tsx:58 | §1.3 | low | Page rows `rounded border px-2 py-1` (bare `rounded`, tight); icon `h-3 w-3` at 61 | `rounded-md`, `px-3 py-2`, `ICON.inline` |

## Cannibalisation — `src/views/Cannibalisation.tsx` (22 issues)
Files read: src/views/Cannibalisation.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Cannibalisation.tsx:41 | §1.1 | med | Severity tones are rose/amber/slate palette colours with `dark:` variants | Meaning tokens via `Chip` |
| 2 | src/views/Cannibalisation.tsx:49 | §5 | med | Own `SeverityBadge` (`rounded py-px font-semibold`), a second look for the same "High/Medium/Low" as Issues | Shared severity `Chip` |
| 3 | src/views/Cannibalisation.tsx:142 | §3.7 | med | Loading is one grey line of text, no skeleton | `TableFrame loading` |
| 4 | src/views/Cannibalisation.tsx:151 | §4.1 | med | Hand-built `Stat` boxes (uppercase label, `text-xl`, hint only in a `title` tooltip) in a `grid-cols-2 sm:grid-cols-4` | `StatGrid` + `StatCard` with `meta` |
| 5 | src/views/Cannibalisation.tsx:158 | §3.4 | low | Filter row is hand-built (a default and a small `Segmented` side by side, two checkboxes), not `Toolbar` | `Toolbar left`; one `Segmented` size |
| 6 | src/views/Cannibalisation.tsx:196 | §9 | low | "Keywords where A and B compete" banner is a hand-built bordered box | `Note tone="info"` with the Show all button |
| 7 | src/views/Cannibalisation.tsx:207 | §3.1 | high | `min-h-[18rem] flex-1` around both tables, no `TableFrame` | `TableFrame rows density` |
| 8 | src/views/Cannibalisation.tsx:219 | §3.2 | high | `rowHeight={62}` and `rowHeight={48}` (line 230): neither is 44/56/74 | `ROW_H.twoLine` / `ROW_H.compact` and `density` |
| 9 | src/views/Cannibalisation.tsx:211 | §3.6 | high | Neither table has phone cards | `PhoneCards` below 1100 px |
| 10 | src/views/Cannibalisation.tsx:435 | §3.3 | med | Sizes off the scale: 90, 80, 70, 90, 380, 120, 90, 320; primary (360) is the 3rd column, not first | `COL_W` presets; put "Competing pages" first or make Keyword the primary |
| 11 | src/views/Cannibalisation.tsx:445 | §3.4 | med | "Competing pages" cell stacks up to three 16 px text-xs lines in a 62 px row: packed tight [PM: check by eye] | Show the leader and "+N more"; one line per page only in the sheet |
| 12 | src/views/Cannibalisation.tsx:449 | §1.1 | med | Target page text and "Leads / Not leading" use emerald/rose palette (also 389, 468) | `text-good` / `text-bad`, or `Chip good/bad` with words |
| 13 | src/views/Cannibalisation.tsx:452 | §10 | med | `p.position.toFixed(1)` in views (also 313, 358, 368) | `fmtPos` |
| 14 | src/views/Cannibalisation.tsx:39 | §10 | low | Local `pct` instead of `fmtPct` | `fmtPct` |
| 15 | src/views/Cannibalisation.tsx:329 | §1.3 | low | Sheet header and body `p-5` (also 339) | `p-4` |
| 16 | src/views/Cannibalisation.tsx:336 | §1.2 | med | Sheet title `text-lg font-semibold` (off scale) | `text-base font-semibold` |
| 17 | src/views/Cannibalisation.tsx:336 | bug | low | Sheet has no Radix `DialogTitle` (plain `h2`), so a console accessibility warning each time it opens | Use `DialogPrimitive.Title` like Issues |
| 18 | src/views/Cannibalisation.tsx:349 | §5 | med | "Target" pill is `rounded bg-emerald-100 ... font-semibold` hand-built | `Chip variant="good"` |
| 19 | src/views/Cannibalisation.tsx:347 | §1.4 | low | Icons `h-3 w-3` in links (also 371) | `ICON.inline` |
| 20 | src/views/Cannibalisation.tsx:131 | §10 | low | Jargon: "keyword × page data", "lifetime store" (also 398) | "Search Console's keyword-by-page data", "stored history" |
| 21 | src/views/Cannibalisation.tsx:297 | bug | med | `record()` has try/finally with no catch and is called as `void record()`: a failed write is an unhandled rejection and the button just re-enables with no message | catch and show a `Note tone="bad"` |
| 22 | src/views/Cannibalisation.tsx:408 | §10 | low | "Recorded in Issues (open)" prints the raw status code (`wontfix`) | `STATUS_LABEL` |

---

# Group C — Tracking, plans, home and shell

## SERP Tracker — `src/views/RankTracker.tsx` (115 issues)
> **Line numbers in `RankTracker.tsx` and `rank/TrackedPanel.tsx` are from before the worked-example conversion** (find the code by its text). Rows marked ✅ were done in that commit; the rest are left for fix group C.

Files read: RankTracker.tsx, rank/TrackedPanel.tsx, rank/columns.tsx, rank/CheckNow.tsx, rank/CheckedFrom.tsx, rank/PositionChart.tsx, rank/ShotsControl.tsx, rank/VolumesControl.tsx, rank/MapCompetitors.tsx, rank/KeywordLocation.tsx, rank/CompetitorsSheet.tsx, rank/BacklinkGap.tsx, rank/WhatItTakes.tsx, rank/TrackingSetup.tsx, components/ResultLink.tsx (no findings)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/RankTracker.tsx:566 | §2.2 | med | ✅ done in the DS commit — ref page: the tab bar is hand-built (`tabsListClass` + `<button role="tab">`, imported at :32) instead of `Tabs`. | `<Tabs label="SERP Tracker" tabs={TABS} value={tab} onChange={setTab} />` |
| 2 | src/views/RankTracker.tsx:542 | §2.2 / §10 | low | ref page: tab label "Compare around a date" is four words (labels are one to three). | Rename to "Compare dates" or "Before and after". |
| 3 | src/views/RankTracker.tsx:485 | §3.1 | high | ✅ done in the DS commit — ref page: the Compare table sits in `h-[70vh] min-h-[22rem]`, a tall box whatever the row count (a 5-row comparison is a big empty box). | Wrap it in `TableFrame` (density compact) and drop the height class. |
| 4 | src/views/RankTracker.tsx:494 | §3.2 | high | ✅ done in the DS commit — ref page: `rowHeight={40}`, under the 44 px minimum, and no `density` on a frame. | `rowHeight={ROW_H.compact}` with `density="compact"`. |
| 5 | src/views/RankTracker.tsx:486 | §3.6 | high | ref page: the Compare table has no phone cards; its columns add up to about 1,030 px, so below 1100 px it scrolls sideways inside a phone. | Add `PhoneCards` (keyword, Before, After, Change, Clicks) under `TABLE_MEDIA`. |
| 6 | src/views/RankTracker.tsx:511 | §4.1 | med | ✅ done in the DS commit — ref page: `SummaryCard` is a hand-built stat box (`rounded-lg p-4`, `text-xl` value, `text-emerald-600`, a `text-[11px]` multi-line note); used at :446-:470. | `StatGrid cols={3}` with `StatCard tone="good"`; one-line `meta`, move the long reason into `title`. |
| 7 | src/views/RankTracker.tsx:475 | §1.1 / §9 | med | ✅ done in the DS commit — ref page: Google-anomaly warning is a hand-built amber box with palette colours and `dark:` variants. | `<Note tone="warning">…</Note>`. |
| 8 | src/views/RankTracker.tsx:288 | §4.3 | med | ref page: the History box is a hand-built `rounded-lg border bg-card p-3` (wrong radius, padding, no `shadow-soft`) with a bold "History:" run-in label. | A `Card` (`p-4`) with a card title, or a `Section`. |
| 9 | src/views/RankTracker.tsx:373 | §4.3 | low | ref page: the pivot controls box is a hand-built `rounded-lg border bg-card p-4`. | Same `Card` as #8. |
| 10 | src/views/RankTracker.tsx:306 | §6 | med | ref page: bare `<select>` ("Pull history for", `h-8 bg-background`). | Use `Select size="sm"`. |
| 11 | src/views/RankTracker.tsx:395 | §6 | med | ref page: bare `<select>` ("Window length", `h-9 bg-background`). | Use `Select` inside `Field`. |
| 12 | src/views/RankTracker.tsx:381 | §6 | med | ref page: raw `<input type="date">` (`bg-background`) and hand-built label stacks (:303, :375, :392) instead of `Input` + `Field`. | `<Field label="Compare either side of"><Input type="date" …/></Field>`. |
| 13 | src/views/RankTracker.tsx:348 | §9 | med | ref page: history-pull error is `text-red-600` and shows the raw `e.message` / `String(e)` (set at :252). | `<Note tone="bad">` with a sentence ("Google didn't answer. Try again in a minute."). |
| 14 | src/views/RankTracker.tsx:294 | §10 | low | ref page: counts via `toLocaleString` (:248, :294, :449, :467) and raw ISO dates shown as text (:294, :416, :421, :439). | `fmtInt` and `fmtDate`. |
| 15 | src/views/RankTracker.tsx:320 | §1.4 | low | ref page: `h-4 w-4` set on icons inside `Button` (a Button sizes its own). | Drop the icon size classes. |
| 16 | src/views/rank/TrackedPanel.tsx:944 | §3.1 | high | ✅ done in the DS commit — ref page: the table wrapper has an inline height formula `min(130 + rows*ROW_H + groups*34px, 56rem, 82vh)` written by hand. | `TableFrame rows groups density="twoLine"`. |
| 17 | src/views/rank/TrackedPanel.tsx:529 | §3.2 | low | ✅ done in the DS commit — ref page: local `const ROW_H = 74` shadows the shared preset name; `density` is never passed. | `import { ROW_H }` and use `ROW_H.twoLine` with `density="twoLine"`. |
| 18 | src/views/rank/TrackedPanel.tsx:314 | §3.3 | med | ✅ done in the DS commit — ref page: column sizes off the scale: 48 (:314), 135 (:334), 120 (:342), 100 (:350, :403, :466), 210 (:358), 44 (:415), 380 (:435), 150 (:443), 130 (:458), 80 (:474), 190 (:482). | Use `COL_W.narrow/number/status/text/primary`; keyword = `primary` (360). |
| 19 | src/views/rank/TrackedPanel.tsx:802 | §3.7 | med | ref page: returns `null` while loading (a blank area) and, with zero tracked keywords, draws only the cards and no `EmptyState` with a next step (:941 `tracked.length > 0 &&`). Also no error state for the table. | `TableFrame loading empty={{ icon, title: "No tracked keywords yet", action }}`. |
| 20 | src/views/rank/TrackedPanel.tsx:127 | §5 / §3.4 | high | ✅ done in the DS commit — ref page: the Attention cell can hold four hand-built loud chips at once (amber-100 / emerald-100 palette, bare `rounded`, `py-px`, `dark:` variants: :135, :147, :155, :156) in a 210 px column inside a 74 px row; chips wrap. [PM: check by eye] | One `Chip` (warning) per cell with the first problem; the rest in `title`/the panel. |
| 21 | src/views/rank/TrackedPanel.tsx:205 | §5 | med | ✅ done in the DS commit — ref page: "Ads N" is a hand-built `text-[10px]` palette pill (emerald/amber). | `<Chip variant="ads">Ad</Chip>` (or `info`). |
| 22 | src/views/rank/TrackedPanel.tsx:98 | §1.1 / §1.2 | med | ✅ done in the DS commit — ref page: move arrows `text-[10px]` + `text-emerald-600/rose-600`; more palette colours at :168, :230, :231, :251, :253, :277, :491 (`emerald-700`, `amber-700`, `rose-600`). | Tokens `text-good` / `text-warning` / `text-bad`, size `text-[11px]`. |
| 23 | src/views/rank/TrackedPanel.tsx:542 | §1.1 / §5 | med | ✅ done in the DS commit — ref page: main-keyword ★ is `text-amber-500` (same at :936 legend); should be the Main token. | `text-main` (bare ★ per §5). |
| 24 | src/views/rank/TrackedPanel.tsx:550 | §5 | med | ✅ done in the DS commit — ref page: "supporting" is a hand-built `rounded bg-muted text-[10px]` box next to the keyword on every supporting row. | `<Chip variant="money">supporting</Chip>`, or leave it out (it is the quiet default). |
| 25 | src/views/rank/TrackedPanel.tsx:937 | §1.1 / Claude mark | med | ✅ done in the DS commit — ref page: legend "✦ added by Claude" uses `text-violet-500/70` and the old wording. | `text-claude` and the same mark as `ClaudeBadge`. |
| 26 | src/views/rank/TrackedPanel.tsx:202 | §3.4 | med | ref page: same info on every row: "checked 12 Oct" under every Google check (:202), the date under every Local Finder rank (:378), the city under every Searches cell (:278), "· 28 d" under every clicks figure (:265). | Say it once above the table (the "Latest Google check" card already does) and show a row's date only when it differs. |
| 27 | src/views/rank/TrackedPanel.tsx:864 | §4.1 | med | ✅ done in the DS commit — ref page: `HeaderStat` (def :1004) is a hand-built stat box: `text-base` value, a meta that runs to two or three lines with a link inside it (:876-:882). | `StatGrid cols={3}` + `StatCard` with `link="Set up tracking" onLink`, one meta line. |
| 28 | src/views/rank/TrackedPanel.tsx:888 | §9 / §1.1 | med | ✅ done in the DS commit — ref page: "needs a location" banner is a hand-built amber box with `dark:` variants; its buttons override with `bg-background` (:900, :905). | `<Note tone="warning" actions={…}>`. |
| 29 | src/views/rank/TrackedPanel.tsx:916 | §9 | med | ✅ done in the DS commit — ref page: result note is a bare `text-xs text-emerald-700 dark:…` paragraph. | `<Note tone="good">`. |
| 30 | src/views/rank/TrackedPanel.tsx:932 | §9 | med | ✅ done in the DS commit — ref page: shows the raw error text after "Google checks couldn't be read:" in 11 px grey (set at :680). | `<Note tone="bad">` with plain words and a retry. |
| 31 | src/views/rank/TrackedPanel.tsx:837 | §7.1 | med | ref page: "on" toggles use `variant="default"` (:837, :852); with the banner's primary "Use … for N keywords" (:895) and Check now's confirm (`default`) there can be two or three primaries at once. | "On" state = `variant="secondary"`; keep one primary. |
| 32 | src/views/rank/TrackedPanel.tsx:579 | §3.6 | med | ✅ done in the DS commit — ref page: phone view is hand-built (`KeywordCard`, `CardStat`, own `<ul>` with group headings :961-:977) instead of `PhoneCards`; cards show empty stats such as "Attention —". | `PhoneCards` with `groupOf`, `stats`, `onOpen`. |
| 33 | src/views/rank/TrackedPanel.tsx:963 | §3.4 / §6 | med | ✅ done in the DS commit — ref page: raw `<input>` search for the cards, stacked under the toolbar (search should sit on the right of the toolbar). | `Toolbar left={…} right={<SearchInput …/>}`. |
| 34 | src/views/rank/TrackedPanel.tsx:187 | §10 | med | ✅ done in the DS commit — ref page: dates by hand: `fmtDay` `toLocaleDateString` (:187), `toLocaleString` (:196, :245, :376, :872), `toLocaleDateString` (:275). | `fmtDate` / `fmtAgo`. |
| 35 | src/views/rank/TrackedPanel.tsx:612 | §10 | low | ✅ done in the DS commit — ref page: local `ago` and `money` duplicate `fmtAgo` / `fmtMoney` (`money` uses `toFixed`); money also built by hand at :275 (`cpc.toFixed(2)`), :278, :408 (`$${fmtInt(worth)}`). | Import the shared helpers. |
| 36 | src/views/rank/TrackedPanel.tsx:125 | §10 | low | ref page: ranks via `toFixed(1)` (:125, :170, :450, :492, :558). | `fmtPos`. |
| 37 | src/views/rank/TrackedPanel.tsx:349 | §10 | low | ref page: header and labels say "3-pack" (:349, :243, :231); the guide's name is "Map pack". | "Map pack". |
| 38 | src/views/rank/TrackedPanel.tsx:286 | bug | low | ref page: "Choose…" is a `<span>` styled as a link with no handler and no role (the row click opens the sheet). | Make it a real button that opens the keyword's Competitors tab. |
| 39 | src/views/rank/TrackedPanel.tsx:626 | §3.6 | low | ✅ done in the DS commit — ref page: media query hard-coded `(min-width: 1100px)`. | `useMediaQuery(TABLE_MEDIA)`. |
| 40 | src/views/rank/columns.tsx:138 | §3.3 | med | ref page: Compare column sizes 40, 300, 92, 70, 92, 70, 104, 76, 96, 88, 92, 80 (:165, :173, :182, :190, :199, :207, :216, :225, :233, :241, :249). | `COL_W` presets; keyword = `primary` 360. |
| 41 | src/views/rank/columns.tsx:68 | §1.1 / §8 | med | ref page: sparkline strokes/fills `emerald-500` / `red-500` (:68, :72, :76). | `stroke-good` / `stroke-bad` tokens. |
| 42 | src/views/rank/columns.tsx:89 | §1.1 | med | ref page: change cells `text-emerald-600` / `text-red-600` (:89, :99), thin-window `text-amber-600` (:117), star `fill-amber-400 text-amber-500` (:155). | `text-good` / `text-bad` / `text-warning`; star in primary. |
| 43 | src/views/rank/columns.tsx:167 | §3.4 | med | ref page: keyword cell `truncate` with no `title`; the full keyword cannot be read when cut. | Add `title={row.original.query}` and `block`. |
| 44 | src/views/rank/columns.tsx:144 | bug | low | ref page: star toggle is a 14 px icon in a `p-0.5` button, about a 22 px target. | `h-8 w-8` icon button, `ICON.inline` inside. |
| 45 | src/views/rank/columns.tsx:206 | §10 | low | ref page: headers "Δ Position", "Δ Clicks", "Impr." are symbols and abbreviations. | "Position change", "Click change", "Impressions". |
| 46 | src/views/rank/columns.tsx:90 | §10 | low | ref page: `toFixed(1)` (:90) and `toLocaleString` (:101, :235, :243). | `fmtPos`, `fmtInt`. |
| 47 | src/views/rank/CheckNow.tsx:53 | §7.3 | med | ref page: paid "Check now…" does not show a cost on the first button; the first click only loads a preview and the same button becomes the confirm ("Check 12 + 12 map now ($0.02)", no "Yes,", no Escape) and turns primary (:51). | `ConfirmCost` (or its estimate-first form) with `cost="about $0.02"`. |
| 48 | src/views/rank/CheckNow.tsx:60 | §9 | med | ref page: result `text-emerald-700` span (:60) and error `text-rose-600` with the raw `e.message` (:43, :62). | `Note` good / bad with plain words. |
| 49 | src/views/rank/CheckNow.tsx:11 | §10 | low | ref page: local `money` with `toFixed` duplicates `fmtMoney`. | `fmtMoney`. |
| 50 | src/views/rank/CheckedFrom.tsx:22 | §5 | low | ref page: chip is hand-built (`rounded bg-muted px-1.5 py-px text-[10px]`). | `<Chip>`. |
| 51 | src/views/rank/CheckedFrom.tsx:77 | §6 | med | ref page: bare `<select>` ("Check this keyword from"). | `Select size="sm"`. |
| 52 | src/views/rank/CheckedFrom.tsx:106 | §6 | low | ref page: raw `<input>`s `h-8 bg-background` (:106, :122, :126, :130) with hand-built label stacks. | `Input` inside `Field`. |
| 53 | src/views/rank/CheckedFrom.tsx:147 | §9 | med | ref page: error is `text-destructive` and shows raw `e.message` (:51, :64). | `Note tone="bad"`. |
| 54 | src/views/rank/PositionChart.tsx:109 | §8 | med | ref page: series colours `sky-500` and `emerald-500` (:109, :115, :145, :148, :193-:199) instead of tokens (first = primary, second = info). | `hsl(var(--primary))` and `hsl(var(--info))`. |
| 55 | src/views/rank/PositionChart.tsx:38 | §8 | med | ref page: own chart size (640 × 200 viewBox, `h-auto w-full`) instead of `CHART_H.panel`; height follows the sheet width. [PM: check by eye] | Fixed height from `CHART_H.panel`. |
| 56 | src/views/rank/PositionChart.tsx:127 | §8 | med | ref page: "no positions yet" is a small `<p>`, not an `EmptyState` in a chart-height box. | `EmptyState` in a 220 px box. |
| 57 | src/views/rank/PositionChart.tsx:177 | §8 | low | ref page: axis text `fontSize="10"` (:177, :184, :187). | 11. |
| 58 | src/views/rank/PositionChart.tsx:138 | §10 | low | ref page: `toLocaleDateString` (:138) and `toLocaleTimeString` (:148). | `fmtDate` / `dateWords`. |
| 59 | src/views/rank/ShotsControl.tsx:88 | §7.3 | med | ref page: "Take this month's set now…" shows no cost on its first click and "Switch on" confirm (:133) shows no monthly before → after; both hand-rolled, no Escape. | `ConfirmCost` with `cost` and the monthly change. |
| 60 | src/views/rank/ShotsControl.tsx:123 | §5 / §1.1 | med | ref page: On/Off pill is hand-built, `font-semibold`, `bg-emerald-100 text-emerald-900 dark:…`. | `<Chip variant="good">On</Chip>` / `neutral` "Off". |
| 61 | src/views/rank/ShotsControl.tsx:119 | §4.3 | low | ref page: hand-built `rounded-lg border bg-muted/30 p-3` panel. | `Card` `p-4`. |
| 62 | src/views/rank/ShotsControl.tsx:93 | §2.5 | med | ref page: thumbnail strip `overflow-x-auto` scrolls sideways inside the card. [PM: check by eye] | Wrap into a grid or cap to 6 and link to the rest. |
| 63 | src/views/rank/ShotsControl.tsx:113 | §9 | low | ref page: error `text-destructive` with raw `e.message` (:48, :61, :73), result as a plain `<p>` (:112, :148). | `Note`. |
| 64 | src/views/rank/ShotsControl.tsx:15 | §10 | low | ref page: `money` `toFixed(3)` (:15), `day` `toLocaleDateString` (:16), `toLocaleString` (:96). | `fmtMoney` / `fmtDate`. |
| 65 | src/views/rank/VolumesControl.tsx:79 | §7.3 | med | ref page: "Refresh now…" first click has no cost (cost appears after it), switch-on confirm has no monthly before → after; hand-rolled. | `ConfirmCost`. |
| 66 | src/views/rank/VolumesControl.tsx:101 | §5 / §1.1 | med | ref page: same hand-built On/Off palette pill as Shots. | `Chip`. |
| 67 | src/views/rank/VolumesControl.tsx:97 | §4.3 | low | ref page: hand-built `rounded-lg border bg-muted/30 p-3` panel. | `Card`. |
| 68 | src/views/rank/VolumesControl.tsx:15 | bug | low | ref page: local `ago` has no `Math.max(m, 1)`, so a result under a minute old reads "0 min ago"; `money` uses `toFixed(3)` (:14). | `fmtAgo`, `fmtMoney`. |
| 69 | src/views/rank/VolumesControl.tsx:133 | §9 | low | ref page: error `text-destructive` with raw message (:37, :50, :64), results plain `<p>` (:90). | `Note`. |
| 70 | src/views/rank/VolumesControl.tsx:107 | §10 | low | ref page: jargon "tasks" (DataForSEO tasks) in shop-owner text (:81, :107). | "lookups" / "requests". |
| 71 | src/views/rank/MapCompetitors.tsx:94 | §1.1 / §9 | med | ref page: "Not saved yet" is `text-amber-700`; error `text-rose-600` with raw message (:99, :55). | Unsaved note in the save bar; `Note tone="bad"`. |
| 72 | src/views/rank/MapCompetitors.tsx:62 | §10 | low | ref page: jargon "GBP", "main (money) keywords". | "Google Business Profile", "main keywords". |
| 73 | src/views/rank/KeywordLocation.tsx:143 | §6 | med | ref page: bare `<select>` "Device" (`h-8 bg-background`). | `Select size="sm"` in `Field`. |
| 74 | src/views/rank/KeywordLocation.tsx:156 | §6 | med | ref page: bare `<select>` "Priority". | `Select size="sm"` in `Field`. |
| 75 | src/views/rank/KeywordLocation.tsx:64 | §6 | low | ref page: raw city `<input>` `h-8 bg-background`. | `Input`. |
| 76 | src/views/rank/KeywordLocation.tsx:128 | §1.1 / §9 | med | ref page: states in `text-destructive` (:128, :172, :224), `text-amber-700` (:133), `text-emerald-700` (:170); raw `e.message` (:110, :202). | `Note` tones, plain words. |
| 77 | src/views/rank/KeywordLocation.tsx:209 | §4.3 | low | ref page: `SetLocationPanel` is a hand-built `rounded-lg border p-3` card. | `Card` `p-4`. |
| 78 | src/views/rank/CompetitorsSheet.tsx:340 | §3 | high | ref page: hand-written `<table>` "You vs the chosen competitors": one column per chosen competitor, up to 30 rows, `py-1` rows (about 26 px), `text-xs`, in an `overflow-x-auto` box, so it scrolls sideways in a phone sheet; not DataTable. | `DataTable` (rows 44 px) with phone cards, or limit to the last 10 checks. |
| 79 | src/views/rank/CompetitorsSheet.tsx:220 | §2.2 | med | ref page: hand-built six-tab list (`tabsListClass` + buttons, import :44). | `Tabs`. |
| 80 | src/views/rank/CompetitorsSheet.tsx:392 | §6 | med | ref page: bare `<select>` for check frequency. | `Select size="sm"`. |
| 81 | src/views/rank/CompetitorsSheet.tsx:305 | §6 | low | ref page: raw `<input>` "Add a domain" `h-8 bg-background`. | `Input`. |
| 82 | src/views/rank/CompetitorsSheet.tsx:230 | §9 / §1.1 | med | ref page: "newer check looked wrong" box is amber palette, hand-built. | `Note tone="warning"`. |
| 83 | src/views/rank/CompetitorsSheet.tsx:253 | §1.1 | med | ref page: own row `text-emerald-700 dark:text-emerald-300`; "Not saved yet" `text-amber-700` (:319); `text-amber-700 underline` (:401). | `text-good` / `text-warning`. |
| 84 | src/views/rank/CompetitorsSheet.tsx:324 | §9 | med | ref page: error `text-rose-600` with raw message (:112, :175). | `Note tone="bad"`. |
| 85 | src/views/rank/CompetitorsSheet.tsx:55 | §10 | med | ref page: local `fmtDate` shadows the shared helper name and uses `toLocaleDateString`; `toLocaleString` for dates (:212, :231) and counts (:216); money by hand at :217 (`$…toLocaleString()`, `cpc.toFixed(2)`). | `fmtDate`, `fmtInt`, `fmtMoney`. |
| 86 | src/views/rank/CompetitorsSheet.tsx:413 | §7.2 | low | ref page: links built from raw `<button className="text-xs underline">` (:401, :413). | `Button variant="link"`. |
| 87 | src/views/rank/BacklinkGap.tsx:251 | §3.2 | med | ref page: "Sites linking to them, not to you" is up to 15 packed `rounded border px-2 py-1` rows, each a running sentence with four numbers (:254), no columns, no sorting. | A `DataTable` (domain, weight, share, DR, links to). |
| 88 | src/views/rank/BacklinkGap.tsx:81 | §10 | med | ref page: each site card has 5-6 lines of 11 px notes and jargon ("External Authority v0", "Beside the weight: page rank known for…", "confirmation × rel (dofollow 1, nofollow 0.15…)", "log10"); "Pages by kind" (:82) repeats the "Pages with links" and "Home / inner" stats (:76-:77). | Cut to the stats plus one plain line; put the method in a single "How it works" note. |
| 89 | src/views/rank/BacklinkGap.tsx:58 | §1.1 | med | ref page: "you" card `border-emerald-300/60 bg-emerald-50/50 dark:…`. | Token tint (`bg-good-soft`). |
| 90 | src/views/rank/BacklinkGap.tsx:45 | §1.2 | low | ref page: stat label `text-[10px] uppercase tracking-wide` (uppercase is for group headings; 10 px is off the scale). | `text-[11px] text-muted-foreground`. |
| 91 | src/views/rank/BacklinkGap.tsx:33 | §10 | low | ref page: `toLocaleString` (:33), `toLocaleDateString` (:270), `toFixed` (:113). | `fmtInt` / `fmtDate`. |
| 92 | src/views/rank/BacklinkGap.tsx:206 | §9 | low | ref page: error `text-rose-600` with raw message (:148, :190). | `Note tone="bad"`. |
| 93 | src/views/rank/WhatItTakes.tsx:359 | §3 / §3.6 | high | ref page: hand-written `<table className="w-full min-w-[38rem]">` in `overflow-x-auto`: scrolls sideways on a phone, `py-1.5` rows with `text-[10px]` second lines; not DataTable. | `DataTable` plus `PhoneCards` below 1100 px. |
| 94 | src/views/rank/WhatItTakes.tsx:148 | §1.2 | low | ref page: `text-[10px]` (:148, :154). | `text-[11px]`. |
| 95 | src/views/rank/WhatItTakes.tsx:113 | §9 / §1.1 | med | ref page: "no link data yet" box is amber palette with `dark:` variants and a bare select inside. | `Note tone="warning" actions={…}`. |
| 96 | src/views/rank/WhatItTakes.tsx:118 | §6 | med | ref page: bare `<select aria-label="API">`. | `Select size="sm"`. |
| 97 | src/views/rank/WhatItTakes.tsx:144 | §1.1 | med | ref page: row tints `bg-emerald-50/50 dark:bg-emerald-950/20`. | Token tint. |
| 98 | src/views/rank/WhatItTakes.tsx:136 | §9 | med | ref page: notes in `text-emerald-700` / `text-rose-600` (:136, :220, :347, :424) with raw `e.message` (:99, :106, :197, :266, :314, :334). | `Note` with plain words. |
| 99 | src/views/rank/WhatItTakes.tsx:208 | §6 | low | ref page: raw `<input list>` `h-8 bg-background`. | `Input`. |
| 100 | src/views/rank/WhatItTakes.tsx:126 | §7.3 | low | ref page: paid pull is hand-rolled estimate → "Yes, pull N (up to $x)"; no Escape, primary variant on the confirm. | `ConfirmCost`. |
| 101 | src/views/rank/WhatItTakes.tsx:401 | §5 | low | ref page: anchor "chips" are hand-built `rounded bg-background px-1.5 py-0.5`. | `<Chip variant="tag">`. |
| 102 | src/views/rank/WhatItTakes.tsx:395 | §10 | low | ref page: jargon: "Exact match stays within the Link Plan's rule (20% of the page's linking sites from 5 of them…)", "DR", "dofollow". | One plain sentence per idea. |
| 103 | src/views/rank/WhatItTakes.tsx:87 | §10 | low | ref page: money by hand `$${usd.toFixed(2)}`; `toLocaleDateString` (:453, :454). | `fmtMoney`, `fmtDate`. |
| 104 | src/views/rank/WhatItTakes.tsx:65 | bug | low | ref page: `pullSources()` `.then` sets state with no unmount guard. | Add a `live` flag like the other effects. |
| 105 | src/views/rank/TrackingSetup.tsx:280 | §6 | med | ref page: four bare `<select>`s all through `selectClass` (:138): :280, :296, :356, :419. | `Select` (h-8 `size="sm"` where beside buttons). |
| 106 | src/views/rank/TrackingSetup.tsx:354 | §6 | med | ref page: label beside the control ("Frequency" :354, "up to … keywords" :490); numeric `<input>`s drawn with `selectClass` (:291, :492); labels are `text-xs text-muted-foreground`, not `Field`. | `Field` with label above and `Input type="number"`. |
| 107 | src/views/rank/TrackingSetup.tsx:395 | §9 / §1.1 | med | ref page: "pin not confirmed" box is a hand-built amber box with `dark:` variants. | `Note tone="warning" actions`. |
| 108 | src/views/rank/TrackingSetup.tsx:514 | §5 / §1.1 | med | ref page: "Unsaved changes" is a `font-semibold` amber-100 pill with `dark:` colours; "Saved · …" pill (:272) is hand-built. | `Chip variant="warning"` / plain `text-xs` note. |
| 109 | src/views/rank/TrackingSetup.tsx:312 | §9 | med | ref page: warnings `text-amber-700` (:309, :376), errors `text-rose-600` (:312, :556), results `text-emerald-700` (:460, :554); raw `e.message` (:97, :230, :250). | `Note`. |
| 110 | src/views/rank/TrackingSetup.tsx:271 | §2.4 / §10 | low | ref page: own `<h2>` that is a whole sentence ("Automatic tracking: choose what to collect and how often"). | `Section title="Automatic tracking"` with the rest as `description`. |
| 111 | src/views/rank/TrackingSetup.tsx:443 | §7.3 | low | ref page: two hand-rolled two-click flows (map grid scan :443-:457; Save when cost rises :529-:539); no Escape. | `ConfirmCost`. |
| 112 | src/views/rank/TrackingSetup.tsx:405 | §3.2 | low | ref page: grid keyword list is `gap-1.5` rows of checkbox + select, about 32 px high. [PM: check by eye] | Rows at least 44 px, or a table. |
| 113 | src/views/rank/TrackingSetup.tsx:305 | §1.2 | low | ref page: `<strong>` renders bold 700 (:305, :368, :387, :438, :474, :498, :522; also ShotsControl:127, VolumesControl:107, BacklinkGap:225, WhatItTakes:115, :205, :387). | `<span className="font-medium text-foreground">`. |
| 114 | src/views/rank/TrackingSetup.tsx:115 | bug | low | ref page: the ⓘ button is 20 px (`h-5 w-5`) with a 14 px icon, a small touch target. | `h-8 w-8` icon button. |
| 115 | src/views/rank/TrackingSetup.tsx:40 | §10 | low | ref page: local `money` / `ago` duplicate the shared helpers. | `fmtMoney` / `fmtAgo`. |

## SERP Explorer — `src/views/SerpTracker.tsx` (48 issues)
Files read: SerpTracker.tsx, serp/columns.tsx, serp/HistoryGroups.tsx, serp/CheckAgain.tsx, serp/DepthPicker.tsx, serp/CheckNow.tsx, serp/LinkmapChecks.tsx, serp/SerpDetailSheet.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/SerpTracker.tsx:47 | §2.2 | high | The open tab is `useState`, not `useScreenTab`: a reload or the back button drops the tab (and the LinkMap fallback effect at :114 fights it). | `useScreenTab<Tab>("history", ids)`. |
| 2 | src/views/SerpTracker.tsx:209 | §2.2 | med | Hand-built tab list (`tabsListClass` + buttons); the LinkMap count is baked into the label string (:164). | `Tabs` with `count`. |
| 3 | src/views/SerpTracker.tsx:249 | §3.1 | high | "Show every check" table sits in `style={{ height: tableHeight }}` with `clamp(16rem, 130 + rows*44px, 70vh)` built at :160. | `TableFrame rows density="compact"`. |
| 4 | src/views/SerpTracker.tsx:228 | §3.4 | high | Two search boxes show at once in "Show every check": the page's own `<input>` (:228) and the DataTable's built-in search (DataTable always draws one), both wired to the same `search` state. | Drop the page's input in that mode (or use `toolbarLeft` for the switch only). |
| 5 | src/views/SerpTracker.tsx:250 | §3.6 | high | The nine-column "every check" table has no phone cards, so it scrolls sideways on a phone. | `PhoneCards` below `TABLE_MEDIA`. |
| 6 | src/views/SerpTracker.tsx:180 | §4.1 | med | Balance and spend are hand-built stat boxes (`p-3`, `text-xl` value, two-line meta, text-button "Refresh"). | `StatGrid cols={2}` with `StatCard`. |
| 7 | src/views/SerpTracker.tsx:219 | §3.7 / §9 | med | "No checks yet" is a hand-built `<p>` box with no action. | `EmptyState` with a "Check now" button. |
| 8 | src/views/SerpTracker.tsx:227 | §3.4 | med | Own toolbar puts search first on the left, then the switch, then "Check all again"; guide: switches/filters left, search right. | `Toolbar left={Segmented + CheckAgain} right={SearchInput}`. |
| 9 | src/views/SerpTracker.tsx:194 | §9 | med | Shows the raw message: "Unknown: {balance.message}". | One plain line ("Couldn't read the balance. Try Refresh."). |
| 10 | src/views/SerpTracker.tsx:187 | §10 | low | `new Date(balance.at).toLocaleTimeString()`; local `fmtUsd` instead of `fmtMoney`. | `fmtAgo`, `fmtMoney`. |
| 11 | src/views/SerpTracker.tsx:188 | §7.2 | low | "Refresh" is a raw `<button className="underline">`. | `Button variant="link" size="sm"`. |
| 12 | src/views/SerpTracker.tsx:173 | §10 | low | "Check now" is the header button, the tab label (:163) and the card title (CheckNow.tsx:325): three of the same words. | Header button "Run a check", tab "Check now", drop the card title. |
| 13 | src/views/serp/HistoryGroups.tsx:56 | §3 | high | The History tab (the page's main view) is a table drawn by hand: card rows on a CSS subgrid (`xl:grid-cols-subgrid` :56, `sm:grid-cols-[7rem_6.5rem_4.5rem_8.5rem_7.5rem]` :72, `xl:grid-cols-[minmax(10rem,1fr)_repeat(6,max-content)]` :148) with its own widths; no DataTable/TableFrame/PhoneCards, no sort, Columns, Export, loading or empty state, whole list unpaged. | `DataTable` (twoLine rows, expandable per search) in `TableFrame`; `PhoneCards` below 1100 px. |
| 14 | src/views/serp/HistoryGroups.tsx:148 | §2.5 | high | At 1280 the grid has `max-content` columns (nowrap stats, and CheckAgain's confirm "Yes, check this search · about $0.0036") plus a 10 rem keyword, about 1,100 px; the content area is about 990 px beside the sidebar, so the page can scroll sideways. [PM: check by eye] | Move to DataTable, or let the cost button be an icon + `title`. |
| 15 | src/views/serp/HistoryGroups.tsx:92 | §3.4 | med | Same info on every line: its own paid "Check again · ~$0.0036" button (:93) plus the toolbar's "Check all again"; place and device on every line (:67); a cost on each. | One "Check all again" in the toolbar; per-row action on the open row only; place/device once. |
| 16 | src/views/serp/HistoryGroups.tsx:25 | §1.1 | med | Palette colours: `text-emerald-600` / `text-red-600` (:25), `text-amber-700` (:42, :43, :51, :105), `text-emerald-700` (:44, :45, :50). | `text-good` / `text-bad` / `text-warning`. |
| 17 | src/views/serp/HistoryGroups.tsx:102 | §3.2 | med | Expanded check lines are `py-2` rows of about 36 px, packed under the card. | Rows at least 44 px. |
| 18 | src/views/serp/HistoryGroups.tsx:18 | §10 | low | `fmtWhen` uses `toLocaleString`. | `fmtDate` / `fmtAgo`. |
| 19 | src/views/serp/columns.tsx:45 | §3.3 | med | Column sizes 220, 130, 220, 90, 130, 140, 150, 90, 90 (:45, :53, :65, :73, :85, :114, :134, :141, :159). | `COL_W` presets (keyword `primary`, dates `number`). |
| 20 | src/views/serp/columns.tsx:56 | §5 / §3.4 | med | "Where" is a filled `Badge` on every row (default variant for state, outline otherwise), and Where, Location and Device repeat the same words on nearly every row. | Drop Where (it is implied by Location); Device hidden by default; use `Chip` only where it differs. |
| 21 | src/views/serp/columns.tsx:25 | §1.1 | med | Palette colours `text-amber-700` / `text-emerald-700` (:25, :93, :99, :101, :125, :126, :165, :169). | Tokens. |
| 22 | src/views/serp/columns.tsx:47 | §3.4 | low | Keyword and Location cells `truncate` with no `title` (:47, :67). | Add `title`. |
| 23 | src/views/serp/columns.tsx:163 | §3.4 | low | A failed check says "Check failed" in Google #, again in Map pack, and "Error" in Status: the same thing three times a row. | Show it once (Status), "—" in the others. |
| 24 | src/views/serp/columns.tsx:31 | §10 | low | Local `fmtDate` (`toLocaleString`) and `fmtUsd`. | `fmtDate`, `fmtMoney`. |
| 25 | src/views/serp/CheckAgain.tsx:100 | §7.3 | med | Hand-rolled two-click: idle label says "~$0.0036" but the confirm says "about $…" (:103 vs :109); no Escape. | `ConfirmCost` with `cost="about $0.0036"`. |
| 26 | src/views/serp/CheckAgain.tsx:121 | §9 | med | Result is a plain `text-xs` span; error `text-destructive` with raw text (:87, :123 `firstError`, :133). | `Note good` / `bad`, plain words. |
| 27 | src/views/serp/DepthPicker.tsx:23 | §6 | med | Bare `<select>` (`h-8 text-xs`). | `Select size="sm"`. |
| 28 | src/views/serp/DepthPicker.tsx:21 | §6 | med | Label sits beside the control with the price after it ("How many results [Top 20] $0.0072 a keyword"); price uses `toFixed(4)` (:35). | `Field` label above, price as help text via `fmtMoney`. |
| 29 | src/views/serp/LinkmapChecks.tsx:164 | §7.3 | med | Paid flow: "Estimate & run" has no cost on it; the confirm "Run N checks" (:183) has no "Yes," and no cost (the price is in the paragraph above, :176-:179, built with `toFixed(4)`). | `ConfirmCost label="Run N checks" cost="about $0.012"`. |
| 30 | src/views/serp/LinkmapChecks.tsx:199 | §1.1 / §9 | med | Error shown in AMBER (`text-amber-700`), success in `text-emerald-700` (:198), skipped note amber (:181); raw `e.message` (:37, :79, :106, :151). | `Note tone="bad"` / `good` / `warning`. |
| 31 | src/views/serp/LinkmapChecks.tsx:181 | §10 | med | Tells the owner to check from "Check a search" below; that thing is named "Check now" (and is another tab, not "below"). | "Check now (the tab)". |
| 32 | src/views/serp/LinkmapChecks.tsx:172 | §4.3 | low | Confirm box `rounded-lg border bg-muted/40 p-3` inside a card (card in a card). | Divider (`border-t pt-3`). |
| 33 | src/views/serp/LinkmapChecks.tsx:115 | bug | low | `setTimeout(() => void load(), 30_000)` is never cleared: sets state after unmount. | Keep the id in a ref, clear in the effect cleanup. |
| 34 | src/views/serp/CheckNow.tsx:350 | §2.5 | high | The tracked-keywords list is `max-h-72 overflow-auto` inside the card: a box scrolling inside a box inside the page. | Show it whole (page scrolls), or make it a table. |
| 35 | src/views/serp/CheckNow.tsx:425 | §6 | med | Bare `<select>` for the state (class `selectClass` :47); the keywords `<textarea>` (:392) is also hand-drawn. | `Select`; `Field` around the textarea. |
| 36 | src/views/serp/CheckNow.tsx:322 | §4.3 | med | The form is one card with bordered boxes inside it (:396, :419 `rounded-lg border p-3`, :472, :526 `rounded-md border`): cards in a card. | Dividers and `Field`s, no inner boxes. |
| 37 | src/views/serp/CheckNow.tsx:360 | §1.1 / §9 | med | Amber palette is used for "can't be checked", "never checked", errors and warnings (:360, :367, :368, :371, :414, :492, :521, :577, :587), emerald for results (:492, :566); raw `e.message` (:186, :234, :288). | `Note` tones; red for errors. |
| 38 | src/views/serp/CheckNow.tsx:555 | §7.2 | med | "Stop" button is `h-6 px-2 text-xs`, a size off the h-8 / h-9 scale. | `size="sm"`. |
| 39 | src/views/serp/CheckNow.tsx:518 | §7.3 | low | Hand-rolled: "See the price" → "Yes, spend $x" (:540), cost not on the first button, no Escape. | `ConfirmCost` after the estimate step. |
| 40 | src/views/serp/CheckNow.tsx:447 | §6 | low | "Look on a" label sits beside the Segmented. | `Field label="Device"` above. |
| 41 | src/views/serp/CheckNow.tsx:366 | §10 | low | `toLocaleDateString()` (:366). | `fmtDate`. |
| 42 | src/views/serp/SerpDetailSheet.tsx:291 | §5 | med | `Badge` on every result card: filled primary for the map pack, outline "Google result" repeated on every organic row (up to 100 rows). | Show the type only when it is not "Google result", as a quiet `Chip neutral`. |
| 43 | src/views/serp/SerpDetailSheet.tsx:212 | §1.1 / §9 | med | Set-aside boxes `border-red-300 bg-red-50 text-red-900` / amber palette; "mine" row `border-emerald-400 bg-emerald-50` (:287); `text-emerald-700` (:192, :261, :312), `rose-700` (:192), `amber-700` (:166). | `Note bad` / `warning`; token tints. |
| 44 | src/views/serp/SerpDetailSheet.tsx:172 | §3.2 | med | Position history is a hand-built list: `py-1.5` `text-xs` rows (about 28 px), one per check ever kept. | Rows at least 44 px, or a small `DataTable`. |
| 45 | src/views/serp/SerpDetailSheet.tsx:86 | §10 | low | `toFixed(3)` for money (:86, :92); `toLocaleString` for dates (:151, :189, :214) and counts (:250). | `fmtMoney`, `fmtDate`, `fmtInt`. |
| 46 | src/views/serp/SerpDetailSheet.tsx:100 | §9 | low | Error `text-destructive` with raw `e.message` (:70). | `Note tone="bad"`. |
| 47 | src/views/serp/SerpDetailSheet.tsx:305 | §3.4 | low | Result description is `truncate` with no `title`. | Add `title`. |
| 48 | src/views/serp/SerpDetailSheet.tsx:83 | §7.3 | low | Picture purchase is hand-rolled (cost on the first button, "Yes, spend $0.004" second); no Escape. | `ConfirmCost`. |

## Search Console keywords — `src/views/Keywords.tsx` (29 issues)
Files read: src/views/Keywords.tsx, src/views/columns.tsx, src/components/PresetChips.tsx, src/components/ScopeToggle.tsx, src/components/GscReadError.tsx, src/components/AddToPlanButton.tsx, src/components/DetailDrawer.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Keywords.tsx:159 | §3.1 | high | Table fills the page in `min-h-0 flex-1` with no `TableFrame`, `density` or states: a few rows sit in a tall empty box; no loading skeleton or empty state (an empty list just says "No rows match") | `TableFrame` (loading, empty) around the table |
| 2 | src/views/Keywords.tsx:160 | §3.6 | high | No phone cards below 1100 px; the table scrolls sideways on a phone | `PhoneCards` |
| 3 | src/views/Keywords.tsx:152 | §9 | med | Amber banner (`border-amber-200 bg-amber-50 text-amber-800`) hand-built; text says "connect the GSC API (v2)" | `Note tone="warning"`, plain words |
| 4 | src/views/Keywords.tsx:145 | §10 | med | `scored.length.toLocaleString()` in the subtitle (also 146, 147; Pages 138-140) | `fmtInt` |
| 5 | src/views/Keywords.tsx:147 | §2.1 | low | Subtitle changes length and runs to three sentences ("Ranked by opportunity — presets, search, regex, filters. Click a row for detail.") | One line; move "Click a row to open it" under the table |
| 6 | src/views/columns.tsx:192 | §3.3 | med | Every column off the scale: 300 (query), 96, 100, 80, 100, 130, 100, 96, 90, 100, 120, 100, 110, 96 | `COL_W` (primary 360, number 110, narrow 72, status 140) |
| 7 | src/views/columns.tsx:200 | §1.2 | med | "brand" is a default-blue `Badge` at `text-[10px]` on each branded row (loud, off the type scale) | Quiet `Chip variant="neutral"`, or a one-line note above the table |
| 8 | src/views/columns.tsx:216 | §5 | low | Intent column (hidden by default) is a coloured `Badge` with the raw lowercase word | `Chip variant="neutral"`, Sentence case |
| 9 | src/views/columns.tsx:57 | §1.1 | med | Δ clicks / Δ position use `text-emerald-600 / text-red-600`; CTR gap uses `text-amber-600` (lines 70, 150) | `text-good`, `text-bad`, `text-warning` |
| 10 | src/views/columns.tsx:71 | §10 | low | `.toFixed(1)` on a rank move | `fmtPos` |
| 11 | src/views/columns.tsx:156 | §10 | low | Jargon headers: "Δ Clicks", "Δ Pos", "CTR gap", "Geo", "Modifier", "Snapshots" | "Clicks change", "Position change", words a shop owner reads |
| 12 | src/views/columns.tsx:193 | §10 | low | Column header says "Query", the page and the Page keywords screen say "keyword" | "Keyword" |
| 13 | src/components/AddToPlanButton.tsx:34 | §7.2 | med | Hand-built `rounded-md border px-2 py-1 text-xs` button, not a `Button size="sm"`; repeated on every row of three tables | `Button size="sm" variant="outline"` |
| 14 | src/components/AddToPlanButton.tsx:43 | §1.1 | med | "Planned" state is `bg-emerald-50 text-emerald-700` | `bg-good-soft text-good` |
| 15 | src/components/AddToPlanButton.tsx:37 | bug | low | Click when already "Planned" does nothing though it looks like a toggle; a failed add gives no message | Disable it when planned; `Note` on failure |
| 16 | src/components/PresetChips.tsx:20 | §3.5 | low | No "All" chip first (the only way back is to click the active chip again); chips are hand-built, not `Chip`; no `aria-pressed` | Add "All" first; `aria-pressed` |
| 17 | src/components/GscReadError.tsx:13 | §9 | med | Amber alert box hand-built, and the raw `{error}` text is printed in the sentence | `Note tone="warning"`; say "Google didn't answer. Try again" |
| 18 | src/components/DetailDrawer.tsx:46 | §8 | med | Series colours are literal `hsl(243 75% 59%)`, `hsl(217 91% 60%)`, `hsl(38 92% 50%)` (also tooltip row colour) | `hsl(var(--primary))` / `hsl(var(--info))` |
| 19 | src/components/DetailDrawer.tsx:236 | §8 | med | Own recharts chart `height={200}` (not `CHART_H.panel` 220) | `CHART_H.panel` |
| 20 | src/components/DetailDrawer.tsx:163 | §1.2 | med | Drawer title `text-lg font-semibold`; no Radix `DialogTitle` (a11y warning) ; label above is uppercase (160) ; padding `p-5` (159, 178) | `text-base`, `DialogPrimitive.Title`, `p-4` |
| 21 | src/components/DetailDrawer.tsx:168 | §5 | med | Up to four `Badge`s in the header (brand, raw intent, geo, modifier); and "from GSC"/"inferred" Badge at 268 | One `Chip` line, only what differs |
| 22 | src/components/DetailDrawer.tsx:181 | §4.1 | med | Hand-built stat boxes (`Stat` at 406, position box at 185) | `StatGrid` + `StatCard` |
| 23 | src/components/DetailDrawer.tsx:291 | §3.2 | med | Related list rows are `py-1.5 text-sm` buttons (about 32 px) with "clk" jargon (299); unbounded list | 44 px rows; "clicks" |
| 24 | src/components/DetailDrawer.tsx:330 | bug | med | Tag chips are hand-built pills and the remove (X) button has no `aria-label`; the add-tag `Input` (340) has no label and is `h-7 text-xs` | `Chip variant="tag"` + `aria-label="Remove tag X"` |
| 25 | src/components/DetailDrawer.tsx:353 | §6 | med | Bare `<textarea>` with no label; saves through `useDraft` with no "Saved" signal | `Field`; show "Saved" |
| 26 | src/components/DetailDrawer.tsx:367 | §7.3 | med | "Exclude this page (spam)" hides the page from every view in one click and closes the drawer; no second click | `ConfirmCost variant="destructive"` |
| 27 | src/components/DetailDrawer.tsx:397 | §7.2 | med | Footer stacks three full-width buttons; `LogChangeButton` is h-8 beside two h-9 | Same size for all three |
| 28 | src/components/DetailDrawer.tsx:285 | §10 | med | "keyword↔page link", "GSC API (v2)" in the empty text (also 315 "(GSC API)", 196 "clicks/mo", "CTR gap") | Plain words |
| 29 | src/components/DetailDrawer.tsx:231 | §9 | low | Dashed hand-built boxes instead of `EmptyState` (also 284); callout at 195 and Backlinks button at 204 are hand-built | `EmptyState` / `Note` / `Button` |

## Pages — `src/views/Pages.tsx` (11 issues)
Files read: src/views/Pages.tsx, src/components/ExclusionManager.tsx (columns in src/views/columns.tsx)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Pages.tsx:153 | §3.1 | high | Same as Keywords: `min-h-0 flex-1` around `DataTable`, no `TableFrame`/states | `TableFrame` |
| 2 | src/views/Pages.tsx:154 | §3.6 | high | No phone cards | `PhoneCards` |
| 3 | src/views/Pages.tsx:138 | §10 | med | `toLocaleString()` for counts (138, 139, 140) | `fmtInt` |
| 4 | src/views/Pages.tsx:141 | §2.1 | low | Subtitle swaps between "Click a row for detail." and "N hidden by exclusions." and runs long | One line; hint under the table |
| 5 | src/views/columns.tsx:255 | §3.3 | med | Page column `size: 380` (not 360) | `COL_W.primary` |
| 6 | src/components/ExclusionManager.tsx:56 | §7.3 | med | `window.confirm` used to guard hiding half the site (only the unsaved-changes guard may use it) | `ConfirmCost variant="destructive"` |
| 7 | src/components/ExclusionManager.tsx:83 | §6 | med | `<label>` has no `htmlFor`; not `Field`; no error text place | `Field label` |
| 8 | src/components/ExclusionManager.tsx:105 | §2.5 | med | `max-h-72 overflow-auto` list box inside the dialog body (a box in a box) | Let the dialog body scroll; show the list whole |
| 9 | src/components/ExclusionManager.tsx:107 | §9 | low | Empty state is a dashed hand-built box | `EmptyState` |
| 10 | src/components/ExclusionManager.tsx:76 | §10 | low | Description is jargon: "Non-destructive — data is kept and re-fetched on each sync" | "Hidden pages come back when you restore them." |
| 11 | src/components/ExclusionManager.tsx:122 | bug | low | Restore buttons call async functions with no catch (122, 145); icons `h-3 w-3`; `text-destructive` on the Ban icon (72) | Catch and `Note`; `text-bad` |

## Page keywords — `src/views/PageKeywords.tsx` (13 issues)
Files read: src/views/PageKeywords.tsx, src/components/PageKeywordsGsc.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/PageKeywords.tsx:197 | §3.1 | high | `min-h-0 flex-1` around `DataTable`, no `TableFrame` | `TableFrame` |
| 2 | src/views/PageKeywords.tsx:198 | §3.6 | high | No phone cards | `PhoneCards` |
| 3 | src/views/PageKeywords.tsx:43 | §3.3 | med | Sizes 340, 96, 100, 80, 100, 110, 96 off the scale; the columns are copies of `columns.tsx` rather than shared | Reuse the shared metric columns with `COL_W` |
| 4 | src/views/PageKeywords.tsx:105 | §3.4 | low | Opportunity cell is plain `+N` text; Keywords draws a bar under it: same column, two looks | Share `OpportunityCell` |
| 5 | src/views/PageKeywords.tsx:173 | §2.1 | med | Page title is the raw URL path, not the page's name "Page keywords"; a long slug with no break points may push the header wider [PM: check by eye] | Title "Page keywords", the path in the subtitle with `[overflow-wrap:anywhere]` |
| 6 | src/views/PageKeywords.tsx:176 | §10 | low | Subtitle uses "impr" and "pos" and runs five facts | One line in words |
| 7 | src/views/PageKeywords.tsx:187 | §3.7 | low | Loading is a spinner and a line of text | `TableFrame loading` |
| 8 | src/views/PageKeywords.tsx:194 | §10 | med | Empty text is jargon ("keyword↔page join", "coverage: All keywords + keyword×page") and has no action button (§9) | Plain sentence plus a button to Imports |
| 9 | src/components/PageKeywordsGsc.tsx:113 | §2.5 | high | `max-h-72 overflow-auto` list box inside a drawer that scrolls itself | Show the list whole, or page it |
| 10 | src/components/PageKeywordsGsc.tsx:119 | §3.2 | med | List rows are `py-1 text-xs` (about 28 px), tighter than 44 | 44 px rows |
| 11 | src/components/PageKeywordsGsc.tsx:96 | bug | med | Icon-only Export button has a `title` but no `aria-label` | Add `aria-label` |
| 12 | src/components/PageKeywordsGsc.tsx:102 | §9 | med | Error box uses `red-200/red-50/red-800` and prints `e.message` raw (line 60) | `Note tone="bad"` with a plain sentence |
| 13 | src/components/PageKeywordsGsc.tsx:69 | §6 | med | Two unlabelled `Input type="date"` at `h-8 text-xs`; spinner uses `RefreshCw` (74) not `Loader2`; `toLocaleString` at 75; "clk" (124) and raw ISO dates (111) | `Field` labels, `Loader2`, `fmtInt`, `fmtDate` |

## Game Plan — `src/views/GamePlan.tsx` (14 issues)
Files read: src/views/GamePlan.tsx, src/views/work/SourcePlanSection.tsx (and Provenance.tsx for the switch)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/GamePlan.tsx:222 | §3 | high | The plan is a list of tall cards, each with a badge row, a status switch, Remove and four editable fields (priority, target position, target page, notes): the same four fields repeated on every row [PM: check by eye] | A `DataTable` with inline cells and the notes in an opened row |
| 2 | src/views/GamePlan.tsx:236 | §5 | med | Two `Badge`s on every row (kind and raw priority word, "page"/"keyword", "high"); priority is shown again in the select below | One chip at most; show only what differs |
| 3 | src/views/GamePlan.tsx:245 | bug | low | An `ExternalLink` icon sits beside a button that opens the drawer, not a link; icon `h-3 w-3` | Remove it |
| 4 | src/views/GamePlan.tsx:252 | §2.6 | med | Hand-built status segmented (`flex overflow-hidden rounded-md border`, `py-1 text-xs`), no radio roles; `capitalize` prints "Todo" while counts say "to do" | `Segmented size="sm"` with `STATUS_TEXT` words |
| 5 | src/views/GamePlan.tsx:282 | §6 | high | Bare `<select>` for Priority | Shared `Select` in a `Field` |
| 6 | src/views/GamePlan.tsx:296 | §6 | med | Four fields save as you type/leave (`DraftInput`) with no "Saved" signal | Show "Saved" next to the field |
| 7 | src/views/GamePlan.tsx:72 | §9 | med | `?? []` means "Your game plan is empty" shows while the query loads | Treat `undefined` as loading |
| 8 | src/views/GamePlan.tsx:183 | §9 | low | Empty state has no button (text points to Backlinks → Sources) | Add an action button |
| 9 | src/views/GamePlan.tsx:191 | §1.2 | low | Counts have no `tabular-nums` | Add it |
| 10 | src/views/GamePlan.tsx:216 | §10 | low | "Export for VA" is jargon | "Export link building" |
| 11 | src/views/work/SourcePlanSection.tsx:49 | §3 | med | Each queued source is its own card with the category badge repeated; shared by Game Plan and Work Plan | A short `DataTable` or one line per source |
| 12 | src/views/work/SourcePlanSection.tsx:65 | §5 | med | Two `Badge`s per row (category, "Present ✓") | One chip; say it in the second line |
| 13 | src/views/work/SourcePlanSection.tsx:91 | §2.6 | med | Second copy of the hand-built status switch | `Segmented` |
| 14 | src/views/work/SourcePlanSection.tsx:109 | §1.4 | med | Icon-only trash button has `title` but no `aria-label`; remove has no second click; icon `h-3 w-3` at 80 | `aria-label`, `ConfirmCost` |

## Work Plan — `src/views/WorkPlan.tsx` (62 issues)
Files read: src/views/WorkPlan.tsx, src/views/workplan/AddWork.tsx, Filters.tsx, LogRow.tsx, Progress.tsx, ReadyToPlan.tsx, WorkDetail.tsx, WorkRow.tsx, parts.tsx, src/views/work/DidItWork.tsx, DraftPlan.tsx, FromLinkmap.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/WorkPlan.tsx:50 | §7.3 | med | `window.confirm` guards reopening a done item | `ConfirmCost variant="destructive"` |
| 2 | src/views/WorkPlan.tsx:184 | §6 | high | Bare `<select>` for Month in the page header | Shared `Select` |
| 3 | src/views/WorkPlan.tsx:211 | §2.2 | high | Hand-built tab list from `tabsListClass`/`tabsTriggerClass`, count baked into the label, no `aria-label` | `Tabs` with `count` |
| 4 | src/views/WorkPlan.tsx:209 | §2.4 | med | Progress cards and the Add form sit above the tab bar, so the tabs are not first under the header, and the Plan-only progress shows on the Log tab too | Header, tab bar, then the tab's content |
| 5 | src/views/WorkPlan.tsx:227 | §2.5 | high | At xl the plan/log list is `xl:overflow-auto` inside `FillView` (which also scrolls): a box in a box, and below xl the page scrolls instead: two scroll modes | Let the page scroll once |
| 6 | src/views/WorkPlan.tsx:236 | §2.4 | med | "Ready to plan" is `2xl:sticky 2xl:top-0`; nothing but a table header may stick, and if it is taller than the window its foot cannot be reached [PM: check by eye] | Remove sticky |
| 7 | src/views/WorkPlan.tsx:72 | §9 | med | `?? []` so "Nothing planned yet" shows while the items load | Treat `undefined` as loading |
| 8 | src/views/WorkPlan.tsx:240 | §9 | low | Empty state has no action button | Add "Add work" |
| 9 | src/views/WorkPlan.tsx:150 | §1.3 | low | Rows `gap-1.5`, groups `gap-5` (242): off the spacing scale | `gap-2`, `gap-6` |
| 10 | src/views/WorkPlan.tsx:181 | §2.1 | low | Empty-state subtitle is a long sentence | One short line |
| 11 | src/views/WorkPlan.tsx:84 | §10 | low | "(planned)" raw link status in the origin label | Status words |
| 12 | src/views/workplan/WorkRow.tsx:70 | §3 | high | The plan is a hand-built CSS-grid "table" (`ROW_COLS` with fr and rem widths 5.25/5.75/6.75rem, own header row in `WorkHeader`) not `DataTable`; it turns into cards at `xl` (1280) not 1100 | `DataTable` with an expandable row, `PhoneCards` below 1100 |
| 13 | src/views/workplan/WorkRow.tsx:70 | §3.2 | med | Rows are `py-2` with `gap-1.5` between them and 24 px controls: packed tight | 56 px rows, `gap-2` |
| 14 | src/views/workplan/WorkRow.tsx:97 | §7.2 | med | Open arrow is a 24 px (`h-6 w-6`) button | h-8 / h-9 |
| 15 | src/views/workplan/WorkRow.tsx:111 | §7.2 | med | "Log it"/"Cancel" are `Button size="sm"` forced to `h-7 px-2 text-[11px]` (also 120) | Plain `size="sm"` |
| 16 | src/views/workplan/WorkRow.tsx:108 | §6 | low | Bare date input `h-7 text-xs` | `Input type="date"` |
| 17 | src/views/workplan/WorkRow.tsx:16 | §3.4 | low | Own column header row, `text-[11px] uppercase`, `aria-hidden` (screen readers get no headers) | Use the table's header |
| 18 | src/views/workplan/parts.tsx:8 | §1.1 | high | Area chips and accent borders use six palette families (sky, violet, orange, teal, rose, indigo) with `dark:`: a rainbow on every row | One neutral `Chip` per area; no colour |
| 19 | src/views/workplan/parts.tsx:17 | §1.1 | med | `border-l-2` coloured stripe on every row and log row (also LogRow:17) | Remove the stripe |
| 20 | src/views/workplan/parts.tsx:26 | §1.1 | med | Priority and status classes are rose/amber/emerald palette with borders; late status at 84 too | `Chip good/warning/bad/neutral` |
| 21 | src/views/workplan/parts.tsx:59 | §1.2 | med | `AreaChip` is `text-[10px]` with bare `rounded py-px` | `Chip` |
| 22 | src/views/workplan/parts.tsx:67 | §6 | high | Priority and status are bare `<select>`s dressed as `h-6` chips (also 87) | `Select` at h-8, or a menu button |
| 23 | src/views/workplan/parts.tsx:46 | §10 | med | Own `shortMonth`/`shortDay` date formatters | `fmtDate` |
| 24 | src/views/workplan/parts.tsx:100 | §1.1 | med | Due cell uses rose/emerald palette (also 104) | `text-bad` / `text-good` |
| 25 | src/views/workplan/parts.tsx:137 | §3.4 | med | Target cell repeats "Page"/"Keyword"/"Domain" under every row | Say it once in the header |
| 26 | src/views/workplan/parts.tsx:167 | §1.1 | low | Group heading uses `rose-600` for Overdue and a typed "›" as chevron | `text-bad`, `ChevronRight` |
| 27 | src/views/workplan/Filters.tsx:51 | §6 | high | Three bare `<select>`s (Area 51, Status 60, Priority 69) | Shared `Select` |
| 28 | src/views/workplan/Filters.tsx:48 | §3.4 | med | Hand-built search `<input>` and filter bar, not `Toolbar`/`SearchInput` | `Toolbar` + `SearchInput` |
| 29 | src/views/workplan/AddWork.tsx:62 | §6 | high | Bare `<select>` for type (62) and month (111) | Shared `Select` |
| 30 | src/views/workplan/AddWork.tsx:54 | §6 | med | All other controls are bare hand-styled inputs (80, 86, 96, 103, 132, 145), small `h-3.5` checkbox (137), form is a flex-wrap strip | `Field` grid |
| 31 | src/views/workplan/AddWork.tsx:155 | §9 | med | Error `text-rose-600`, `e.message` raw (49) | `Note tone="bad"` |
| 32 | src/views/workplan/AddWork.tsx:57 | §4.3 | low | Card is `rounded-lg p-4` with no `shadow-soft`; Cancel is `outline` (152) not `ghost` | `rounded-xl shadow-soft`; `ghost` |
| 33 | src/views/workplan/LogRow.tsx:17 | §4.3 | med | Every log row is a `rounded-lg p-3` card holding two labelled inputs, Save buttons, Reopen and a "Did it work?" panel: heavy, repeated per row | A table row that opens |
| 34 | src/views/workplan/LogRow.tsx:19 | §6 | med | Bare `input type="date"` at `h-6 font-mono text-xs` with bare `rounded` | `Input type="date"` |
| 35 | src/views/workplan/LogRow.tsx:37 | §1.1 | low | `text-emerald-700 dark:` for "Done by evidence" (also WorkDetail 178) | `text-good` |
| 36 | src/views/workplan/Progress.tsx:8 | §1.1 | med | Tones/bars use slate, amber, emerald, rose with `dark:` | Tokens |
| 37 | src/views/workplan/Progress.tsx:22 | §4.1 | med | Four hand-built clickable stat boxes (`rounded-lg p-3`) with `text-lg` (31) number and a `%` | `StatCard` with a link |
| 38 | src/views/workplan/ReadyToPlan.tsx:37 | §3.2 | med | Suggestion rows are `p-2 text-xs` boxes with up to four text lines and tiny buttons: packed tight; boxes nested in a card (§4.3) | Larger rows, `text-sm`, one meta line |
| 39 | src/views/workplan/ReadyToPlan.tsx:49 | §6 | high | Bare `<select>` at `h-7 text-[11px]` | `Select` |
| 40 | src/views/workplan/ReadyToPlan.tsx:58 | §7.2 | med | Buttons forced to `h-7 px-2 text-[11px]` (also 75, 115, 182) | `size="sm"` |
| 41 | src/views/workplan/ReadyToPlan.tsx:28 | §9 | med | Errors in `text-rose-600`, raw messages (also 31, 32, 67) | `Note tone="bad"` |
| 42 | src/views/workplan/ReadyToPlan.tsx:171 | bug | low | An `h3` inside a `<button>` (invalid content); hand-built count chip (174) | Heading outside, `Chip` |
| 43 | src/views/workplan/ReadyToPlan.tsx:47 | §1.1 | low | `text-amber-700` for "Out of date" | `text-warning` |
| 44 | src/views/workplan/WorkDetail.tsx:59 | §6 | med | Bare inputs `h-8` (59, 82, 214); Save appears only when changed, no unsaved guard | `Field`/`Input`; guard |
| 45 | src/views/workplan/WorkDetail.tsx:200 | §6 | high | Bare `<select>` for Month | `Select` |
| 46 | src/views/workplan/WorkDetail.tsx:37 | §1.1 | med | Emerald/amber/rose palette for redirect and proof text (also 41, 66, 178, 245) | Tokens |
| 47 | src/views/workplan/WorkDetail.tsx:27 | §9 | med | Shows raw `HTTP ${status}` and `e.message` (also 41, 245) | Plain sentence in a `Note` |
| 48 | src/views/workplan/WorkDetail.tsx:93 | §2.4 | low | Local `Section` with an uppercase `text-[11px]` h4 shadows the shared `Section` | Use the shared one |
| 49 | src/views/work/DidItWork.tsx:26 | §1.1 | med | Verdict `TONE` is emerald/rose/amber palette | `Chip good/bad/warning` |
| 50 | src/views/work/DidItWork.tsx:117 | §5 | med | Verdict is a hand-built `rounded-md px-2 py-1` span (also 168) | `Chip` |
| 51 | src/views/work/DidItWork.tsx:173 | §3 | high | Raw `<table>` with `text-[11px]`, `py-0.5` rows (about 20 px) inside `overflow-x-auto`: tight rows, sideways scroll on a phone | `DataTable`, or a short grid at 44 px rows |
| 52 | src/views/work/DidItWork.tsx:105 | §9 | med | `text-rose-600` raw error messages (also 106) | `Note tone="bad"` |
| 53 | src/views/work/DidItWork.tsx:203 | §10 | med | Jargon: "Unit:", "Control: N untouched keywords", "Source: stored data" | Plain words |
| 54 | src/views/work/DidItWork.tsx:115 | §4.3 | low | Card in a card (`rounded-md border p-2.5` inside LogRow/WorkDetail); raw ISO dates (131, 136); `Loader2 mr-1 h-3 w-3` (102) | Divider not card; `fmtDate` |
| 55 | src/views/work/DraftPlan.tsx:24 | §1.1 | med | Priority tone is rose/amber palette; chip `rounded px-1.5` showing the raw word (185) | `Chip` |
| 56 | src/views/work/DraftPlan.tsx:150 | §6 | high | Bare `<select>` for month | `Select` |
| 57 | src/views/work/DraftPlan.tsx:139 | §4.3 | med | A bordered card inside the "Ready to plan" card | Plain section with divider |
| 58 | src/views/work/DraftPlan.tsx:158 | §7.1 | med | "Draft again" and "Add N to month" are both primary buttons in one section | Make Draft `outline` |
| 59 | src/views/work/DraftPlan.tsx:167 | §9 | med | Error `text-rose-600` with raw text; success is `bg-emerald-50` palette (168), notes `bg-muted` (172) | `Note` tones |
| 60 | src/views/work/FromLinkmap.tsx:16 | bug | low | Component is not imported anywhere: dead code | Delete it or mount it |
| 61 | src/views/work/FromLinkmap.tsx:39 | §1.2 | med | `text-[10px] uppercase` chips and an amber palette chip with `dark:` (40) | `Chip` |
| 62 | src/views/work/FromLinkmap.tsx:11 | §10 | low | Own `ago`; `text-rose-600` error (33); raw "Planned link {itemId}" (46) | `fmtAgo`, `Note`, plain words |

## Work all clients — `src/views/WorkAcross.tsx` (6 issues)
Files read: src/views/WorkAcross.tsx (rows and filters come from workplan/WorkRow.tsx, Filters.tsx, parts.tsx: see Work Plan)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/WorkAcross.tsx:61 | §6 | high | Bare `<select>` for Month in the header | `Select` |
| 2 | src/views/WorkAcross.tsx:77 | §6 | high | Bare `<select>` for Client | `Select` |
| 3 | src/views/WorkAcross.tsx:88 | §2.5 | high | List region is `xl:overflow-auto` inside `FillView`: a box in a box | Let the page scroll |
| 4 | src/views/WorkAcross.tsx:89 | §9 | med | `null` while loading: a blank area | Skeleton |
| 5 | src/views/WorkAcross.tsx:94 | §3.4 | low | "Next up" repeats rows already listed under Overdue/Today | Mark them in place |
| 6 | src/views/WorkAcross.tsx:90 | §9 | low | Empty state has no action | Add one |

## What worked — `src/views/WhatWorked.tsx` (14 issues)
Files read: src/views/WhatWorked.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/WhatWorked.tsx:69 | §2.2 | med | Radix `Tabs.Root` with the shared classes instead of `Tabs`; tab label "What works" vs title "What worked" (§10) | `Tabs` |
| 2 | src/views/WhatWorked.tsx:61 | §6 | high | "Read for" label sits beside a bare `<select>` (63) with two options | `Segmented` for All clients / This client |
| 3 | src/views/WhatWorked.tsx:101 | §2.5 | high | `space-y-3 overflow-auto` in both tabs (also 205) inside `FillView` and `Tabs.Content flex-1`: a box in a box | Remove `overflow-auto` |
| 4 | src/views/WhatWorked.tsx:106 | §3 | med | Raw `<table>` with its own header style and `py-2` rows (not 44/56/74); no sorting | `DataTable` or the same row/header sizes |
| 5 | src/views/WhatWorked.tsx:179 | §3 | med | Second raw `<table>` (links by month); headers like "Page-months" | Same |
| 6 | src/views/WhatWorked.tsx:235 | §3 | high | Third raw `<table>` with `py-1.5` rows: tighter than 44 | 44 px rows |
| 7 | src/views/WhatWorked.tsx:105 | §3.6 | high | All three tables sit in `overflow-x-auto` boxes: they scroll sideways on a phone | `PhoneCards` below 1100 |
| 8 | src/views/WhatWorked.tsx:224 | §6 | high | Bare `<select>` for "A page" | `Select` |
| 9 | src/views/WhatWorked.tsx:254 | §1.1 | med | `text-emerald-600 / text-rose-600` for the change | `text-good` / `text-bad` |
| 10 | src/views/WhatWorked.tsx:90 | §9 | med | Error `text-rose-600`, `e.message` raw (line 41) | `Note tone="bad"` |
| 11 | src/views/WhatWorked.tsx:93 | §3.7 | low | Loading is a spinner and a sentence | Skeleton |
| 12 | src/views/WhatWorked.tsx:133 | §3.7 | low | Empty message is a table row (also 261) | `EmptyState` |
| 13 | src/views/WhatWorked.tsx:59 | §2.1 | low | Subtitle is two sentences | One line |
| 14 | src/views/WhatWorked.tsx:184 | §10 | low | "Page-months", "Followed by a gain", "too few to say" in headers/cells | Plainer words |

## Activity — `src/views/Activity.tsx` (9 issues)
Files read: src/views/Activity.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Activity.tsx:181 | §5 | high | Loud `text-[10px] font-semibold uppercase` Created/Changed chip in emerald/sky palette on every row, the same two words repeated | Quiet `Chip`, or group by day and say it once |
| 2 | src/views/Activity.tsx:172 | §3 | med | Up to 1000 entries drawn as cards (`rounded-lg p-3`) each with its own diff [PM: check by eye] | `DataTable` (when, record, what changed) |
| 3 | src/views/Activity.tsx:153 | §2.6 | med | `Segmented` with up to nine record types plus counts | `Select` or `PresetChips` |
| 4 | src/views/Activity.tsx:162 | §9 | med | Warning is amber text, not `Note` | `Note tone="warning"` |
| 5 | src/views/Activity.tsx:167 | §9 | low | "Loading…" as a bare line | Skeleton |
| 6 | src/views/Activity.tsx:195 | §10 | med | `toLocaleString()` for the time | `fmtAgo` / `fmtDate` |
| 7 | src/views/Activity.tsx:214 | §1.1 | med | Diff uses rose/emerald palette (also 216) | `text-bad` / `text-good` |
| 8 | src/views/Activity.tsx:203 | §1.4 | low | `ExternalLink` icon on an in-app "Open" | Arrow after the label |
| 9 | src/views/Activity.tsx:189 | §3.4 | low | The record type is printed on every row even when one type is filtered | Hide it when filtered |

## Campaigns — `src/views/Campaigns.tsx` (15 issues)
Files read: src/views/Campaigns.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Campaigns.tsx:174 | §6 | high | Bare `<select>` for Playbook (also Month 198, Add a step 408) | Shared `Select` |
| 2 | src/views/Campaigns.tsx:183 | §1.1 | med | Option text " · by Claude": the old text mark | Drop it; ✦ is shown next to the picker (190) |
| 3 | src/views/Campaigns.tsx:61 | §1.1 | med | Cell colours are amber-200/emerald-500 palette; done is a solid green fill | Tokens, quieter |
| 4 | src/views/Campaigns.tsx:260 | §3.1 | high | Hand-built scrolling box `min-h-0 flex-1 overflow-auto` around the grid | Page scrolls; a matrix in its own `TableFrame`-sized frame |
| 5 | src/views/Campaigns.tsx:261 | §3.2 | high | Raw `<table>` with 24 px cells and `py-1.5` rows (about 32 px): tighter than 44; sticky header, left column and footer (§2.4) | 44 px rows; only the header sticks |
| 6 | src/views/Campaigns.tsx:260 | §3.6 | high | The wide grid scrolls sideways on a phone [PM: check by eye] | Phone view: one card per client with its steps |
| 7 | src/views/Campaigns.tsx:302 | §1.2 | med | `text-[10px]` in cells (also 327) | `text-[11px]` / `text-xs` |
| 8 | src/views/Campaigns.tsx:312 | bug | med | Step cells are 24 px buttons with only a `title`; "planned" is a blank grey cell (colour only); dropping is right-click only (no keyboard or touch) | `aria-label`, visible words, a drop control |
| 9 | src/views/Campaigns.tsx:433 | §7.3 | med | `window.confirm` for Archive playbook; button styled with `text-destructive` instead of `variant="destructive"` (440) | `ConfirmCost variant="destructive"` |
| 10 | src/views/Campaigns.tsx:394 | §6 | med | Playbook name saves on blur with no signal | Show "Saved" or add a Save |
| 11 | src/views/Campaigns.tsx:253 | §9 | med | While `grid` is undefined "Nothing applied for this month" shows | Treat `undefined` as loading |
| 12 | src/views/Campaigns.tsx:245 | §9 | low | The result of Apply is plain grey text | `Note tone="good"` |
| 13 | src/views/Campaigns.tsx:246 | §10 | med | Jargon: "That is the recurrence mechanism: no timer to trust" | Plain sentence |
| 14 | src/views/Campaigns.tsx:388 | §4.3 | low | Step editor card `rounded-lg p-4`, no `shadow-soft` | `rounded-xl shadow-soft` |
| 15 | src/views/Campaigns.tsx:365 | §1.1 | low | Footer counts `text-emerald-600 / text-amber-600` | Tokens |

## Timeline — `src/views/timeline/Timeline.tsx` (17 issues)
Files read: src/views/timeline/Timeline.tsx, src/components/LogChange.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/timeline/Timeline.tsx:42 | §1.1 | med | Event colours are hex (`#6366f1`, `#059669`, …) used in styles (283, 325) | Token-based colours |
| 2 | src/views/timeline/Timeline.tsx:257 | §8 | med | Series colour `hsl(243 75% 59%)` (also 170); `#111827`, `#fff` at 256, 268 | `hsl(var(--primary))`, `hsl(var(--muted-foreground))` |
| 3 | src/views/timeline/Timeline.tsx:227 | §8 | med | Chart is `h-72` (288): the page's own chart should be `CHART_H.page` 360 | `CHART_H.page` |
| 4 | src/views/timeline/Timeline.tsx:253 | §8 | low | Axis text `fontSize: 10` (also 254) | 11 |
| 5 | src/views/timeline/Timeline.tsx:189 | §6 | high | Bare `<select>` with its "For" label beside it | `Select` in a `Field` |
| 6 | src/views/timeline/Timeline.tsx:186 | §2.6 | low | Metric `Segmented` is default size and the range one is `sm`, side by side | One size |
| 7 | src/views/timeline/Timeline.tsx:183 | §7.2 | low | `LogChangeButton` is `size="sm"` in the page header | `size="default"` |
| 8 | src/views/timeline/Timeline.tsx:215 | §9 | med | Error is `text-rose-600`, `e.message` raw | `Note tone="bad"` |
| 9 | src/views/timeline/Timeline.tsx:217 | §4.3 | low | Chart card `rounded-lg p-3 sm:p-4`, no `shadow-soft` | `rounded-xl p-4 shadow-soft` |
| 10 | src/views/timeline/Timeline.tsx:222 | §8 | med | "Nothing stored" is a `py-10` line, not an `EmptyState` in a box the chart's height | `EmptyState` |
| 11 | src/views/timeline/Timeline.tsx:326 | §10 | med | Raw ISO days in events, the events heading (303) and legend (289) | `fmtDate` / `dateWords` |
| 12 | src/views/timeline/Timeline.tsx:329 | §1.1 | low | `text-rose-700 dark:text-rose-300` for a down event | `text-bad` |
| 13 | src/views/timeline/Timeline.tsx:327 | §5 | low | Each event shows a colour dot and a source chip: the same fact twice | Dot only, or chip only |
| 14 | src/components/LogChange.tsx:107 | §6 | med | The eight change kinds are hand-built pills (neither `Segmented` nor `Select`) | `Select` |
| 15 | src/components/LogChange.tsx:127 | §6 | med | Bare inputs and textarea (127, 131, 141, 150) | `Field` + `Input` |
| 16 | src/components/LogChange.tsx:152 | §9 | med | Error `text-rose-600`, raw `e.message` (92); success `text-emerald-700` without `role="status"` (154) | `Note` |
| 17 | src/components/LogChange.tsx:191 | §7.2 | low | Top-bar icon button forced to `h-8 w-8`; Save has no spinner (162) | h-9 icon, `Loader2` |

## Portfolio — `src/views/Portfolio.tsx` (27 issues)
Files read: src/views/Portfolio.tsx, src/components/GscConnectionCheck.tsx, src/components/OrphanGscData.tsx (plus DataTable, TableFrame, PhoneCards, StatCard, Note, Chip, Progress for reference)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Portfolio.tsx:533 | §3.1 | high | Table sits in `h-[calc(100dvh-7rem)] min-h-[26rem]`: a tall box even with 3 clients (the comment says it is on purpose), no TableFrame. The page is also a `FillView` (L483) holding a fixed-height child. | `ScrollView` + `TableFrame rows={rows.length} density="compact"`; delete the wrapper div. |
| 2 | src/views/Portfolio.tsx:534 | §3.7 | high | `(projects ?? []).length === 0` shows "No clients yet" while the live query is still loading (`projects` undefined); no loading or error state for the fleet fetch (rows show "—" while it loads). | `TableFrame loading={!projects} error={…} empty={{…}}`. |
| 3 | src/views/Portfolio.tsx:167 | §3.3 | high | Column sizes 190 / 135 / 150 / 85 / 150 / 150 / 120 / 140 / 260 (L167, 179, 187, 192, 196, 201, 203, 204, 205): none are on the COL_W scale. | Client `COL_W.primary` (360), clicks/impr/position `COL_W.number`, AI/history `COL_W.status`, property `COL_W.text`. |
| 4 | src/views/Portfolio.tsx:537 | §3.6 | high | No phone cards: the six visible columns are about 860 px wide, so below 1100 px the table scrolls sideways inside the box. | `useMediaQuery(TABLE_MEDIA)` and `PhoneCards` with the same columns. |
| 5 | src/views/Portfolio.tsx:99 | §1.1 | med | `Delta` uses `text-emerald-600 dark:text-emerald-400` / `text-rose-600 dark:text-rose-400` (palette colours plus `dark:` variants). | `text-good` / `text-bad`. |
| 6 | src/views/Portfolio.tsx:115 | §5 | med | History status is coloured plain text (`text-emerald-700`, `text-rose-600`, `text-sky-700`) instead of a Chip; "Complete" is repeated on every row (information that says nothing). | `Chip` good/bad/info/neutral, and leave "Complete" blank or say it once in the history card. |
| 7 | src/views/Portfolio.tsx:129 | §9 | med | The row shows the raw Google error cut at 60 characters (`row.error.slice(0, 60)`) in the cell. | Say "Google didn't answer", keep the raw text in `title`. |
| 8 | src/views/Portfolio.tsx:134 | §10 | low | `toLocaleString()` for counts (L134, L516, L517) and `toFixed(1)` for position (L192). | `fmtInt` / `fmtPos`. |
| 9 | src/views/Portfolio.tsx:149 | §1.1 | med | `AiCell` uses emerald/rose palette plus ▲/▼ glyphs and `text-xs` (the rest of the row is `text-sm`), so the row has two font sizes. | `text-good`/`text-bad`, `text-sm`; plain "+2"/"−1" words. |
| 10 | src/views/Portfolio.tsx:258 | §4.3 | med | `HistoryCard` (L258), `AlertsPanel` (L338), the store-unavailable note (L485) and the stat boxes (L521) are hand-built `rounded-lg border bg-card p-4`: wrong radius, no `shadow-soft`. | `Card className="p-4"`; the unavailable note is a `Note tone="warning"`. |
| 11 | src/views/Portfolio.tsx:268 | §9 | med | "Nothing is syncing" warning is a hand-built red box with `border-rose-300 bg-rose-50 text-rose-800 dark:…`. | `Note tone="bad" actions={<Button size="sm" variant="outline">Open Imports</Button>}`. |
| 12 | src/views/Portfolio.tsx:514 | §4.1 | med | Four hand-built stat boxes (`grid gap-2`, `rounded-lg border px-3 py-2`), with the number in `text-lg font-semibold` (off the type scale, L524). | `StatGrid cols={4}` with `StatCard`. |
| 13 | src/views/Portfolio.tsx:306 | §1.1 | med | `SEVERITY_DOT` uses `bg-rose-600 / bg-amber-500 / bg-emerald-600`; the dot (L326) is the only severity signal and has no text or `aria-hidden`. | `bg-bad / bg-warning / bg-good`, add the word ("High") or `aria-hidden` plus a chip. |
| 14 | src/views/Portfolio.tsx:319 | bug | med | `Item` is a component declared inside `AlertsPanel`'s render, so every render remounts every alert button (loses hover/focus). | Move `Item` outside `AlertsPanel`. |
| 15 | src/views/Portfolio.tsx:484 | §2.1 | med | Subtitle is two sentences with raw ISO dates ("2026-09-01 to 2026-09-28"); the same ISO style is in L341. | One line ("Search Console, last 28 days against the 28 before"), dates via `fmtDate`. |
| 16 | src/views/Portfolio.tsx:512 | §9 | med | Load failures print the raw message (`getJson` throws "HTTP 500") in `text-xs text-rose-600`. | `Note tone="bad"`: "Search Console didn't answer. Try again in a minute." |
| 17 | src/views/Portfolio.tsx:359 | §1.1 | low | "Wins to tell the client" heading is `text-emerald-700 dark:text-emerald-400`. | `text-good`. |
| 18 | src/views/Portfolio.tsx:195 | §10 | low | Header "AI visibility" (name is "AI Visibility"); "Clicks · 28d" / "Impressions · 28d" is shorthand. | "AI Visibility"; "Clicks, 28 days". |
| 19 | src/views/Portfolio.tsx:542 | §3.4 | low | Row opens a client but no "Click a row to open it" hint under the table. | Add the hint line. |
| 20 | src/components/GscConnectionCheck.tsx:63 | §4.3 | med | Hand-built `rounded-lg border bg-card p-4`; its list (L90) is a bordered box inside the card. | `Card`; drop the inner border (divider). |
| 21 | src/components/GscConnectionCheck.tsx:49 | bug | low | `Row` is a component defined inside render (remounts on each render). | Move it out or inline it. |
| 22 | src/components/GscConnectionCheck.tsx:50 | §3.2 | med | Rows are `py-1.5 text-xs` (about 32 px, packed) and every row repeats the same "Open in Imports" button and a "No property" note. | 44 px rows; one "Open Imports" for the card, and the row only when it differs. |
| 23 | src/components/GscConnectionCheck.tsx:83 | §9 | med | Error is raw `e.message` in `text-xs text-rose-600` (L42-43). | `Note tone="bad"` with a plain sentence. |
| 24 | src/components/GscConnectionCheck.tsx:75 | bug | low | `notConnected.length > 0 &&` (L75, L86) is always true here (early return L29); the spinner icons carry `mr-1 h-3 w-3` that the Button overrides (L77). | Remove the dead conditions and the icon classes. |
| 25 | src/components/OrphanGscData.tsx:56 | §4.3 | med | Hand-built card, and each orphan (L66) is a bordered box inside it. | `Card`, rows separated by dividers. |
| 26 | src/components/OrphanGscData.tsx:86 | §6 | med | Bare `<input>` hand-styled (`h-9 rounded-md border bg-background px-2`) with its own label (L83), not `Field` + `Input`. | `Field` + `Input`. |
| 27 | src/components/OrphanGscData.tsx:88 | §7.3 | med | "Remove for good" (permanent delete) is the default primary button; the result message (L63) is a grey box for success and failure alike, with raw `e.message` (L48) and no `role="status"`. | `variant="destructive"`; `Note tone="good"/"bad"`. |

## Today's Focus — `src/views/TodaysFocus.tsx` (39 issues)
Files read: src/views/TodaysFocus.tsx, src/components/{ActionCard,AiAlertsCard,KpiCard,PerformanceChart,PlacementAlertsCard,SiteIntegrityCard,SyncGscButton,Sparkline}.tsx (GscReadError is used here but was not in my list, so not read)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/TodaysFocus.tsx:113 | §9 | med | `!totals` shows "No data yet" with an Import button while the totals are still being read (the hook gives `null` until it resolves). [PM: check by eye] | Show a loading state until the read ends. |
| 2 | src/views/TodaysFocus.tsx:143 | §2.1 | med | Subtitle is two sentences and jargon ("Import a second snapshot to unlock trends and decay detection", L148; "prioritized, not a wall of rows", L118). | One plain line. |
| 3 | src/views/TodaysFocus.tsx:170 | §4.1 | low | KPI row is a bare `grid gap-4`; the guide's row is `StatGrid` (`gap-3`). Same `gap-4` at L195 and L230. | `StatGrid cols={4}`; `gap-3`. |
| 4 | src/views/TodaysFocus.tsx:200 | §1.1 | med | Card accents are palette classes: `text-emerald-600` (L200), `text-red-600` (L210, and L94), `text-amber-600` (L219). | Pass meaning tokens `text-good / text-bad / text-warning`. |
| 5 | src/views/TodaysFocus.tsx:108 | §10 | med | "impr" / "clk" abbreviations in rows (L108, L245, L279). | "impressions" / "clicks"; or labelled values. |
| 6 | src/views/TodaysFocus.tsx:232 | §1.3 | med | `Card className="p-5"` (also L269). | `p-4`. |
| 7 | src/views/TodaysFocus.tsx:277 | §1.2 | low | Country codes shown `uppercase` (uppercase is for group headings only), raw codes not names. | Country name via `Intl.DisplayNames`, no uppercase. |
| 8 | src/views/TodaysFocus.tsx:244 | §2.5 | low | Devices and Top countries rows are `flex justify-between` with long right-hand text and no `min-w-0`/wrap; may overflow a 375 px card. [PM: check by eye] | `min-w-0`, `flex-wrap`, or put the numbers on a second line. |
| 9 | src/components/ActionCard.tsx:36 | §1.3 | med | `Card className="flex flex-col p-5"`. | `p-4`. |
| 10 | src/components/ActionCard.tsx:42 | §1.2 | low | Card title is `font-semibold` with no size (renders 16 px); the guide's card title is `text-sm font-semibold`. | `text-sm font-semibold`. |
| 11 | src/components/ActionCard.tsx:45 | §5 | med | The count is a hand-built `rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold` pill. | `<Chip>`. |
| 12 | src/components/AiAlertsCard.tsx:31 | §1.3 | med | `Card className="p-5"`. | `p-4`. |
| 13 | src/components/AiAlertsCard.tsx:42 | §1.1 | med | Dots are `bg-rose-600` / `bg-emerald-600`; the text carries the meaning but the colour is palette. | `bg-bad / bg-good`. |
| 14 | src/components/AiAlertsCard.tsx:34 | §10 | low | Title "AI visibility" (name is "AI Visibility"); icon is 16 px heading the card (should be 20, `ICON.card`, L33); "Open AI Visibility" is a bare underlined `<button>` (L35). | Fix name, `h-5 w-5`, `Button variant="link"`. |
| 15 | src/components/KpiCard.tsx:35 | §1.3 | med | `Card className="p-5"`; label is `text-sm` (guide: xs muted). The guide says KpiCard is a StatCard with a delta chip, but it is not built on StatCard (no `min-h-24`, no `h-full`). | Rebuild on StatCard (`p-4`, label `text-xs`). |
| 16 | src/components/KpiCard.tsx:39 | §1.1 | med | Delta chips use `bg-emerald-50 text-emerald-700` / `bg-red-50 text-red-700` at `text-xs`; hand-built chips (L39, L45). | `Chip variant="good"/"bad"`. |
| 17 | src/components/KpiCard.tsx:64 | §8 | med | Sparkline colours are hex-style `hsl(142 71% 45%)` / `hsl(217 91% 60%)`. | `hsl(var(--good))` / `hsl(var(--primary))`. |
| 18 | src/components/KpiCard.tsx:52 | §10 | low | `toFixed(1)` for the delta in a view component. | A shared formatter (`fmtPct`/`fmtPos`). |
| 19 | src/components/PerformanceChart.tsx:84 | §1.3 | med | `Card className="p-5"`. | `p-4`. |
| 20 | src/components/PerformanceChart.tsx:124 | §8 | med | Own chart height `height={240}`. | `CHART_H.section` (280) or `.panel` (220). |
| 21 | src/components/PerformanceChart.tsx:27 | §8 | med | Series colours `hsl(243 75% 59%)`, `hsl(217 91% 60%)`, `hsl(38 92% 50%)` (L27-29) and the annotation line `hsl(243 75% 59%)` / `hsl(243 60% 45%)` (L140, L142). Not the primary/info tokens. | `hsl(var(--primary))`, `hsl(var(--info))`, grey for annotations. |
| 22 | src/components/PerformanceChart.tsx:127 | §8 | med | X axis prints raw ISO dates ("2026-10-14") with no `tickFormatter`; axis text is `fontSize: 10` (L127, L129, L142). | Short date via `dateWords`/`fmtDate`; 11 px. |
| 23 | src/components/PerformanceChart.tsx:102 | §6 | med | Annotate form: hand-built `rounded-lg border bg-background p-3` box inside the card, labels are bare `<span text-[11px]>` (L104, L108), inputs forced to `h-8 text-xs`. | `Field` + default `Input`; no inner box. |
| 24 | src/components/PerformanceChart.tsx:153 | §5 | med | Annotation chips are hand-built (`rounded-full bg-secondary px-2 py-0.5 text-xs`) with raw ISO date (`{a.date}`, L155). | `Chip` + `fmtDate`. |
| 25 | src/components/PerformanceChart.tsx:156 | bug | med | Remove-annotation `<button>` is icon-only with no `aria-label`/`title`, and deletes at once (cannot be undone). | `aria-label="Remove note …"`; `ConfirmCost variant="destructive"` or keep the note until a second click. |
| 26 | src/components/PerformanceChart.tsx:53 | §8 | low | A chart with fewer than 2 points renders nothing (should be an `EmptyState` in a chart-height box). Icons `h-3.5` (L96, L118) fight the Button's own 16 px rule. | `EmptyState`; drop icon classes. |
| 27 | src/components/PlacementAlertsCard.tsx:59 | §1.3 | med | `Card className="p-5"`. | `p-4`. |
| 28 | src/components/PlacementAlertsCard.tsx:33 | §1.1 | med | `DOT` uses `bg-rose-600 / amber-500 / emerald-600`; the heading icon is `text-rose-600` at 16 px (L61); the dot has no `aria-hidden` (L75). | Tokens; `ICON.card`; `aria-hidden`. |
| 29 | src/components/PlacementAlertsCard.tsx:87 | §10 | low | `a.since.slice(0, 10)` prints a raw ISO date. "Link Plan" is a bare `text-xs` button (L66). | `fmtDate(a.since)`; `Button variant="link"`. |
| 30 | src/components/SiteIntegrityCard.tsx:117 | §9 | med | The alarm is a hand-built `border-2` box in `border-amber-400/70 bg-amber-50` or `border-destructive/60 bg-destructive/5`, with `text-amber-600/800` and `text-destructive` (L119, L122); no `role="alert"`. | `Note tone="warning"/"bad"` (or Card with a `border-bad/30` header strip) with tokens. |
| 31 | src/components/SiteIntegrityCard.tsx:124 | §10 | med | Wording is for an SEO engineer: "injected-spam compromise", "words it has nothing to do with", "coverage set to keyword × page", "unlisted pages … sitemap" (L124-143, L176, L236). | Plain: "Pages that look planted by someone else"; say what to do. |
| 32 | src/components/SiteIntegrityCard.tsx:167 | §9 | med | `Could not work out which pages serve it: {mine.error}` prints the raw message. | Plain sentence, raw text in `title`. |
| 33 | src/components/SiteIntegrityCard.tsx:200 | §1.3 | low | Nested boxes (`rounded border`) with bare `rounded` (L172, L187, L200) inside a card. | Dividers; `rounded-lg` if a box is needed. |
| 34 | src/components/SiteIntegrityCard.tsx:151 | §1.2 | low | `text-[11px]` used for paragraphs of reading text (L151, L214, L218, L240, L249); micro is for chips and a row's second line. "page(s)" (L236). | `text-xs`; proper plural. |
| 35 | src/components/SyncGscButton.tsx:137 | §9 | med | Failure is a `text-destructive` line truncated at 22 rem beside the button, raw `e.message`, so the "what to do" part is cut off. | `Note tone="bad"` under the header, plain words. |
| 36 | src/components/SyncGscButton.tsx:124 | §10 | med | `toLocaleTimeString` (L124) and raw ISO dates (`${startDate} → ${endDate}`, L125; `lastDay`, L78; `rangeEnd`, L122). | `fmtAgo` / `fmtDate`. |
| 37 | src/components/SyncGscButton.tsx:61 | §10 | low | Buttons "Connect GSC" / "Sync GSC" (name is Search Console; "GSC" is for a tight column header); the icon is `text-red-500` (palette). | "Sync Search Console"; `text-bad`. |
| 38 | src/components/SyncGscButton.tsx:139 | §1.1 | low | Success text `text-emerald-700`; status spans (L137-143) have no `role="status"`. | `text-good`; wrap in `Note`/`role="status"`. |
| 39 | src/components/Sparkline.tsx:15 | §10 | low | Default formatter is `toLocaleString()`. | `fmtInt`. |

## Reports — `src/views/Reports.tsx` (41 issues)
Files read: src/views/Reports.tsx, src/views/reports/PortfolioReport.tsx, src/views/reports/Since.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/views/Reports.tsx:57 | §2.2 | med | Own tab bar built from `tabsListClass`/`tabsTriggerClass` and handed to the three sub-pages as a prop. | `<Tabs>` (still with `useScreenTab`). |
| 2 | src/views/Reports.tsx:128 | §6 | med | Bare `<select id="rp-month">`, hand-styled. | `Field` + `Select`. |
| 3 | src/views/Reports.tsx:122 | §2.1 | med | Page-header actions hold two form fields (Month, "Prepared by (optional)", a bare hand-styled `<input>` at L140). Headers hold buttons. | Move both to a `Toolbar` above the list; use `Input`. |
| 4 | src/views/Reports.tsx:157 | §2.5 | high | Client list is `max-h-[45vh] overflow-auto` (and `xl:min-h-0` in a flex-fill grid): a box scrolling inside the page. | Show the whole list (page scrolls), or a DataTable in TableFrame. |
| 5 | src/views/Reports.tsx:152 | §2.5 | med | At 1280 the grid is `xl:flex-1 xl:min-h-0`, so list and report become separate inner scrollers and the report height is whatever is left. [PM: check by eye] | `ScrollView`; let both columns be their natural height. |
| 6 | src/views/Reports.tsx:317 | §2.5 | med | Report preview `iframe` is `min-h-[30rem] flex-1` with its own scrollbar (a second vertical scroller); same in PortfolioReport L70 and Since L315. [PM: check by eye] | Size the iframe to its document height, or add a guide exception for embedded document previews. |
| 7 | src/views/Reports.tsx:163 | §3.2 | low | Client rows are `py-2 text-sm` (about 36 px, under the 44 minimum). | 44 px rows. |
| 8 | src/views/Reports.tsx:39 | §5 | med | Status pills use `bg-amber-100 text-amber-900 dark:…` / `bg-emerald-100 …` and `text-[10px] font-semibold` (L167, L238); the same status reads "None" in the list and "Not built yet" in the header. | `Chip` warning/good/neutral, one wording. |
| 9 | src/views/Reports.tsx:121 | §2.1 | med | Subtitle is three sentences. | One line. |
| 10 | src/views/Reports.tsx:146 | §9 | med | Errors print the raw message in `text-rose-600` (L146, L215, L225, L282, L420, and `text-[11px]` L374, L414). | `Note tone="bad"`, plain words. |
| 11 | src/views/Reports.tsx:267 | §1.1 | med | Unsaved-edits warning is `text-amber-700 dark:text-amber-300` text. | `Note tone="warning"`. |
| 12 | src/views/Reports.tsx:268 | §7.3 | med | Approve (locks for good) has a hand-built confirm panel (`rounded-lg border bg-background p-3`) instead of `ConfirmCost`. | `ConfirmCost label="Approve" variant="default"` (two clicks). |
| 13 | src/views/Reports.tsx:301 | §7.3 | med | "New link" (old link stops working) and "Turn the link off" run on one click. | `ConfirmCost variant="destructive"`. |
| 14 | src/views/Reports.tsx:295 | bug | low | Copy: `setTimeout(setCopied(false))` runs even when the clipboard call fails, and a rejected `writeText` is unhandled with no message (same Since.tsx:275). | `.then(ok).catch(show a Note)`; clear the timer on unmount. |
| 15 | src/views/Reports.tsx:369 | §6 | med | Editor uses bare `<input>`s (L369, L407, and the link box L290) styled by hand at `h-8`; labels are `<p>` not `Field`; two Save buttons ("Save headline" L383, per-line "Save" L409) in one form. | `Input`/`Field`; one Save in a foot bar. |
| 16 | src/views/Reports.tsx:162 | bug | med | Switching client or month while the editor has unsaved lines silently drops them (`ReportPanel` remounts on key) with no `registerNavGuard`; the Approve block is the only guard. | Register a nav guard while `unsaved`; ask before switching. |
| 17 | src/views/Reports.tsx:27 | §10 | low | `toLocaleDateString` in `when()`. | `fmtDate`. |
| 18 | src/views/Reports.tsx:218 | §4.3 | low | Hand-built boxes `rounded-lg border bg-card p-3/p-4` (L218, L269, L284, L361). Spinners and icons carry `mr-1 h-3 w-3 / h-4 w-4` (L223, L254, L258, L262, L274, L299) on top of the Button gap; `gap-1.5` (L251, L377). | `Card`; drop the icon classes; `gap-2`. |
| 19 | src/views/Reports.tsx:150 | §9 | low | "No clients yet" EmptyState has no action; loading is a lone 16 px spinner (L148, L215) not a skeleton. | Action "Add a client"; skeleton. |
| 20 | src/views/reports/PortfolioReport.tsx:50 | §6 | med | Bare hand-styled `<input id="pf-by">` in the page header. | `Field` + `Input` in a Toolbar. |
| 21 | src/views/reports/PortfolioReport.tsx:52 | §7.2 | med | Refresh and Print are `size="sm"` (h-8) in the page header, beside an h-9 input (L50): row heights differ. | `size="default"` in a page header. |
| 22 | src/views/reports/PortfolioReport.tsx:43 | §2.1 | med | Subtitle is two long sentences. | One line. |
| 23 | src/views/reports/PortfolioReport.tsx:62 | §9 | med | Raw error line `text-sm text-rose-600`. | `Note tone="bad"`. |
| 24 | src/views/reports/PortfolioReport.tsx:35 | bug | low | `load()` sets state after an unmount (no cancel flag); the loading spinner is the only loading state (L64). | `live` flag; skeleton. |
| 25 | src/views/reports/PortfolioReport.tsx:42 | §10 | low | The tab is "All clients", the report is titled "Portfolio" (L70), and the sidebar's Portfolio is a different page. | One name per thing. |
| 26 | src/views/reports/Since.tsx:21 | §5 | med | `CHIP` uses `bg-sky-100 / amber-100 / emerald-100` + `dark:` and `text-[10px]` (L96, L224); "Locked" for `ready`, "None" for others. | `Chip` + one set of words. |
| 27 | src/views/reports/Since.tsx:55 | §2.1 | med | Subtitle is three sentences (about 280 characters). | One line. |
| 28 | src/views/reports/Since.tsx:61 | §6 | med | Bare hand-styled `<input id="sr-by">` in the page header (also the link box L270). | `Field` + `Input`. |
| 29 | src/views/reports/Since.tsx:86 | §2.5 | high | Client list `max-h-[45vh] overflow-auto`: a box scrolling inside the page (same as Reports L157). | Show it whole or DataTable. |
| 30 | src/views/reports/Since.tsx:79 | §9 | med | Raw error lines (L79, L147, L167, L212) in `text-rose-600`. | `Note tone="bad"`. |
| 31 | src/views/reports/Since.tsx:173 | §10 | med | Facts line prints raw ISO periods and `toLocaleString()` counts, with `?` for a missing value (L177) and raw `asOf` (L227, L231); `when`/`longDay` use `toLocaleDateString` (L13-14). | `fmtDate` / `fmtInt`; `—` for missing. |
| 32 | src/views/reports/Since.tsx:174 | §10 | low | Names "Rank checks", "Map scans", "AI answers" (guide: Google check, Map grid, AI Visibility). | Use the guide names. |
| 33 | src/views/reports/Since.tsx:204 | §1.1 | low | Amber text `text-amber-700 dark:text-amber-300`. | `Note tone="warning"`. |
| 34 | src/views/reports/Since.tsx:252 | §7.3 | med | Hand-built approve confirm (same as Reports L268). | `ConfirmCost`. |
| 35 | src/views/reports/Since.tsx:284 | §7.3 | med | "Turn the link off" / "New link" (L281, L284, L307) are one-click. | `ConfirmCost variant="destructive"`. |
| 36 | src/views/reports/Since.tsx:91 | §3.2 | low | Client rows `py-2` (about 40 px) with a `text-[11px]` second line. | 44/74 px row heights. |
| 37 | src/views/reports/Since.tsx:151 | §4.3 | low | Hand-built cards (`rounded-lg border bg-card p-3/p-4`, L151, L160, L214, L266, L296). | `Card`. |
| 38 | src/views/reports/Since.tsx:83 | §9 | low | EmptyState without action; spinner icons `mr-1 h-3 w-3` (L165, L209, L217, L238, L257, L308). | Action; drop classes. |
| 39 | src/views/reports/Since.tsx:131 | bug | low | `load`/`act` set state after the panel unmounts (key change on client switch) with no cancel flag. | `live` flag. |
| 40 | src/views/reports/Since.tsx:275 | bug | low | Same clipboard handling as Reports L295. | Same fix. |
| 41 | src/views/Reports.tsx:261 | bug | low | Approve's explanation lives in `title` on a *disabled* button, and `Button` has `disabled:pointer-events-none`, so the title never shows (the L267 text does, so this one is a dead tooltip). | Remove the dead title or fix `Button`. |

## App shell — `src/components/layout/Sidebar.tsx` (42 issues)
Files read: src/components/layout/{Sidebar,Topbar,DateRangePicker}.tsx, src/components/{CommandBar,EnrichmentRulesDialog,LocalPlacesDialog,NewProjectDialog,ProjectDialogs,ViewErrorBoundary}.tsx
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/components/layout/Sidebar.tsx:199 | §7.3 | med | `window.confirm` is used for the "save that removes many rows" decision; the guide reserves it for the unsaved-changes guard. | Dialog with a destructive `ConfirmCost`. |
| 2 | src/components/layout/Sidebar.tsx:518 | §9 | med | `window.alert("The export failed: <raw message>")`: a blocking alert, raw error. | Inline `Note tone="bad"` in the menu/page. |
| 3 | src/components/layout/Sidebar.tsx:211 | §1.1 | med | Sync indicator dots use `bg-emerald-500 / amber-500 / red-500 / red-600`. | `bg-good / warning / bad`. |
| 4 | src/components/layout/Sidebar.tsx:550 | bug | med | Trash-list Restore and "Delete permanently now" are icon-only with `title` but no `aria-label`, and a 22 px hit area (`p-1`). | `aria-label`, `Button size="icon"`. |
| 5 | src/components/layout/Sidebar.tsx:307 | bug | low | `pick()` calls `onNavigate()` (closes the phone drawer) even when `setView` returns false (an unsaved-form guard kept the screen). | `if (setView(key)) onNavigate?.()`. |
| 6 | src/components/layout/Sidebar.tsx:453 | §6 | low | Bare `<input>` for the client search in the menu, hand-styled. | `SearchInput` / `Input`. |
| 7 | src/components/layout/Sidebar.tsx:245 | §1.3 | low | Bare `rounded` (L245); `px-5` off the spacing scale (L363); `text-[11px]` for a paragraph (L643); `text-destructive` instead of `text-bad` (L527, L569). | Scale values / tokens. |
| 8 | src/components/layout/Sidebar.tsx:176 | §5 | low | The Work Plan count is a hand-built pill. "Export for MCP (JSON)" (L523) and "Enrichment rules" (L505) are jargon. | `Chip`; plain wording. |
| 9 | src/components/layout/Topbar.tsx:69 | §7 | med | Four header triggers are hand-built `rounded-lg border bg-card h-9` buttons (L69, L86, L138, L231): wrong radius for a control (`rounded-md`) and not `Button variant="outline"`. | `Button variant="outline"`. |
| 10 | src/components/layout/Topbar.tsx:190 | §7.2 | med | Header buttons mix heights: the Claude activity icon forced to `h-8 w-8` and Import `size="sm"` (h-8) sit beside h-9 triggers. | One height (h-9) across the bar. |
| 11 | src/components/layout/Topbar.tsx:138 | bug | med | On a phone the label span is `hidden sm:inline`, leaving the compare buttons icon-only with no `aria-label` or `title` (L138, L231). | `aria-label`. |
| 12 | src/components/layout/Topbar.tsx:73 | §1.2 | low | `kbd` is `text-[10px]` with bare `rounded`. | `text-[11px] rounded-md`. |
| 13 | src/components/layout/Topbar.tsx:35 | bug | low | `snapshots.sort(...)` sorts the live-query array in place during render. | `[...snapshots].sort(...)`. |
| 14 | src/components/layout/Topbar.tsx:121 | §10 | low | Raw ISO ranges "start → end" (L14, L121, L225, L226); jargon "snapshot" (L104, L162, L47). | `fmtDate` range helper; "report period". |
| 15 | src/components/layout/Topbar.tsx:202 | §7.1 | low | A primary "Import" is always on screen, so a page that has its own primary button shows two (e.g. TodaysFocus empty state "Import data"). | Make topbar Import `outline`, or add a guide exception. |
| 16 | src/components/layout/DateRangePicker.tsx:115 | §10 | med | The trigger label is a raw ISO range; the phone label is made by regex-stripping the year (L143); preset hints are `text-[10px]` ISO (L181, L184, L207). | `fmtDate`-based short range; 11 px. |
| 17 | src/components/layout/DateRangePicker.tsx:219 | §9 | med | "Not synced yet" note is a hand-built `border-amber-200 bg-amber-50 text-amber-800` box. | `Note tone="warning"`. |
| 18 | src/components/layout/DateRangePicker.tsx:233 | §6 | med | The two date inputs have no label or `aria-label` (heading "Custom range" is not a label), custom `h-8 text-xs`. | `aria-label="From"/"To"`, or `Field`. |
| 19 | src/components/layout/DateRangePicker.tsx:260 | §9 | med | Raw `e.message` in `text-destructive`. | `Note tone="bad"`. |
| 20 | src/components/layout/DateRangePicker.tsx:154 | §1.2 | low | `text-[10px]` (L181, L207, L213) and `text-[11px]` paragraph (L219, L261). | `text-xs` / micro only for labels. |
| 21 | src/components/layout/DateRangePicker.tsx:221 | §7.1 | low | Two primary buttons in one menu ("Sync 16 months", "Apply range", L250). | One primary; the other outline. |
| 22 | src/components/layout/DateRangePicker.tsx:97 | §10 | low | "Loading GSC data…" and a title that says "Keywords & Pages (queries Google Search Console)" (L133). | "Search Console". |
| 23 | src/components/CommandBar.tsx:54 | §10 | low | Palette names differ from the sidebar: "Monthly reports · all clients" for Reports (L66), "Portfolio · all clients", "What worked · all clients", "Link spend ·…", "Costs ·…" (L54, L63-65). | Use the sidebar words. |
| 24 | src/components/NewProjectDialog.tsx:43 | §6 | med | `<label>` has no `htmlFor` and the `Input` no `id` (click on the label does nothing, screen readers get no name); same at L47, ProjectDialogs.tsx:60, 64, 152, 290, EnrichmentRulesDialog.tsx:42. | `Field`. |
| 25 | src/components/NewProjectDialog.tsx:26 | bug | med | `submit` awaits `createProject` with no try/catch: a failure is an unhandled rejection and the dialog just sits there; same in ProjectDialogs.tsx:43 (Rename). | try/catch with an inline `Note`. |
| 26 | src/components/NewProjectDialog.tsx:39 | §10 | low | "Everything is stored locally on this device" contradicts the sidebar ("synced to your private RankLens vault"); the "Client (optional)" field has a domain placeholder `acme.com` (L48). | Correct the sentence; label the field "Website". |
| 27 | src/components/ProjectDialogs.tsx:122 | §9 | med | Raw `e.message` in `text-destructive` (L122, L162, L232, L300). | Plain sentence. |
| 28 | src/components/ProjectDialogs.tsx:251 | §10 | med | Purge dialog lists "every snapshot, keyword, page, trend, backlink import, issue, work item, link plan, tracked keyword, SERP check, game-plan item, tag and note" and "backlink cache": a wall of jargon (also L137-139). | A short list of what the owner recognises. |
| 29 | src/components/ProjectDialogs.tsx:147 | §9 | low | Result boxes are `rounded-lg border bg-muted/40 p-3` (L147, L277). | `Note tone="good"`. |
| 30 | src/components/ProjectDialogs.tsx:213 | bug | low | `fetchPurgePreview(...).then(...)` has no `.catch`: a failure leaves "checking what's actually stored…" forever. | Catch and say "Could not check". |
| 31 | src/components/EnrichmentRulesDialog.tsx:53 | §6 | med | Tag editor uses a bare `<input>` inside a hand-built bordered box, tags are hand-built `rounded-full bg-secondary px-2 py-0.5 text-xs` pills (L46, L189 dashed ones). | `Input` + `Chip variant="tag"`. |
| 32 | src/components/EnrichmentRulesDialog.tsx:48 | bug | med | Remove-tag `<button>` is icon-only with no `aria-label`/`title`. | `aria-label={`Remove ${t}`}`. |
| 33 | src/components/EnrichmentRulesDialog.tsx:127 | §9 | med | Footer status prints the raw error ("Re-tag failed — no keywords changed: <message>") as `text-xs` grey; `n.toLocaleString()` (L122). | `Note`; `fmtInt`. |
| 34 | src/components/EnrichmentRulesDialog.tsx:142 | §10 | med | Jargon: "Enrichment rules", "re-tags every keyword (branded / intent / geo)", "Save & re-tag", "Suggest from SERP checks". | Plain words ("Client terms", "Save"). |
| 35 | src/components/EnrichmentRulesDialog.tsx:135 | §2.5 | med | Four tag editors plus suggestions in a dialog that has no body scroll (shared `DialogContent`); on a short window the Save bar is off-screen. [PM: check by eye] | Fix at `DialogContent` (see Shared). |
| 36 | src/components/EnrichmentRulesDialog.tsx:105 | bug | low | `suggestCompetitors` has no try/catch or busy state; the dialog closes on overlay click and drops edits with no ask (also LocalPlacesDialog L99). | try/catch; guard on unsaved. |
| 37 | src/components/LocalPlacesDialog.tsx:116 | §3.2 | med | Place rows are `py-1 text-sm` (about 28 px, packed), and each carries a `text-[10px]` hand-built source pill (L122) with the label "GBP" (L20). | 44 px rows; `Chip`; "Google Business Profile". |
| 38 | src/components/LocalPlacesDialog.tsx:123 | bug | med | Remove-place `<button>` icon-only, no `aria-label`/`title`. | `aria-label`. |
| 39 | src/components/LocalPlacesDialog.tsx:132 | §6 | med | The place and state inputs have no label at all (placeholders only: "Place name…", "FL"). | `Field`s side by side. |
| 40 | src/components/LocalPlacesDialog.tsx:113 | §2.5 | low | `max-h-64 overflow-y-auto` list inside the dialog (a box in a box). [PM: check by eye] | Let the dialog body scroll. |
| 41 | src/components/LocalPlacesDialog.tsx:79 | §9 | med | Raw errors ("Could not suggest places: <message>", "Not saved: <message>", L92); description is jargon ("trusts this list outright", L107); name "Local grid" (guide: Map grid). | Plain wording and guide name. |
| 42 | src/components/ViewErrorBoundary.tsx:80 | §9 | med | Shows `error.message` raw in both the floating notice (L80) and a `<pre>` (L120); the compact notice is a fixed bottom-right toast (L75) and the app has none; hand-built buttons (L65, L91); `text-red-600` (L77, L103). | `Note tone="bad"` with a plain line and a "Copy details" button. |

---

# Design-system session (shared parts)

## Shared components — `src/components/{DataTable,PageHeader,ViewContainer,EmptyState,Provenance,PositionBadge,KpiCard}.tsx`, `src/components/ui/*`, `src/components/charts/*` (31 issues)
Files read: DataTable, PageHeader, ViewContainer, EmptyState, KpiCard, Provenance, PositionBadge, ui/{badge,button,card,input,dialog,sheet,progress,segmented,tabs,section,stat-card,toolbar,chip,field,confirm-cost,note,table-frame,phone-cards}, lib/ui/{sizes,format}, charts/{BarTip,ChartLegend,ChartTooltip,RangeButtons,useChartPointer}. (KpiCard findings are under Today's Focus.)
| # | file:line | rule | sev | what's wrong | one-line fix |
|---|---|---|---|---|---|
| 1 | src/components/DataTable.tsx:236 | §3.2 | high | ✅ fixed in the DS commit — `rowHeight` defaults to 44 but the guide says standard 56 is the default and `TableFrame` defaults `density="standard"` (56): a page that sets only one gets a frame sized for different rows. The guide also tells pages to pass the height twice (`rowHeight` and `density`). | One prop: DataTable takes `density` and reads ROW_H; default `standard`. |
| 2 | src/components/DataTable.tsx:400 | §3.3 | high | The "no `size` = free space (`minmax(180px, 1.5fr)`)" branch can never run: TanStack's `getSize()` defaults to 150, so a column with no size is a fixed 150 px (no column flexes; checked in table-core 8.21.3 `ColumnSizing.ts`). | `defaultColumn: { size: 0 }` or read `columnDef.size` directly. |
| 3 | src/components/DataTable.tsx:666 | bug | high | ✅ fixed in the DS commit — A clickable row is a `div onClick` with no `role`, `tabIndex` or Enter/Space handler: no keyboard user can open a row on any table. | `role="button"`/`tabIndex={0}`/`onKeyDown` when `onRowClick`. |
| 4 | src/components/DataTable.tsx:512 | §7.2 | med | ✅ fixed in the DS commit — Toolbar controls differ in height: search `Input` h-9, regex toggle `size="icon"` h-9, but Filters/Columns/Export are `size="sm"` h-8. | All `size="default"` (h-9) in a toolbar. |
| 5 | src/components/DataTable.tsx:610 | §3.2 | med | Header row is `py-2 text-xs` (about 33 px, `HEAD_H` is 36) and grows when column filters open; so the `TABLE_CHROME_H` budget drifts. [PM: check by eye] | `h-9` header; `HEAD_H` imported. |
| 6 | src/components/DataTable.tsx:498 | bug | med | Icon-only buttons without `aria-label`: clear search (L498), term remove (L71), regex toggle has only `title` (L512). Sort buttons have no `aria-sort` (L619). | Add labels. |
| 7 | src/components/DataTable.tsx:582 | §1.1 | med | ✅ fixed in the DS commit — "filtered" is a hand-built `bg-amber-50 text-amber-700` pill; regex errors `text-destructive` (L585-587). | `Chip variant="warning"`; `text-bad`. |
| 8 | src/components/DataTable.tsx:691 | §3.4 | low | Cells are `truncate` but no `title` is added automatically, so every page has to remember it. | Add `title` for string cell values. |
| 9 | src/components/DataTable.tsx:579 | §10 | low | ✅ fixed in the DS commit — "1 rows" plural; placeholder "Search… (exact + close matches)", "ranked by closeness to", "Toggle regex search" are jargon (L234, L584, L515). | "1 row"; plainer words. |
| 10 | src/components/DataTable.tsx:226 | §3.2 | low | ✅ fixed in the DS commit — `GROUP_HEAD_H = 34` is redefined here, not imported from `sizes.ts`; can drift. | Import it. |
| 11 | src/components/ui/table-frame.tsx:20 | §3.2 | low | `density` is a second source of row height beside DataTable's `rowHeight` (see #1); TableFrame's skeleton also hard-codes 5 rows. | Derive both from one value. |
| 12 | src/components/ui/phone-cards.tsx:37 | §3.6 | med | ✅ fixed in the DS commit — PhoneCards has no search, sort, loading or error, so "the same search" (§3.6) cannot be met with it; the empty state is a plain `<p>` and the "Open" button is a hand-built `<button>` (L59), not `Button`. | Add `search` and `loading/error` props; `Button size="sm" variant="outline"`; `EmptyState`. |
| 13 | src/components/ui/stat-card.tsx:56 | §4.1 | low | ✅ fixed in the DS commit — The comment says "2 across on a phone" but the classes are `grid-cols-1`. | Make code and comment agree (`grid-cols-2`). |
| 14 | src/components/ui/tabs.tsx:49 | §2.2 | low | ✅ fixed in the DS commit — A count renders "(4)" but the guide says "Open work 4"; the tab bar is about 42 px tall (`py-1.5` + `p-1` + border) while buttons and `Segmented default` are 36 px; roles `tab` with no arrow-key movement or `aria-controls`. [PM: check by eye] | Align height to h-9; arrow keys. |
| 15 | src/components/ui/confirm-cost.tsx:8 | bug | med | ✅ fixed in the DS commit — `confirmLabel` lower-cases the first letter: "AI check" becomes "Yes, aI check", "SERP check" becomes "Yes, sERP check" (names in guide §10). | Lower-case only when the second letter is lower-case. |
| 16 | src/components/ui/confirm-cost.tsx:68 | bug | low | Escape works only while focus is inside the span; a mouse user who clicks elsewhere keeps the ask open. | Reset on blur outside / `useEffect` keydown. |
| 17 | src/components/ui/field.tsx:30 | bug | med | ✅ fixed in the DS commit — `htmlFor` is optional and children are not wired, so a `Field` without `htmlFor` has a label tied to nothing (the exact bug in the dialogs above). | `useId` and `cloneElement`/context to wire the child's id. |
| 18 | src/components/ui/note.tsx:28 | §9 | low | ✅ fixed in the DS commit — Guide says `role="status"` but `warning` is announced as `alert` too; a `neutral` tone exists that the guide does not list. | Align the guide and the component. |
| 19 | src/components/ui/badge.tsx:6 | §5 | med | ✅ fixed in the DS commit — `Badge` overlaps `Chip`: bordered, `px-2.5 text-xs` (louder and bigger), variants `success/danger` (palette `emerald-50`, `red-50`, `amber-50`) beside Chip's `good/bad`; it renders a `<div>`, invalid inside `<p>`/spans. | Make `Badge` a deprecated alias of `Chip`; add a lint for new use. |
| 20 | src/components/ui/button.tsx:13 | §7.2 | med | `disabled:pointer-events-none` kills the tooltip of every disabled button (Reports Approve, `ConfirmCost title`); `size="lg"` (h-10, L21) exists but the guide has only h-9/h-8; no `loading` prop, so every page hand-rolls the spinner (and `mr-1 h-3 w-3` fights the `[&_svg]:size-4` rule, doubling the gap). | `pointer-events` only on the wrapper; remove `lg`; add `loading`. |
| 21 | src/components/ui/card.tsx:17 | §1.3 | med | ✅ fixed in the DS commit — `CardHeader`/`CardContent`/`CardFooter` are `p-5`, and `Card` has no padding, so pages pass `className="p-5"` (KpiCard, ActionCard, TodaysFocus, AiAlerts, Placement, Performance, all above); `CardTitle` (L24) has no size (guide: `text-sm font-semibold`). | Default to `p-4`; give `CardTitle` `text-sm`. |
| 22 | src/components/ui/dialog.tsx:34 | §2.5 | med | ✅ fixed in the DS commit — `DialogContent` has no `max-h`/`overflow-y-auto` (the guide says a dialog scrolls its own body), so tall ones (Purge, Enrichment) run off short screens; `w-full` with no side margin touches both edges at 375 px; padding is `p-6`. [PM: check by eye] | `max-h-[calc(100dvh-2rem)] overflow-y-auto w-[calc(100%-2rem)] p-4/6`. |
| 23 | src/components/ui/dialog.tsx:63 | §1.2 | low | ✅ fixed in the DS commit — `DialogTitle` is `text-lg` (guide forbids it); close X is a 24 px target (`p-1`, L40; same Sheet L24); `Sheet` uses `shadow-xl` (L17, not in the shadow set). | `text-base`; `p-2`; `shadow-lg`. |
| 24 | src/components/ui/segmented.tsx:60 | §2.6 | low | `role="radiogroup"` with every button tabbable and no arrow-key movement (heights check out: 32 / 36 px). | Roving tabindex + arrow keys. |
| 25 | src/components/ViewContainer.tsx:22 | §2.5 | low | ✅ fixed in the DS commit — `ScrollView` is `overflow-auto` on both axes: one 1 px overflow gives the whole page a sideways scrollbar. | `overflow-y-auto overflow-x-hidden`. |
| 26 | src/components/ViewContainer.tsx:40 | §2.4 | med | ✅ fixed in the DS commit — Guide and code disagree: the guide says header and tab bar are `gap-4` from the first section, but `ScrollView` is `space-y-6` (24 px) and `FillView` is `gap-4` (16 px), so the header-to-content distance depends on the container. | One rule: header block `gap-4`, sections `space-y-6`. |
| 27 | src/components/EmptyState.tsx:20 | §9 | low | ✅ fixed in the DS commit — Fixed `py-16` (about 230 px) and `mt-5` (off the spacing scale, L29); `description` is typed `string` only (L13); an action is optional so most callers ship none. | `compact` prop; allow nodes; `mt-4`. |
| 28 | src/components/Provenance.tsx:33 | §1.1 | med | ✅ fixed in the DS commit — `ClaudeBadge` uses `text-violet-500/70 dark:text-violet-300/70` (palette plus `dark:`) and `text-[13px]` (L32), not `text-claude`. | `text-claude`, `text-sm`. |
| 29 | src/components/charts/ChartLegend.tsx:24 | §1.3 | low | ✅ fixed in the DS commit — Bare `rounded` on each legend item; `text-xs` meta not the swatch label scale. | `rounded-md`. |
| 30 | src/components/charts/BarTip.tsx:50 | bug | low | `Tip` sets `tabIndex: 0` on every bar, so a list of 30 bars is 30 tab stops. | Roving tabindex per list or `tabIndex` only on the container. |
| 31 | src/components/charts/BarTip.tsx:40 | bug | low | `Tip` reads `getBoundingClientRect()` during render (the `anchor` IIFE); it is correct only because a re-render follows each pointer event. | Compute the anchor in the handler/state. |

---

## After the fixes (2026-10-14, merged as main 874b8c1)
Known breaks 1,019 → 6. Every page loads at 1280 and 375 px with no console error and no sideways page scroll. The suite is 214/214.

### Shared-part changes the fix sessions asked for (owned by the PM; not done yet)
- **PresetChips:**
  - take a generic list ({key, label, count}), with an "All" chip first and aria-pressed (A, B, C);
  - until then: Schema, Competitors, Redirects and Action queue use Chip buttons, Segmented or Select.
- **Tabs:** counts through `fmtInt`; a local-state option (no useScreenTab) (A).
- **Chip:** clickable and removable variants (A).
- **Note:** a `title` prop, and the role it sets is fixed today (A).
- **ConfirmCost:** aria-label / aria-describedby, an icon-only mode, and `className` hitting both buttons (A).
- **Select:** width goes on the inner select, so a max-w class breaks the chevron (A).
- **Money and score formats:**
  - `fmtMoney` needs a cents option ($45.50 shows as $46) and a currency;
  - a shared `fmtScore` for 0–1 LinkMap scores (A).
- **Moves and times:** `fmtMove` for rank differences (fmtPos shows "—" under 1); a shared time-of-day formatter, which SERP
  Explorer has locally (C).
- **DataTable:**
  - a per-row class (tint);
  - hide Regex / Columns / Export on tiny sheet tables;
  - a select-all checkbox in a header;
  - header cells that hold more than a short word (A, B, C).
- **TableFrame:** skip its fixed 130 px chrome for a table with no toolbar or for phone cards (A, B).
- **PhoneCards:** "Show more" paging; Marketplace, Pages and Keywords add their own (A, C).
- **ActionCard, KpiCard, Sparkline:** tokens, shared formatters, the StatCard look (C).
- **LogChangeButton:** accept size="default" (C).
- **CompetitorsSheet:** focus accepts "competitors", so "Choose…" opens that tab (C).
- **PinMap:** a size preset instead of a pixel height; token colours instead of hex (B).
- **The guard:** counts an allowed short fixed-grid `<table>` as second-table (A).
- **Outside the groups:**
  - FilterBar is nowrap and can crowd at 800/375;
  - rank/columns.tsx MiniSpark, DecisionActions and SpendAlertsCard still use palette colours;
  - src/lib/schema/generate.ts:686 says "GMB name" (the label is now "Google Business Profile name");
  - Locations.tsx and Schema.tsx use names that are now stale.
- **Blueprint:** stale for Work Plan, Game Plan, Reports, the top bar, Client, Competitors, Local, Market, AI Visibility, Costs,
  Backlinks, Link Plan and Marketplace.
