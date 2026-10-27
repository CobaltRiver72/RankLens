// Adaptive depth (2026-10-27): a keyword's own depth follows its ranking, both ways (src/lib/rank/adaptiveDepth.ts), and the server's pass that
// applies it (server/depthAdapter.mjs). Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/adaptive_depth_check.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adaptDepth, applyDepthChange, autoDepthExtra, depthAutoNote, fitStep, isManualDepth, stepsFor, type DepthAuto } from "../src/lib/rank/adaptiveDepth";
import { monthlyCost } from "../src/lib/rank/schedule";
import { switchCosts } from "../src/lib/rank/switchCosts";
import { entriesFromActivity } from "../src/lib/changelog/merge";
import { rosterPatch } from "../src/lib/rank/rosterRow";
// @ts-expect-error plain .mjs
import { createDepthAdapter } from "../server/depthAdapter.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const T = Date.parse("2026-10-27T12:00:00Z");
/** A keyword whose depth the app set (its note matches). */
const autoK = (depth: number): { depth: number; depthAuto: DepthAuto } => ({ depth, depthAuto: { from: 20, to: depth, at: T - 86_400_000, reason: "found", kind: "up" } });
const found = (position: number | null, read: number, scheduled = true, at = T) => ({ position, read, at, scheduled });

// ---- the steps ----------------------------------------------------------------------------------------------------------
assert.deepEqual(stepsFor(20), [20, 50, 100]);
assert.deepEqual(stepsFor(50), [50, 100]);
assert.deepEqual(stepsFor(100), [100]);
assert.deepEqual(stepsFor(30), [30, 50, 100], "a client depth that is not a step is still the floor");
assert.equal(fitStep(15, [20, 50, 100]), 20, "#15 fits 20 with headroom");
assert.equal(fitStep(16, [20, 50, 100]), 50, "#16 is on the edge of 20");
assert.equal(fitStep(45, [20, 50, 100]), 100, "#45 is on the edge of 50: 100 so it is not on the edge");
assert.equal(fitStep(67, [20, 50, 100]), 100);
assert.equal(fitStep(95, [20, 50, 100]), 100, "nothing deeper than 100");
ok("steps 20 / 50 / 100, never below the client's depth; a place needs headroom (75% of the step)");

// ---- found deeper than the depth → up -----------------------------------------------------------------------------------
{
  const c = adaptDepth({ clientDepth: 20, keyword: {}, check: found(67, 100, false) })!;
  assert.equal(c.depth, 100, "#67 found by a deeper check, the keyword reads 20 → 100");
  assert.equal(c.auto.from, 20);
  assert.equal(c.auto.to, 100);
  assert.equal(c.auto.reason, "found at #67");
  assert.equal(c.auto.kind, "up");
  assert.equal(c.auto.at, T);
  assert.equal(adaptDepth({ clientDepth: 20, keyword: autoK(50), check: found(45, 50) })!.depth, 100, "#45 at depth 50 → 100");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: {}, check: found(34, 100, false) })!.depth, 50, "#34 → 50 (34 is within 75% of 50)");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: {}, check: found(12, 20) }), null, "#12 at 20: nothing to change");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: autoK(100), check: found(67, 100) }), null, "already at 100");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: {}, check: found(18, 20) })!.depth, 50, "#18 at 20 is on the edge");
}
ok("found below the depth (or on its edge) → the smallest step that covers it with headroom");

