// Keyword difficulty (server/keywordDifficulty.mjs, src/lib/difficulty/difficulty.ts) against a FAKE fetch: nothing real is called, nothing is spent.
// Covers the request shape of both sources, the price, the dry run that writes nothing, the 30-day reuse, the daily spend ceiling stop,
// and the API route. Run: node test/keyword_difficulty_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDifficultyStore, pullDifficulty, planDifficulty } from "../server/keywordDifficulty.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { difficultyText, difficultyWord, estimateDifficulty, splitDue, REUSE_DAYS } from "../src/lib/difficulty/difficulty.ts";

// Whatever this machine has saved, the routes must never find a key: nothing here may reach a real API.
for (const k of ["DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "AHREFS_API_KEY"]) delete process.env[k];
const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-kd-"));
const { store } = await openMarketStore(path.join(dir, "market.sqlite"));
const difficulty = createDifficultyStore(store.db);
const env = { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p", AHREFS_API_KEY: "a" };
const DAY = 86_400_000;
let clock = Date.parse("2026-10-21T12:00:00Z");
const now = () => clock;

let booked = { dataforseoUsd: 0, ahrefsUnits: 0 };
let ceiling = Infinity;
const spend = {
  async reserve(c) {
    const total = (c.dataforseoUsd ?? 0) + (c.ahrefsUnits ?? 0);
    if (booked.dataforseoUsd + booked.ahrefsUnits + total > ceiling) return { ok: false, reason: "the daily spend ceiling is reached" };
    for (const k of Object.keys(booked)) booked[k] += c[k] ?? 0;
    return { ok: true };
  },
  async record(c) {
    for (const k of Object.keys(booked)) booked[k] += c[k] ?? 0;
  },
};
const calls = [];
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const fakeFetch = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  const u = new URL(url);
  if (u.hostname === "api.dataforseo.com") {
    const task = JSON.parse(init.body)[0];
    return json({ tasks: [{ status_code: 20000, cost: +(0.012 + task.keywords.length * 0.00012).toFixed(5), result: [{ items_count: task.keywords.length, items: task.keywords.filter((k) => k !== "no number").map((k, i) => ({ se_type: "google", keyword: k, keyword_difficulty: (i * 7) % 100 })) }] }] });
  }
  if (u.hostname === "api.ahrefs.com") {
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: 1000 + calls.filter((c) => c.url.includes("keywords-explorer")).length * 1650 } });
    const ks = u.searchParams.get("keywords").split(",");
    return json({ keywords: ks.map((k, i) => ({ keyword: k, difficulty: 40 + i })) });
  }
  throw new Error(`unexpected ${url}`);
};
const deps = { difficulty, spend, fetchImpl: fakeFetch, env, now };
const kws = ["Ceramic Coating Naples", "ceramic coating   naples", "window tint naples", "ppf near me", "no number"];

