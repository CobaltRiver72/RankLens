# RankLens design system

The rulebook for how every page, table, card, button, chart and word in RankLens looks and behaves. Follow it without asking. Every
rule names the token or the component to use; if you are about to write a pixel height, a colour or a heading style by hand, the
rule below tells you what to use instead.

- **Worked example:** SERP Tracker (`src/views/RankTracker.tsx`, `src/views/rank/*`). When a rule is unclear, do what it does.
- **Shared parts** (owned by the design-system session; pages use them and never edit them): §11.
- **The guard:** `node test/ui_consistency_check.mjs` fails on new breaks of §3, §6 and §5. Run it before you push.
- **The audit:** `docs/UI-AUDIT.md` lists where today's pages still break these rules, with the fix.

What Kalraj does not like, so the rules lean the other way: rows packed tight; the same information repeated on every row (show only
what differs); loud badges; a right-aligned column whose first line sits left; boxes that scroll inside boxes; jargon.

---

## 1. Foundations

### 1.1 Colour: tokens and what each one means

Use a token, never a Tailwind palette colour (`bg-emerald-50`, `text-red-700`…). The tokens live in `src/index.css` and
`tailwind.config.js`; there is no dark theme yet, so do not add `dark:` variants (one will be added at the tokens, once, later).

| Meaning | Text | Soft background | Use it for |
|---|---|---|---|
| **Good** | `text-good` | `bg-good-soft` | a result that is up, done, connected, passing |
| **Warning** | `text-warning` | `bg-warning-soft` | needs a look; a limit is near; stale |
| **Bad** | `text-bad` | `bg-bad-soft` | down, failed, blocked, an error line |
| **Info** | `text-info` | `bg-info-soft` | a neutral note, "new", a running job |
| **Primary** | `text-primary` | `bg-accent` | the one main action, the open tab, a link |
| **Muted** | `text-muted-foreground` | `bg-muted` | meta lines, labels, anything that supports |
| **Claude ✦** | `text-claude` | `bg-claude/10` | made or changed by Claude: always the `ClaudeBadge` mark |
| **Main ★** | `text-main` | `bg-main/10` | the main keyword of a service |
| **Paid** | no colour | `bg-secondary` money chip | a cost is grey and plain; the cost sits **beside** the button that spends it (§7.3) |

- **Position bands** are the exception that has its own tokens: `PositionBadge` and `positionBand()` (green 1-3, blue 4-10, amber
  11-20, red beyond). Use them for a rank and nothing else.
- Colour is never the only signal: a red chip says what is wrong in words ("Behind you").
- A number takes a colour only when it is itself good or bad news (`StatCard tone`). Most numbers are plain.
- **Don't:** `bg-amber-100 text-amber-900`, `text-green-600`, `bg-rose-50`, a hex in a style prop.

### 1.2 Type

| Role | Class | Where |
|---|---|---|
| Page title | `text-xl font-semibold tracking-tight` | `PageHeader` only |
| Section title | `text-base font-semibold tracking-tight` | `Section` |
| Card title | `text-sm font-semibold` | the first line of a card |
| Body | `text-sm` | everything you read |
| Meta | `text-xs text-muted-foreground` | dates, hints, the line under a number |
| Micro | `text-[11px]` | chips, the label over a stat, a row's second line; nowhere else |
| Big number | `text-2xl font-semibold tabular-nums` | `StatCard`, `KpiCard` |

- Every number in a table or a card is `tabular-nums`.
- No other size: not `text-[10px]`, `text-[12px]`, `text-lg` or `text-3xl` (a page has one big thing, the page title).
- Weight: `font-medium` for labels and the first line of a row, `font-semibold` for titles and big numbers. Never `font-bold`.
- Uppercase is for group headings only (`text-xs font-semibold uppercase tracking-wide`).

### 1.3 Spacing, radius, shadow

- **Spacing scale (Tailwind steps):** 1 (4 px), 2 (8), 3 (12), 4 (16), 6 (24). Half steps (0.5, 1.5) only inside one control or cell.
  `gap-2` between controls in a row, `gap-3` between cards, `space-y-3` inside a section, `space-y-6` between sections.