// ---- climbs back, twice → down ----------------------------------------------------------------------------------------------
{
  const k = { depth: 100, depthAuto: { from: 20, to: 100, at: T - 86_400_000, reason: "found at #67", kind: "up" } as DepthAuto };
  assert.ok(!isManualDepth(k), "an automatic depth is not manual");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: k, check: found(13, 100), before: [{ position: 67, scheduled: true }] }), null, "once is not enough (the check before was #67)");
  const down = adaptDepth({ clientDepth: 20, keyword: k, check: found(13, 100), before: [{ position: 14, scheduled: true }] })!;
  assert.equal(down.depth, null, "#13 and #14 in two scheduled checks → back to the client's 20 (the field goes)");
  assert.equal(down.auto.to, 20);
  assert.equal(down.auto.from, 100);
  assert.equal(down.auto.kind, "down");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: k, check: found(13, 100, false), before: [{ position: 14, scheduled: true }] }), null, "a check made by hand does not step down");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: k, check: found(13, 100), before: [{ position: 14, scheduled: false }, { position: 90, scheduled: true }] }), null, "only SCHEDULED checks count");
  const mid = adaptDepth({ clientDepth: 20, keyword: k, check: found(30, 100), before: [{ position: 33, scheduled: true }] })!;
  assert.equal(mid.depth, 50, "#30 and #33 → 50 (the smallest step with headroom), not the client's 20");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: k, check: found(16, 100), before: [{ position: 14, scheduled: true }] })!.depth, 50, "#16 is on the edge of 20: down to 50 only");
  assert.equal(adaptDepth({ clientDepth: 50, keyword: { depth: 100, depthAuto: { from: 50, to: 100, at: T, reason: "x" } }, check: found(5, 100), before: [{ position: 6, scheduled: true }] })!.depth, null, "never below the client's depth: a client at 50 steps down to 50");
  const applied = applyDepthChange({ query: "q", ...k }, down);
  assert.equal(applied.depth, undefined);
  assert.equal(applied.depthAuto?.to, 20);
}
ok("climbs back and holds for two scheduled checks → down, to the client's depth or the smallest step with headroom, never below it");

// ---- lost → one step up, then the default ---------------------------------------------------------------------------------
{
  const lost20 = adaptDepth({ clientDepth: 20, keyword: {}, check: found(null, 20), before: [{ position: 12, scheduled: true }] })!;
  assert.equal(lost20.depth, 50, "found before, not in the top 20 now → one step up");
  assert.equal(lost20.auto.kind, "lost");
  const k50 = { depth: 50, depthAuto: lost20.auto };
  const lost50 = adaptDepth({ clientDepth: 20, keyword: k50, check: found(null, 50), before: [{ position: null, scheduled: true }, { position: 12, scheduled: true }] })!;
  assert.equal(lost50.depth, 100, "still not found at 50 → 100 (one step each check)");
  const k100 = { depth: 100, depthAuto: lost50.auto };
  const gone = adaptDepth({ clientDepth: 20, keyword: k100, check: found(null, 100), before: [{ position: null, scheduled: true }] })!;
  assert.equal(gone.depth, null, "not found even at 100 → back to the client's depth");
  assert.equal(gone.auto.to, 20);
  assert.equal(gone.auto.reason, "not in Google's top 100");
  assert.equal(gone.auto.kind, "gone");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: {}, check: found(null, 20), before: [{ position: null, scheduled: true }] }), null, "never found: stays at the client's depth (reading deeper for nothing costs)");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: {}, check: found(null, 100, false), before: [] }), null, "a deep check that finds nothing changes nothing");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: { depth: 100, depthAuto: lost50.auto }, check: found(null, 20), before: [{ position: 40, scheduled: true }] }), null, "a check that read less than the keyword is set to says nothing");
  assert.equal(adaptDepth({ clientDepth: 100, keyword: {}, check: found(null, 100), before: [{ position: 50, scheduled: true }] }), null, "a client at 100 has nowhere to go");
}
ok("lost: one step up each check; not found at 100 → back to the client's depth, marked 'not in Google's top 100'; never found: untouched");

// ---- manual depth and the client's switch --------------------------------------------------------------------------------
{
  assert.ok(isManualDepth({ depth: 50 }), "a depth with no automatic note was set by hand");
  assert.ok(isManualDepth({ depth: 30, depthAuto: { from: 20, to: 50, at: T, reason: "x" } }), "a depth the note does not match was set by hand since");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: { depth: 30 }, check: found(67, 100) }), null, "manual depth untouched (up)");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: { depth: 100 }, check: found(5, 100), before: [{ position: 4, scheduled: true }] }), null, "manual depth untouched (down)");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: { depth: 50 }, check: found(null, 50), before: [{ position: 30, scheduled: true }] }), null, "manual depth untouched (lost)");
  assert.equal(adaptDepth({ clientDepth: 20, keyword: {}, autoOn: false, check: found(67, 100) }), null, "the client's switch off");
  const patch = rosterPatch({ depth: 50 });
  assert.equal(patch.depth, 50);
  assert.ok("depthAuto" in patch && patch.depthAuto === undefined, "a depth set by hand removes the automatic note, so it stays manual");
}
ok("a depth set by hand is never changed; the client's switch turns it all off");

