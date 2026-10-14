# Prompt: the RankLens design system, plus a front-end audit of every page (session "DS")

Kalraj: "Most of the pages, buttons, UI and UX, scrolls, functions, cards, tables, table heights and widths are inconsistent. We
need a guide to follow, so every page, button, table, chart and graph looks consistent, and all the heights and widths stay
consistent."

You are phase 1 of 3:
1. **This session:** write the guide, build the shared parts it needs, audit every page against it, and plan the fixes.
2. **Three fix sessions** apply it, page group by page group, from the prompts you write.
3. **The PM** ("RankLens General Builder") checks every page at 1280 / 800 / 375 px, merges and deploys.

Repo: `/Users/kalrajvirk/Claude/RankLens`. Pull `main` first.
- **Stack:** React + Vite + Tailwind with shadcn tokens. `src/components/ui/*` has badge, button, card, dialog, input, progress,
  segmented and sheet. Shared pieces include `PageHeader`, `ViewContainer`, `DataTable`, `EmptyState`, `KpiCard` and the new
  `src/components/charts/*`. There are 146 view files under `src/views`.
- **Read first:**
  - `docs/RANKLENS-BLUEPRINT.md` (every page and control);
  - `docs/UX-NOTES.md`;
  - `/Users/kalrajvirk/Claude/RankLens/docs/PRODUCT-UX-REDESIGN.md` if it exists (an earlier navigation proposal; it is
    uncommitted, so only read it).
- **The reference page:** SERP Tracker (`src/views/RankTracker.tsx`, `src/views/rank/*`) is the newest and closest to how
  Kalraj wants things.

## 1. The guide: `docs/DESIGN-SYSTEM.md`
A rulebook a person or a Claude session can follow without asking. Every rule has a token or a component to use, and a short "do /
don't". It covers:
- **Foundations:**
  - colour tokens (light and dark) and what each colour means: good, warning, bad, info, Claude ✦, main ★, paid;
  - type scale: page title, section title, body, meta, numbers (tabular);
  - spacing scale, radius and shadows;
  - icon size per context.
- **Page layout:**
  - page header (title, one-line purpose, the right-side actions);
  - tabs (one tab component, kept on reload through `useScreenTab`);
  - the page width;
  - gaps between sections, cards inside sections, sticky footers and toolbars;
  - what scrolls (the page, never a box inside a box inside a box), and no sideways page scroll at any width.
- **Tables, the biggest problem today.** One table pattern:
  - **Heights:** row height presets (compact 44 / standard 56 / two-line 74), a header height, and a table height rule ("sized to
    its rows up to N rows, then scrolls inside; never a tall empty box").
  - **Widths:** a column width scale (narrow 72, number 110, status 140, text 240, primary 360).
  - **Content:** right-aligned numbers with their meta lines aligned the same way, truncation with a title tooltip, and a
    toolbar order (filters left; search, Columns and Export right).
  - **Narrow screens:** below 1100 px the table becomes phone cards, built the same way everywhere.
  - **Grouping:** group headings (DataTable `groupBy`).
  - **States:** the empty state, the loading skeleton and the error line.
- **Cards:** stat cards (label, big number, one meta line, optional link), action cards and section cards. One height per row of
  cards.
- **Buttons:**
  - variants: primary (one per screen area), outline, ghost, destructive;
  - sizes;
  - an icon plus label rule;
  - **paid actions:** always show the cost and ask a second click, the same everywhere ("Run · about $0.03" → "Yes, run · about
    $0.03" / Cancel).
- **Chips and badges:** status, tags, money/supporting, Claude ✦, main ★, Ads. Each has one style.
- **Forms:** label above the field, help text, the error, select vs segmented vs checkbox, and Save with unsaved-changes guards.
- **Charts:** use `src/components/charts/*` (tooltip, ranges, legend). Set chart heights per context (panel 220, section 280,
  page 360), axis and grid styles, and the series colours.
- **Feedback:** toasts vs inline notes, the confirm pattern, loading, errors that say what to do.
- **Words:** sentence case, the same name for the same thing everywhere (SERP Tracker, SERP Explorer, Map grid, Google check,
  Map pack…), numbers and dates formatted by the shared helpers.

## 2. The shared parts the guide needs
Add or finish small components, so pages *use* the rules instead of copying classes. For example:
- `Tabs`, `Section`, `StatCard`, `Toolbar`;
- `Chip` (with variants), `Field`, `Select`;
- `ConfirmCost` (the paid second click);
- `TableFrame` (height rule + empty/loading/error);
- `PhoneCards`.

Put the size presets in one place, for example `src/lib/ui/sizes.ts` for row heights, column widths and chart heights. Don't
convert pages yet, except **SERP Tracker as the worked example** that the guide links to.

## 3. The audit: `docs/UI-AUDIT.md`
Go through every view in `src/views` (and the shared components they use). For each page, record each place it breaks the guide
or is a front-end bug:
- table heights and widths, ad-hoc `h-[…]` / `max-h-[…]` / `style={{ height }}`;
- a box scrolling inside a box, and sideways scroll;
- a different tab or button or card style, and misaligned columns (like a right-aligned number whose first line sat left);
- missing empty/loading/error states;
- inconsistent names, and a paid action without the cost and second click;
- broken or dead controls, and console-error risks.

Each issue gets the file:line and a one-line fix. Put a short summary at the top: the 10 worst problems across the app.

This is a code audit (no browser on this machine). Mark anything you can only judge by eye as "PM: check by eye", and the PM will
look at it.

## 4. The fix plan: three prompts
Split the pages into three groups whose files don't overlap. Make the groups roughly equal by issue count, and keep each page's
files inside one group. Write:
- `docs/PROMPT-UI-FIX-A.md`, `docs/PROMPT-UI-FIX-B.md` and `docs/PROMPT-UI-FIX-C.md`;
- each prompt lists its pages and files, the audit items to fix, and "follow docs/DESIGN-SYSTEM.md".
- Shared components belong to this session only: the fix sessions use them and never change them. If a fix needs a change, the
  fix session reports it to the PM.

## 5. A guard that keeps it consistent
`test/ui_consistency_check.mjs` scans `src/views` and fails on new breaks of the guide:
- raw pixel heights in tables;
- a second table component;
- `<select>` without the shared Select;
- inline `style={{ height` outside the allowed places;
- the old Claude badge.

Use an allowlist of today's known exceptions (from the audit), which the fix sessions shrink.

## Rules
- No behaviour, data, API or MCP changes; this is look, layout and consistency only. Paid actions keep their guards.
- Keep the light and dark themes and the existing tokens. Change token values only where the guide needs it, and say which.
- **Do not run** the full test suite, tsc, a dev server or a browser; the PM does that. Unit-test the pure parts (the size presets
  and the guard script).
- Commit to branch `claude/design-system` and push it (never to `main` or `claude/github-repo-push-84767e`).
- When done, SendMessage to "RankLens General Builder" with:
  - the branch;
  - the guide's sections;
  - the components added;
  - the top 10 audit problems;
  - the three fix groups.
