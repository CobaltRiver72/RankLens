// Per-keyword Google AI Overviews, the cheap way (2026-11-03): a scheduled COMPUTER check asks DataForSEO for the Overview's text
// (`load_async_ai_overview`, +$0.0006) only when the keyword's last stored computer check showed an AI box (read or not), or it has no stored
// computer check yet. A phone check never does, and a keyword whose last computer check showed no box is checked exactly as before.
// Throwaway data only: a fake vault, a fake DataForSEO (a fake fetch for the payload), a fake spend ceiling that writes down what it was asked.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/ai_overview_flag_scheduler.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";
import { serpCheck } from "../companion/providers/dataforseo.mjs";
import { OVERVIEW_KEPT_FROM } from "../src/lib/ai/keywords.ts";
import { AI_OVERVIEW_EXTRA } from "../src/lib/dataforseo/prices.ts";
import { serpCheckCost } from "../src/lib/serp/depth.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-aibox-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
const clock = Date.parse("2026-11-03T06:00:00Z");
assert.ok(clock - 3 * DAY > OVERVIEW_KEPT_FROM, "the stored checks below are from after RankLens kept the box");
const PLACE = "Naples,Florida,United States";

const organic = [{ type: "organic", rankGroup: 1, domain: "rival.example", url: "https://rival.example/", title: "Rival" }];
const box = { type: "ai_overview", rankGroup: 1 };
const seed = (id, keyword, device, items, at = clock - 2 * DAY) =>
  store.addCheck({ id, projectId: "on", keyword, locationName: PLACE, device, depth: 20, checkedAt: at, items, itemTypes: [...new Set(items.map((i) => i.type))] }, "schedule");
seed("c-box", "ai box kw", "desktop", [box, ...organic]);
seed("c-nobox", "no box kw", "desktop", organic);
seed("c-phone-box", "phone history kw", "mobile", [box, ...organic]);
// The newest computer check decides, not an older one: a box two weeks ago, none since.
seed("c-was-box", "box gone kw", "desktop", [box, ...organic], clock - 14 * DAY);
seed("c-no-more", "box gone kw", "desktop", organic, clock - 2 * DAY);
// A check from before RankLens kept the box says nothing about it (no `ai_overview` item whether or not Google showed one): asks once and finds out.
seed("c-old", "old check kw", "desktop", organic, OVERVIEW_KEPT_FROM - 5 * DAY);
// A check that errored is not a reading.
store.addCheck({ id: "c-err", projectId: "on", keyword: "no box kw", locationName: PLACE, device: "desktop", checkedAt: clock - 1 * DAY, error: "boom" }, "schedule");

const kw = (query, extra = {}) => ({ id: `on|${query}`, projectId: "on", query, status: "active", location: "Naples, FL", ...extra });
const vault = {
  async read(names) {
    const tables = {
      project: [{ id: "on", name: "On Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 } }],
      trackedKeyword: [
        kw("ai box kw"), // last computer check had a box
        kw("no box kw"), // last computer check had none
        kw("new kw"), // nothing stored yet
        kw("box gone kw"),
        kw("old check kw"),
        kw("phone kw", { device: "mobile" }), // a phone keyword: never
        kw("phone history kw", { device: "mobile" }), // stored phone history WITH a box: still a phone keyword, never
        kw("both kw", { device: "both" }), // a computer check (asks) and a phone check (does not)
      ],
      serpCheck: [],
    };
    return { mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) };
  },
  async patch() {
    return { ok: true, status: 200, body: { ok: true, mtimeMs: 2 } };
  },
};
const reserved = [];
const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
const calls = [];
const serp = async (items) => {
  calls.push(items);
  return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: organic, itemTypes: ["organic"] }));
};
const sched = createRankScheduler({ vault, store, spend, serp, stateFile: path.join(dir, "schedule.json"), now: () => clock });