// ---- the note --------------------------------------------------------------------------------------------------------------------
assert.equal(depthAutoNote({ from: 20, to: 100, at: T, reason: "found at #67", kind: "up" }, "27 Oct"), "Depth 100 · auto, found at #67 on 27 Oct");
assert.equal(depthAutoNote({ from: 100, to: 20, at: T, reason: "not in Google's top 100", kind: "gone" }, "27 Oct"), "Back to top 20 · auto, not in Google's top 100 on 27 Oct");
assert.equal(depthAutoNote(undefined, "x"), null);
ok("the note: 'Depth 100 · auto, found at #67 on 27 Oct'");

// ---- cost follows the depth ------------------------------------------------------------------------------------------------------
{
  const client = { rankSchedule: { cadence: "daily" as const, depth: 20 } };
  const base = { status: "active", location: "Hilo, HI" };
  const auto: DepthAuto = { from: 20, to: 100, at: T, reason: "found at #67", kind: "up" };
  const kws = [{ ...base, query: "a" }, { ...base, query: "b", depth: 100, depthAuto: auto }, { ...base, query: "c", depth: 50 }];
  const extra = autoDepthExtra(client, kws);
  assert.equal(extra.keywords, 1, "only the automatic depth counts (c was set by hand)");
  const expect = +(monthlyCost(client, [{ ...base, depth: 100 }]).usd - monthlyCost(client, [base]).usd).toFixed(2);
  assert.equal(extra.usd, expect, "auto depth adds exactly the difference of the one cost function");
  assert.ok(extra.usd > 0);
  assert.equal(autoDepthExtra({ rankSchedule: { cadence: "off" as const, depth: 20 } }, kws).usd, 0, "a client that is not checked pays nothing for it");
  const total = (k: typeof kws) => switchCosts({ project: client, keywords: k }).totalUsd;
  assert.ok(total(kws) > total([kws[0], { ...kws[1], depth: undefined, depthAuto: undefined }, kws[2]]), "the switch costs (tracking_cost_summary, onboarding) follow each keyword's depth");
  const g = switchCosts({ project: client, keywords: kws }).lines.find((l) => l.key === "google")!;
  assert.match(g.detail, /auto depth adds \$/, "the Google line says what the automatic depths add");
}
ok("cost follows each keyword's actual depth; 'auto depth adds $X a month'");