- **Padding:** a card is `p-4`. A page is `p-4 sm:p-6` (the view containers add it). A phone card is `p-3`. Not `p-5`, `p-6`.
- **Radius:** card `rounded-xl`; control (button, input, select) `rounded-md`; inner box `rounded-lg`; chip `rounded-full`. Not bare
  `rounded`.
- **Shadow:** card `shadow-soft`; control `shadow-sm`; menu or popover `shadow-md`; dialog `shadow-lg`. Nothing else.

### 1.4 Icons

`ICON` in `src/lib/ui/sizes.ts`: **12** inside a chip (`h-3 w-3`), **14** beside text in a row (`h-3.5 w-3.5`), **16** in a button
or menu (`h-4 w-4`; a `Button` sizes its own), **20** heading a card (`h-5 w-5`), **24** in an empty state. Icons come from
`lucide-react` and never carry meaning alone: with no label add `aria-label` and `title`.

---

## 2. Page layout

### 2.1 The page header

`<PageHeader title subtitle actions />`, always the first thing. Title in the page's name (the same words as the sidebar). The
subtitle is **one line**, plain, saying what the page is for. Actions on the right: at most one primary button, then outline ones.
Do not draw your own `<h1>`, and do not repeat the title as a card heading under it.

### 2.2 Tabs

One tab component: `<Tabs>` (`src/components/ui/tabs.tsx`), always with `useScreenTab` so the open tab survives a reload and the back
button. A page with one view has no tab bar. Tabs switch **views of the same client**; filters are not tabs (use `Segmented`, §2.6).
A tab label is one to three words; a count goes in `count`. Tabs inside a `Sheet` use the same `Tabs` with local state (no
`useScreenTab`). A child that must switch its page's tab calls the page's own tab setter, passed down as a prop. A tab body is plain
content: it never adds its own `overflow-auto` (`TabScrollView` is being retired). When `setView()` is called to land on a tab, write
`setView(x) && setScreenTab(y)` (setView returns false when an unsaved-form guard keeps the screen).

### 2.3 The page width

Content is centred and never wider than **1280 px** (`max-w-7xl`), from the view containers. Use them, do not write your own:
`ScrollView` (a page that scrolls) or `FillView` (a page whose table fills the height). Never set a width on a page's top element.

### 2.4 Gaps, sections, cards inside sections

- A page is a column of **sections**, `space-y-6` apart (the containers do this). Header and tab bar are `gap-4` from the first section.
- A `<Section title description actions>` is a titled part; its parts are `space-y-3` apart.
- Cards in a row: `gap-3`, one height per row (`StatGrid`; otherwise `items-stretch` and `h-full` cards).
- **Sticky:** a table's header row and a form's Save bar may stick, and the Keyword page's section bar (jump links under its header); nothing else does. A sticky bar sits at the bottom of its form,
  `border-t bg-card p-3`, with Save on the right and the "unsaved changes" note on the left.
- **Toolbars:** `<Toolbar left right>` (§3.4) above a table or list, `gap-2`, wraps as a whole.

### 2.5 What scrolls

- **The page scrolls, once.** `ScrollView` or `FillView` is the only vertical scroller of a page.
- A **table** may scroll inside its own box, and only inside `TableFrame` (§3.1). A **dialog, sheet or menu** scrolls its own body.
- Never a box in a box: no `overflow-auto` or `max-h-[…]` on a card, a list or a panel inside the page. A long list is shown whole
  (the page scrolls), paged, or turned into a table. A code or JSON preview may scroll sideways inside itself.
- **No sideways page scroll at 1280, 800 or 375 px.** Long text truncates or wraps (`min-w-0 truncate`, `[overflow-wrap:anywhere]`);
  a flex child that holds text has `min-w-0`; a row of controls has `flex-wrap`.

### 2.6 Switches and filters

`Segmented` is the small switch (2-5 options) beside a heading or in a toolbar: `size="sm"` (h-8) in a card header, `default`
(h-9) in a page header or toolbar. More than five options, or long labels: `Select`.

---

## 3. Tables

One table component: **`DataTable`**, inside **`TableFrame`**. There is no second table component. A hand-written `<table>` is allowed
in **three** cases only, and each uses the same row height, header style and cell padding below:

1. **A short fixed grid:** at most 10 rows and 6 columns, no sorting or filtering (a key/value list, a price grid).
2. **A pivot or matrix** (dates or services as columns, "Who moved when"): it may scroll **sideways inside its own bordered box**, the one
   sideways scroll the app allows; the first column is sticky; on a phone it keeps that box (it cannot be cards). `TableFrame` still
   gives it the height rule.
