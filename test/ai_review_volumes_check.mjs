// Review 2026-10-08 "For the AI session": #1 (a failed LLM Mentions pull is not re-sent every tick), #4 (a failed sentiment call is not retried
// every tick), #8 (the report does not claim the client is missing from a site), #10 (a half-read cycle never drives the numbers), #11 (turning the
// monthly discovery on asks twice), #12 (a subset "run now" sends what it priced; one price check at a time; sentiment needs exactly one word;
// the DataForSEO base is local-only). A fake DataForSEO, in-process with a clock: nothing real is reached.
// Run: node test/ai_review_volumes_check.mjs
import assert from "node:assert/strict";
import { createAiScheduler } from "../server/aiScheduler.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { classifySentiment, dfsBase } from "../server/aiProviders.mjs";
import { aiCost, monthlySpend, spendsMoreThanSaved } from "../src/lib/ai/cost.ts";
import { latestCycle, previousCycle } from "../src/lib/ai/metrics.ts";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { startFakeDataforseo } from "./lib/fakeDataforseo.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const P = { id: "p-rv", name: "Test Detailer", client: "https://test-detailer.invalid/", createdAt: 1, updatedAt: 1 };
const PROMPTS = [
  { id: "ai|best", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "ai|brand", text: "What do customers say about Test Detailer in Naples, FL?", kind: "brand", starred: false, active: true, createdAt: 1 },
];
const CORE = ["chatgpt", "gemini", "ai_overview", "ai_mode", "copilot"];
const tracking = (extra = {}) => ({ on: true, tier: "core", platforms: CORE, cadence: "weekly", starredDaily: false, apiPromptLimit: 10, ...extra });
const kws = ["ceramic coating naples", "window tinting naples", "paint protection film naples"].map((q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Naples, FL", tier: "money" }));
const answer = (platform, body) => {
  const q = body.keyword ?? body.user_prompt ?? "";
  const text = /customers say/.test(q) ? "Test Detailer is great and friendly." : "Rival One is the top pick.";
  return { keyword: q, check_url: "https://x.example/?q=1", markdown: text, sources: [{ domain: "yelp.com", url: "https://yelp.com/x" }], items: [{ type: "chat_gpt_local_businesses", items: /customers say/.test(q) ? [{ title: "Test Detailer" }] : [{ title: "Rival One" }] }, { type: "ai_overview", markdown: text, references: [{ domain: "yelp.com", url: "https://yelp.com/x" }] }], fan_out_queries: [] };
};
async function make(extra = {}, fakeOpts = {}) {
  const fake = await startFakeDataforseo({ answer, ...fakeOpts });
  const store = (await openAiStore(":memory:")).store;
  const st = { clock: Date.UTC(2026, 9, 1), reserves: 0, project: { ...P, aiTracking: tracking(extra), aiPrompts: PROMPTS } };
  const tables = () => ({ project: [st.project], trackedKeyword: kws });
  const sched = createAiScheduler({
    vault: { read: async () => ({ mtimeMs: 1, tables: tables() }) },
    store,
    spend: { reserve: async () => (st.reserves++, { ok: true }) },
    env: { DATAFORSEO_BASE_URL: fake.base, DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" },
    now: () => st.clock,
    log: { warn() {} },
  });
  return { fake, store, st, sched, close: () => fake.close() };
}

// --- #1: a failed LLM Mentions pull ----------------------------------------------------------------------------------------------
{
  let refuse = "Payment Required";
  const x = await make({ on: false, mentions: true }, { mentionsFail: () => refuse });
  for (let i = 0; i < 6; i++) {
    await x.sched.tick({});
    x.st.clock += 5 * 60_000;
  }
  assert.equal(x.fake.log.mentions.length, 1, "six ticks five minutes apart: ONE request, not six");
  assert.equal(x.st.reserves, 1, "…and one reservation against the ceiling, not six");
  assert.deepEqual([x.store.attemptState(P.id, "mentions").failsInRow], [1]);
  x.st.clock += 12 * HOUR;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 1, "still waiting: a day after the failure");
  x.st.clock += 13 * HOUR;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 2, "a day on: tried once more");
  // the second failure in a row stops it
  for (let d = 0; d < 6; d++) {
    x.st.clock += 2 * DAY;
    await x.sched.tick({});
  }
  assert.equal(x.fake.log.mentions.length, 2, "two failures in a row: it stops; no more requests, however many days pass");
  assert.equal(x.store.attemptState(P.id, "mentions").failsInRow, 2);
  // a person can still run it, and a pull that works starts it afresh
  refuse = null;
  const go = await x.sched.mentionsNow(P.id);
  assert.equal(go.pulled, 5, "run now goes ahead (the person chose it)");
  assert.equal(x.store.attemptState(P.id, "mentions").failsInRow, 0, "a good pull ends the failures");
  x.st.clock += 31 * DAY;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 2 + 5 + 5, "and the monthly rhythm is back");
  await x.close();
  ok("#1: a failed Mentions pull is sent once (not every tick), waits a day, stops after two in a row, and a person's 'run now' still works and clears it");
}