// ---- the server's pass -------------------------------------------------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "depth-"));
  const project = { id: "P", name: "Shop", client: "shop.com", rankSchedule: { cadence: "daily", depth: 20 } };
  const kw = (query: string, extra: object = {}) => ({ id: `P|${query}`, projectId: "P", query, status: "active", addedAt: 1, location: "Hilo,Hawaii,United States", ...extra });
  let kws: any[] = [kw("ceramic coating"), kw("window tint", { depth: 50 }), kw("ppf", { depth: 100, depthAuto: { from: 20, to: 100, at: T - 1, reason: "found at #67", kind: "up" } })];
  let mtime = 1;
  const patches: any[] = [];
  const vault = {
    async read() { return { mtimeMs: mtime, tables: { project: [project], trackedKeyword: kws } }; },
    async patch(ops: any[], base: number) {
      if (base !== mtime) return { ok: false, status: 412, body: null };
      patches.push(ops);
      for (const o of ops) kws = kws.map((k) => (k.id === o.row.id ? o.row : k));
      mtime++;
      return { ok: true, status: 200, body: { mtimeMs: mtime } };
    },
  };
  type Chk = { rid: number; id: string; project: string; keyword: string; location: string; device: string; depth: number; checkedAt: number; source: string; items: any[] };
  const checks: Chk[] = [];
  const serp = (position: number | null) => Array.from({ length: 100 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: i + 1 === position ? "shop.com" : `other${i}.com` }));
  let n = 0;
  const add = (keyword: string, position: number | null, depth: number, source: string, at: number, location = "Hilo,Hawaii,United States") => {
    const read = serp(position).slice(0, depth);
    checks.push({ rid: ++n, id: `c${n}`, project: "P", keyword, location, device: "desktop", depth, checkedAt: at, source, items: read });
  };
  const store = {
    lastCheckCursor: () => n,
    organicChecksAfter: (cursor: number, { since = 0 } = {}) => checks.filter((c) => c.rid > cursor && c.checkedAt >= since),
    history: (_p: string, keyword: string, o: any) => checks.filter((c) => c.keyword === keyword && c.location === o.location && c.device === o.device && c.checkedAt >= o.from && c.checkedAt <= o.to),
  };
  const logQuiet = { warn() {}, log() {} } as unknown as Console;
  const adapter = createDepthAdapter({ vault, store, stateFile: path.join(dir, "depth.json"), now: () => T + 3_600_000, log: logQuiet });
  const DAY = 86_400_000;

  // Day 1: a deeper check by hand finds "ceramic coating" at #67; the scheduled checks of the others are fine.
  add("ceramic coating", 67, 100, "manual", T - 2 * DAY);
  add("window tint", 45, 50, "schedule", T - 2 * DAY); // manual depth 50: never changed
  add("ppf", 13, 100, "schedule", T - 2 * DAY);
  add("ceramic coating", 67, 100, "manual", T - DAY, "Elsewhere,United States"); // another place: says nothing
  let r = await adapter.run();
  assert.equal(r.changed, 1, "one keyword changed");
  assert.equal(kws.find((k) => k.query === "ceramic coating").depth, 100, "found at #67 → depth 100");
  assert.equal(kws.find((k) => k.query === "ceramic coating").depthAuto.reason, "found at #67");
  assert.equal(kws.find((k) => k.query === "window tint").depth, 50, "manual untouched");
  assert.equal(kws.find((k) => k.query === "window tint").depthAuto, undefined);
  assert.equal(kws.find((k) => k.query === "ppf").depth, 100, "ppf: once at #13 is not enough");
  assert.equal(patches[0][0].table, "trackedKeyword", "written to the vault's tracked keyword");

  // Day 2: ppf at #14 in a second scheduled check → back to the client's depth.
  add("ppf", 14, 100, "schedule", T - 1000);
  r = await adapter.run();
  assert.equal(r.changed, 1);
  const ppf = kws.find((k) => k.query === "ppf");
  assert.equal(ppf.depth, undefined, "two scheduled checks inside 15 → the client's 20 again");
  assert.equal(ppf.depthAuto.to, 20);
  assert.equal(ppf.depthAuto.kind, "down");

  // Nothing new: nothing written. A pass is idempotent.
  const before = patches.length;
  r = await adapter.run();
  assert.equal(r.changed, 0);
  assert.equal(patches.length, before, "no new checks, no write");

  // Lost: ceramic coating (100, auto) is not found at 100 → back to the client's depth.
  add("ceramic coating", null, 100, "schedule", T - 500);
  r = await adapter.run();
  const cc = kws.find((k) => k.query === "ceramic coating");
  assert.equal(cc.depth, undefined, "not found even at 100 → the client's depth");
  assert.equal(cc.depthAuto.reason, "not in Google's top 100");

  // The client's switch off: nothing changes.
  project.rankSchedule = { cadence: "daily", depth: 20, autoDepth: false } as any;
  add("ceramic coating", 40, 100, "manual", T - 100);
  r = await adapter.run();
  assert.equal(r.changed, 0, "switch off: untouched");
  assert.equal(adapter.status().cursor, n);
  fs.rmSync(dir, { recursive: true, force: true });
}
ok("the server's pass: found deeper → up, two scheduled → down, lost → default; manual, other places and a client with the switch off untouched; idempotent");

// ---- the Change Log ---------------------------------------------------------------------------------------------------------------
{
  const auto: DepthAuto = { from: 20, to: 100, at: T, reason: "found at #67", kind: "up" };
  const kw = { id: "P|ppf", projectId: "P", query: "ppf", status: "active", addedAt: 1, location: "Hilo,Hawaii,United States" };
  const log = entriesFromActivity([{ at: T, n: 0, actor: "depth-auto", table: "trackedKeyword", key: "P|ppf", projectId: "P", status: "updated", before: kw, after: { ...kw, depth: 100, depthAuto: auto } }], { projectId: "P" });
  assert.equal(log.length, 1);
  assert.equal(log[0].title, "Depth for ppf: top 20 → top 100 (auto, found at #67)");
  assert.equal(log[0].who, "schedule", "the server's own pass");
  assert.ok(log[0].changes?.some((c) => c.field === "depth" && c.to === "100"), "the depth is the changed field");
  assert.ok(!log[0].changes?.some((c) => c.field.startsWith("depthAuto")), "the note is not a separate noisy field");
}
ok("the Change Log: 'Depth for ppf: top 20 → top 100 (auto, found at #67)', by the server");

console.log("adaptive depth checks passed");
