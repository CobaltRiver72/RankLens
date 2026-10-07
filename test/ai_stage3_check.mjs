// AI-3 on a real throwaway server with a fake DataForSEO: the monthly LLM Mentions discovery (never while its switch is off, cost first,
// reserved through the spend guard, once a month), sentiment behind its own switch (a classifier call per sentence that names the client,
// "unclear" when it can't tell, nothing while off), the report endpoint, and the LinkMap endpoint's additions.
// Run: node test/ai_stage3_check.mjs
import assert from "node:assert/strict";
import { createAiScheduler } from "../server/aiScheduler.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { startFakeDataforseo } from "./lib/fakeDataforseo.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const P = { id: "p-ai3", name: "Test Detailer", client: "https://test-detailer.invalid/", createdAt: 1, updatedAt: 1 };
const PROMPTS = [
  { id: "ai|best", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "ai|brand", text: "What do customers say about Test Detailer in Naples, FL?", kind: "brand", starred: false, active: true, createdAt: 1 },
];
const CORE = ["chatgpt", "gemini", "ai_overview", "ai_mode", "copilot"];
const tracking = (extra = {}) => ({ on: true, tier: "core", platforms: CORE, cadence: "weekly", starredDaily: false, apiPromptLimit: 10, ...extra });
const kws = ["ceramic coating naples", "window tinting naples", "paint protection film naples", "boat detailing naples"].map((q, i) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Naples, FL", tier: i === 3 ? "support" : "money" }));
const vaultOf = (t) => ({ project: [{ ...P, aiTracking: t, aiPrompts: PROMPTS }], trackedKeyword: kws, workItem: [], annotation: [], issue: [], "~tombstones": [] });
const answer = (platform, body) => {
  const q = body.keyword ?? body.user_prompt ?? "";
  const text = /customers say/.test(q) ? "Test Detailer is great and friendly." : "Rival One is the top pick.";
  return { keyword: q, check_url: "https://x.example/?q=1", markdown: text, sources: [{ domain: "yelp.com", url: "https://yelp.com/x" }], items: [{ type: "chat_gpt_local_businesses", items: /customers say/.test(q) ? [{ title: "Test Detailer" }] : [{ title: "Rival One" }] }, { type: "ai_overview", markdown: text, references: [{ domain: "yelp.com", url: "https://yelp.com/x" }] }], fan_out_queries: [] };
};

let sentimentReply = "positive";
const fake = await startFakeDataforseo({ answer, sentiment: () => sentimentReply });
const srv = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: fake.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p" } });
try {
  const get = (p) => srv.app("GET", p).then((r) => r.body);
  const post = (p, b) => srv.app("POST", p, b);
  const tick = () => post(`/api/ai/tick?client=${P.id}`).then((r) => r.body.run);
  const spend = () => get("/api/spend");

  // --- discovery ---------------------------------------------------------------------------------------------
  assert.equal((await srv.putVault(vaultOf(tracking({ on: false, mentions: false })))).status, 200);
  assert.equal((await tick()).mentions, undefined);
  assert.equal(fake.log.mentions.length, 0, "switch off: nothing is asked");
  const off = await post(`/api/ai/mentions?client=${P.id}`, { confirm: true });
  assert.equal(off.status, 409);
  assert.equal(off.body.code, "switch-off");
  assert.equal(fake.log.mentions.length, 0);
  assert.equal((await get(`/api/ai/mentions?client=${P.id}`)).pulledAt, null);

  assert.equal((await srv.putVault(vaultOf(tracking({ on: false, mentions: true })))).status, 200);
  const dry = (await post(`/api/ai/mentions?client=${P.id}`, {})).body;
  assert.equal(dry.dryRun, true);
  assert.equal(dry.requests, 2 + 3, "the site on Google and ChatGPT, then 3 topics");
  assert.equal(dry.maxUsd, 0.62);
  assert.deepEqual(dry.topics, ["ceramic coating naples", "window tinting naples", "paint protection film naples"], "the money keywords first, at most three");
  assert.equal(fake.log.mentions.length, 0, "no confirm: nothing asked, nothing spent");
  assert.equal((await spend()).dataforseoUsd, 0);
  ok("discovery: off asks nothing and a run now is refused; on, the dry run says 5 requests, at most $0.62 and which topics; nothing is asked without confirm");

  const go = (await post(`/api/ai/mentions?client=${P.id}`, { confirm: true })).body;
  assert.equal(go.run.pulled, 5);
  assert.equal(fake.log.mentions.length, 5);
  const kinds = fake.log.mentions.map((m) => `${m.kind}:${m.body.platform ?? ""}`);
  assert.deepEqual(kinds.filter((k) => k.startsWith("search")).sort(), ["search:chat_gpt", "search:google"]);
  assert.equal(fake.log.mentions.find((m) => m.kind === "search").body.target[0].domain, "test-detailer.invalid");
  assert.equal(+(await spend()).dataforseoUsd.toFixed(4), 0.62, "reserved through the spend guard at its ceiling…");
  assert.ok(fake.log.spentUsd < 0.62 + 1e-9 && fake.log.spentUsd > 0.5, `…and the real charge (${fake.log.spentUsd}) is under the reservation`);
  const d = await get(`/api/ai/mentions?client=${P.id}`);
  assert.ok(d.pulledAt);
  assert.deepEqual(d.domain, { google: { total: 2 }, chatgpt: { total: 2 } });
  assert.ok(d.questions.some((q) => q.question === "best ceramic coating in naples" && q.cited === true), "a question whose answer cites the site");
  assert.deepEqual(d.topSources[0], { domain: "yelp.com", mentions: 41 * 3 });
  ok("discovery: five requests (2 on the site, 3 topics), reserved first at the ceiling, the pull stored and shown (counts per platform, questions, the sites cited for the topics)");

  // the monthly rule: a second tick does not pull again (the pull is under 30 days old)
  const before = fake.log.mentions.length;
  await tick();
  assert.equal(fake.log.mentions.length, before, "once a month: not again");

  // --- sentiment -----------------------------------------------------------------------------------------------
  assert.equal((await srv.putVault(vaultOf(tracking({ sentiment: false })))).status, 200);
  await tick();
  await tick();
  assert.equal(fake.log.sentiments.length, 0, "sentiment off: no classifier call");
  assert.equal((await get(`/api/ai/overview?client=${P.id}`)).sentiment, null);

  assert.equal((await srv.putVault(vaultOf(tracking({ sentiment: true, mentions: true })))).status, 200);
  const run = await tick();
  assert.ok(run.sentiments > 0, "the sentences that name the client were read");
  const named = (await get(`/api/ai/matrix?client=${P.id}`)).cells["ai|brand"];
  const namedRuns = Object.values(named).reduce((n, c) => n + (c?.mentioned.hits ?? 0), 0);
  assert.equal(fake.log.sentiments.length, namedRuns, "one call per answer that names the client, none for the others");
  assert.match(fake.log.sentiments[0].user_prompt, /Test Detailer/);
  assert.equal(fake.log.sentiments[0].web_search, false);
  assert.ok(fake.log.sentiments[0].max_output_tokens <= 8);
  const ov = await get(`/api/ai/overview?client=${P.id}`);
  const tally = Object.values(ov.sentiment).reduce((n, t) => n + t.positive, 0);
  assert.equal(tally, namedRuns, "every one read as positive");
  const cell = await get(`/api/ai/cell?client=${P.id}&prompt=${encodeURIComponent("ai|brand")}&platform=chatgpt`);
  assert.equal(cell.runs[0].answer.sentiment, "positive");
  const again = fake.log.sentiments.length;
  await tick();
  assert.equal(fake.log.sentiments.length, again, "an answer is read once");
  ok("sentiment: off makes no call; on, one tiny call per sentence that names the client, shown in the overview and the drawer, and never read twice");

  // a reply that is none of the three words is "unclear", never guessed, not asked again
  sentimentReply = "I cannot say";
  await post(`/api/ai/run?client=${P.id}`, { confirm: true });
  await tick();
  await tick();
  const after = await get(`/api/ai/overview?client=${P.id}`);
  assert.ok(Object.values(after.sentiment).some((t) => t.unclear > 0), "marked unclear");
  const n = fake.log.sentiments.length;
  await tick();
  assert.equal(fake.log.sentiments.length, n, "…and not asked again");
  ok("sentiment: a reply that is not positive, neutral or negative is stored as unclear, never guessed, and not retried every tick");

  // --- the report and LinkMap endpoints -----------------------------------------------------------------------
  const month = new Date().toISOString().slice(0, 7);
  const rep = await get(`/api/ai/report?client=${P.id}&month=${month}`);
  assert.ok(rep.part, "answers were read this month");
  assert.ok(rep.part.runs > 0);
  assert.ok(rep.part.platforms.every((p) => p.named.of > 0));
  assert.equal((await get(`/api/ai/report?client=${P.id}&month=2020-01`)).part, null, "a month with no answers has no section");
  assert.equal((await srv.app("GET", `/api/ai/report?client=${P.id}&month=nope`)).status, 400);
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const v1 = (await srv.v1(T, "GET", `/api/v1/clients/${P.id}/ai`)).body;
  assert.ok(v1.platforms.some((p) => p.sentiment), "sentiment per platform when the switch is on");
  assert.equal(v1.discovery.domain.google.total, 2);
  assert.ok(v1.discovery.topSources.length > 0);
  assert.ok(v1.discovery.pulledAt);
  // switches off: the LinkMap endpoint says nothing of either
  assert.equal((await srv.putVault(vaultOf(tracking({ sentiment: false, mentions: false })))).status, 200);
  const v1off = (await srv.v1(T, "GET", `/api/v1/clients/${P.id}/ai`)).body;
  assert.equal(v1off.discovery, undefined);
  assert.ok(v1off.platforms.every((p) => p.sentiment === undefined));
  ok("the report part comes back for a month with answers (null for one without); /api/v1/clients/:id/ai adds sentiment and discovery only while their switches are on");
} finally {
  await srv.stop();
  await fake.close();
}

// --- the monthly rule and the spend ceiling, in-process with a clock -----------------------------------------------
{
  const f = await startFakeDataforseo({ answer });
  let clock = Date.UTC(2026, 9, 1);
  let ceiling = false;
  const opened = await openAiStore(":memory:");
  const store = opened.store;
  const tables = { project: [{ ...P, aiTracking: tracking({ on: false, mentions: true }), aiPrompts: PROMPTS }], trackedKeyword: kws };
  const sched = createAiScheduler({
    vault: { read: async () => ({ mtimeMs: 1, tables }) },
    store,
    spend: { reserve: async () => (ceiling ? { ok: false, reason: "daily AI visibility ceiling reached" } : { ok: true }) },
    env: { DATAFORSEO_BASE_URL: f.base, DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" },
    now: () => clock,
    log: { warn() {} },
  });
  ceiling = true;
  const stopped = await sched.tick({});
  assert.match(stopped.stopped, /ceiling/);
  assert.equal(f.log.mentions.length, 0, "the ceiling stops the discovery before any request");
  ceiling = false;
  await sched.tick({});
  assert.equal(f.log.mentions.length, 5, "pulled once");
  clock += 20 * 86_400_000;
  await sched.tick({});
  assert.equal(f.log.mentions.length, 5, "20 days on: not yet");
  clock += 11 * 86_400_000;
  await sched.tick({});
  assert.equal(f.log.mentions.length, 10, "31 days on: pulled again");
  await f.close();
  ok("discovery runs once a month by itself: the ceiling stops it first, 20 days later nothing, 31 days later again");
}
console.log("ai_stage3_check: all passed");
process.exit(0);
