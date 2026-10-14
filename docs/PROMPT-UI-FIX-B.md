# Prompt: UI fix group B — Client, visibility and money (session "UI-FIX-B")

Kalraj: "Most of the pages, buttons, UI and UX, scrolls, functions, cards, tables, table heights and widths are inconsistent. We
need a guide to follow, so every page, button, table, chart and graph looks consistent, and all the heights and widths stay
consistent."

The design-system session ("DS") wrote the rulebook, built the shared parts and audited every page. You are one of **three fix
sessions** (A, B, C); you apply the rulebook to **your pages only**. The PM ("RankLens General Builder") then checks every page at
1280 / 800 / 375 px, merges and deploys.

Repo: `/Users/kalrajvirk/Claude/RankLens`. Start from branch `claude/design-system` (`git fetch && git checkout -b claude/ui-fix-b origin/claude/design-system`;
if the PM has merged it into `main` already, start from `main`). Push only `claude/ui-fix-b`, never `main` or
`claude/github-repo-push-84767e`.

## Read first
1. `docs/DESIGN-SYSTEM.md` — the rulebook. Follow it exactly; every rule names the component or token to use.
2. `docs/UI-AUDIT.md` — your findings: the sections "Client", "Competitors", "Local", "Market", "AI Visibility", "Schema", "Issues", "Cannibalisation", "Imports" and "Costs" under **Group B**. Fix the **high** rows first, then **med**, then **low** where it is quick. Each row has
   the file, the line, the rule and a one-line fix. Rows marked **[PM: check by eye]** you fix if clear, and list in your report.
3. The worked example: SERP Tracker (`src/views/RankTracker.tsx`, `src/views/rank/TrackedPanel.tsx`) uses `Tabs`, `StatCard`, `Note`,
   `Chip`, `TableFrame`, `PhoneCards`, `SearchInput`, `COL_W`, `ROW_H`, `MoveMark` and the shared formatters. Copy how it does it.

## Your pages and files (and only these)
- **Client** — `src/views/Client.tsx` and everything in `src/views/client/`
- **Competitors** — `src/views/Competitors.tsx` and everything in `src/views/competitors/`
- **Local** — `src/views/Locations.tsx` and everything in `src/views/local/`
- **Market** — `src/views/Market.tsx` and everything in `src/views/market/`
- **AI Visibility** — `src/views/AiVisibility.tsx`, everything in `src/views/ai/`, and `src/components/AnswerText.tsx`
- **Schema** — `src/views/Schema.tsx` and everything in `src/views/schema/`
- **Issues** — `src/views/Issues.tsx` and everything in `src/views/issues/`
- **Cannibalisation** — `src/views/Cannibalisation.tsx`
- **Imports** — `src/views/Imports.tsx` and `src/components/{ApiConnections,BacklinkImports,BackupsCard,GscConnect,GscStorageCard,IntegrationTokens,PropertyPicker}.tsx`
- **Costs** — `src/views/Costs.tsx` and everything in `src/views/costs/`
  - **New since the audit:** `src/views/costs/Spend.tsx` (the DataForSEO spend tab, built before the guide). It is on the allowlist with 7 hand-written tables, 4 bare selects, 5 palette colours and 2 dark: variants: move its lists to DataTable in TableFrame (the 6-number month summary can stay a small fixed grid), its filters to Select/Field, red flags to the `bad` token and Chip, the "calls made around RankLens" line to Note; then `--shrink`.

Do not edit any file outside this list. Files of the other two groups and the shared parts below belong to someone else.

## The shared parts: use them, never change them
`src/components/ui/*` (Tabs, Section, StatCard/StatGrid, Toolbar/SearchInput, Chip, Field/Select/CheckRow, Textarea, ConfirmCost, Note,
TableFrame, PhoneCards, MoveMark, Button, Input, Card, Dialog, Sheet, Segmented…), `src/components/{DataTable,PageHeader,ViewContainer,
EmptyState,KpiCard,ActionCard,Sparkline,Provenance,PositionBadge,PinMap,DecisionActions,PresetChips}.tsx`, `src/components/charts/*`,
`src/lib/ui/*`, `src/index.css`, `tailwind.config.js`, `docs/DESIGN-SYSTEM.md`, `test/lib/uiConsistency.mjs`. If a fix needs a change to
one of them (a missing prop, a part that does not fit), do not work around it by copying the class names: write it down and put it in
your report to the PM, and move on.

