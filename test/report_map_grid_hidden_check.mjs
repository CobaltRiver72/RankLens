// Fix 9's map rule, narrowed (src/lib/report/local.ts hiddenGridsOf): only the grid (keyword) whose scan of the month found the shop at 0 spots, while a later scan of the
// very same grid found it, is left out of the month's report. Every other grid shows as before. The whole map section goes only when every grid of the month is like that.
// SoFlo Suds, October 2026: 'ceramic coating miami' (2026-10-30 UTC, 49% top 3, found at 88% of spots) lost its whole map section because another grid was bad.
// Real scans on a throwaway server (no keys, nothing paid), read the way the report reads them (/api/market/grid/scans, /api/market/grid/scan).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/report_map_grid_hidden_check.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { buildLocalSections, fromGridApi, hiddenGridsOf, readLocalInput } from "../src/lib/report/local.ts";
import { reportReadiness } from "../src/lib/report/health.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { project, vault } from "./lib/baselineSeed.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const MONTH = "2026-10";
const CENTER = { lat: 25.76, lng: -80.19 };

/** One finished scan with `size × size` spots; `found` of them place the shop, `top3` of those in the top 3. */
function scan(store, { id, client, keyword, at, size = 7, spacing = 1, found, top3 = 0, center = CENTER, source }) {
  store.createScan({ id, client, keyword, center, size, spacing, zoom: 13, startedAt: Date.parse(at), source });
  const n = size * size;
  store.addGridPoints(id, Array.from({ length: n }, (_, i) => ({ row: Math.floor(i / size), col: i % size, lat: center.lat, lng: center.lng, rank: i < top3 ? 2 : i < found ? 8 : null, top: [] })));
  store.finishScan(id, { status: "done", finishedAt: Date.parse(at) + 60_000 });
}

const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    // c1: one bad grid ("ppf miami"), one good grid ("window tint miami"), and the SoFlo-like grid ("ceramic coating miami").
    scan(store, { id: "c1-ppf-oct", client: "c1", keyword: "ppf miami", at: "2026-10-12T15:00:00Z", found: 0 });
    scan(store, { id: "c1-ppf-nov", client: "c1", keyword: "ppf miami", at: "2026-11-05T15:00:00Z", found: 40, top3: 20 });
    scan(store, { id: "c1-tint-oct", client: "c1", keyword: "window tint miami", at: "2026-10-15T15:00:00Z", found: 30, top3: 12 });
    scan(store, { id: "c1-tint-nov", client: "c1", keyword: "window tint miami", at: "2026-11-06T15:00:00Z", found: 35, top3: 15 });
    // 2026-10-30 03:00 UTC is 20:00 on Oct 29 in Pacific time: still October. 24 of 49 spots in the top 3 (49%), 43 of 49 found (88%).
    scan(store, { id: "c1-ceramic-oct", client: "c1", keyword: "ceramic coating miami", at: "2026-10-30T03:00:00Z", found: 43, top3: 24 });
    // c2: every grid is like that.
    scan(store, { id: "c2-ppf-oct", client: "c2", keyword: "ppf miami", at: "2026-10-10T15:00:00Z", found: 0 });
    scan(store, { id: "c2-ppf-nov", client: "c2", keyword: "ppf miami", at: "2026-11-04T15:00:00Z", found: 20, top3: 5 });
    scan(store, { id: "c2-tint-oct", client: "c2", keyword: "tint miami", at: "2026-10-20T15:00:00Z", found: 0 });
    scan(store, { id: "c2-tint-nov", client: "c2", keyword: "tint miami", at: "2026-11-04T16:00:00Z", found: 25, top3: 9 });
    // c3: no bad grid. A zero scan with NO later scan finding the shop; a zero scan whose later scan is a different grid (size, spacing, centre, source); an ordinary grid.
    scan(store, { id: "c3-a-oct", client: "c3", keyword: "wrap miami", at: "2026-10-09T15:00:00Z", found: 0 });
    scan(store, { id: "c3-a-nov", client: "c3", keyword: "wrap miami", at: "2026-11-09T15:00:00Z", found: 0 });
    scan(store, { id: "c3-b-oct", client: "c3", keyword: "tint a miami", at: "2026-10-09T15:00:00Z", found: 0 });
    scan(store, { id: "c3-b-nov", client: "c3", keyword: "tint a miami", at: "2026-11-09T15:00:00Z", size: 5, found: 20, top3: 6 });
    scan(store, { id: "c3-c-oct", client: "c3", keyword: "tint b miami", at: "2026-10-09T15:00:00Z", found: 0 });
    scan(store, { id: "c3-c-nov", client: "c3", keyword: "tint b miami", at: "2026-11-09T15:00:00Z", spacing: 2, found: 20, top3: 6 });
    scan(store, { id: "c3-d-oct", client: "c3", keyword: "tint c miami", at: "2026-10-09T15:00:00Z", found: 0 });
    scan(store, { id: "c3-d-nov", client: "c3", keyword: "tint c miami", at: "2026-11-09T15:00:00Z", center: { lat: 25.9, lng: -80.3 }, found: 20, top3: 6 });
    scan(store, { id: "c3-e-oct", client: "c3", keyword: "tint d miami", at: "2026-10-09T15:00:00Z", found: 0 });
    scan(store, { id: "c3-e-nov", client: "c3", keyword: "tint d miami", at: "2026-11-09T15:00:00Z", source: "brightlocal", found: 20, top3: 6 });
    scan(store, { id: "c3-ok-oct", client: "c3", keyword: "ppf fine miami", at: "2026-10-14T15:00:00Z", found: 36, top3: 18 });
    store.close?.();
  },
});

