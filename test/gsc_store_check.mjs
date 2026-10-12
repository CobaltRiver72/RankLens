// The lifetime GSC store's contract, against a fake Google.
// Run: node test/gsc_store_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGscStore, toDay, fromDay } from "../server/gscStore.mjs";
import { createGscIngest, chunkDays, earliestAvailableDay, FINAL_AFTER_DAYS, lastFinalDay } from "../server/gscIngest.mjs";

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
// Final up to Google's (Pacific) today minus 3, the same lag the app reads as settled: 05:00 Pacific on the 24th, so the 21st.
const lastFinal = lastFinalDay(NOW);
assert.equal(lastFinal, today - 3, "the last final day is three Pacific days back");
const recentStart = fromDay(lastFinal + 1);
const recent = store.queries(SITE, recentStart, fromDay(today - 1)).rows.find((r) => r.query === "ceramic coating");
assert.equal(recent.clicks, 2 * 5 * (today - 1 - lastFinal), "revised values replaced the old ones in place");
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

// 9. Range reads group on the ids and join the text afterwards (the fast
//    form). Checked against the day-rows summed here, independently: every
//    row, its sums and weighted position, the order, the total — with ties,
//    fractional positions, a keyword with no impressions, another property's
//    rows in the same tables, a text search, and pages past the end.
{
  const SAME = "https://same.example/";
  const NOISE = "https://noise.example/";
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const D0 = toDay("2026-03-01");
  const DAYS = 40;
  const KW = (i) => `kw ${i}`;
  const PG = (i) => `https://same.example/p${i}`;
  const write = (site, bias) => {
    const rows = { query: [], page: [], queryPage: [] };
    for (let d = D0; d < D0 + DAYS; d++) {
      for (let q = 0; q < 60; q++) {
        if (rnd() < 0.4) continue;
        const impr = q === 59 ? 0 : Math.floor(rnd() * 6) + bias;
        rows.query.push({ day: d, keys: [KW(q)], clicks: impr ? Math.floor(rnd() * 3) : 0, impressions: impr, position: Math.round((1 + rnd() * 30) * 10) / 10 });
        const p = Math.floor(rnd() * 25);
        rows.queryPage.push({ day: d, keys: [KW(q), PG(p)], clicks: Math.floor(rnd() * 2), impressions: Math.floor(rnd() * 4) + 1, position: Math.round((1 + rnd() * 20) * 10) / 10 });
      }
      for (let p = 0; p < 25; p++) {
        if (rnd() < 0.3) continue;
        rows.page.push({ day: d, keys: [PG(p)], clicks: Math.floor(rnd() * 3), impressions: Math.floor(rnd() * 5) + 1, position: Math.round((1 + rnd() * 25) * 10) / 10 });
      }
    }
    store.replaceDays(site, D0, D0 + DAYS - 1, rows, () => true);
    return rows;
  };
  const written = write(SAME, 1);
  write(NOISE, 3);
  const [s, e] = [fromDay(D0 + 5), fromDay(D0 + 34)];
  const inRange = (r) => r.day >= D0 + 5 && r.day <= D0 + 34;
  const sum = (list, keyOf) => {
    const m = new Map();
    for (const r of list.filter(inRange)) {
      const k = keyOf(r);
      const acc = m.get(k) ?? { clicks: 0, impressions: 0, w: 0 };
      acc.clicks += r.clicks;
      acc.impressions += r.impressions;
      acc.w += r.position * r.impressions;
      m.set(k, acc);
    }
    return m;
  };
  const byOrder = (a, b) => b.clicks - a.clicks || b.impressions - a.impressions;
  const orderKeys = (rows, by = "clicks") => rows.map((r) => (by === "clicks" ? `${r.clicks}/${r.impressions}` : `${r.impressions}/${r.clicks}`));
  const expectRows = (label, got, ref, keyOf, fields) => {
    assert.equal(got.length, ref.size, `${label}: one row per key`);
    for (const r of got) {
      assert.deepEqual(Object.keys(r), [...fields, "clicks", "impressions", "position", "ctr"], `${label}: same fields, same order`);
      const x = ref.get(keyOf(r));
      assert.ok(x, `${label}: ${keyOf(r)} belongs to this property and range`);
      assert.equal(r.clicks, x.clicks, `${label}: clicks of ${keyOf(r)}`);
      assert.equal(r.impressions, x.impressions, `${label}: impressions of ${keyOf(r)}`);
      assert.ok(Math.abs(r.position - (x.impressions ? x.w / x.impressions : 0)) < 1e-9, `${label}: weighted position of ${keyOf(r)}`);
      assert.equal(r.ctr, x.impressions ? x.clicks / x.impressions : 0, `${label}: ctr of ${keyOf(r)}`);
    }
    const sorted = [...ref.values()].sort(byOrder);
    assert.deepEqual(orderKeys(got), orderKeys(sorted), `${label}: best first (clicks, then impressions)`);
    return sorted;
  };

  for (const [kind, list, field, get] of [
    ["queries", written.query, "query", (o) => store.queries(SAME, s, e, o)],
    ["pages", written.page, "page", (o) => store.pages(SAME, s, e, o)],
  ]) {
    const keyOf = (r) => r[field];
    const ref = sum(list, (r) => r.keys[0]);
    const all = get({ limit: 100000 });
    assert.equal(all.total, ref.size, `${kind}: total`);
    const sorted = expectRows(kind, all.rows, ref, keyOf, [field]);
    const page = get({ limit: 7, offset: 11 });
    assert.equal(page.total, ref.size, `${kind}: a page still carries the whole total`);
    assert.deepEqual(orderKeys(page.rows), orderKeys(sorted.slice(11, 18)), `${kind}: the page is the right slice`);
    for (const past of [{ limit: 10, offset: ref.size + 3 }, { limit: 0 }]) {
      const r = get(past);
      assert.deepEqual([r.total, r.rows.length], [ref.size, 0], `${kind}: no rows (${JSON.stringify(past)}), and the total all the same`);
    }
    const byImpr = get({ limit: 100000, order: "impressions" }).rows;
    assert.deepEqual(
      orderKeys(byImpr, "impressions"),
      orderKeys([...ref.values()].sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks), "impressions"),
      `${kind}: order=impressions`,
    );
    const needle = kind === "queries" ? "kw 1" : "/p1";
    const hits = new Map([...ref].filter(([k]) => k.includes(needle)));
    const found = get({ limit: 100000, search: needle });
    assert.equal(found.total, hits.size, `${kind}: a search counts only its matches`);
    expectRows(`${kind} search`, found.rows, hits, keyOf, [field]);
  }
  assert.equal(store.queries(SAME, s, e, { limit: 100000 }).rows.find((r) => r.query === KW(59))?.position, 0, "a keyword with no impressions has position 0, not null");

  const pairKey = (r) => `${r.query}\u0000${r.page}`;
  const refQp = sum(written.queryPage, (r) => `${r.keys[0]}\u0000${r.keys[1]}`);
  const qp = store.queryPages(SAME, s, e, { limit: 1000000 });
  const sortedQp = expectRows("query-pages", qp, refQp, pairKey, ["query", "page"]);
  assert.deepEqual(orderKeys(store.queryPages(SAME, s, e, { limit: 15 })), orderKeys(sortedQp.slice(0, 15)), "query-pages: a limit keeps the best");
  const one = store.queryPages(SAME, s, e, { query: KW(3) });
  expectRows("query-pages for one keyword", one, new Map([...refQp].filter(([k]) => k.startsWith(`${KW(3)}\u0000`))), pairKey, ["query", "page"]);
  console.log(`range reads: ${qp.length} pairs and every keyword/page list match the day-rows summed directly`);
}

