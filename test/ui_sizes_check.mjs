// The design system's size presets and formatters (docs/DESIGN-SYSTEM.md §3, §10): the table height rule, the preset values the guide
// names, and how money, dates and "how long ago" are written.
// Run: node test/ui_sizes_check.mjs
import assert from "node:assert/strict";
import {
  CHART_H,
  COL_W,
  GROUP_HEAD_H,
  HEAD_H,
  ICON,
  ROW_H,
  TABLE_CHROME_H,
  TABLE_MAX_ROWS,
  TABLE_MAX_VH,
  TABLE_MIN_PX,
  TABLE_MIN_ROWS,
  tableHeight,
  tableHeightPx,
} from "../src/lib/ui/sizes.ts";
import { confirmLabel, fmtAgo, fmtDate, fmtMoney, fmtRange } from "../src/lib/ui/format.ts";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- the numbers the guide prints -------------------------------------------------------------------------------------------------
assert.deepEqual({ ...ROW_H }, { compact: 44, standard: 56, twoLine: 74 });
assert.deepEqual({ ...COL_W }, { narrow: 72, number: 110, status: 140, text: 240, primary: 360 });
assert.deepEqual({ ...CHART_H }, { panel: 220, section: 280, page: 360 });
assert.equal(HEAD_H, 36);
assert.equal(GROUP_HEAD_H, 34);
assert.equal(TABLE_MIN_PX, 1100);
assert.deepEqual(Object.keys(ICON), ["chip", "inline", "button", "card", "empty"]);
ok("the presets are the numbers DESIGN-SYSTEM.md names");

// --- the table height rule: as tall as its rows, between 3 and 12 rows, plus the chrome and the group headings -------------------
assert.equal(tableHeightPx({ rows: 0 }), TABLE_CHROME_H + TABLE_MIN_ROWS * ROW_H.standard, "no rows still gets the minimum, never a sliver");
assert.equal(tableHeightPx({ rows: 2 }), tableHeightPx({ rows: 3 }), "two rows are the three-row box");
assert.equal(tableHeightPx({ rows: 5 }), TABLE_CHROME_H + 5 * 56);
assert.equal(tableHeightPx({ rows: 5, rowHeight: ROW_H.twoLine }), TABLE_CHROME_H + 5 * 74);
assert.equal(tableHeightPx({ rows: 500 }), TABLE_CHROME_H + TABLE_MAX_ROWS * 56, "a long table stops at 12 rows and scrolls inside");
assert.equal(tableHeightPx({ rows: 500, maxRows: 8 }), TABLE_CHROME_H + 8 * 56);
assert.equal(tableHeightPx({ rows: 10, rowHeight: 74, groups: 3 }), TABLE_CHROME_H + 10 * 74 + 3 * GROUP_HEAD_H);
assert.equal(tableHeightPx({ rows: 4, groups: 9 }), TABLE_CHROME_H + 4 * 56 + 4 * GROUP_HEAD_H, "never more headings than rows");
assert.equal(tableHeightPx({ rows: Number.NaN }), tableHeightPx({ rows: 0 }));
assert.ok(tableHeightPx({ rows: 12 }) > tableHeightPx({ rows: 6 }));
assert.equal(tableHeight({ rows: 6 }), `min(${TABLE_CHROME_H + 6 * 56}px, ${TABLE_MAX_VH}vh)`);
ok("a table is as tall as its rows (3 to 12), then scrolls inside; capped at 82vh");

// --- money --------------------------------------------------------------------------------------------------------------------------
assert.equal(fmtMoney(null), "—");
assert.equal(fmtMoney(undefined), "—");
assert.equal(fmtMoney(Number.NaN), "—");
assert.equal(fmtMoney(0), "$0.00");
assert.equal(fmtMoney(0.0042), "$0.0042");
assert.equal(fmtMoney(0.03), "$0.03");
assert.equal(fmtMoney(9.99), "$9.99");
assert.equal(fmtMoney(10), "$10");
assert.equal(fmtMoney(1234.56), "$1,235");
assert.equal(fmtMoney(-4.2), "-$4.20");
ok("money: tiny amounts keep their cents, large ones are whole dollars");

// --- dates --------------------------------------------------------------------------------------------------------------------------
assert.equal(fmtDate("2026-10-14"), "14 Oct 2026");
assert.equal(fmtDate("2026-01-05T23:59:00Z"), "5 Jan 2026", "a day string is that calendar day wherever the browser is");
assert.equal(fmtDate(null), "—");
assert.equal(fmtDate(""), "—");
assert.equal(fmtDate("not a date"), "—");
ok("dates: '14 Oct 2026', and a dash for anything unreadable");

const NOW = Date.UTC(2026, 9, 14, 12, 0, 0);
assert.equal(fmtAgo(NOW - 20_000, NOW), "just now");
assert.equal(fmtAgo(NOW - 5 * 60_000, NOW), "5 min ago");
assert.equal(fmtAgo(NOW - 3 * 3_600_000, NOW), "3 h ago");
assert.equal(fmtAgo(NOW - 4 * 86_400_000, NOW), "4 days ago");
assert.equal(fmtAgo(null, NOW), "—");
assert.match(fmtAgo(NOW - 90 * 86_400_000, NOW), /\d{4}$/, "past a month it is the date");
ok("'5 min ago', '3 h ago', '4 days ago', then the date");

// --- the confirm label ---------------------------------------------------------------------------------------------------------------
assert.equal(confirmLabel("Run"), "Yes, run");
assert.equal(confirmLabel("Scan for $0.12"), "Yes, scan for $0.12");
assert.equal(confirmLabel(""), "Yes");
assert.equal(confirmLabel("AI check"), "Yes, AI check");
assert.equal(confirmLabel("SERP check"), "Yes, SERP check");
assert.equal(confirmLabel("Delete"), "Yes, delete");
assert.equal(fmtRange("2026-09-01", "2026-09-28"), "1 Sep – 28 Sep 2026");
assert.equal(fmtRange("2025-12-28", "2026-01-03"), "28 Dec 2025 – 3 Jan 2026");
assert.equal(fmtRange(null, null), "—");
assert.equal(fmtRange("2026-09-01", null), "1 Sep 2026");
ok("the confirm label is 'Yes, ' + the action in lower case");

console.log("ui_sizes_check: all passed");
