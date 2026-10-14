// ---------------------------------------------------------------------------
// Every size the design system fixes, in one place (docs/DESIGN-SYSTEM.md). A page never writes its own row height, column width or
// chart height: it names a preset here. Pure, so test/ui_sizes_check.mjs loads it directly.
// ---------------------------------------------------------------------------

/** One table row, in px: compact (a single line), standard (a line and a little room), twoLine (a name and a line under it). */
export const ROW_H = { compact: 44, standard: 56, twoLine: 74 } as const;
export type RowDensity = keyof typeof ROW_H;

/** The header row of a table, and a group heading row (DataTable `groupBy`). */
export const HEAD_H = 36;
export const GROUP_HEAD_H = 34;

/**
 * What a table spends outside its rows: the toolbar, the header row and the line under it that counts the rows. A table is sized
 * to its rows PLUS this, so two rows never sit in a tall empty box.
 */
export const TABLE_CHROME_H = 130;

/** A table shows this many rows before it scrolls inside; never fewer than TABLE_MIN_ROWS tall. */
export const TABLE_MAX_ROWS = 12;
export const TABLE_MIN_ROWS = 3;
/** And never taller than this share of the window (a phone held sideways, a short laptop). */
export const TABLE_MAX_VH = 82;

/** Column widths, in px: a row of the same kind of column is the same width on every page. */
export const COL_W = { narrow: 72, number: 110, status: 140, text: 240, primary: 360 } as const;
export type ColWidth = keyof typeof COL_W;

/** Below this window width a table becomes phone cards (see PhoneCards). */
export const TABLE_MIN_PX = 1100;
export const TABLE_MEDIA = `(min-width: ${TABLE_MIN_PX}px)`;

/** Chart heights, in px, by where the chart sits: in a small panel or card, in a section of a page, or as the page's own chart. */
export const CHART_H = { panel: 220, section: 280, page: 360 } as const;
export type ChartSize = keyof typeof CHART_H;

/** A map (PinMap, the map grid) by where it sits: in a panel or sheet, or as a section's own picture. A small in-sheet bar (≤ 64 px) is exempt. */
export const MAP_H = { panel: 260, section: 320 } as const;

/** Icon size by context, as the Tailwind class (the px in the comment). A Button sizes its own icon (16). */
export const ICON = {
  chip: "h-3 w-3", // 12 — inside a chip, a badge or a small meta line
  inline: "h-3.5 w-3.5", // 14 — beside text in a row, a small button
  button: "h-4 w-4", // 16 — a button, a menu item, a nav item
  card: "h-5 w-5", // 20 — the icon that heads a card
  empty: "h-6 w-6", // 24 — an empty state
} as const;

/** A row of stat cards: the cards in it are all this tall at least (Tailwind min-h-24), and stretch to the tallest. */
export const STAT_CARD_MIN_H = 96;

/** The page's content never grows wider than this (Tailwind max-w-7xl); the guide's 1280 px check is this width. */
export const PAGE_MAX_PX = 1280;

/** The widths the PM checks every page at: desktop, a narrow laptop, a phone. */
export const CHECK_WIDTHS = [1280, 800, 375] as const;

/**
 * The height of a table that scrolls inside a box, in px: its chrome, plus its rows (at least TABLE_MIN_ROWS, at most TABLE_MAX_ROWS),
 * plus a heading row for each group. A table past the cap scrolls inside; a short one is as tall as it needs to be.
 */
export function tableHeightPx(o: { rows: number; rowHeight?: number; groups?: number; maxRows?: number }): number {
  const rowHeight = o.rowHeight ?? ROW_H.standard;
  const maxRows = o.maxRows ?? TABLE_MAX_ROWS;
  const rows = Math.min(Math.max(Math.floor(o.rows) || 0, TABLE_MIN_ROWS), maxRows);
  const groups = Math.max(Math.floor(o.groups ?? 0), 0);
  // Group headings count only while the rows shown can fill them: a capped table is not given extra room for every group.
  const shownGroups = Math.min(groups, rows);
  return TABLE_CHROME_H + rows * rowHeight + shownGroups * GROUP_HEAD_H;
}

/** The same as a CSS value, for a style prop: capped at TABLE_MAX_VH of the window. */
export function tableHeight(o: { rows: number; rowHeight?: number; groups?: number; maxRows?: number }): string {
  return `min(${tableHeightPx(o)}px, ${TABLE_MAX_VH}vh)`;
}