// Backups: a copy lands under its own name only once it is complete and opens
// as a real store; an interrupted one is never left looking like a backup.
{
  const { DatabaseSync } = await import("node:sqlite");
  const bdir = path.join(dir, "backups");
  const dest = path.join(bdir, "gsc-2026-09-24.sqlite");
  fs.mkdirSync(bdir, { recursive: true });
  // What an interrupted copy used to leave behind: a partial file and its journal.
  fs.writeFileSync(`${dest}.partial`, "half a copy");
  fs.writeFileSync(`${dest}.partial-journal`, "journal");
  store.backupTo(dest);
  assert.deepEqual(fs.readdirSync(bdir), ["gsc-2026-09-24.sqlite"], "only the finished copy is left: no .partial, no journal");
  const copy = new DatabaseSync(dest, { readOnly: true });
  assert.ok(copy.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get().n > 0, "the copy is a real store, not an empty file");
  copy.close();
  // A copy that cannot be written leaves nothing that looks like a backup.
  const blocked = path.join(dir, "not-a-dir");
  fs.writeFileSync(blocked, "a file where the folder should be");
  assert.throws(() => store.backupTo(path.join(blocked, "gsc-2026-09-25.sqlite")));
  console.log("backups: written under a temporary name, verified, then renamed");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("gsc store: ok");