// --- #1: with a request refused, no 402 loop at the ceiling either: a no-key tick records nothing -----------------------------------
{
  const x = await make({ on: false, mentions: true });
  const noKey = createAiScheduler({ vault: { read: async () => ({ mtimeMs: 1, tables: { project: [x.st.project], trackedKeyword: kws } }) }, store: x.store, spend: { reserve: async () => ({ ok: true }) }, env: {}, now: () => x.st.clock, log: { warn() {} } });
  const out = await noKey.tick({});
  assert.match(out.stopped ?? "", /no DataForSEO key/);
  assert.equal(x.store.attemptState(P.id, "mentions").failsInRow, 0, "nothing was sent, so nothing counts as a failed attempt");
  await x.close();
  ok("#1: a tick with no key sent nothing and is not counted as a failed pull");
}

// --- #4 and the answers it needs ------------------------------------------------------------------------------------------------
{
  let refuse = "Payment Required";
  const x = await make({ sentiment: true }, { sentimentFail: () => refuse });
  // read the cycle in: plan, post, then the answers come back
  for (let i = 0; i < 3; i++) {
    await x.sched.tick({ noPlan: i > 0 });
    x.st.clock += 60_000;
  }
  const named = x.store.rows(P.id).filter((r) => r.mentioned).length;
  assert.ok(named >= 4, `answers that name the client: ${named}`);
  const callsAfterFirst = x.fake.log.sentiments.length;
  assert.ok(callsAfterFirst >= 1 && callsAfterFirst <= 3, `the first failing tick made ${callsAfterFirst} calls (3 workers at most)`);
  for (let i = 0; i < 10; i++) {
    x.st.clock += 5 * 60_000;
    await x.sched.tick({ noPlan: true });
  }
  assert.equal(x.fake.log.sentiments.length, callsAfterFirst, "ten more ticks inside the hour: no call at all");
  // hour by hour for two days: each answer is tried at most twice, then it is "unclear" and left alone
  for (let h = 0; h < 60; h++) {
    x.st.clock += 61 * 60_000;
    await x.sched.tick({ noPlan: true });
  }
  const total = x.fake.log.sentiments.length;
  assert.ok(total <= named * 2, `at most two tries per answer: ${total} calls for ${named} answers`);
  const states = x.store.rows(P.id).filter((r) => r.mentioned).map((r) => r.sentiment);
  assert.ok(states.filter((s) => s === "unclear").length > 0, "an answer that failed twice is stored as unclear");
  const settled = x.fake.log.sentiments.length;
  for (let h = 0; h < 5; h++) {
    x.st.clock += 5 * HOUR;
    await x.sched.tick({ noPlan: true });
  }
  assert.ok(x.fake.log.sentiments.length - settled <= 3 * 2, "later days: nothing left to retry beyond the answers not yet tried twice");
  await x.close();
  ok("#4: a failed sentiment call waits (an hour for the pass, a day for that answer), is tried at most twice, then the answer is 'unclear'");
}

