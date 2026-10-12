// The AI visibility tracker on a real throwaway server with a fake DataForSEO: nothing spends while the switch is off, the right
// requests go to the right endpoints, every batch is reserved through the spend guard first, answers are read and matched ("named in
// 2 of 3"), a restart-safe two-step (post, then read), a failed run is retried once, the cost pilot gate, the screens' reads.
// Run: node test/ai_server_check.mjs
import assert from "node:assert/strict";
import { dfsBase, isSandbox } from "../server/aiProviders.mjs";
import { startFakeDataforseo } from "./lib/fakeDataforseo.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const P0 = { id: "p-ai", name: "Test Detailer", client: "https://test-detailer.invalid/", createdAt: 1, updatedAt: 1, aiAliases: { competitors: { "rival.invalid": ["Rival One"] } } };
const PROMPTS = [
  { id: "ai|best", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", keyword: "ceramic coating naples", starred: false, active: true, createdAt: 1 },
  { id: "ai|brand", text: "What do customers say about Test Detailer in Naples, FL?", kind: "brand", starred: false, active: true, createdAt: 1 },
];
const CORE = ["chatgpt", "gemini", "ai_overview", "ai_mode", "copilot"];
const vaultOf = (aiTracking, extra = {}) => ({
  project: [{ ...P0, aiTracking, aiPrompts: PROMPTS, ...extra }],
  trackedKeyword: [{ id: `${P0.id}|ceramic coating naples`, projectId: P0.id, query: "ceramic coating naples", status: "active", addedAt: 1, location: "Naples, FL", competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }] }],
  workItem: [], annotation: [], issue: [], "~tombstones": [],
});
const ON = { on: true, tier: "core", platforms: CORE, cadence: "weekly", starredDaily: false, apiPromptLimit: 10 };

// An answer that names the client in 2 of every 3 ChatGPT samples of the first prompt; cites its page in the first only.
const answer = (platform, body, n) => {
  const kw = body.keyword ?? body.user_prompt ?? "";
  const names = platform === "chatgpt" && /best for ceramic/.test(kw) && n === 3 ? ["Rival One", "Garage Guy"] : ["Rival One", "Garage Guy", "Test Detailer"];
  const text = `For ${kw}: ${names.join(", ")}.`;
  const sources = [{ domain: "yelp.com", url: "https://yelp.com/x", title: "Yelp" }, ...(n === 1 ? [{ domain: "test-detailer.invalid", url: "https://test-detailer.invalid/ceramic-coating/", title: "Us" }] : [])];
  if (platform === "chatgpt") return { keyword: kw, check_url: "https://chatgpt.example/?q=1", model: "gpt-4o", markdown: text, sources, items: [{ type: "chat_gpt_local_businesses", items: names.map((title) => ({ title })) }], fan_out_queries: ["ceramic coating cost naples"] };
  if (platform === "gemini") return { keyword: kw, markdown: text, sources, items: [{ type: "gemini_text", markdown: text }] };
  return { keyword: kw, check_url: "https://search.example/?q=1", items: [{ type: "ai_overview", markdown: text, references: sources }] };
};

// --- the provider's addresses ---------------------------------------------------------------------------
assert.equal(dfsBase({}), "https://api.dataforseo.com");
assert.equal(dfsBase({ DATAFORSEO_SANDBOX: "1" }), "https://sandbox.dataforseo.com", "the free sandbox");
assert.equal(dfsBase({ DATAFORSEO_SANDBOX: "1", DATAFORSEO_BASE_URL: "http://127.0.0.1:9/" }), "http://127.0.0.1:9");
assert.ok(isSandbox({ DATAFORSEO_SANDBOX: "true" }) && !isSandbox({}));

