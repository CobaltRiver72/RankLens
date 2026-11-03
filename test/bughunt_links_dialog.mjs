// Bug hunt, Get links dialog (src/lib/market/backlinks.ts): the server's `pulledToday` reaches the dialog, and a refusal is worded by what it
// was (already pulled today / still running / the daily ceiling / a real key problem), not always "check the API key" or "the pull failed".
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_links_dialog.mjs
import assert from "node:assert/strict";
import { pullEstimate, pullNow, pullRefusal } from "../src/lib/market/backlinks.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
let next;
globalThis.fetch = async () => next;

{
  const lock = { lastPulledAt: "2026-11-02T08:00:00.000Z", rows: 2500, nextPullAt: "2026-11-03T08:00:00.000Z", message: "rival.example was pulled from dataforseo 4 h ago (2500 links). Once a day: the next pull opens 20 h from now." };
  next = reply(200, { ok: true, dryRun: true, estimate: { rows: 1000, label: "up to $0.060" }, pulledToday: lock });
  const e = await pullEstimate("p", "rival.example", "dataforseo", false, 1000);
  assert.equal(e.label, "up to $0.060");
  assert.deepEqual(e.pulledToday, lock, "the price lookup carries the once-a-day lock, so the dialog can switch the button off");
  next = reply(200, { ok: true, dryRun: true, estimate: { rows: 1000, label: "x" }, pullRunning: true });
  assert.equal((await pullEstimate("p", "rival.example", "dataforseo", false, 1000)).pullRunning, true);
  next = reply(200, { ok: true, dryRun: true, estimate: { rows: 1000, label: "x" } });
  assert.equal((await pullEstimate("p", "rival.example", "dataforseo", false, 1000)).pulledToday, undefined);
  ok("pullEstimate keeps pulledToday and pullRunning");
}
{
  // A press the server refuses (429): an answer with the server's own words, not a thrown "The pull failed".
  next = reply(429, { ok: false, code: "pulled-today", message: "rival.example was pulled from dataforseo 4 h ago. Once a day: the next pull opens 20 h from now.", nextPullAt: "2026-11-03T08:00:00.000Z" });
  const r = await pullNow("p", "rival.example", "dataforseo", false, 1000);
  assert.equal(r.ok, false);
  assert.match(pullRefusal(r).text, /Once a day: the next pull opens 20 h from now/);
  assert.doesNotMatch(pullRefusal(r).text, /API key/);
  next = reply(429, { ok: false, code: "pull-running", message: "A pull of rival.example from dataforseo is still running on the server." });
  assert.match(pullRefusal(await pullNow("p", "rival.example", "dataforseo", false, 1000)).text, /still running/);
  // Other failures still throw (no key, no spend guard...).
  next = reply(503, { ok: false, code: "no-spend-guard", message: "no guard" });
  await assert.rejects(pullNow("p", "rival.example", "dataforseo", false, 1000), /no guard/);
  ok("429 pulled-today / pull-running are answers worded by what they are; other errors still throw");
}
{
  const ceiling = pullRefusal({ ok: false, stopped: "daily DataForSEO ceiling reached ($5.00/$5 used; this request needs $0.06)" });
  assert.match(ceiling.text, /spending limit/);
  assert.doesNotMatch(ceiling.text, /API key/, "a ceiling stop is not a key problem");
  assert.match(ceiling.detail, /ceiling reached/);
  assert.match(pullRefusal({ ok: false, stopped: "DataForSEO: Invalid Login (40101)" }).text, /Check the API key/);
  assert.equal(pullRefusal({ ok: true }), null);
  ok("a ceiling stop says so; a real provider error still says to check the key");
}
console.log("bughunt links dialog checks passed");
