// FIX 21 (data check of maps, ranks and AI): builder-level tests, one per rule. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix21_check.ts
import assert from "node:assert/strict";
import { buildRankings } from "../src/lib/report/rankings.ts";
import { clientZone, dayIn, monthWindow, zoneOfPlace } from "../src/lib/report/clientZone.ts";
import { hiddenGridsOf, pickGridKeywords, pickGridPairs, type ReportGridScan } from "../src/lib/report/local.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const ID = { domain: "client.example" };
const pack = (rank: number) => [{ type: "maps", rankGroup: rank, domain: "client.example" }];
const organic = (rank: number | null) => (rank == null ? [] : [{ type: "organic", rankGroup: rank, domain: "client.example" }]);

// --- item 1: the month is the client's own month ---
{
  // the evening of 31 Oct in Florida: 8:30 pm EDT = 00:30 UTC on 1 Nov
  const late = Date.parse("2026-11-01T00:30:00Z"), early = Date.parse("2026-10-20T15:00:00Z");
  const mk = (device: string, at: number, rank: number) => ({ keyword: "ceramic coating", location: "Orlando,Florida,United States", device, checkedAt: at, items: pack(rank) });
  const maps = [mk("mobile", early, 6), mk("mobile", late, 1)];
  const gOrg = [{ keyword: "ceramic coating", location: "Orlando,Florida,United States", device: "mobile", checkedAt: late, items: organic(5) }];
  const utc = buildRankings(gOrg, maps, ID, "2026-10", { selection: { devices: ["mobile"] } })!;
  const fl = buildRankings(gOrg, maps, ID, "2026-10", { zone: "America/New_York", selection: { devices: ["mobile"] } })!;
  assert.equal(utc.keywords[0].map.end, 6, "cut in UTC the 31 Oct evening check is dropped (the old fault)");
  assert.equal(fl.keywords[0].map.end, 1, "cut in the client's own zone the check is October's");
  assert.equal(fl.keywords[0].dates.after, "2026-10-31", "and it is named by its local day");
  assert.equal(fl.zone, "America/New_York");
  // zones and the clock change on 1 Nov 2026
  for (const [zone, startUtc, endUtc] of [["America/New_York", "2026-10-01T04:00:00.000Z", "2026-11-01T03:59:59.999Z"], ["America/Los_Angeles", "2026-10-01T07:00:00.000Z", "2026-11-01T06:59:59.999Z"], ["Pacific/Honolulu", "2026-10-01T10:00:00.000Z", "2026-11-01T09:59:59.999Z"]] as const) {
    const w = monthWindow("2026-10", zone);
    assert.equal(new Date(w.start).toISOString(), startUtc, zone);
    assert.equal(new Date(w.end).toISOString(), endUtc, zone);
  }
  assert.deepEqual(monthWindow("2026-10"), { start: Date.UTC(2026, 9, 1), end: Date.UTC(2026, 10, 1) - 1 }, "no zone: UTC as before");
  assert.equal(dayIn(Date.parse("2026-11-01T04:30:00Z"), "America/New_York"), "2026-11-01", "after the clock change the evening is still the right day");
  // where the zone comes from
  assert.equal(zoneOfPlace("Tacoma,Washington,United States"), "America/Los_Angeles");
  assert.equal(zoneOfPlace("12 Main St, Miami, FL 33101, USA"), "America/New_York");
  assert.equal(zoneOfPlace("Morgantown, West Virginia"), "America/New_York", "west virginia is not virginia");
  assert.deepEqual(clientZone({ ga4: { timeZone: "America/Chicago" }, locations: ["Orlando,Florida,United States"] }), { zone: "America/Chicago", source: "analytics" });
  assert.deepEqual(clientZone({ locations: ["Orlando,Florida,United States", "Tampa,Florida,United States", "Mobile,Alabama,United States"] }), { zone: "America/New_York", source: "tracked searches" });
  assert.deepEqual(clientZone({}), { zone: "America/Los_Angeles", source: "default" });
  // grids: a scan finished the evening of 31 Oct is October's
  const scan = (id: string, keyword: string, finishedAt: number, share = 50): ReportGridScan => ({ id, keyword, size: 7, spacingMiles: 1, startedAt: finishedAt - 60_000, finishedAt, status: "done", metrics: { points: 49, shareTop3: share, avgRank: 5, foundAt: 30 } }) as never;
  const eve = scan("a", "ppf near me", late);
  assert.equal(pickGridKeywords([eve], "2026-10").length, 0, "UTC: dropped");
  assert.equal(pickGridKeywords([eve], "2026-10", [], 4, "America/New_York").length, 1, "the client's October: shown");
  assert.deepEqual(hiddenGridsOf([eve], "2026-10", [], "America/New_York"), []);
  ok("item 1: the month is cut in the client's own zone (map checks and grids of 31 Oct evening stay in October; DST, Honolulu and the default are right)");
}

console.log("report_fix21_check: all passed");
void pickGridPairs;