const fake = await startFakeDataforseo({ answer });
const srv = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: fake.base, DATAFORSEO_LOGIN: "login@example.invalid", DATAFORSEO_PASSWORD: "fake-password" } });
try {
  const tick = (client = P0.id) => srv.app("POST", `/api/ai/tick?client=${client}`).then((r) => r.body.run);
  const get = (p) => srv.app("GET", p).then((r) => r.body);
  const spend = () => srv.app("GET", "/api/spend").then((r) => r.body);

  // Off: nothing queued, nothing posted, nothing spent.
  assert.equal((await srv.putVault(vaultOf({ ...ON, on: false }))).status, 200);
  const off = await tick();
  assert.equal(off.queued, 0);
  assert.equal(off.posted, 0);
  assert.equal(fake.log.posts.length, 0);
  assert.equal((await spend()).dataforseoUsd, 0);
  const noTracking = await srv.app("POST", `/api/ai/run?client=${P0.id}`, { confirm: true });
  assert.equal(noTracking.status, 409, "run now refuses while the switch is off");
  assert.equal(noTracking.body.code, "switch-off");
  ok("the switch OFF: a tick queues, posts and spends nothing; run now is refused");

  // On: the settings show the cost first.
  assert.equal((await srv.putVault(vaultOf(ON))).status, 200);
  const settings = await get(`/api/ai/settings?client=${P0.id}`);
  assert.equal(settings.cost.cycleRuns, 2 * 9);
  assert.equal(settings.cost.cycleUsd, 0.0204);
  assert.equal(settings.dataforseoKey, true);
  assert.equal(settings.sandbox, false);
  const dry = await srv.app("POST", `/api/ai/run?client=${P0.id}`, {});
  assert.equal(dry.body.dryRun, true, "without confirm: only the cost");
  assert.equal(dry.body.runs, 18);
  assert.equal(dry.body.costUsd, 0.0204);
  assert.equal(fake.log.posts.length, 0);

  // Tick 1: queue the cycle and post it, platform by platform, through the spend guard.
  const t1 = await tick();
  assert.equal(t1.queued, 18);
  assert.equal(t1.posted, 18);
  assert.equal(t1.costUsd, 0.0204);
  const byPlatform = Object.fromEntries(fake.log.posts.map((p) => [p.platform, p]));
  assert.deepEqual(Object.keys(byPlatform).sort(), [...CORE].sort());
  assert.equal(byPlatform.chatgpt.bodies.length, 6, "2 prompts × 3 samples, one POST");
  const c = byPlatform.chatgpt.bodies[0];
  assert.equal(c.force_web_search, true, "the real app answer, with web search");
  assert.equal(c.location_name, "United States", "the scraper is country-level: the city is in the prompt");
  assert.match(c.keyword, /Naples, FL/);
  assert.equal(c.language_code, "en");
  assert.match(c.tag, /^air_/);
  assert.equal(byPlatform.gemini.bodies[0].location_name, "United States", "no map point yet: country");
  assert.equal(byPlatform.ai_mode.bodies[0].location_name, "Naples,Florida,United States", "the keyword's city");
  assert.equal(byPlatform.ai_mode.path, "/v3/serp/google/ai_mode/task_post");
  assert.equal(byPlatform.ai_overview.path, "/v3/serp/google/organic/task_post");
  assert.equal(byPlatform.ai_overview.bodies[0].load_async_ai_overview, true, "the async AI overview is asked for");
  assert.equal(byPlatform.ai_overview.bodies[0].depth, 10);
  assert.equal(byPlatform.copilot.path, "/v3/serp/bing/organic/task_post");
  assert.equal(byPlatform.chatgpt.path, "/v3/ai_optimization/chat_gpt/llm_scraper/task_post");
  assert.equal(byPlatform.gemini.path, "/v3/ai_optimization/gemini/llm_scraper/task_post");
  assert.ok([...fake.log.auth].every((a) => a === `Basic ${Buffer.from("login@example.invalid:fake-password").toString("base64")}`), "the saved login is used");
  const sp = await spend();
  assert.equal(+sp.dataforseoUsd.toFixed(4), 0.0204, "reserved through the spend guard: the DataForSEO total");
  assert.equal(+sp.aiUsd.toFixed(4), 0.0204, "and the AI ceiling");
  assert.equal(+fake.log.spentUsd.toFixed(4), 0.0204, "what was reserved is what DataForSEO charged");
  assert.ok(!JSON.stringify(c).includes("positioner"));
  ok("tick 1: the cycle is queued (2 prompts × 9 runs) and posted to the right endpoints with the right requests; the cost was reserved first and matches what was charged");

  // Tick 2 reads the answers; nothing is posted again.
  const t2 = await tick();
  assert.equal(t2.ingested, 18);
  assert.equal(t2.posted, 0);
  assert.equal((await tick()).posted, 0, "the cycle is complete: nothing new until next week");
  const matrix = await get(`/api/ai/matrix?client=${P0.id}`);
  assert.deepEqual(matrix.platforms, CORE);
  const cell = matrix.cells["ai|best"].chatgpt;
  assert.deepEqual([cell.mentioned.hits, cell.mentioned.of], [2, 3], '"named in 2 of 3"');
  assert.equal(cell.cited.hits, 1);
  assert.equal(cell.avgRank, 3, "third in ChatGPT's list when named");
  assert.deepEqual([matrix.cells["ai|best"].ai_mode.mentioned.hits, matrix.cells["ai|best"].ai_mode.mentioned.of], [1, 1]);
  assert.deepEqual(matrix.cells["ai|brand"].chatgpt.mentioned, { hits: 3, of: 3 });
  const overview = await get(`/api/ai/overview?client=${P0.id}`);
  const chat = overview.platforms.find((x) => x.platform === "chatgpt");
  assert.deepEqual([chat.now.mentioned.hits, chat.now.mentioned.of], [2, 3], "only the 'best' prompt counts: the brand prompt names the client, so it's a brand check");
  assert.deepEqual(matrix.brandPromptIds, ["ai|brand"]);
  assert.deepEqual(overview.brand.prompts.map((x) => x.id), ["ai|brand"]);
  const brandChat = overview.brand.platforms.find((x) => x.platform === "chatgpt");
  assert.deepEqual([brandChat.now.mentioned.hits, brandChat.now.mentioned.of], [3, 3], "the brand check's answers, shown on their own");
  assert.equal(overview.runs, 18);
  assert.equal(overview.counted, 9);
  assert.equal(chat.before, null, "the first cycle: nothing to compare yet");
  assert.equal(overview.trend.length, 1);
  assert.equal(overview.shareOfVoice[0].key, "client");
  assert.ok(overview.shareOfVoice.some((x) => x.key === "rival.invalid"), "the competitor, found by its alias");
  ok("tick 2: answers read and matched; the matrix says 'named in 2 of 3', a rank and a citation; the overview, trend and share of voice");

  // The answer drawer: every run of the cell with its answer, sources, fan-out and the platform's own check link.
  const drawer = await get(`/api/ai/cell?client=${P0.id}&prompt=ai%7Cbest&platform=chatgpt`);
  assert.equal(drawer.runs.length, 3);
  const withCite = drawer.runs.find((r) => r.answer.cited);
  assert.deepEqual(withCite.answer.citedUrls, ["https://test-detailer.invalid/ceramic-coating/"]);
  assert.match(withCite.answer.markdown, /Rival One, Garage Guy, Test Detailer/);
  assert.deepEqual(withCite.answer.fanOut, ["ceramic coating cost naples"]);
  assert.equal(withCite.checkUrl, "https://chatgpt.example/?q=1");
  assert.equal(withCite.model, "gpt-4o");
  assert.equal(withCite.askedLocation, "United States");
  assert.ok(withCite.answer.snippet.includes("Test Detailer"));
  assert.equal(drawer.platform.caveat, null);
  assert.equal(drawer.runs.filter((r) => !r.answer.mentioned).length, 1);
  assert.equal((await srv.app("GET", `/api/ai/cell?client=${P0.id}&prompt=x&platform=nope`)).status, 400);
  ok("the drawer: three samples side by side, the cited page, sources, fan-out queries, the platform's check link, where it was asked from");

  // Suggested prompts write nothing.
  const sug = await srv.app("POST", `/api/ai/suggest?client=${P0.id}`);
  assert.ok(sug.body.prompts.length > 0);
  assert.ok(sug.body.prompts.every((p) => p.id !== "ai|best"));
  assert.equal((await get(`/api/ai/settings?client=${P0.id}`)).cost.cycleRuns, 18, "suggesting changed nothing");

  // A failed run is kept with its reason and tried once more.
  const fake2 = await startFakeDataforseo({ answer, failIds: (pl, b) => (pl === "copilot" && /customers say/.test(b.keyword) ? "Insufficient funds" : null) });
  const srv2 = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: fake2.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p" } });
  try {
    await srv2.putVault(vaultOf(ON));
    const a = (await srv2.app("POST", `/api/ai/tick?client=${P0.id}`)).body.run;
    assert.equal(a.errors, 1);
    assert.equal(a.posted, 17);
    const st = (await srv2.app("GET", `/api/ai/settings?client=${P0.id}`)).body.status;
    assert.equal(st.counts.error, 1);
    assert.equal(st.lastError.error, "Insufficient funds");
    const b = (await srv2.app("POST", `/api/ai/tick?client=${P0.id}`)).body.run;
    assert.equal(b.queued, 1, "the failed one is queued again (a second attempt)");
    assert.equal(b.errors, 1);
    const c2 = (await srv2.app("POST", `/api/ai/tick?client=${P0.id}`)).body.run;
    assert.equal(c2.queued, 0, "two attempts, then it waits for the next cycle");
    ok("a run DataForSEO refuses is kept with the reason, tried once more, then left for the next cycle");
  } finally {
    await srv2.stop();
    await fake2.close();
  }
} finally {
  await srv.stop();
  await fake.close();
}