{
  assert.equal(difficultyWord(0), "easy");
  assert.equal(difficultyWord(29), "easy");
  assert.equal(difficultyWord(30), "medium");
  assert.equal(difficultyWord(59), "medium");
  assert.equal(difficultyWord(60), "hard");
  assert.equal(difficultyWord(100), "hard");
  assert.equal(difficultyWord(null), null);
  assert.equal(difficultyText(41.4), "41 · medium");
  assert.equal(difficultyText(null), "—");
  ok("0–29 easy, 30–59 medium, 60–100 hard; no number is —");
}
{
  assert.deepEqual(estimateDifficulty("dataforseo", 1000), { source: "dataforseo", keywords: 1000, requests: 1, dataforseoUsd: 0.132, label: "about $0.132 on DataForSEO (1 request)" });
  assert.equal(estimateDifficulty("dataforseo", 1001).requests, 2, "1,000 keywords a request");
  assert.equal(estimateDifficulty("dataforseo", 1001).dataforseoUsd, +(2 * 0.012 + 1001 * 0.00012).toFixed(4));
  assert.equal(estimateDifficulty("ahrefs", 3).ahrefsUnits, 50, "Ahrefs' 50-unit minimum");
  assert.equal(estimateDifficulty("ahrefs", 150).ahrefsUnits, 1650, "11 units a keyword (keyword 1 + difficulty 10)");
  assert.equal(estimateDifficulty("ahrefs", 151).requests, 2);
  assert.throws(() => estimateDifficulty("moz", 1), /source must be/);
  ok("prices: DataForSEO $0.012 a request + $0.00012 a keyword (1,000 a request); Ahrefs max(50, 11 a keyword) a request");
}
{
  // A dry run (no confirm): the plan and the price, no call, nothing written, nothing reserved.
  const r = await pullDifficulty(deps, { client: "p1", keywords: kws, source: "dataforseo" });
  assert.equal(r.dryRun, true);
  assert.equal(r.wrote, false);
  assert.equal(r.asked, 4, "duplicates (case and spaces) count once");
  assert.equal(r.due, 4);
  assert.equal(r.estimate.dataforseoUsd, +(0.012 + 4 * 0.00012).toFixed(4));
  assert.equal(calls.length, 0, "no call");
  assert.deepEqual(booked, { dataforseoUsd: 0, ahrefsUnits: 0 }, "nothing reserved");
  assert.equal(difficulty.rowsOf("p1").length, 0, "nothing written");
  ok("dry run: the plan and the price, no call, nothing reserved, nothing written");
}
{
  const r = await pullDifficulty(deps, { client: "p1", keywords: kws, source: "dataforseo", confirm: true });
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.url, "https://api.dataforseo.com/v3/dataforseo_labs/google/bulk_keyword_difficulty/live");
  assert.equal(c.init.method, "POST");
  assert.match(c.init.headers.authorization, /^Basic /);
  const body = JSON.parse(c.init.body);
  assert.equal(body.length, 1, "one task");
  assert.deepEqual(body[0].keywords, ["ceramic coating naples", "window tint naples", "ppf near me", "no number"], "lowercase, one space, no duplicates");
  assert.equal(body[0].location_code, 2840);
  assert.equal(body[0].language_code, "en");
  assert.equal(r.wrote, true);
  assert.equal(r.read, 4);
  assert.equal(r.withNumber, 3, "a keyword with no number is kept as no number");
  assert.equal(booked.dataforseoUsd, +(0.012 + 4 * 0.00012).toFixed(5), "the price was reserved first");
  assert.equal(r.spent.dataforseoUsd, +(0.012 + 4 * 0.00012).toFixed(5), "what DataForSEO charged is what is reported");
  const rows = difficulty.rowsOf("p1");
  assert.equal(rows.length, 4);
  const naples = rows.find((x) => x.keyword === "ceramic coating naples");
  assert.equal(naples.source, "dataforseo");
  assert.equal(naples.readAt, clock, "the date it was read");
  assert.equal(rows.find((x) => x.keyword === "no number").difficulty, null);
  ok("request: POST bulk_keyword_difficulty/live, keywords lowercased and deduplicated, US + English; the price reserved first; numbers stored with their source and date");
}
{
  // Within 30 days nothing is bought again; a keyword never read is.
  calls.length = 0;
  clock += (REUSE_DAYS - 1) * DAY;
  const again = await pullDifficulty(deps, { client: "p1", keywords: kws, source: "dataforseo", confirm: true });
  assert.equal(again.wrote, false);
  assert.equal(again.due, 0);
  assert.equal(again.reused, 4);
  assert.equal(calls.length, 0, "29 days later: reused, no call");
  const more = await pullDifficulty(deps, { client: "p1", keywords: [...kws, "boat detailing"], source: "dataforseo", confirm: true });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].init.body)[0].keywords, ["boat detailing"], "only the new keyword");
  assert.equal(more.reused, 4);
  // After 30 days it is read again; force reads it any day; another source reads it too.
  calls.length = 0;
  clock += 2 * DAY;
  const old = await pullDifficulty(deps, { client: "p1", keywords: ["ppf near me"], source: "dataforseo", confirm: true });
  assert.equal(old.due, 1, "31 days: stale");
  assert.equal(calls.length, 1);
  calls.length = 0;
  const forced = await pullDifficulty(deps, { client: "p1", keywords: ["ppf near me"], source: "dataforseo", force: true, confirm: true });
  assert.equal(forced.read, 1, "force: read even though fresh");
  const other = await pullDifficulty(deps, { client: "p1", keywords: ["ppf near me"], source: "ahrefs", confirm: true });
  assert.equal(other.read, 1, "another source is a new read");
  const ah = calls.find((c) => c.url.includes("keywords-explorer"));
  const u = new URL(ah.url);
  assert.equal(u.pathname, "/v3/keywords-explorer/overview");
  assert.equal(u.searchParams.get("select"), "keyword,difficulty");
  assert.equal(u.searchParams.get("country"), "us");
  assert.equal(u.searchParams.get("keywords"), "ppf near me");
  assert.equal(ah.init.headers.authorization, "Bearer a");
  assert.equal(difficulty.rowsOf("p1").find((x) => x.keyword === "ppf near me").source, "ahrefs");
  assert.equal(difficulty.rowsOf("other-client").length, 0, "stored per client");
  ok("30-day reuse: nothing bought again before 30 days; stale, forced or another source is read; Ahrefs request: GET keywords-explorer/overview select=keyword,difficulty");
}
{
  // The daily spend ceiling: the read stops, keeps what it has and says so.
  calls.length = 0;
  booked = { dataforseoUsd: 0, ahrefsUnits: 0 };
  ceiling = 0.1;
  const many = Array.from({ length: 2500 }, (_, i) => `keyword ${i}`);
  const r = await pullDifficulty(deps, { client: "p2", keywords: many, source: "dataforseo", confirm: true });
  assert.equal(r.estimate.requests, 3);
  assert.equal(calls.length, 0, "the first request ($0.132) is over the ceiling ($0.10): nothing called");
  assert.equal(r.ok, false);
  assert.match(r.stopped, /ceiling/);
  assert.equal(r.read, 0);
  assert.equal(difficulty.rowsOf("p2").length, 0);
  ceiling = 0.2;
  const part = await pullDifficulty(deps, { client: "p2", keywords: many, source: "dataforseo", confirm: true });
  assert.equal(calls.length, 1, "one request fits, the next is stopped");
  assert.equal(part.read, 1000);
  assert.match(part.stopped, /ceiling/);
  assert.equal(part.left, 1500);
  assert.equal(part.ok, true, "what was read is kept");
  assert.equal(difficulty.rowsOf("p2").length, 1000);
  ceiling = Infinity;
  ok("the daily spend ceiling stops the read before a request that would pass it, and keeps what was read");
}
{
  assert.throws(() => planDifficulty({ difficulty, env, now }, { client: "p1", keywords: Array.from({ length: 5001 }, (_, i) => `k${i}`) }), /at most 5000/);
  await assert.rejects(pullDifficulty({ ...deps, env: {} }, { client: "p3", keywords: ["a b"], source: "ahrefs", confirm: true }), /No Ahrefs API key/);
  await assert.rejects(pullDifficulty({ ...deps, env: {} }, { client: "p3", keywords: ["a b"], source: "dataforseo", confirm: true }), /No DataForSEO login/);
  const stale = splitDue(["a", "A ", "b"], [{ keyword: "a", difficulty: 5, source: "dataforseo", readAt: clock }], { source: "dataforseo", now: clock });
  assert.deepEqual(stale, { due: ["b"], reused: ["a"] });
  assert.equal(difficulty.rowsOf("p3").length, 0);
  ok("at most 5,000 keywords at a time; no key saved: a plain refusal and nothing written");
}
{
  // The routes: GET the stored numbers, POST without confirm = the plan only.
  calls.length = 0;
  const sent = [];
  const sendJson = (res, status, body) => sent.push({ status, body });
  const handle = createMarketApi({ store, sendJson, spend, now, readProject: async () => ({ id: "p1", name: "Precision" }) });
  const mkReq = (method, bodyObj) => Object.assign((async function* () { if (bodyObj) yield Buffer.from(JSON.stringify(bodyObj)); })(), { method });
  const gets = await handle(mkReq("GET"), {}, new URL("http://x/api/market/difficulty?client=p1"));
  assert.equal(gets, true);
  assert.equal(sent[0].status, 200);
  assert.ok(sent[0].body.rows.length >= 4);
  assert.equal(sent[0].body.reuseDays, 30);
  assert.deepEqual(Object.keys(sent[0].body.rows[0]).sort(), ["difficulty", "keyword", "readAt", "source", "word"]);
  const before = difficulty.rowsOf("p1").length;
  await handle(mkReq("POST", { keywords: ["brand new keyword"] }), {}, new URL("http://x/api/market/difficulty/pull?client=p1&source=dataforseo"));
  assert.equal(sent[1].body.dryRun, true);
  assert.equal(sent[1].body.wrote, false);
  assert.equal(calls.length, 0);
  assert.equal(difficulty.rowsOf("p1").length, before, "the route's dry run writes nothing");
  await handle(mkReq("POST", { keywords: ["brand new keyword"] }), {}, new URL("http://x/api/market/difficulty/pull?client=p1&source=dataforseo&confirm=1"));
  assert.equal(sent[2].status, 400, "no key saved on this server: a plain refusal, no call");
  assert.match(sent[2].body.message, /No DataForSEO login/);
  assert.equal(difficulty.rowsOf("p1").length, before);
  assert.equal(calls.length, 0);
  ok("routes: GET lists the stored numbers; POST without confirm=1 is a plan only; with confirm and no key saved it refuses");
}
// 2026-10-21: DataForSEO and Ahrefs are kept side by side (an Ahrefs read once replaced the DataForSEO number of the same keyword).
{
  const db = (await openMarketStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kd-both-")), "m.sqlite"))).store.db;
  // A store from before: one number per keyword in kw_difficulty. Opening the new store copies it into the history table.
  db.exec("CREATE TABLE IF NOT EXISTS kw_difficulty (client TEXT NOT NULL, keyword TEXT NOT NULL, source TEXT NOT NULL, difficulty INTEGER, location TEXT NOT NULL DEFAULT '', read_at INTEGER NOT NULL, PRIMARY KEY (client, keyword))");
  db.prepare("INSERT INTO kw_difficulty VALUES (?, ?, ?, ?, ?, ?)").run("pb", "ppf near me", "dataforseo", 41, "", 1000);
  const d = createDifficultyStore(db);
  assert.deepEqual(d.rowsOf("pb").map((r) => [r.keyword, r.source, r.difficulty]), [["ppf near me", "dataforseo", 41]], "the old table's rows are carried over");
  d.put("pb", [{ keyword: "ppf near me", difficulty: 55 }, { keyword: "tint near me", difficulty: 12 }], { source: "ahrefs", at: 2000 });
  const rows = d.rowsOf("pb").sort((a, b) => a.keyword.localeCompare(b.keyword) || a.source.localeCompare(b.source));
  assert.deepEqual(rows.map((r) => [r.keyword, r.source, r.difficulty]), [["ppf near me", "ahrefs", 55], ["ppf near me", "dataforseo", 41], ["tint near me", "ahrefs", 12]], "an Ahrefs read sits beside the DataForSEO number, never over it");
  d.put("pb", [{ keyword: "ppf near me", difficulty: 44 }], { source: "dataforseo", at: 3000 });
  const dfs = d.rowsOf("pb").filter((r) => r.source === "dataforseo");
  assert.deepEqual(dfs.map((r) => [r.keyword, r.difficulty, r.readAt]), [["ppf near me", 44, 3000]], "the same source read again shows its newest number");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kw_difficulty_read WHERE client = 'pb'").get().n, 4, "every read is kept as history");
  // Reuse is per source: a fresh Ahrefs number never stands in for DataForSEO, and the other way round.
  const stored = d.rowsOf("pb");
  assert.deepEqual(splitDue(["ppf near me", "tint near me"], stored, { source: "dataforseo", now: 3000 }), { due: ["tint near me"], reused: ["ppf near me"] });
  assert.deepEqual(splitDue(["ppf near me", "tint near me"], stored, { source: "ahrefs", now: 3000 }), { due: [], reused: ["ppf near me", "tint near me"] });
  ok("DataForSEO and Ahrefs kept side by side: the old table carried over, history kept, the newest per source shown, reuse per source");
}
console.log("keyword_difficulty_check: all passed");