3. **An editable grid** (inputs in the cells, Client profiles): rows are `ROW_H.standard`; below 1100 px each row becomes a stacked card of
   `Field`s, never a scrolling table of inputs.

Any other `<table>` is converted to `DataTable`. A list of shops, links or competitors, however short today, is a `DataTable`.

### 3.1 Table height

**A table is as tall as its rows, up to 12 rows, then it scrolls inside; never a tall empty box.** `TableFrame` does this:
`tableHeightPx` = chrome (130) + rows (at least 3, at most 12) × row height + 34 per group heading, never more than 82 % of the
window. Do not write `style={{ height }}`, `h-[…]`, `max-h-[…]` or `calc(100vh - …)` around a table.

### 3.2 Row heights

| Preset | px | Use |
|---|---|---|
| `ROW_H.compact` | 44 | one line of text (a name, a number) |
| `ROW_H.standard` | 56 | one line with room; use it when a row has a chip or a button in it |
| `ROW_H.twoLine` | 74 | a name with a line under it (a keyword and its page, a business and its address) |

Pass the same `density="twoLine"` to the `DataTable` and to the `TableFrame` around it (DataTable defaults to `compact`, the frame too). Rows are never tighter than 44: no `py-1` rows.
Header row: 36 px (`HEAD_H`). Group heading row: 34 px (`GROUP_HEAD_H`).

### 3.3 Column widths