/** Read a client's grids the way a report build does, from the live routes of the throwaway server. */
const readLocal = (client, extra = {}) =>
  readLocalInput(
    {
      grid: async () => (await srv.app("GET", `/api/market/grid/scans?client=${client}&limit=1000`)).body,
      gridScan: async (id) => (await srv.app("GET", `/api/market/grid/scan?client=${client}&id=${encodeURIComponent(id)}`)).body,
    },
    { month: MONTH, ...extra },
  );
const readiness = (local) => reportReadiness(buildReport({ ...monthlyInput(), month: MONTH, local }));
/** The hidden-grid lines of the readiness: one item that says the line itself, or (several) a count with each keyword's line under it (the shared readiness shape). */
const messages = (r) => r.exceptions.filter((e) => e.id === "map-grid-hidden").flatMap((e) => e.details ?? [e.message]);

try {
  const p = project();
  const shop = (id, name) => ({ ...p, id, name, client: `https://${id}.invalid/` });
  assert.equal((await srv.putVault({ ...vault(p), project: [shop("c1", "Shop One"), shop("c2", "Shop Two"), shop("c3", "Shop Three")] })).status, 200);

  // --- one bad grid and one good grid ----------------------------------------------------------------------------------------
  {
    const local = await readLocal("c1");
    assert.deepEqual(local.hiddenGrids, ["ppf miami"], "only the bad grid is named");
    assert.equal(local.notes.length, 1);
    assert.equal(local.notes[0], 'Map grid for "ppf miami" hidden: the October scan found the shop nowhere, but a later scan found it. Check that scan.');
    assert.doesNotMatch(local.notes.join(" "), /map-identity|identity|Map identity/i, "plain words, no internal codes");
    const l = buildLocalSections(local, MONTH);
    assert.ok(l.grid, "the map section stays");
    assert.deepEqual(l.grid.rows.map((r) => r.keyword).sort(), ["ceramic coating miami", "window tint miami"], "the good grids show, the bad one does not");
    assert.deepEqual(l.grid.pictures.map((x) => x.keyword).sort(), ["ceramic coating miami", "window tint miami"], "and so do their pictures");
    const tint = l.grid.rows.find((r) => r.keyword === "window tint miami");
    assert.deepEqual([tint.scannedOn, tint.shareTop3, tint.foundAt], ["2026-10-15", 24, 61], "a good grid shows exactly its own scan (rank, top 3, found)");
    // The report and its readiness: the hidden grid is named in plain words, no code.
    const r = buildReport({ ...monthlyInput(), month: MONTH, local });
    assert.ok(r.local?.grid, "the built report keeps its map section");
    assert.ok(r.notes.includes(local.notes[0]), "the report carries the note for whoever reviews it");
    const ready = readiness(local);
    assert.deepEqual(messages(ready), [local.notes[0]], "readiness lists the hidden keyword by name");
    assert.equal(ready.exceptions.find((e) => e.id === "map-grid-hidden").level, "review");
    assert.doesNotMatch(JSON.stringify(ready.exceptions.map((e) => [e.message, e.action])), /map-identity|Map identity/i);
    ok("one bad grid, one good grid: the good grids show, the bad one is hidden and named in plain words");
  }

  // --- the SoFlo-like grid: 2026-10-30 UTC (Oct 29 Pacific), 49% top 3, found at 88% -------------------------------------------
  {
    const local = await readLocal("c1");
    const l = buildLocalSections(local, MONTH);
    const row = l.grid.rows.find((r) => r.keyword === "ceramic coating miami");
    assert.ok(row, "a scan of 2026-10-30 UTC counts as October and shows");
    assert.deepEqual([row.scannedOn, Math.round(row.shareTop3), Math.round(row.foundAt), row.spots], ["2026-10-30", 49, 88, 49]);
    assert.equal(hiddenGridsOf(fromGridApi((await srv.app("GET", "/api/market/grid/scans?client=c1&limit=1000")).body), MONTH).some((h) => h.keyword === "ceramic coating miami"), false, "found at 88% is never hidden");
    ok("SoFlo-like: the 2026-10-30 UTC scan (49% top 3, found at 88%) shows in October");
  }

  // --- every grid is bad ------------------------------------------------------------------------------------------------------
  {
    const local = await readLocal("c2");
    assert.deepEqual([...local.hiddenGrids].sort(), ["ppf miami", "tint miami"]);
    const l = buildLocalSections(local, MONTH);
    assert.equal(l.grid, null, "no map section when every grid is hidden");
    const r = buildReport({ ...monthlyInput(), month: MONTH, local });
    assert.equal(r.local?.grid ?? null, null);
    const msgs = messages(readiness(local)).sort();
    assert.deepEqual(msgs, [
      'Map grid for "ppf miami" hidden: the October scan found the shop nowhere, but a later scan found it. Check that scan.',
      'Map grid for "tint miami" hidden: the October scan found the shop nowhere, but a later scan found it. Check that scan.',
    ], "each hidden keyword is named");
    const item = readiness(local).exceptions.find((e) => e.id === "map-grid-hidden");
    assert.equal(item.message, '2 map grids are hidden: "ppf miami", "tint miami". Check those scans.', "one readiness item with the keywords in its words, a line for each under it");
    ok("every grid bad: no map section, each keyword named in readiness");
  }

  // --- no bad grid: unchanged -------------------------------------------------------------------------------------------------
  {
    const local = await readLocal("c3");
    assert.equal(local.hiddenGrids, undefined, "a zero scan nothing later contradicts, or a later scan of another grid, is not hidden");
    assert.equal(local.notes, undefined);
    const l = buildLocalSections(local, MONTH);
    const plain = buildLocalSections({ grid: local.grid, gridPictures: local.gridPictures }, MONTH);
    assert.deepEqual(l, plain, "nothing changes for a client with no bad grid");
    assert.equal(l.grid.rows.length, 6, "all six grids are shown (FIX 21 item 2: no five-row or four-grid cap by default)");
    assert.deepEqual(messages(readiness(local)), []);
    ok("no bad grid: no note, no hidden grid, the section is exactly what it was");
  }

  // --- the hidden grid does not use up a picture slot -------------------------------------------------------------------------
  {
    const local = await readLocal("c1");
    assert.equal(local.gridPictures.some((x) => x.keyword === "ppf miami"), false, "the bad grid's picture is not even read");
    ok("the bad grid's picture is not drawn, so a good grid takes the slot");
  }
  // --- the page: data with pictures always renders them (SoFlo's page said "No map results" while its data had a map) --------------------
  {
    const mapSection = (html) => {
      const at = html.indexOf('id="map-sec"');
      return at < 0 ? null : html.slice(at, html.indexOf("</section>", at));
    };
    const page = (local, edit = (r) => r) => mapSection(renderReportHtml(edit(buildReport({ ...monthlyInput(), month: MONTH, local }))));
    const withPictures = async (client) => await readLocal(client);
    const good = await withPictures("c1");
    assert.ok(good.gridPictures.length >= 2);
    const keepsPictures = (label, edit) => {
      const html = page(good, edit);
      assert.ok(html, `${label}: the map section is on the page`);
      assert.doesNotMatch(html, /No map results are saved/, `${label}: not the empty note`);
      for (const k of ["ceramic coating miami", "window tint miami"]) assert.match(html, new RegExp(k), `${label}: ${k} is drawn`);
      assert.doesNotMatch(html, /ppf miami/, `${label}: the hidden grid is not drawn`);
    };
    keepsPictures("plain", (r) => r);
    keepsPictures("empty choices", (r) => ({ ...r, custom: { ...(r.custom ?? {}), selection: {} } }));
    keepsPictures("choices for other sections", (r) => ({ ...r, custom: { ...(r.custom ?? {}), selection: { rankings: { limit: 3 } } } }));
    keepsPictures("phone settings", (r) => ({ ...r, custom: { ...(r.custom ?? {}), settings: { device: "mobile" } } }));
    keepsPictures("a note from another source", (r) => ({ ...r, notes: [...r.notes, "Work preparation needs review: x"] }));
    // The old rule's note on a report that has pictures must not blank them (the page used to empty every picture when any note of it was there).
    keepsPictures("an old whole-map note", (r) => ({ ...r, notes: [...r.notes, "Map identity needs review: a month scan found no listing, but a later matching scan found it."] }));
    assert.equal(page(await readLocal("c2")), null, "every grid hidden: the page has no map section at all (Fix 15: never an empty section)");
    ok("the page: pictures in the data are always drawn (whatever other choices or notes the report carries); only the hidden grid is left off");
  }

  // --- the read-only script lists the same grids from the stored data ---------------------------------------------------------
  {
    const run = (...a) => execFileSync("npx", ["tsx", "scripts/map-grid-hidden-report.mjs", ...a], { env: { ...process.env, TSX_TSCONFIG_PATH: "./tsconfig.app.json", RANKLENS_URL: srv.base, RANKLENS_PASSWORD: "throwaway check" }, encoding: "utf8" });
    const out = run(MONTH);
    assert.match(out, /Shop One: 1 grid left out, 2 still shown/);
    assert.match(out, /hidden: "ppf miami"/);
    assert.match(out, /shown:  "ceramic coating miami": 2026-10-30, top 3 at 49% of spots, found at 88%/);
    assert.match(out, /Shop Two: EVERY grid left out: no map section/);
    assert.doesNotMatch(out, /Shop Three/, "a client with no bad grid is not listed");
    assert.match(out, /3 clients checked: 2 with a grid left out, 1 with no map section at all\./);
    assert.doesNotMatch(run(MONTH, "--client", "two"), /Shop One/);
    ok("scripts/map-grid-hidden-report.mjs: lists hidden and shown grids per client, read-only");
  }
} finally {
  await srv.stop();
}
// ---- same broken day (DecoTinting, 30 Oct 2026): 0% scans with no re-scan of their own are hidden with the proven-bad ones -------------
{
  const at = (d) => Date.parse(`${d}T18:00:00Z`);
  const scan = (id, keyword, d, foundAt) => ({ id, keyword, size: 7, spacingMiles: 1, startedAt: at(d), finishedAt: at(d) + 60_000, status: "done", source: "ranklens", center: { lat: 39.6, lng: -105.0 }, metrics: { foundAt, points: 49, shareTop3: foundAt ? 30 : 0, avgRank: foundAt ? 4 : null } });
  const scans = [
    scan("a1", "ceramic coating sheridan co", "2026-10-30", 0), scan("a2", "ceramic coating sheridan co", "2026-11-13", 80),
    scan("b1", "ppf near me", "2026-10-30", 0), // no re-scan, same broken day: hidden too
    scan("c1", "tint denver", "2026-10-12", 0), // 0% on another day, nothing proven wrong that day: still shown
    scan("d1", "wraps sheridan", "2026-10-30", 60), // found that day: shown
  ];
  const h = hiddenGridsOf(scans, "2026-10");
  const kw = h.map((x) => x.keyword).sort();
  assert.deepEqual(kw, ["ceramic coating sheridan co", "ppf near me"], "the proven one and the same-day 0% one are hidden; a found scan and a 0% scan on another day are not");
  assert.equal(h.find((x) => x.keyword === "ppf near me").sameDay, true);
  console.log("  ✓ a 0% scan on the same day as scans proven wrong is hidden too (DecoTinting 30 Oct); other days and found scans still show");
}
console.log("report_map_grid_hidden_check: all passed");
process.exit(0);