Imports between groups (do not break them):
- `src/views/market/Chips.tsx` is used by `rank/CompetitorsSheet` and `serp/SerpDetailSheet` (**group C**): restyle it if the audit says so, but keep its exported names, props and behaviour.
- `src/views/client/KeywordLocation.tsx` imports `rank/KeywordLocation.tsx` and `src/views/issues/IssueAfter.tsx` imports `work/DidItWork.tsx` (both **group C**): use them, do not edit them.
- `src/components/PinMap.tsx` (used by Client, Competitors, Local and SERP Explorer) is a shared part: use it, never edit it; ask the PM for a change.

## How to fix (the quick map from audit finding to part)
| The audit says | Use |
|---|---|
| a hand-written tab bar, filter pills, own header | `Tabs` + `useScreenTab`; `PresetChips`; `PageHeader` |
| table with a height class / `calc(100vh …)` / `max-h-[…]`, or filling the window | `TableFrame rows density groups` around the `DataTable` (give the table the same `density`) |
| row `py-1`, row height 40/60/…, column `size: 95/130/…` | `density` of 44 / 56 / 74 and `COL_W.narrow/number/status/text/primary` |
| a wide table with no phone form | `PhoneCards` below `TABLE_MEDIA` (`useMediaQuery(TABLE_MEDIA)`), the same columns and search |
| a raw `<table>` / a list that is really a table | `DataTable` (matrix / editable grid: the exceptions in §3 of the guide) |
| a bare `<select>` / hand-styled input | `Select` (`size="sm"` beside small buttons), `Input`, `Textarea`, `CheckRow`, wrapped in `Field` |
| a stat box built by hand | `StatCard` in a `StatGrid` (`KpiCard` when it has a trend) |
| a coloured box / banner / result line | `Note tone=…` |
| a pill, badge or tag | `Chip variant=…` (and say it once above the list if every row has it) |
| palette colours (`bg-amber-100 text-amber-900`), `dark:` classes | meaning tokens: `text-good` `bg-good-soft`, `warning`, `bad`, `info`, `muted-foreground` |
| text badge "by Claude" / violet pill | `<ClaudeBadge row={…} />` |
| a paid action without its cost on the button, or `window.confirm` for a cost | `ConfirmCost label cost onConfirm` (§7.3); keep the exact same spend and guards underneath |
| a box scrolling inside the page | remove the scroller; the page scrolls (§2.5) |
| `toFixed`, `toLocaleString`, raw ISO dates for money, counts, dates | `fmtMoney`, `fmtInt`, `fmtPos`, `fmtDate`, `fmtRange`, `fmtAgo` |
| own chart height / colours | `CHART_H`; tokens; the `src/components/charts/*` tooltip, legend and range parts |
| button sizes, icon sizes, radii, shadows off the scale | §7.2, §1.4, §1.3 |
| wrong name for a page or thing, Title Case | the names in §10, sentence case |

## Rules
- **Look, layout and consistency only.** No change to data, APIs, MCP tools, stored fields, or what an action does. A paid action keeps
  its spend and its guards; where the audit says it lacks the cost or the second click, put the cost on the button and add the second
  click with `ConfirmCost`, nothing more. Do not "improve" logic you are passing through.
- Show only what differs: when a column or chip says the same on every row, say it once above the table (as SERP Tracker does).
- Kalraj dislikes: rows packed tight, repeated information on every row, loud badges, a right-aligned column whose first line sits left,
  boxes that scroll inside boxes, jargon. Keep words plain and short.
- `setView(x)` returns false when an unsaved-form guard keeps the screen: callers that set a tab write `setView(x) && setScreenTab(y)`.
- Work page by page. After each page: `node test/ui_consistency_check.mjs --shrink`, then commit (`git add` only your files and
  `test/ui_consistency_allowlist.json`). The guard must never report a new break, and your pages' counts in the allowlist should fall.
  If the allowlist file conflicts when merged, take both sides' lowered numbers.
- **Do not run** the full test suite, `tsc`, a dev server or a browser (the PM does). You may run the two tiny checks:
  `node test/ui_consistency_check.mjs` and `node test/ui_sizes_check.mjs`. Be careful with unused imports (`noUnusedLocals` is on).
- Pull `origin/claude/ui-fix-b`'s base before every push and push `claude/ui-fix-b` only. Commit messages say what changed on which page.

## When done
SendMessage to "RankLens General Builder" with:
- the branch and the pages finished;
- how many audit rows fixed / left (and why, for each one left);
- the allowlist counts before → after (`node test/ui_consistency_check.mjs --report`);
- every shared-part change you need (what, why, where it bites);
- the **[PM: check by eye]** items and the pages you want looked at hardest at 1280 / 800 / 375 px;
- anything you saw that is outside your files.
