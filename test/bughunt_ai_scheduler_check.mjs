// Bug hunt, AI scheduler (2026-11-02): #1 a failed post as a whole keeps the runs queued and backs off over hours (a 10-minute outage no longer kills
// the week); #2 keyword runs never make the prompts' plan queue an extra cycle; #3 a Mentions pull that stopped part way is not "done for 30 days";
// #4 sentiment picks only switched-on clients before its limit; #5 one unreadable answer does not halt the pass, and the read is fair across
// platforms; #6 the notes of a failed pass; #7 "no answer" runs are counted; #12 the MCP quote includes keyword runs and queued runs.
// A fake DataForSEO, in-process with a clock: nothing real is reached, nothing is spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_ai_scheduler_check.mjs
import assert from "node:assert/strict";
import { createAiScheduler } from "../server/aiScheduler.mjs";
import { createAiApi } from "../server/aiApi.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { isKeywordId } from "../src/lib/ai/keywords.ts";
import { runTrouble } from "../src/lib/ai/client.ts";
import { startFakeDataforseo } from "./lib/fakeDataforseo.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const P = { id: "p-bh", name: "Test Detailer", client: "https://test-detailer.invalid/", createdAt: 1, updatedAt: 1 };
const PROMPTS = [
  { id: "ai|best", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "ai|tint", text: "Who does the best window tint in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
];
const CORE = ["chatgpt", "gemini", "ai_overview"];
const tracking = (extra = {}) => ({ on: true, tier: "core", platforms: CORE, cadence: "weekly", starredDaily: false, apiPromptLimit: 10, ...extra });
const kws = ["ceramic coating naples", "window tinting naples", "paint protection film naples"].map((q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Naples, FL", tier: "money" }));

async function make(extra = {}, fakeOpts = {}, o = {}) {
  const fake = await startFakeDataforseo(fakeOpts);
  const store = (await openAiStore(":memory:")).store;
  const st = { clock: Date.UTC(2026, 9, 1), reserves: 0, project: { ...P, aiTracking: tracking(extra), aiPrompts: PROMPTS }, extraProjects: [] };
  const tables = () => ({ project: [st.project, ...st.extraProjects], trackedKeyword: kws });
  const sched = createAiScheduler({
    vault: { read: async () => ({ mtimeMs: 1, tables: tables() }) },
    store,
    spend: { reserve: async () => (st.reserves++, { ok: true }), record: async () => {} },
    env: { DATAFORSEO_BASE_URL: fake.base, DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p", ...(o.env ?? {}) },
    now: () => st.clock,
    log: { warn() {} },
  });
  return { fake, store, st, sched, tables, close: () => fake.close() };
}

// --- #1: a whole batch failing is not a verdict on the week -----------------------------------------------------------------------
{
  let down = true;
  let attempts = 0;
  const x = await make({}, { extra: (req, url) => (down && url.pathname.endsWith("/task_post") ? (attempts++, { code: 503, body: { status_message: "Service Unavailable" } }) : null) });
  const t0 = x.st.clock;
  const a = await x.sched.tick({});
  const queuedBefore = x.store.status(P.id).counts.queued;
  assert.ok(queuedBefore >= 6, `the cycle was queued (${queuedBefore})`);
  assert.equal(x.store.status(P.id).counts.error, 0, "a failed request marks NOTHING as an error: the runs stay queued");
  assert.equal(a.posted, 0);
  assert.match(a.error, /Service Unavailable|503/);
  assert.equal(a.costUsd, 0, "nothing was sent, so nothing is shown as spent");
  assert.equal(attempts, 3, "one request per platform");
  const reservesAfterFail = x.st.reserves;
  const f = x.sched.failing(P.id);
  assert.equal(f.length, 3, "each failing platform is listed");
  assert.ok(f.every((r) => r.runs > 0 && /503|Unavailable/.test(r.error) && r.tries === 1 && r.retryAt === t0 + 5 * MIN), "what failed, how many wait, the error, when it is tried again (5 min)");
  assert.deepEqual(x.store.status(P.id).counts.queued, queuedBefore);
  assert.equal(x.sched.status().failing.length, 3, "the scheduler status carries it too");
  // ticks inside the wait do not hammer
  for (let i = 0; i < 3; i++) {
    x.st.clock += MIN;
    await x.sched.tick({});
  }
  assert.equal(attempts, 3, "four minutes in: not tried again");
  // the wait grows: 5 min, then 15 min
  x.st.clock = t0 + 6 * MIN;
  await x.sched.tick({});
  assert.equal(attempts, 6, "after the 5 minutes: tried again, failed again");
  const f2 = x.sched.failing(P.id);
  assert.ok(f2.every((r) => r.tries === 2 && r.retryAt === t0 + 6 * MIN + 15 * MIN), "the second wait is 15 minutes");
  assert.equal(x.store.status(P.id).counts.error, 0, "a 10-minute outage has marked nothing as an error");
  // the outage ends: the next try posts everything, without reserving the spend a second time
  down = false;
  x.st.clock = t0 + 25 * MIN;
  const reservesBeforeRetry = x.st.reserves;
  const b = await x.sched.tick({});
  assert.equal(b.posted, queuedBefore, "every run of the cycle is sent once the platform answers");
  assert.equal(x.store.status(P.id).counts.error, 0);
  assert.equal(x.st.reserves, reservesBeforeRetry, "already reserved: the ceiling is not charged again for the same runs");
  assert.equal(reservesAfterFail, reservesBeforeRetry, "…and the retries before it did not reserve again either");
  assert.equal(b.costUsd > 0, true);
  assert.deepEqual(x.sched.failing(P.id), [], "nothing is failing any more");
  assert.equal(x.sched.failing().length, 0);
  await x.close();
  ok("#1: a failed request leaves the runs queued, backs off 5 min / 15 min…, is listed as failing, and the cycle is sent once the platform answers (no double reservation)");
}
{
  // the backoff ladder, and the run's own age limit still ends it
  let attempts = 0;
  const x = await make({}, { extra: (req, url) => (url.pathname.endsWith("/task_post") ? (attempts++, { code: 500, body: { status_message: "boom" } }) : null) });
  const t0 = x.st.clock;
  const waits = [];
  for (let i = 0; i < 8; i++) {
    await x.sched.tick({});
    const f = x.sched.failing(P.id).find((r) => r.platform === "chatgpt");
    waits.push((f.retryAt - x.st.clock) / MIN);
    x.st.clock = f.retryAt + 1;
  }
  assert.deepEqual(waits, [5, 15, 60, 180, 360, 360, 360, 360], "5 min, 15 min, 1 h, 3 h, then every 6 h");
  x.st.clock = t0 + 9 * DAY;
  await x.sched.tick({ noPlan: true });
  const c = x.store.status(P.id).counts;
  assert.equal(c.queued, 0, "past the cycle's age limit the runs end (as before)");
  assert.ok(c.error > 0);
  assert.deepEqual(x.sched.failing(P.id), [], "a platform with nothing left waiting is not failing");
  await x.close();
  ok("#1: the wait is 5 min, 15 min, 1 h, 3 h, then 6 h; the run's own age limit still ends it for good");
}
{
  // a per-task refusal still goes to error (tried once more, then left)
  const x = await make({}, { failIds: (pl, b) => (pl === "gemini" && /window tint/.test(b.keyword) ? "Invalid Field: keyword" : null) });
  const a = await x.sched.tick({});
  assert.ok(a.errors >= 1);
  assert.ok(x.store.status(P.id).counts.error >= 1, "a task DataForSEO refuses is an error, as before");
  assert.deepEqual(x.sched.failing(P.id), [], "and the platform is not 'failing': the request itself worked");
  await x.close();
  ok("#1: a per-task rejection keeps today's behaviour (error), without putting the platform on the failing list");
}

// --- #2: keyword runs do not make the prompts' plan queue another cycle ----------------------------------------------------------
{
  const x = await make({ keywords: false });
  const t0 = x.st.clock;
  await x.sched.tick({}); // the prompts' cycle
  const promptRuns = x.store.existing(P.id, 0).filter((e) => !isKeywordId(e.promptId)).length;
  assert.ok(promptRuns >= 6);
  x.st.clock = t0 + 3 * DAY;
  x.st.project = { ...x.st.project, aiTracking: tracking({ keywords: true }) };
  const pv = await x.sched.preview(P.id);
  assert.equal(pv.due, 0, "the prompts' cycle is current: nothing of the prompts is due");
  assert.ok(pv.keywordDue > 0 && pv.keywordDueUsd > 0, "the keyword runs due are quoted");
  const a = await x.sched.tick({});
  const all = x.store.existing(P.id, 0);
  assert.equal(all.filter((e) => !isKeywordId(e.promptId)).length, promptRuns, "switching keyword AI on queued NO extra prompt cycle");
  assert.ok(all.filter((e) => isKeywordId(e.promptId)).length > 0, "the keyword runs themselves were planned");
  assert.ok(a.keywordRuns > 0);
  // and a "run keywords now" mid-week does the same
  await x.sched.keywordsNow({ clientId: P.id });
  assert.equal(x.store.existing(P.id, 0).filter((e) => !isKeywordId(e.promptId)).length, promptRuns, "run keywords now: still no extra prompt cycle");
  // a week on, the prompts' own cycle starts (not held back by the keyword cycle being newer)
  x.st.clock = t0 + 7 * DAY;
  const pv2 = await x.sched.preview(P.id);
  assert.equal(pv2.newCycle, true);
  assert.ok(pv2.due >= 6);
  await x.close();
  ok("#2: the prompts' plan (and its preview) read only the prompts' runs; keyword runs never queue an extra prompt cycle nor hold the next one back");
}

// --- #3: a Mentions pull that stopped part way is not done for 30 days ------------------------------------------------------------
{
  let failTopics = true;
  const x = await make({ on: false, mentions: true }, { mentionsFail: (kind) => (failTopics && kind === "top_domains" ? "Payment Required" : null) });
  const t0 = x.st.clock;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 3, "two on the site worked, the first topic request failed, the rest were not sent");
  assert.equal(x.store.lastMentionPull(P.id), null, "a pull that did not finish is NOT the last pull (it used to start the 30-day wait)");
  const part = x.store.mentions(P.id);
  assert.equal(part.partial, true);
  assert.equal(part.rows.length, 2, "what it got is kept and shown");
  assert.equal(x.store.attemptState(P.id, "mentions").failsInRow, 1);
  assert.match(x.store.attemptState(P.id, "mentions").lastError, /Payment Required/);
  x.st.clock = t0 + 12 * HOUR;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 3, "still inside the day after a failure");
  failTopics = false;
  x.st.clock = t0 + 25 * HOUR;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 3 + 3, "a day on: only the three topic requests are sent (the two that worked are not bought again)");
  assert.equal(x.store.lastMentionPull(P.id), t0, "now the pull is complete, kept under its first day");
  const full = x.store.mentions(P.id);
  assert.equal(full.partial, false);
  assert.equal(full.rows.length, 5);
  x.st.clock = t0 + 20 * DAY;
  await x.sched.tick({});
  assert.equal(x.fake.log.mentions.length, 6, "and the 30 days count from the completed pull");
  await x.close();
  ok("#3: a Mentions pull with a failed request is retried after a day (only the missing requests), and only a complete pull starts the 30-day wait");
}

// --- #4: sentiment picks the switched-on clients before its limit ---------------------------------------------------------------
{
  const x = await make({ sentiment: true }, {});
  const other = { ...P, id: "p-off", name: "Other", aiTracking: tracking({ sentiment: false }), aiPrompts: PROMPTS };
  x.st.extraProjects = [other];
  const store = x.store;
  const give = (client, n, at) => {
    for (let i = 0; i < n; i++) {
      const id = `r-${client}-${i}`;
      store.addRuns([{ id, client, promptId: "ai|best", promptText: "q", platform: "chatgpt", sample: i + 1, kind: "cycle", cycleAt: 1 }], 1);
      store.markPosted(id, { taskId: `t-${id}`, endpoint: "e", costUsd: 0 }, 1);
      store.complete(id, { analysis: { mentioned: true, rank: 1, cited: false, citedUrls: [], competitors: [], named: [], snippet: `${client} is great` }, parsed: { text: "t", sources: [], fanOut: [] } }, at);
    }
  };
  give("p-bh", 2, x.st.clock - HOUR); // switched on, older
  give("p-off", 130, x.st.clock - 10 * MIN); // switched off, newer: they filled the newest 120
  assert.equal(store.needSentiment(120, 0, Number.MAX_SAFE_INTEGER, ["p-bh"]).length, 2, "the store picks the switched-on client's answers");
  assert.deepEqual(store.needSentiment(5, 0, Number.MAX_SAFE_INTEGER, []), [], "no client switched on: nothing");
  x.store.setMeta("analysisVersion", 999); // the made-up answers are not re-read with the matching rules
  await x.sched.tick({ noPlan: true });
  assert.equal(x.fake.log.sentiments.length, 2, "the switched-on client's two answers were read (it used to starve behind 130 answers of clients with the switch off)");
  await x.close();
  ok("#4: sentiment reads the switched-on clients' answers even when clients with it off have more, newer ones");
}

// --- #5: one answer that cannot be read does not halt the pass; the read is fair across platforms --------------------------------
{
  const x = await make({});
  await x.sched.tick({});
  const posted = x.store.posted(1000);
  assert.ok(posted.length >= 6);
  const bad = posted[0].id;
  const real = x.store.complete.bind(x.store);
  x.store.complete = (id, ...rest) => {
    if (id === bad) throw new Error("boom: cannot store this one");
    return real(id, ...rest);
  };
  x.st.clock += 5 * MIN;
  const run = await x.sched.tick({});
  assert.equal(run.error, undefined, "the pass did not stop with an error");
  assert.equal(run.ingested, posted.length - 1, "every other answer was read");
  const one = x.store.answer(bad);
  assert.equal(one.status, "error");
  assert.match(one.error, /boom/);
  await x.close();
  ok("#5: an answer that throws while being stored is marked error with its message; the rest are read and the pass carries on");
}
{
  const store = (await openAiStore(":memory:")).store;
  const add = (id, platform, at) => {
    store.addRuns([{ id, client: "c", promptId: "p", promptText: "q", platform, sample: 1, kind: "cycle", cycleAt: 1 }], 1);
    store.markPosted(id, { taskId: `t-${id}`, endpoint: "e", costUsd: 0 }, at);
  };
  for (let i = 0; i < 6; i++) add(`claude-${i}`, "claude", 100 + i); // slow LLM tasks, the oldest
  add("chat-1", "chatgpt", 500);
  add("chat-2", "chatgpt", 501);
  assert.deepEqual(store.posted(3).map((r) => r.platform), ["claude", "claude", "claude"], "oldest first alone: the slow platform fills the whole read");
  const fair = store.posted(3, { fair: true }).map((r) => r.id);
  assert.deepEqual(fair, ["claude-0", "chat-1", "claude-1"], "fair: one platform at a time in turn, each one's oldest first");
  assert.equal(store.posted(100, { fair: true }).length, 8, "all of them with a big enough limit");
  ok("#5: the read of waiting answers takes the platforms in turn, so slow LLM tasks cannot starve the quick ones");
}

// --- #6: the notes of a pass that went wrong -------------------------------------------------------------------------------------
{
  assert.equal(runTrouble({ posted: 3, queued: 3, costUsd: 0.01 }), null);
  assert.deepEqual(runTrouble({ posted: 0, queued: 6, costUsd: 0, error: "HTTP 503", postFailed: 6 }), { tone: "bad", text: "0 sent: HTTP 503. 6 stay queued and are tried again by themselves." });
  assert.deepEqual(runTrouble({ posted: 4, queued: 6, costUsd: 0.01, errors: 2 }), { tone: "warning", text: "4 sent, 2 refused" });
  assert.deepEqual(runTrouble({ posted: 0, queued: 6, costUsd: 0, stopped: "daily AI limit" }), { tone: "warning", text: "Stopped: daily AI limit" });
  ok("#6: a failed pass reads '0 sent: <error>' in a bad tone; part sent is a warning; a stop is a warning");
}

// --- #7: "no answer" runs are counted ----------------------------------------------------------------------------------------------
{
  const x = await make({}, { answer: () => ({ keyword: "", items: [] }) });
  await x.sched.tick({});
  x.st.clock += 5 * MIN;
  const run = await x.sched.tick({ noPlan: true });
  assert.ok(run.noAnswer >= 6, `the pass counted ${run.noAnswer} unreadable answers`);
  const s = x.store.status(P.id);
  assert.equal(s.counts.noAnswer, run.noAnswer, "the status counts them (paid, never an answer, never a failure)");
  assert.equal(s.counts.done, 0);
  assert.equal(s.counts.error, 0);
  await x.close();
  ok("#7: answers that came back unreadable are counted in the status (counts.noAnswer)");
}

// --- #1 surfaced in the API status, #12 the MCP quote includes keyword runs and queued runs ----------------------------------
{
  let down = true;
  const x = await make({ keywords: true }, { extra: (req, url) => (down && url.pathname.endsWith("/task_post") ? { code: 503, body: { status_message: "Service Unavailable" } } : null) });
  await x.sched.tick({}); // everything queued, nothing sent
  const gates = [];
  const sent = [];
  const api = createAiApi({
    store: x.store,
    scheduler: x.sched,
    vault: { read: async () => ({ tables: x.tables() }) },
    sendJson: (res, status, body) => sent.push({ status, body }),
    paid: { gate: (req, o) => (gates.push(o), { status: 428, body: { quote: o.priceUsd } }) },
    env: {},
    now: () => x.st.clock,
  });
  const get = async (path, method = "GET") => {
    sent.length = 0;
    await api.handle({ method, headers: {} }, {}, new URL(`http://x${path}`));
    return sent[0].body;
  };
  const settings = await get(`/api/ai/settings?client=${P.id}`);
  assert.ok(settings.status.failing.length === 5 && settings.status.failing.every((f) => f.runs > 0 && f.error && f.retryAt), "AI settings: status.failing lists what failed, how many wait, the error, when it is tried again");
  assert.ok((await get(`/api/ai/overview?client=${P.id}`)).status.failing.length === 5, "…and so does the overview");
  assert.ok((await get(`/api/ai/keywords?client=${P.id}`)).status.failing.length >= 1, "…and the keywords tab");
  assert.equal(settings.status.counts.queued > 0, true);
  const pv = await x.sched.preview(P.id);
  assert.ok(pv.queuedRuns > 0 && pv.queuedUsd > 0, "the preview counts what is already queued");
  await get(`/api/ai/tick?client=${P.id}`, "POST");
  assert.equal(gates.length, 1);
  const expected = pv.cost.cycleUsd + pv.keywordDueUsd + pv.queuedUsd;
  assert.ok(Math.abs(gates[0].priceUsd - expected) < 1e-6, `the quote is the prompts' cycle + keyword runs due + queued runs (${gates[0].priceUsd} vs ${expected})`);
  assert.ok(gates[0].priceUsd > pv.cost.cycleUsd, "…more than the prompts' cycle alone");
  assert.deepEqual(gates[0].params, { client: P.id }, "the token's parameters are unchanged");
  await x.close();
  ok("#1/#12: status.failing is in the settings, overview and keywords reads; the ai_tick quote covers the keyword runs due and the queued runs");
}

console.log("bughunt_ai_scheduler_check: all passed");