// --- the spend ceiling, a missing key, and the cost pilot gate ---------------------------------------------------
{
  const f = await startFakeDataforseo({ answer });
  const s = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: f.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p", MAX_AI_USD_PER_DAY: "0.005" } });
  try {
    await s.putVault(vaultOf(ON));
    const t = (await s.app("POST", `/api/ai/tick?client=${P0.id}`)).body.run;
    assert.match(t.stopped, /daily AI visibility ceiling reached/);
    assert.equal(f.log.posts.length, 0, "over the ceiling: nothing was posted");
    assert.equal(t.queued, 18, "the runs wait, queued");
    assert.equal((await s.app("GET", "/api/spend")).body.aiUsd, 0);
    ok("the AI spend ceiling stops the run before any call, says why, and the runs wait");
  } finally {
    await s.stop();
    await f.close();
  }
  const s2 = await startThrowawayServer({});
  try {
    await s2.putVault(vaultOf(ON));
    const t = (await s2.app("POST", `/api/ai/tick?client=${P0.id}`)).body.run;
    assert.equal(t.stopped, "no DataForSEO key on this server");
    assert.equal(t.posted, 0);
    ok("without a DataForSEO key nothing is posted, and it says so");
  } finally {
    await s2.stop();
  }
  const f3 = await startFakeDataforseo({ answer });
  const s3 = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: f3.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p" } });
  try {
    await s3.putVault(vaultOf({ ...ON, tier: "standard", platforms: [...CORE, "claude", "perplexity"] }));
    const st = (await s3.app("GET", `/api/ai/settings?client=${P0.id}`)).body;
    assert.deepEqual(st.cost.needsPilot, ["claude", "perplexity"], "settings say they need the cost pilot");
    assert.equal(st.cost.estimate, true);
    const t = (await s3.app("POST", `/api/ai/tick?client=${P0.id}`)).body.run;
    assert.equal(t.queued, 18, "Claude and Perplexity are not planned until a pilot has priced them");
    assert.ok(!f3.log.posts.some((p) => p.platform === "claude" || p.platform === "perplexity"));
    ok("Claude and Perplexity are never run before the cost pilot: settings say so, nothing is planned or posted for them");
  } finally {
    await s3.stop();
    await f3.close();
  }
  // Two quick "Run all now" clicks are ONE run: both used to wait on the same tick and then each start a run of its own, so every
  // run not yet marked posted was bought twice.
  const f4 = await startFakeDataforseo({ answer });
  const s4 = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: f4.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p" } });
  try {
    await s4.putVault(vaultOf(ON));
    const go = () => s4.app("POST", `/api/ai/run?client=${P0.id}`, { confirm: true });
    const [a, b] = await Promise.all([go(), go()]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(f4.log.posts.length, CORE.length, `one cycle was posted, one batch per platform (${f4.log.posts.length})`);
    ok("a double-clicked Run all now buys one cycle, not two");
  } finally {
    await s4.stop();
    await f4.close();
  }
}
console.log("ai_server_check: all passed");
process.exit(0);
