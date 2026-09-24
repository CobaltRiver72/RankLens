// The lifetime GSC store's contract, against a fake Google.
// Run: node test/gsc_store_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGscStore, toDay, fromDay } from "../server/gscStore.mjs";
import { createGscIngest, chunkDays, earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsc-check-"));
const { ok, store } = await openGscStore(path.join(dir, "gsc.sqlite"));
assert.ok(ok);

const SITE = "https://example.com/";
const NOW = Date.parse("2026-09-24T12:00:00Z");
const today = toDay("2026-09-24");

// A fake Google: two keywords a day, and a `version` that changes what the
// recent days say, the way Google revises the last few days.
let version = 1;
let calls = 0;
const fakeQuery = async (_site, body) => {
  calls++;
  if (body.startRow > 0) return [];
  const out = [];
  for (let d = toDay(body.startDate); d <= toDay(body.endDate); d++) {
    const date = fromDay(d);
    const recent = d > today - FINAL_AFTER_DAYS;
    const bump = recent ? version : 1;
    const dims = body.dimensions.slice(1).join(",");
    const rows = {
      "": [{ keys: [date], clicks: 3 * bump, impressions: 30, position: 5 }],
      query: [
        { keys: [date, "ceramic coating"], clicks: 2 * bump, impressions: 20, position: 4 },
        { keys: [date, "window tint"], clicks: 1, impressions: 10, position: 7 },
      ],
      page: [{ keys: [date, "https://example.com/a"], clicks: 3, impressions: 30, position: 5 }],
      "query,page": [
        { keys: [date, "ceramic coating", "https://example.com/a"], clicks: 2, impressions: 20, position: 4 },
        { keys: [date, "window tint", "https://example.com/a"], clicks: 1, impressions: 10, position: 7 },
      ],
      device: [{ keys: [date, "MOBILE"], clicks: 3, impressions: 30, position: 5 }],
      country: [{ keys: [date, "usa"], clicks: 3, impressions: 30, position: 5 }],
    }[dims];
    out.push(...rows);
  }
  return out;
};

const ingest = createGscIngest({ store, query: fakeQuery, listSites: async () => [SITE], pauseMs: 0, now: () => NOW, log: { log() {}, warn() {} } });

// chunking: contiguous runs, capped, newest first
assert.deepEqual(chunkDays([1, 2, 3, 5, 6, 9], 2), [{ from: 9, to: 9 }, { from: 5, to: 6 }, { from: 3, to: 3 }, { from: 1, to: 2 }]);

// 1. First run backfills everything Google still has, up to and including
//    today (dataState "all" serves the day in progress).
await ingest.syncSite(SITE);
const first = earliestAvailableDay(NOW);
const cov = store.coverage(SITE);
assert.equal(cov.firstDay, fromDay(first));
assert.equal(cov.lastDay, fromDay(today));
assert.equal(cov.daysFetched, today - first + 1);
const rowsAfterFirst = store.queries(SITE, cov.firstDay, cov.lastDay, { limit: 10 }).rows;
console.log(`backfill: ${cov.daysFetched} days, ${calls} requests`);

// 2. A second run fetches only the days that are not final yet — and REPLACES
//    them: revised numbers, not added rows.
calls = 0;
version = 5;
await ingest.syncSite(SITE);
assert.equal(calls, 6, "one chunk of the non-final days, six dimension sets");
const recentStart = fromDay(today - FINAL_AFTER_DAYS + 1);
const recent = store.queries(SITE, recentStart, fromDay(today - 1)).rows.find((r) => r.query === "ceramic coating");
assert.equal(recent.clicks, 2 * 5 * (FINAL_AFTER_DAYS - 1), "revised values replaced the old ones in place");
assert.equal(store.coverage(SITE).daysFetched, cov.daysFetched, "no day was added twice");
assert.equal(store.queries(SITE, cov.firstDay, cov.lastDay).total, 2, "still exactly two keywords");
const old = store.queries(SITE, fromDay(first), fromDay(first + 9)).rows.find((r) => r.query === "ceramic coating");
assert.equal(old.clicks, 2 * 10, "final days were not touched");
console.log(`re-run: ${calls} requests, recent days replaced in place, final days untouched`);

// 3. Nothing left to fetch once everything is final.
calls = 0;
const later = createGscIngest({ store, query: fakeQuery, listSites: async () => [SITE], pauseMs: 0, now: () => NOW + 10 * 86_400_000, log: { log() {}, warn() {} } });
await later.syncSite(SITE);
assert.equal(store.daysToFetch(SITE, first, today - FINAL_AFTER_DAYS).length, 0);

// 4. Position over a range is weighted by impressions, as GSC does.
store.replaceDays("https://w.example/", toDay("2026-01-01"), toDay("2026-01-02"), {
  query: [
    { day: toDay("2026-01-01"), keys: ["k"], clicks: 0, impressions: 90, position: 2 },
    { day: toDay("2026-01-02"), keys: ["k"], clicks: 0, impressions: 10, position: 12 },
  ],
}, () => true);
const k = store.queries("https://w.example/", "2026-01-01", "2026-01-02").rows[0];
assert.equal(k.position, (2 * 90 + 12 * 10) / 100);
assert.equal(k.impressions, 100);

// 5. Tracking is opt-in, and deleting a property removes all of it.
assert.deepEqual(store.trackedSites(), []);
store.setTracked(SITE, true);
store.setTracked(SITE, true);
assert.deepEqual(store.trackedSites(), [SITE]);
const other = "https://keep.example/";
store.replaceDays(other, toDay("2026-01-01"), toDay("2026-01-01"), { query: [{ day: toDay("2026-01-01"), keys: ["k"], clicks: 1, impressions: 1, position: 1 }] }, () => true);
const heldBefore = store.coverage(SITE).daysFetched;
assert.equal(store.deleteSite(SITE), heldBefore);
assert.deepEqual(store.trackedSites(), []);
assert.equal(store.coverage(SITE).daysFetched, 0);
assert.equal(store.queries(SITE, "2025-01-01", "2026-12-31").total, 0);
assert.equal(store.queries(other, "2026-01-01", "2026-01-01").total, 1, "another property is untouched");
assert.ok(!store.storedSites().includes(SITE));

// 6. A property untracked mid-backfill stops before writing.
let wanted = true;
const stopper = createGscIngest({ store, query: async (s, b) => { wanted = false; return fakeQuery(s, b); }, listSites: async () => [SITE], pauseMs: 0, now: () => NOW, log: { log() {}, warn() {} }, stillWanted: () => wanted });
await stopper.syncSite(SITE);
assert.equal(store.coverage(SITE).daysFetched, 0, "nothing written after it was untracked");

// 7. Unknown property answers empty, not an error.
assert.deepEqual(store.queries("https://nope.example/", "2026-01-01", "2026-01-02"), { total: 0, rows: [] });

// 8. Deleting a large property leaves the file sparse; compaction gives it back.
const big = "https://big.example/";
const rows = { query: [] };
for (let d = 0; d < 200; d++) for (let q = 0; q < 300; q++) rows.query.push({ day: toDay("2026-01-01") + d, keys: [`big kw ${q} ${"x".repeat(40)}`], clicks: 1, impressions: 5, position: 3 });
store.replaceDays(big, toDay("2026-01-01"), toDay("2026-01-01") + 199, rows, () => true);
const grown = store.sizeBytes(); // file + write-ahead log
store.deleteSite(big);
assert.equal(store.compactIfSparse({ minBytes: 0 }), true, "a mostly-empty file is compacted");
const shrunk = store.sizeBytes();
assert.ok(shrunk < grown / 2, `file shrank (${grown} -> ${shrunk})`);
assert.equal(store.compactIfSparse({ minBytes: 0 }), false, "and not again when it is already tight");
assert.equal(store.queries(other, "2026-01-01", "2026-01-01").total, 1, "other data survives compaction");

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("gsc store: ok");