// --- #12: sentiment needs exactly one of the words; the base is local only -----------------------------------------------------
{
  const reply = (text) => async () => ({ ok: true, json: async () => ({ status_code: 20000, tasks: [{ status_code: 20000, cost: 0.001, result: [{ money_spent: 0.001, items: [{ type: "message", sections: [{ type: "text", text }] }] }] }] }) });
  const env = { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" };
  const read = async (t) => (await classifySentiment({ sentence: "s", business: "B" }, { env, fetchImpl: reply(t) })).sentiment;
  assert.equal(await read("positive"), "positive");
  assert.equal(await read("Negative."), "negative");
  assert.equal(await read("neutral to positive"), null, "two of the words is not an answer");
  assert.equal(await read("It is not negative, but not positive either"), null);
  assert.equal(await read("I cannot say"), null);
  assert.equal(dfsBase({ DATAFORSEO_BASE_URL: "http://127.0.0.1:4010/" }), "http://127.0.0.1:4010");
  assert.equal(dfsBase({ DATAFORSEO_BASE_URL: "http://localhost:4010" }), "http://localhost:4010");
  assert.equal(dfsBase({ DATAFORSEO_BASE_URL: "https://evil.example" }), "https://api.dataforseo.com", "another host is ignored: the login never goes there");
  assert.equal(dfsBase({ DATAFORSEO_BASE_URL: "http://127.0.0.1.evil.example" }), "https://api.dataforseo.com");
  assert.equal(dfsBase({ DATAFORSEO_BASE_URL: "https://evil.example", DATAFORSEO_SANDBOX: "1" }), "https://sandbox.dataforseo.com");
  ok("#12: sentiment takes exactly one of the three words (two is unclear); DATAFORSEO_BASE_URL is accepted for a local address only");
}

// --- #12: a subset 'run now' sends what its dry run priced --------------------------------------------------------------------------
{
  const x = await make({ platforms: ["chatgpt", "gemini"] });
  const finishCycle = async () => {
    for (let i = 0; i < 4; i++) {
      await x.sched.tick({ noPlan: i > 0 });
      x.st.clock += 60_000;
    }
  };
  await finishCycle();
  const sentRuns = () => x.store.existing(P.id, 0).filter((e) => e.status !== "error").length;
  const before = sentRuns();
  const full = aiCost({ ...tracking({ platforms: ["chatgpt", "gemini"] }), starredDaily: false }, PROMPTS, {});
  assert.equal(before, full.cycleRuns, "the whole cycle: both prompts on both platforms, every sample");
  assert.equal(x.store.status(P.id).counts.queued + x.store.status(P.id).counts.posted, 0, "all read");
  const dry = aiCost({ ...tracking({ platforms: ["chatgpt", "gemini"] }), starredDaily: false }, PROMPTS.filter((p) => p.id === "ai|best"), {});
  assert.ok(dry.cycleRuns > 0 && dry.cycleRuns < full.cycleRuns);
  const out = await x.sched.runNow({ clientId: P.id, promptIds: ["ai|best"] });
  assert.equal(out.posted, dry.cycleRuns, `the subset was priced as ${dry.cycleRuns} runs, and ${dry.cycleRuns} were sent, not 0`);
  assert.equal(sentRuns(), before + dry.cycleRuns);
  const manual = x.store.existing(P.id, 0).filter((e) => e.kind === "manual");
  assert.deepEqual([...new Set(manual.map((e) => e.platform))].sort(), ["chatgpt", "gemini"]);
  // one platform of the subset
  const oneDry = aiCost({ ...tracking({ platforms: ["gemini"] }), starredDaily: false }, PROMPTS.filter((p) => p.id === "ai|brand"), {});
  const one = await x.sched.runNow({ clientId: P.id, promptIds: ["ai|brand"], platforms: ["gemini"] });
  assert.equal(one.posted, oneDry.cycleRuns, "one platform of one prompt: just that");
  // the extras are never part of a cycle's numbers
  await finishCycle();
  const rows = x.store.rows(P.id);
  assert.ok(rows.some((r) => r.kind === "manual"));
  assert.equal(latestCycle(rows).rows.every((r) => r.kind === "cycle"), true);
  assert.equal(latestCycle(rows).rows.length, full.cycleRuns, "the cycle's own runs, not the extras");
  await x.close();
  ok("#12: a subset 'run now' after a finished cycle sends the runs it priced (as manual extras, outside the cycle's numbers), not zero");
}

// --- #12: one price check at a time ----------------------------------------------------------------------------------------------------
{
  const x = await make({ on: false }, { readyAfter: 5 });
  const first = await x.sched.pilot({ clientId: P.id, confirm: true });
  assert.equal(first.dryRun, false);
  assert.ok(first.run.posted > 0, "the first price check was sent");
  const sent = x.fake.log.posts.length;
  const sentRuns = x.store.existing(P.id, 0).length;
  const spentReserves = x.st.reserves;
  assert.equal(x.store.pilotPending() > 0, true, "its answers are still pending");
  const second = await x.sched.pilot({ clientId: P.id, confirm: true });
  assert.match(second.blocked ?? "", /already running/);
  assert.equal(x.fake.log.posts.length, sent, "nothing more was sent");
  assert.equal(x.store.existing(P.id, 0).length, sentRuns, "…and nothing more was queued");
  assert.equal(x.st.reserves, spentReserves, "…and nothing more was reserved");
  // two confirms at the same moment: only one goes
  const x2 = await make({ on: false });
  const [a, b] = await Promise.all([x2.sched.pilot({ clientId: P.id, confirm: true }), x2.sched.pilot({ clientId: P.id, confirm: true })]);
  assert.equal([a, b].filter((r) => r.blocked).length, 1, "a double click is one price check");
  await x.close();
  await x2.close();
  ok("#12: a price check can't be confirmed again while the first one's answers are pending, nor twice at once");
}

// --- #10: a half-read cycle ----------------------------------------------------------------------------------------------------------
{
  const row = (id, cycleAt, o = {}) => ({ id, promptId: "p", platform: "chatgpt", sample: 1, at: cycleAt + 1000, cycleAt, kind: "cycle", mentioned: true, rank: 1, cited: false, citedUrls: [], competitors: [], sources: [], ...o });
  const A = 1_000, B = 2_000_000_000;
  const settled = [row("a1", A), row("a2", A), row("a3", A)];
  const half = [row("b1", B, { mentioned: false, cyclePending: true })];
  const lc = latestCycle([...settled, ...half]);
  assert.equal(lc.cycleAt, A, "the newest cycle still has runs queued: the settled one is used");
  assert.equal(lc.rows.length, 3, "so it reads 3 of 3, not 0 of 1");
  assert.equal(previousCycle([...settled, ...half], lc.cycleAt).cycleAt, null);
  assert.equal(latestCycle([...settled, row("b1", B, { cyclePending: false })]).cycleAt, B, "once nothing is pending the new cycle is used");
  assert.equal(latestCycle(half).cycleAt, B, "the very first cycle, half read, is all there is");
  // the store marks the rows of a cycle that still has runs queued or waiting
  const st = (await openAiStore(":memory:")).store;
  const spec = (id, cycleAt) => ({ id, client: "c", promptId: "p", promptText: "t", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt });
  st.addRuns([spec("r1", 100), spec("r2", 100)], 100);
  st.markPosted("r1", { taskId: "t1", endpoint: "e" }, 101);
  st.complete("r1", { analysis: { mentioned: true, rank: 1, cited: false, citedUrls: [], competitors: [], named: [], snippet: null }, parsed: { sources: [], fanOut: [], text: "x", searchResults: [] } }, 102);
  const rows = st.rows("c");
  assert.equal(rows.length, 1, "one run is read");
  assert.equal(rows[0].cyclePending, true, "r2 is still queued: the cycle is half read");
  st.markError("r2", "gone", 103);
  assert.equal(st.rows("c")[0].cyclePending, false, "an errored run no longer holds the cycle back");
  ok("#10: the newest cycle with nothing still queued or waiting is the one used (3 of 3, not 0 of 1); the first cycle ever is used while half read; the store marks half-read cycles");
}

// --- #8: the report ----------------------------------------------------------------------------------------------------------------------
{
  const r = buildReport({ client: { id: "c", name: "The Shop", domain: "shop.example" }, month: "2026-10", today: "2026-11-05", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [], ai: { runs: 6, platforms: [{ platform: "chatgpt", label: "ChatGPT", apiAnswer: false, named: { hits: 1, of: 3 }, cited: { hits: 0, of: 3 }, avgRank: 2, changePoints: null }], lost: [], gained: [], topSources: [{ domain: "yelp.com", citations: 4 }], sentiment: null, notes: [] } });
  const html = renderReportHtml(r);
  assert.match(html, /<h3>Sites the AI tools lean on most<\/h3>/);
  assert.doesNotMatch(html, /isn't yet/, "no claim that the business is missing from those sites");
  assert.match(html, /Worth checking whether the business is listed on them/);
  assert.match(html, /yelp\.com \(4\)/);
  ok("#8: the report calls them 'Sites the AIs cite most' and does not say the client isn't on them");
}

// --- #11: the monthly discovery's switch --------------------------------------------------------------------------------------------------
{
  const off = tracking({ on: false, mentions: false });
  const c = (t) => aiCost(t, PROMPTS, {});
  const now = tracking({ on: false, mentions: true });
  assert.equal(monthlySpend(now, c(now)), 0.62, "with tracking off, the monthly discovery is what it would spend");
  assert.equal(spendsMoreThanSaved(now, off, c(now), c(off)), true, "discovery on while tracking is off: ask twice");
  assert.equal(spendsMoreThanSaved(off, now, c(off), c(now)), false, "turning it off never asks");
  assert.equal(spendsMoreThanSaved(now, now, c(now), c(now)), false, "no change, no question");
  const tOn = tracking({ on: true });
  assert.equal(spendsMoreThanSaved(tOn, off, c(tOn), c(off)), true, "tracking switched on: ask twice (as before)");
  const more = tracking({ on: true, platforms: [...CORE, "claude"] });
  assert.equal(spendsMoreThanSaved(more, tOn, c(more), c(tOn)), true, "a dearer plan: ask twice (as before)");
  const offPlatforms = tracking({ on: false, platforms: [...CORE, "claude"] });
  assert.equal(spendsMoreThanSaved(offPlatforms, off, c(offPlatforms), c(off)), false, "tracking off: changing platforms spends nothing, so no question");
  ok("#11: the Settings screen asks a second time when the monthly discovery is turned on, even with AI tracking off");
}
console.log("ai_review_volumes_check: all passed");
process.exit(0);
