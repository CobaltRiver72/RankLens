// SERP Explorer's grouped history (docs/RANKINGS-REDESIGN.md): checks grouped by search (keyword + place + device), the newest position,
// how it moved, the trend, the totals, and this month's spend. Pure; no network, no vault.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/serp_groups_check.ts
import assert from "node:assert/strict";
import { groupChecks, groupKey, monthSpend, type GroupableCheck } from "../src/lib/serp/groups";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const at = (iso: string) => Date.parse(iso);

function chk(id: string, when: string, o: { keyword?: string; place?: string; device?: "desktop" | "mobile"; pos?: number | null; pack?: number | null; packShown?: boolean; cost?: number; error?: string }): GroupableCheck {
  const hasPos = o.pos !== undefined && o.pos !== null;
  return {
    id,
    projectId: "p1",
    keyword: o.keyword ?? "ceramic coating",
    locationScope: "local",
    locationName: o.place ?? "Naples,Florida,United States",
    device: o.device ?? "desktop",
    checkedAt: at(when),
    items: [],
    itemTypes: o.packShown || o.pack != null ? ["organic", "local_pack"] : ["organic"],
    depth: 20,
    costUsd: o.cost,
    ...(o.error ? { error: o.error } : {}),
    domainMatch: { ...(hasPos ? { organicPosition: o.pos as number } : {}), ...(o.pack != null ? { localPackPosition: o.pack } : {}) },
  } as GroupableCheck;
}

console.log("\nGrouping");
{
  const rows = [
    chk("a1", "2026-10-01T10:00:00Z", { pos: 9, cost: 0.003 }),
    chk("a2", "2026-10-08T10:00:00Z", { pos: 6, pack: 3, cost: 0.003 }),
    chk("a3", "2026-10-12T10:00:00Z", { pos: 4, pack: 2, cost: 0.003 }),
    chk("b1", "2026-10-10T10:00:00Z", { place: "Naples,Florida,United States", device: "mobile", pos: 7, cost: 0.003 }),
    chk("c1", "2026-10-11T10:00:00Z", { keyword: "  Ceramic Coating ", pos: 2, cost: 0.003 }),
  ];
  assert.equal(groupKey(rows[0]), groupKey(rows[4]), "spelling and spacing of the keyword do not split a search");
  const g = groupChecks(rows);
  assert.equal(g.length, 2, "desktop and phone are two searches");
  const desk = g.find((x) => x.device === "desktop")!;
  assert.equal(desk.count, 4);
  assert.deepEqual(desk.checks.map((c) => c.id), ["a3", "c1", "a2", "a1"], "newest first");
  assert.equal(desk.position, 4);
  assert.equal(desk.moved, -2, "the check before the newest is c1 (#2), the newest is #4: two places lost");
  ok("one line per keyword, place and device, newest first");
}

console.log("\nMovement, map pack and trend");
{
  const g = groupChecks([
    chk("1", "2026-10-01T10:00:00Z", { pos: 9, cost: 0.003 }),
    chk("2", "2026-10-05T10:00:00Z", { pos: null, cost: 0.003 }),
    chk("3", "2026-10-09T10:00:00Z", { pos: 5, pack: 2, cost: 0.003 }),
    chk("4", "2026-10-12T10:00:00Z", { error: "boom", cost: 0.003 }),
  ])[0];
  assert.equal(g.newest.id, "4");
  assert.equal(g.latestGood?.id, "3", "a failed check has no answer about ranking");
  assert.equal(g.position, 5);
  assert.equal(g.moved, null, "no position in the check before: nothing to compare");
  assert.equal(g.mapPosition, 2);
  assert.equal(g.packShown, true);
  assert.deepEqual(g.trend, [9, 5], "oldest to newest, checks with a position only");
  assert.equal(g.failed, 1);
  ok("failed checks are skipped, a miss is not a move, the trend is oldest first");

  const up = groupChecks([chk("1", "2026-10-01T10:00:00Z", { pos: 8, cost: 0.003 }), chk("2", "2026-10-02T10:00:00Z", { pos: 3, cost: 0.003 })])[0];
  assert.equal(up.moved, 5, "positive: gained places");
  const down = groupChecks([chk("1", "2026-10-01T10:00:00Z", { pos: 3, cost: 0.003 }), chk("2", "2026-10-02T10:00:00Z", { pos: 8, cost: 0.003 })])[0];
  assert.equal(down.moved, -5, "negative: lost places");
  ok("up is positive");
}

console.log("\nCost");
{
  const g = groupChecks([chk("1", "2026-10-01T10:00:00Z", { pos: 3, cost: 0.003 }), chk("2", "2026-10-02T10:00:00Z", { pos: 4, cost: 0.0025 })])[0];
  assert.ok(Math.abs(g.usd - 0.0055) < 1e-9);
  assert.equal(g.estimated, false, "every check carries DataForSEO's own price");
  const now = at("2026-10-13T12:00:00Z");
  const m = monthSpend(
    [
      { checkedAt: at("2026-09-20T12:00:00Z"), costUsd: 1, depth: 20 },
      { checkedAt: at("2026-10-02T10:00:00Z"), costUsd: 0.003, depth: 20 },
      { checkedAt: at("2026-10-12T10:00:00Z"), costUsd: 0.0025, depth: 20 },
    ],
    now,
  );
  assert.equal(m.checks, 2, "last month's checks are not this month's");
  assert.ok(Math.abs(m.usd - 0.0055) < 1e-9);
  assert.equal(m.estimated, false);
  ok("totals add DataForSEO's own prices; the month starts on the 1st");
}

console.log("\nserp_groups_check: all passed");
