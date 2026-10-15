# Prompt: make LinkMap look and work like RankLens (for the LinkMap PM, "JEV-Main-Guider")

## What Kalraj said
"LinkMap's UI and UX is ugly and messy, and I don't even like working in it. For half of the pages, features and functions, I can't
understand them or know what to do, because of bad UI and UX and bad planning of the screens, pages, buttons and layouts. RankLens
was the same before, and now it looks like a 10 million dollar SaaS. I want the same for LinkMap. Don't change the whole app: fix
the screens, buttons and everything else, like we did with RankLens. It has too many colours and ugly branding."

This is **look, layout, words and navigation only**. No behaviour, data, scan, API, MCP or contract changes. Paid actions keep
their guards. The RankLens contract (docs on both sides, §18 frozen MCP shapes) is untouched.

## Why the last attempt didn't land (read this first)
LinkMap already has `docs/UI-STYLE-GUIDE.md`, the `#styleguide` page and a UI kit (`lmButtonHtml`, `lmTableHtml`, …), plus an
owner-approved `docs/UX-REDESIGN.md` (a left rail of 7 places). Kalraj still sees the old app, because:

- **The kit is barely used.** Only 2 of about 25 screens use it: the Site issues table and the Keyword Map table. Elsewhere:
  - 258 raw `<button>`s and about 15 button styles (`ghost`, `mBtn`, `opBtn`, `plBtn`, `stBtn`, `gpBtn`, `dcBtn`, `f4*Btn`…);
  - 18 hand-made `<table>`s;
  - 121 inline `style=""` attributes;
  - 62 distinct hard-coded hex colours, including orange, purple and Tableau10;
  - 19 font sizes and 13 corner radii.
- **The navigation was never rebuilt.** The top bar has about 30 controls, including 11 emoji icon buttons. There are 10 view
  tabs and about 12 full-screen overlays. The Keyword Map has about 16 unrelated panels stacked under it, and the page sidebar
  about 10.
- **Features are duplicated:**
  - 🗺 Plan vs the Planning tab;
  - three backlink places;
  - three "who links here" places;
  - 📊 Overview vs Wins;
  - ⚙ Manage vs ⚙ Settings, with the same icon.
- **Two rules conflict.** UX1 says "cards, not tables"; the style guide says "tables for lists". So Issues and Keyword Map each
  grew both.
- **Old-style dialogs and alerts:** 28 `alert()`, 30 `confirm()` (deletes and the hand-over among them) and 3 `prompt()`.
- **No single way to show a price.** It appears in tooltips, prose, button text and estimate lines, six ways in all. The kit's
  price chip is never used.
- **Jargon on screen:** "Jev", "F4", "MinHash", "Δ cached vs ⚡fresh", "Dupes", "🔌 Test Jev", "Patches".
- **Nothing at phone width** outside the kit.

The lesson from RankLens: a guide alone changes nothing. What worked was three things together:
1. one guide, plus shared parts that make the rules easy to follow;
2. **every screen converted**, group by group, by fix sessions with lists of files that don't overlap;
3. **a guard test** that fails the build on a new break, with an allowlist that only shrinks.

LinkMap needs all three. It also needs the navigation rebuilt, which RankLens didn't.

## The look to aim for: RankLens's
Kalraj wants LinkMap to feel like the same family as RankLens. Open RankLens (`/Users/kalrajvirk/Claude/RankLens`) and read
`docs/DESIGN-SYSTEM.md`. Where they differ, copy RankLens's look, not LinkMap's:

- **Colour.** Calm neutral greys, white cards on a very light grey page, and **one** accent: RankLens's indigo `hsl(243 75% 59%)`.
  Swap LinkMap's blue `#2563eb` for it. Status colours are four, each always with a word:
  - good: green `hsl(161 94% 30%)`;
  - warning: amber `hsl(32 95% 44%)`;
  - bad: red `hsl(0 74% 42%)`;
  - info: blue `hsl(224 76% 48%)`.
  
  Each has a soft background. Copy the exact light and dark values from RankLens `src/index.css` (`--good`, `--good-soft`, …).
  No orange, no purple and no Tableau10 anywhere a status is meant. The graph uses one neutral scale, plus the accent for the
  chosen page, and page-type colours drawn from a short, muted list that the guide sets.
- **Type:** Inter, with five sizes (page title, section title, body, meta, numbers in tabular figures).
- **Corners and spacing:** one corner radius (cards 12 px, controls 8 px) and soft shadows. Spacing in steps of 4.
- **No emoji in buttons, tabs or headings.** Use a plain icon plus a word. The icons are inline SVG in the Lucide style RankLens
  uses.
- **Words:** sentence case, plain words, and one name per thing everywhere.

## Phase 1: one session, "LM-DS" (guide, navigation plan, audit, fix plan, guard)
Repo: `/Users/kalrajvirk/Claude/VisualFly-LinkMap`. Pull `main` first. The app is one file, `index.html` (about 19k lines), served
by `app.py`. **Don't move it to a framework.** You may split the kit's CSS and JS into `static/lm-kit.css` and `static/lm-kit.js` if
that makes the kit easier to reuse; say so if you do.

### 1. One guide: rewrite `docs/UI-STYLE-GUIDE.md`
Make it the single rulebook, modelled on RankLens `docs/DESIGN-SYSTEM.md` (foundations, page layout, tables, cards, chips, forms,
buttons, charts and graph, feedback, words). Every rule names a token or a kit function.