`COL_W`: **narrow 72** (a rank, a count, a tick), **number 110** (a metric, a date, a price), **status 140** (a chip, a status), **text 240**
(a name, a place), **primary 360** (the one main column). Set `size: COL_W.number` on the column. A table has at most one `primary`
column and it is first. Do not invent `size: 130` or `size: 95`. **Always set `size`**: a column with none is 150 px (TanStack's default),
not free space. A short table (6 columns or fewer) is simply as wide as its columns.

### 3.4 Content and the toolbar

- **Numbers** are right-aligned (`meta: { align: "right" }`), `tabular-nums`, and **everything in that column is right-aligned with
  them**: a number's second line (a move, "was 7", a date) is right-aligned too. A right-aligned cell whose first line sits left is
  a bug. Text is left-aligned. A header sits over its column's alignment.
- **Truncation:** `truncate` plus a `title` with the full text. No wrapping inside a row, except the second line of a `twoLine` row.
- **Show only what differs.** If every row would say the same place, device or service, say it once above the table (as SERP Tracker
  does with the shared place) and let a row speak only when it differs. **A part that varies across the list is said by every row**, never by
  just the odd one out: an unlabelled row beside its labelled twin reads as a duplicate (a computer and a phone of one search, 2026-11-03).
  A cell is at most as tall as its row (`DataTable` clips it); a `twoLine` cell is two lines, nothing beside the first line that can squeeze it.
- **Toolbar order:** filters and switches on the **left**; search, Columns and Export on the **right** (`Toolbar`; DataTable's own
  toolbar already puts search, Columns and Export on the right, and `toolbarLeft` is the left).
- A row that opens something is clickable with `cursor-pointer`, a hover tint and keyboard access (Enter or Space) (DataTable does all
  three) and says so in a hint under the table ("Click a row to open it"). A row never expands in place: it opens a drawer (`Sheet`), or
  its group heading does the grouping.
- **A rank move** ("▲3" / "▼2") is `MoveMark` (good and bad tokens), never hand-written. A move in percent is a `KpiCard` delta.
- **A checklist or a queue** (rows with a status and a note) is a table too: `DataTable`, `groupBy` for its groups.
- Empty cells show `—`, never blank, never `0` for "no data".

### 3.5 Quick filters

Presets above a table are `PresetChips`; "All" is first. One filter bar per table. A filter that needs live counts ("Available 12")
uses `PresetChips` with the counts in the label.

### 3.6 Narrow screens

Below **1100 px** (`TABLE_MEDIA`, `useMediaQuery`) a table becomes **phone cards**, built the same way everywhere with `PhoneCards`:
title line, a 2-column grid of labelled stats, one full-width "Open" at the foot. The cards carry the same columns in the same
order, the same search, and the same group headings. Never let a table scroll sideways inside a phone.

### 3.7 States

`TableFrame` draws all three: **loading** (a skeleton of rows, never an empty box), **error** (one red line: what went wrong and what
to do), **empty** (`EmptyState` with the next step as its action). "No rows match." from DataTable is for a search that found
nothing, not for no data.

### 3.8 Grouping

Group headings use DataTable `groupBy` (`heading: (name, rows) => \`${name} · ${rows.length}\``). Rows keep their order inside a
group. Do not build group headings out of extra rows or nested tables.

---

## 4. Cards

### 4.1 Stat cards

`<StatCard label value meta link onLink />` in a `<StatGrid cols>`. Label (xs muted), big number, **one** meta line, optional link at
the foot. All cards of a row are the same height (the grid stretches them; each is at least 96 px). A number with a trend and a
sparkline is `KpiCard`. Do not hand-build `rounded-xl border bg-card p-3` boxes.

### 4.2 Action cards

A card that lists a few things and goes somewhere (`ActionCard`): icon + title + hint + count, at most 5 items, "View all" at the
foot. Same height across a row.

### 4.3 Section cards

A `Card` with `p-4`, a card title, then content `space-y-3`. A card holds one subject. Cards do not nest inside cards: inside a card
use a divider (`border-t pt-3`) or a plain heading.

---

## 5. Chips and badges

One component: **`Chip`** (`src/components/ui/chip.tsx`), quiet by design: a soft tint, no border, 11 px.

| Variant | Means | Example |
|---|---|---|
| `good` `warning` `bad` `info` | a status, one meaning each | "Connected", "Stale", "Behind you", "New" |
| `neutral` | a plain fact | "phone", "3 services" |
| `tag` | a keyword tag or category (outline) | "wrap", "PPF" |
| `money` | a cost, or the supporting tier | "$0.03", "supporting" |
| `claude` | ✦ added by Claude (a filter chip) | on a row use `<ClaudeBadge>`: ✦ alone, no box |
| `main` | ★ main keyword | on a row the bare ★ |
| `ads` | a paid Google listing | "Ad" |

- One chip per cell is normal; three is a smell. If every row shows the same chip, it is not information: remove it.
- A chip says it in words. Never a chip that is only a colour.
- The older `Badge` is kept for compatibility while pages move over; **new code uses `Chip`**.
- Position (a rank) is `PositionBadge`, never a Chip.

---

## 6. Forms

- **Label above** the control (`Field`), help text under it in grey, the error under that in red. One field, one label. Required
  marks a `*`; say so in the label only if most fields are optional.
- **Choosing:** 2-5 short options side by side → `Segmented`; a longer list → `Select`; a list too long to scroll (a client's keywords) → `Combobox` (type to filter); yes/no → `CheckRow` (the label on the
  right); one line of text → `Input` (h-9); several lines → `Textarea`; a file → a `Button` that clicks a hidden `<input type="file">`.
  Never a bare `<select>`, `<textarea>` or `<input>` styled by hand.
- **Help text** is `text-xs` grey (not 11 px); 11 px is for chips, the label over a stat and a row's second line.
- **Width:** a field is full width of its column; two fields side by side use `grid sm:grid-cols-2 gap-3`; on a phone they stack.
- **Save:** one Save per form, in a bar at the foot of that form (§2.4). On a tabbed page each tab with a form has its own bar at the
  foot of the tab; a tab with no form has none. While the form has unsaved changes the bar says "Unsaved changes", Save is
  enabled and leaving asks first (`registerNavGuard`). Save disables while saving and shows a spinner. Never save on blur with no
  signal.
- **Errors say what to do:** "Pick a date in the past" not "Invalid date".
- **Destructive or paid buttons** use §7.3, not a plain Save.
- **A list of settings** (a keyword's location, device, depth, schedule) is `SettingRow`s (`src/components/ui/setting-row.tsx`), the one place a label sits to
  the LEFT of its control (above it on a phone): label, control, a short help line in grey under the control, and a long explanation behind an `InfoTip`
  (the "i" hover), never as a paragraph. Rows are grouped under a `text-sm font-semibold` heading, two groups side by side from 1100 px. A setting that
  moves where a paid check runs has one Save after its fields, disabled until something changes; the rest save when changed and say so.

---

## 7. Buttons

### 7.1 Variants

| Variant | Use |
|---|---|
| `default` (primary) | **One per screen area.** The thing most people came to do |
| `outline` | every other action |
| `ghost` | quiet actions (Cancel, "Show them", a row's "Edit") |
| `destructive` | removes something; always with §7.3 |
| `secondary` | a toggle that is "on" (the Check now button while its tab is open); not a style |
| `link` | an inline action inside a sentence |

### 7.2 Sizes and icons

`size="default"` (h-9) in a page header, a form and a toolbar (a `DataTable` toolbar too); `size="sm"` (h-8) in a card header or a bar;
`size="xs"` (h-7) for the button inside a table row ("Plan", "Source"). Not `lg`. A disabled button says why in the grey line beside it
(its `title` does not show). While it works it shows a spinner (`Loader2 animate-spin`) and is disabled. `icon` (h-9 w-9) only
with an `aria-label`. An icon goes **before** the label at 16 px (the Button sizes it); an arrow or chevron after the label means
"opens". A button with an icon and no label has `title` too. Never two primary buttons side by side.

### 7.3 Paid actions: the cost, then a second click

Every action that spends money (a DataForSEO check, a map grid scan, an AI run, a backlink pull, a Semrush call) shows its cost on
the button and asks once more, **the same way everywhere** (`ConfirmCost`):

> `[ Run · about $0.03 ]` → `[ Yes, run · about $0.03 ]  [ Cancel ]`

- The cost is on the first button (words after a dot: "about $0.03", "$0.12 a month"), and again on the confirm. When the price has to
  be looked up (a count of keywords, a balance), look it up when the control **appears**, not on the click; until it arrives the button
  says "Run · working out the cost…" and is disabled.
- The first click only asks; nothing is spent until the second. Escape or Cancel puts it back.
- A scheduled or recurring spend shows the **monthly** total change, before → after.
- A free action that cannot be undone (delete a client, discard an import) uses the same two clicks with `variant="destructive"`.
- `window.confirm` is for one thing only: the navigation guard ("Unsaved changes. Leave without saving?", "An import is still running.")
  registered with `registerNavGuard`. Everything else asks with `ConfirmCost`.
- **Which actions ask:** anything that spends money, and anything that cannot be undone: Delete, Discard, Revoke a token, Remove an API
  key, Void a cost line, Approve a release (it locks the copy), Mark sent. Everything else just runs.
- **A cost that is not dollars** is worded as what it is: "about 12 lookups", "3 units · about $0.15". A paid action done by another app
  (LinkMap scoring on the Mac) spends nothing in RankLens: its hint says "LinkMap does this on the Mac" and it needs no cost.
- **Estimate first:** where the price comes from a free preview, the first button is the free one ("See the price"), and the paid button
  that appears after it is the `ConfirmCost` carrying the price.
- Existing guards (cost checks, "Yes, scan for $0.12") keep working; a page moves to `ConfirmCost` when it is touched.

---

## 8. Charts

Charts come from **`src/components/charts/*`** (tooltip, ranges, legend, bar tooltip, pointer): that layer is the standard and is not
replaced. This guide only fixes the frame around it.

- **Heights** (`CHART_H`): in a card or panel **220**; in a section **280**; the chart that is the page's subject **360**. Width is the
  container's. Never `style={{ height: 300 }}`.
- **Maps** (`MAP_H`): **260** in a panel or sheet, **320** as a section's picture. Tiny bars inside a drawer (64 px or less) are exempt.
- **Every chart:** a tooltip on hover and focus (`ChartTooltip`/`BarTip`), a legend that toggles series (`ChartLegend`), range buttons
  when the data spans more than 60 days (`RangeButtons`), keyboard arrows (`useChartPointer`).
- **Axes and grid:** axis text `text-[11px] text-muted-foreground`; a light grid (`stroke` = the border token); no chart border; the
  y axis starts at 0 for counts and money, and a rank axis is inverted (1 at the top) and starts at 1.
- **Sparklines** are 24-32 px tall and bars inside a drawer 64 px or less; neither needs a size preset.
- **Many series** (a client and five places): the client is `hsl(var(--primary))`, the others are `--info`, `--good`, `--warning`, `--bad`, then
  `--muted-foreground`, and every line is also named in the legend. "One of N kinds" (anchor types, tools) is one colour plus words, not a rainbow.
- **Series colours:** the first series `hsl(var(--primary))`; a second `hsl(var(--info))`; good/bad follow §1.1; a client against its
  competitors: client = primary, competitors = grey (`hsl(var(--muted-foreground))`) in steps. Never a rainbow.
- A chart with no data is an `EmptyState` in a box the chart's height, not an empty axis.

---

## 9. Feedback

- **There are no toasts.** A result is an inline note in the place the action was: `Note` (`tone` good / info / warning / bad), `role="status"`,
  one sentence, and it clears on the next action. A failure uses the `bad` tone and says what to do.
- **Loading:** a spinner inside the button that was clicked (`Loader2 animate-spin`) and the button disables; a list or table shows
  the `TableFrame` skeleton. Never a blank area.
- **A crash** (an error boundary) is a card in the page's place with a plain sentence and a "Reload" button; never `window.alert`, never a stack.
- **Errors** are one line, in words a shop owner understands ("Google didn't answer. Try again in a minute."), never a stack or a code.
- **Confirm:** §7.3 for money and removal; `window.confirm` only for the unsaved-changes guard.
- **Empty:** `EmptyState` with an icon, a title ("No checks yet"), one sentence, and the next action as a button.

---

## 10. Words

- **Sentence case** everywhere: "Check now", "Tracking setup", not "Check Now".
- **The three local rankings (Kalraj, 2026-10-14), named as Google shows them:** **3-pack** (the "Businesses" box of three on a
  Google search), **More businesses rank** (the list behind its "More businesses" button; the code calls it `finder`) and **Google
  Maps rank** / **Google Maps** (a search on Google Maps itself, read 100 deep; the code calls it `maps`). Never "Map pack top 10",
  "Local Finder" or "More places" in the UI.
- **One name for one thing** (use these exactly): **SERP Tracker**, **SERP Explorer**, **SERP check** (the column is "SERP"), **3-pack**, **More businesses rank**,
  **Google Maps rank**, **Map grid**, **Search Console** (in a tight column header "GSC"), **AI Visibility**, **LinkMap**, **Work Plan**, **Game Plan**,
  **Link Plan**, **Link Marketplace**, **Monthly PR**. The page's title is its sidebar name.
- **One verb for one action:** **Check now** (a read from Google, Maps, an AI engine), **Sync** (Search Console), **Import** (a file),
  **Add**, **Save**, **Remove** (takes it off a list), **Delete** (cannot be undone). Not "Pull", "Read now", "Fetch" or "Run" for the same thing.
- Write **Google Business Profile** the first time on a page and **GBP** after; "GBP" alone is fine in a tight column header.
- Short and plain: no jargon, no "leverage", no "utilize". A label is one to three words; a hint is one sentence.
- **Formatting uses the shared helpers:** counts `fmtInt`, percent `fmtPct`, rank `fmtPos`, money `fmtMoney`, dates `fmtDate`, "5 min
  ago" `fmtAgo` (all in `src/lib/utils.ts` / `src/lib/ui/format.ts`), long chart dates `dateWords`. Never `toFixed` or
  `toLocaleString` in a view for money, dates or counts.
- **A range of days** is `fmtRange(start, end)` ("1 Sep – 28 Sep 2026"), never two ISO dates with an arrow.
- Dashes: an empty value is `—`. Ranges use an en dash (`1–3`).

---

## 11. The shared parts

Owned by the design-system session. Fix sessions use them and never change them; a needed change is reported to the PM.

| Part | File | Rule |
|---|---|---|
| Size presets (`ROW_H`, `COL_W`, `CHART_H`, `MAP_H`, `ICON`, `tableHeight`) | `src/lib/ui/sizes.ts` | §1.4, §3, §8 |
| `Tabs` | `src/components/ui/tabs.tsx` | §2.2 |
| `Section` | `src/components/ui/section.tsx` | §2.4 |
| `StatCard`, `StatGrid` | `src/components/ui/stat-card.tsx` | §4.1 |
| `Toolbar`, `SearchInput` | `src/components/ui/toolbar.tsx` | §3.4 |
| `Chip` | `src/components/ui/chip.tsx` | §5 |
| `Field`, `Select`, `CheckRow` | `src/components/ui/field.tsx` | §6 |
| `Combobox` (a `Select` you can type in; filter in `src/lib/ui/comboFilter.ts`) | `src/components/ui/combobox.tsx` | §6 |
| `Textarea` | `src/components/ui/textarea.tsx` | §6 |
| `ConfirmCost` | `src/components/ui/confirm-cost.tsx` | §7.3 |
| `Note` | `src/components/ui/note.tsx` | §9 |
| `TableFrame` | `src/components/ui/table-frame.tsx` | §3.1, §3.7 |
| `PhoneCards` | `src/components/ui/phone-cards.tsx` | §3.6 |
| `fmtMoney`, `fmtDate`, `fmtAgo` | `src/lib/ui/format.ts` | §10 |
| Existing: `PageHeader`, `ScrollView`/`FillView`, `DataTable`, `EmptyState`, `KpiCard`, `ActionCard`, `PresetChips`, `Segmented`, `Button`, `Input`, `Card`, `ClaudeBadge`, `PositionBadge`, `src/components/charts/*` | | |

**Tokens added:** `--good`, `--good-soft`, `--warning`, `--warning-soft`, `--bad`, `--bad-soft`, `--info`, `--info-soft`, `--claude`,
`--main` in `src/index.css`, mapped in `tailwind.config.js` as `good`, `warning`, `bad`, `info` (each with `.soft`), `claude`, `main`.
No existing token value was changed.
**Tool tokens (2026-10-22):** `--tool-gsc`, `--tool-ahrefs`, `--tool-semrush`, `--tool-mangools`, `--tool-dataforseo`, each with a `-soft` tint, mapped as
`tool.gsc` … `tool.dataforseo`. They tint the five round G·A·S·M·D letters (`ToolChips`, `src/views/backlinks/badges.tsx`): a tool, not a status, so never use them for
good or bad news.

## 12. The guard

`node test/ui_consistency_check.mjs` scans `src/views` and fails on a **new** break of the rules. It checks, per file:

| Kind | Rule | Finds |
|---|---|---|
| `raw-height` | §3.1 | `h-[…]` / `max-h-[…]` / `min-h-[…]` in a file that draws a table |
| `inline-height` | §3.1 | `style={{ height … }}` (a bar's `%` height is fine) |
| `second-table` | §3 | a `<table>` or `useReactTable` in a view |
| `bare-select` | §6 | a `<select>` (use `Select`) |
| `old-claude-badge` | §1.1 | "by Claude" / "added by Claude" text, `violet-…` classes (use `ClaudeBadge`) |
| `palette-colour` | §1.1 | `bg-emerald-50`, `text-red-700`… instead of a meaning token |
| `dark-variant` | §1.1 | any `dark:` class |
| `off-scale-text` | §1.2 | `text-[10px]`, `text-lg`, `text-3xl`, `font-bold` |

Today's known breaks are counted per file and kind in `test/ui_consistency_allowlist.json` (generated from the audit's state: `--init`).
The allowlist **only shrinks**: after you fix a page, run `node test/ui_consistency_check.mjs --shrink` and commit the lower numbers; a
page that gets worse fails the check. A comment line is never a break. `--report` prints the totals and the worst files.

If a break is truly right (a dialog that must cap its height, a chart bar), say why in a comment on that line and keep its allowance;
do not raise the allowlist by hand.

---

## 13. Smaller rules the audit turned up

- **Dialog:** `DialogContent` scrolls its own body and keeps 16 px from the screen edge on a phone; the title is `text-base`. Do not add `max-h-[…] overflow-y-auto` inside it.
- **Sheet (a side drawer):** the body is `p-4` and scrolls once. Its parts are `Section`s with the normal section-title style (no uppercase headings of its own). A read-only list of facts may put the label on the left; a form inside a sheet still puts it above.
- **Save on change** (a setting that saves as you go): show a small "Saved" `Note tone="good"` that clears itself; no Save button.
- **A star you set by hand** (shortlist, daily) is the same `★` in `text-main` as the main keyword. A "live" or "found by" marker is a small dot in `text-good` with its words beside it.
- **Generated documents** (the printable report) have their own print styles and are not scanned by the guard.
- **Inputs inside a dialog or a menu** are h-9 too, not h-8.
- **Page names for these** (used exactly): **Link spend**, **Costs**, **Imports**, **Client**, **Portfolio**, **Today's Focus**, **Reports**.