// --- who asks, and what the reserve is ------------------------------------------------------------------------------------------------
{
  const pv = await sched.preview({ projectId: "on" });
  const run = await sched.run({ projectId: "on", force: true });
  assert.equal(run.checked, 9, "nine checks: eight keywords, one of them on both devices");
  const desktop = calls.find((c) => c[0].device === "desktop");
  const phone = calls.find((c) => c[0].device === "mobile");
  assert.equal(calls.length, 2, "one call per device: the flag never splits a batch");
  const flagged = desktop.filter((i) => i.aiOverview).map((i) => i.keyword).sort();
  assert.deepEqual(flagged, ["ai box kw", "both kw", "new kw", "old check kw"], "a box last time, nothing stored yet, or a check from before the box was kept");
  const plain = desktop.filter((i) => !i.aiOverview).map((i) => i.keyword).sort();
  assert.deepEqual(plain, ["box gone kw", "no box kw"], "the last computer check showed no box: asked exactly as before");
  assert.ok(phone.every((i) => !i.aiOverview && !("aiOverview" in i)), "a phone check never asks, whatever is stored");
  assert.deepEqual(phone.map((i) => i.keyword).sort(), ["both kw", "phone history kw", "phone kw"]);
  // The reserve is asked before the call, once per call, and carries the extra for the flagged items only.
  const want = [desktop.length * serpCheckCost(20) + flagged.length * AI_OVERVIEW_EXTRA, phone.length * serpCheckCost(20)].map((n) => +n.toFixed(6));
  assert.deepEqual([...reserved].sort(), [...want].sort(), "the spend guard reserves $0.0006 more for each flagged check, nothing for the rest");
  assert.equal(+(pv.costUsd).toFixed(6), +want.reduce((a, b) => a + b, 0).toFixed(6), "'Check now' shows the same total");
  assert.equal(run.costUsd, +want.reduce((a, b) => a + b, 0).toFixed(6), "and so does the run");
  ok("computer checks ask only where a box was shown, none stored yet or an older-than-the-box check; phone never; one call per device; the reserve adds $0.0006 for flagged ones only");
}

// --- what goes to DataForSEO ----------------------------------------------------------------------------------------------------------
{
  const realFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/serp/google/organic/task_post")) {
      const body = JSON.parse(init.body);
      bodies.push(...body);
      return Response.json({ status_code: 20000, tasks: body.map((_, i) => ({ id: `T${i}`, status_code: 20100, cost: 0.0018 })) });
    }
    const m = /\/organic\/task_get\/advanced\/(T\d+)$/.exec(u);
    if (m) return Response.json({ status_code: 20000, tasks: [{ id: m[1], status_code: 20000, result: [{ keyword: "k", items: [{ type: "ai_overview", rank_group: 1, rank_absolute: 1, markdown: "The best shop in Naples is Rival.", references: [{ domain: "rival.example", url: "https://rival.example/" }] }, { type: "organic", rank_group: 1, rank_absolute: 2, domain: "a.com", url: "https://a.com/" }] }] }] });
    return Response.json({}, { status: 404 });
  };
  try {
    const items = [
      { id: "0", keyword: "asks", locationName: PLACE, device: "desktop", depth: 20, aiOverview: true },
      { id: "1", keyword: "plain", locationName: PLACE, device: "desktop", depth: 20 },
      { id: "2", keyword: "phone", locationName: PLACE, device: "mobile", depth: 20 },
    ];
    const out = await serpCheck(items, { login: "l", password: "p" });
    assert.equal(bodies.length, 3);
    const by = Object.fromEntries(bodies.map((b) => [b.keyword, b]));
    assert.equal(by.asks.load_async_ai_overview, true, "the flagged keyword asks DataForSEO to wait for the Overview");
    assert.ok(!("load_async_ai_overview" in by.plain), "an unflagged one is posted exactly as before");
    assert.ok(!("load_async_ai_overview" in by.phone));
    assert.ok(!("tag" in by.asks), "no tag: the spend ledger tells the AI pass's own Overview tasks (which carry one) from rank checks");
    // The answer keeps the box with its text, so the keyword card reads it instead of "shown, not read".
    const read = out.find((r) => r.keyword === "asks" || r.id === "0");
    const aio = read.items.find((i) => i.type === "ai_overview");
    assert.match(aio.description, /best shop in Naples/);
    assert.equal(aio.references[0].domain, "rival.example");
    ok("the task payload carries load_async_ai_overview only for a flagged item; the answer keeps the Overview's text and sources");
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log("ai overview flag: scheduler checks passed");