**Settle the cards-vs-tables conflict:** a list of many things is a table (the kit table, with phone cards under 1100 px); a single
thing, or a decision to make one at a time, is a card. Then update UX1 and UX-REDESIGN, so no doc says otherwise.

The `#styleguide` page shows every rule, light and dark.

### 2. The navigation: build `docs/UX-REDESIGN.md`
Build its left rail of 7 places, steps U1–U6, adjusting it where the audit shows a need.

- **The top bar keeps only:** the client picker, search, the scan box (address and **Scan**, with the options behind one "Scan
  options" control) and the theme toggle.
- **Every other icon button** moves into its place in the rail, or into the screen it belongs to.
- **One home per feature.** Merge the duplicates above and list each merge in the doc:
  - Plan into Planning;
  - Backlinks, Planning backlinks and Competitors' links into one Backlinks place, with tabs;
  - Who links here, the incoming-links overlay and the sidebar's incoming links into one;
  - Overview and Wins into one all-clients place;
  - Manage projects becomes a section of Settings.
- **Break up the Keyword Map's stack of about 16 panels.** Each panel goes to the place it belongs to (results, off-page and Business
  Profile, paid checks, plan…), or behind one clear tab.
- **The page sidebar** becomes tabs (Overview · Links · Content · Checks), not 10 stacked sections.
- **Every place and every overlay gets a URL**, kept on reload, the way RankLens's `useScreenTab` does it. `#planning` is restored
  too.
- **Plain names on screen:**
  - no "Jev", "F4", "MinHash" or "Patches";
  - "Dupes" becomes "Near-copy pages";
  - "Test Jev" becomes "Check the connection".
  
  Rename on screen only: code identifiers stay.

### 3. The shared parts
Finish the kit, so a screen *uses* the rules instead of copying styles:
- buttons: primary, secondary, ghost and destructive, plus an icon-only button with a label;
- a **dialog** that replaces `confirm()` and `prompt()`. A delete names the thing and asks for a second click;
- toasts and inline notes in place of `alert()`;
- a **cost button**, the same everywhere, used for every paid action: the price on the button ("Run · about $0.03"), then a second
  click ("Yes, run · about $0.03" / Cancel). Like RankLens `ConfirmCost`;
- page header (title, one-line purpose, actions on the right), tabs, section, stat tiles, segmented control, select, field;
- table, with sticky header, row heights 44/56/74, column widths, a height rule (sized to its rows, then it scrolls inside), phone
  cards, and empty/loading/error states;
- empty, loading and error states.

### 4. The audit: `docs/UI-AUDIT.md`
Go screen by screen through `index.html`. List every break with its line and a one-line fix:
- raw buttons and tables;
- hex colours and inline styles;
- `alert`, `confirm` and `prompt`;
- emoji labels;
- prices shown any other way;
- missing empty, loading or error states;
- sideways scroll, and anything broken at 390 px;
- jargon;
- duplicate controls;
- a box scrolling inside a box.

Start with a summary of the 10 worst problems. Mark what only an eye can judge as "PM: check by eye".

### 5. The fix plan: three prompts
Write `docs/PROMPT-UI-FIX-A.md`, `-B.md` and `-C.md`:
- **Split by screen,** with ranges of `index.html` that don't overlap. In one file that matters even more: agree the line ranges
  (or the split into files) so two sessions never edit the same block. Make the groups roughly equal in work.
- **Each prompt** lists its screens, its audit items, and "follow docs/UI-STYLE-GUIDE.md; the kit is LM-DS's: report a needed kit
  change, don't make it".
- **The navigation rebuild** (step 2) is LM-DS's own work, done before the fix sessions start, because every screen hangs off it.

### 6. The guard: `tests/ui_consistency_check.py`
Add it (or a `.mjs` file if the repo prefers). It fails on new breaks in `index.html`:
- raw `<button>` and `<table>` outside the kit;
- hard-coded hex or rgb colours outside the token block;
- `alert(`, `confirm(` and `prompt(`;
- emoji in button, tab or heading text;
- inline `style="…"` (with a short allowlist for the graph);
- font sizes and radii outside the scale.

Today's counts go in an allowlist that the fix sessions shrink and never grow. It runs with the repo's other tests.

### Rules for LM-DS
- No behaviour changes. Every button still does what it did. A merged screen keeps every function of the screens it replaced, and
  the doc lists where each one went.
- Keep light and dark.
- Push branch `claude/lm-design-system`, never `main`. Report to the LinkMap PM with:
  - the guide's sections;
  - the navigation map (before → after);
  - the kit parts added;
  - the top 10 audit problems;
  - the three fix groups.

## Phase 2: three fix sessions (A, B, C), from LM-DS's prompts
Each converts its screens to the kit and the guide and shrinks the guard's allowlist for its lines. Push branches
`claude/lm-ui-fix-a`, `-b` and `-c`.

## Phase 3: the LinkMap PM checks and merges
- Merge LM-DS first, then A, B and C one at a time.
- Check every screen by eye at 1280, 800 and 390 px, light and dark:
  - nothing scrolls sideways;
  - one primary button per area;
  - every paid action shows its price and asks twice;
  - no `alert()` is left;
  - every list has its three states.
- Run the guard and the repo's tests.
- Show Kalraj each finished place, and write down anything he trips over.

## Done means
Kalraj opens LinkMap and:
- the look is calm, with one accent and colours that only mean status;
- the rail has 7 places, and he can say what each is for;
- every feature lives in one place and has a plain name;
- every page has a one-line purpose at the top and one obvious next button;
- it looks and behaves like RankLens.
