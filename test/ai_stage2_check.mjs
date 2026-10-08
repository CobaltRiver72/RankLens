// AI-2 on a real throwaway server with a fake DataForSEO: the Claude / Perplexity price check (never without confirm; measured from the
// provider's money_spent; then planned), competitors, sources and fan-out, the portfolio line, and /api/v1/clients/:id/ai for LinkMap.
// Run: node test/ai_stage2_check.mjs
import assert from "node:assert/strict";
import { startFakeDataforseo } from "./lib/fakeDataforseo.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const P0 = { id: "p-ai2", name: "Test Detailer", client: "https://test-detailer.invalid/", createdAt: 1, updatedAt: 1, aiAliases: { competitors: { "rival.invalid": ["Rival One"] } } };
const OFF = { id: "p-off", name: "Quiet Client", client: "https://quiet.invalid/", createdAt: 1, updatedAt: 1 };
const PROMPTS = [
  { id: "ai|best", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "ai|brand", text: "What do customers say about Test Detailer in Naples, FL?", kind: "brand", starred: false, active: true, createdAt: 1 },
];
const CORE = ["chatgpt", "gemini", "ai_overview", "ai_mode", "copilot"];
const ON = { on: true, tier: "core", platforms: CORE, cadence: "weekly", starredDaily: false, apiPromptLimit: 10 };
const kw = { id: `${P0.id}|ceramic coating naples`, projectId: P0.id, query: "ceramic coating naples", status: "active", addedAt: 1, location: "Naples, FL", competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }] };
const vaultOf = (tracking) => ({ project: [{ ...P0, aiTracking: tracking, aiPrompts: PROMPTS }, OFF], trackedKeyword: [kw], workItem: [], annotation: [], issue: [], "~tombstones": [] });

// Rival One is named in every ChatGPT answer; the client only in the brand prompt. Sources and fan-out queries differ by prompt.
const answer = (platform, body, n) => {
  const q = body.keyword ?? body.user_prompt ?? "";
  const brand = /customers say/.test(q);
  const names = brand ? ["Test Detailer", "Rival One"] : ["Rival One", "Garage Guy"];
  const text = `For ${q}: ${names.join(", ")}.`;
  const sources = [{ domain: "yelp.com", url: "https://yelp.com/x", title: "Yelp" }, ...(brand ? [{ domain: "test-detailer.invalid", url: "https://test-detailer.invalid/ceramic-coating/", title: "Us" }] : [{ domain: "reddit.com", url: "https://reddit.com/r/x", title: "Reddit" }])];
  if (platform === "chatgpt") return { keyword: q, check_url: "https://chatgpt.example/?q=1", model: "gpt-4o", markdown: text, sources, items: [{ type: "chat_gpt_local_businesses", items: names.map((title) => ({ title })) }], fan_out_queries: brand ? ["test detailer reviews"] : ["ceramic coating cost naples", "best ppf shops naples"] };
  if (platform === "gemini") return { keyword: q, markdown: text, sources, items: [{ type: "gemini_text", markdown: text }] };
  if (platform === "claude" || platform === "perplexity") return { model_name: "m", money_spent: platform === "claude" ? 0.0231 : 0.006, items: [{ type: "message", sections: [{ type: "text", text, annotations: sources.map((s) => ({ title: s.title, url: s.url })) }] }] };
  return { keyword: q, check_url: "https://search.example/?q=1", items: [{ type: "ai_overview", markdown: text, references: sources }] };
};

const fake = await startFakeDataforseo({ answer });
const srv = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: fake.base, DATAFORSEO_LOGIN: "login@example.invalid", DATAFORSEO_PASSWORD: "fake-password" } });
try {
  const tick = (id = P0.id) => srv.app("POST", `/api/ai/tick?client=${id}`).then((r) => r.body.run);
  const get = (p) => srv.app("GET", p).then((r) => r.body);
  const post = (p, b) => srv.app("POST", p, b).then((r) => r.body);

  // --- the price check ---------------------------------------------------------------------------------------
  assert.equal((await srv.putVault(vaultOf({ ...ON, on: false }))).status, 200);
  const dry = await post(`/api/ai/pilot?client=${P0.id}`, {});
  assert.equal(dry.dryRun, true);
  assert.equal(dry.calls, 10);
  assert.deepEqual(dry.platforms, ["claude", "perplexity"]);
  assert.equal(dry.estimateUsd, +(5 * 0.03 + 5 * 0.008).toFixed(4), "the ceiling by the estimate");
  assert.equal(fake.log.posts.length, 0, "no confirm: nothing is sent, nothing is spent");
  assert.equal((await srv.app("GET", "/api/spend")).body.dataforseoUsd, 0);
  const noPrompts = await post(`/api/ai/pilot?client=${OFF.id}`, { confirm: true });
  assert.ok(noPrompts.blocked, "a client with no prompts can't be used for the price check");
  assert.equal(fake.log.posts.length, 0);
  ok("the price check without confirm sends and spends nothing, says 10 calls and its ceiling; a client with no prompts is refused");

  const go = await post(`/api/ai/pilot?client=${P0.id}`, { confirm: true });
  assert.equal(go.dryRun, false);
  assert.equal(go.run.posted, 10);
  const posts = Object.fromEntries(fake.log.posts.map((p) => [p.platform, p]));
  assert.equal(posts.claude.bodies.length, 5);
  assert.equal(posts.perplexity.bodies.length, 5);
  assert.match(posts.claude.path, /\/claude\/llm_responses\/task_post$/);
  assert.equal(fake.log.posts.length, 2, "ten calls: one POST per platform, nothing else (tracking is OFF: no cycle was planned)");
  assert.equal((await get(`/api/ai/settings?client=${P0.id}`)).tracking.on, false, "tracking is still off");
  await tick();
  const st = await get(`/api/ai/settings?client=${P0.id}`);
  assert.equal(+st.measured.claude.usd.toFixed(4), 0.0231, "the real money_spent, not the estimate");
  assert.equal(+st.measured.perplexity.usd.toFixed(4), 0.006);
  assert.equal(st.measured.claude.runs, 5);
  assert.deepEqual((await post(`/api/ai/pilot?client=${P0.id}`, {})).done, true, "measured: nothing more to check");
  ok("confirmed: 10 calls (5 each) through the spend guard, read back, and the REAL money_spent is the measured price; tracking stayed off");

  // Measured prices replace the estimates in the cost, and Claude and Perplexity are now planned.
  assert.equal((await srv.putVault(vaultOf({ ...ON, tier: "standard", platforms: [...CORE, "claude", "perplexity"], apiPromptLimit: 10, samples: { claude: 1, perplexity: 1 } }))).status, 200);
  const std = await get(`/api/ai/settings?client=${P0.id}`);
  assert.deepEqual(std.cost.needsPilot, [], "no longer waiting for a price");
  const claudeLine = std.cost.byPlatform.find((b) => b.platform === "claude");
  assert.equal(claudeLine.estimate, false);
  assert.equal(+claudeLine.usd.toFixed(4), +(2 * 0.0231).toFixed(4), "2 prompts at the measured price");
  const t1 = await tick();
  assert.equal(t1.queued, 18 + 4, "the core cycle plus Claude and Perplexity (2 prompts each)");
  assert.ok(fake.log.posts.filter((p) => p.platform === "claude").length >= 2);
  await tick();
  ok("with measured prices the cost uses them (no longer an estimate) and Claude and Perplexity are planned and posted");

  // --- competitors, sources, fan-out, portfolio ---------------------------------------------------------------
  const comp = await get(`/api/ai/competitors?client=${P0.id}`);
  const rival = comp.competitors.find((c) => c.key === "rival.invalid");
  assert.ok(rival, "the competitor, matched by its alias");
  assert.ok(rival.byPlatform.chatgpt.hits >= 1);
  const ahead = rival.ahead.find((a) => a.promptId === "ai|best" && a.platform === "chatgpt");
  assert.ok(ahead, "named in ChatGPT's answers for the 'best' prompt where the client is not");
  assert.deepEqual([ahead.theirs.hits, ahead.theirs.of], [3, 3]);
  assert.deepEqual([ahead.ours.hits, ahead.ours.of], [0, 3]);
  assert.ok(!rival.ahead.some((a) => a.promptId === "ai|brand" && a.platform === "chatgpt"), "not where the client is named too");
  assert.ok(comp.alsoNamed.some((n) => n.name === "Garage Guy"), "an untracked business the answers named");
  ok("competitors: the rival is named in 3 of 3 ChatGPT answers for 'best' where the client is in 0 of 3; Garage Guy is listed as also named");

  const src = await get(`/api/ai/sources?client=${P0.id}`);
  const yelp = src.leaderboard.find((s) => s.domain === "yelp.com");
  assert.ok(yelp.citations >= 6 && yelp.clientCited === false, "Yelp is cited a lot and the client is not on it");
  // The client's site is cited only when the AI is asked about it by name (the brand check): that is not counted.
  assert.equal(src.leaderboard.find((s) => s.domain === "test-detailer.invalid"), undefined, "a citation from a brand check is not a source the AIs trust");
  assert.deepEqual(src.citedPages, [], "nor a page of the client's the AIs cite");
  assert.ok(!src.fanOut.some((f) => f.query === "test detailer reviews"), "nor the brand check's searches");
  assert.ok(src.fanOut.some((f) => f.query === "ceramic coating cost naples" && f.count === 3 && f.prompts === 1));
  ok("sources: the cited domains with counts and whether the client's own pages were cited; the client's cited page; the fan-out searches");

  const port = await get("/api/ai/portfolio");
  assert.equal(port.clients[P0.id].on, true);
  assert.ok(port.clients[P0.id].named.of > 0);
  assert.equal(port.clients[OFF.id].on, false);
  assert.equal(port.clients[OFF.id].named.of, 0, "a client with nothing run has no number");
  ok("portfolio: one line per client, 'named in X of Y' only where answers exist");

  // --- the LinkMap endpoint ------------------------------------------------------------------------------------
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const NOREAD = (await srv.app("POST", "/api/settings/integration-tokens", { name: "Writer", scopes: ["jobs"] })).body.token;
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P0.id}/ai`)).status, 401);
  assert.equal((await srv.v1(NOREAD, "GET", `/api/v1/clients/${P0.id}/ai`)).status, 403, "the read scope is needed");
  assert.equal((await srv.v1(T, "GET", "/api/v1/clients/nope/ai")).status, 404);
  const v1 = await srv.v1(T, "GET", `/api/v1/clients/${P0.id}/ai`);
  assert.equal(v1.status, 200);
  const b = v1.body;
  assert.equal(b.schemaVersion, 1);
  assert.equal(b.client.id, P0.id);
  assert.equal(b.tracking.on, true);
  assert.ok(b.cycleAt && b.asOf);
  const chat = b.platforms.find((x) => x.platform === "chatgpt");
  assert.deepEqual([chat.named.of, chat.apiAnswer], [3, false], "the brand check's runs are not counted");
  assert.equal(b.platforms.find((x) => x.platform === "claude").apiAnswer, true, "Claude's answers are labelled API answers");
  const best = b.prompts.find((x) => x.id === "ai|best");
  assert.deepEqual(best.cells.chatgpt.named, { hits: 0, of: 3 });
  assert.deepEqual(b.citedPages, [], "cited only in the brand check: not counted");
  assert.equal(best.countsInVisibility, true);
  const brandP = b.prompts.find((x) => x.id === "ai|brand");
  assert.equal(brandP.countsInVisibility, false, "the brand check is marked");
  assert.deepEqual(brandP.cells.chatgpt.named, { hits: 3, of: 3 }, "its answers are still there, for how the AIs describe the client");
  assert.ok(b.sources.some((x) => x.domain === "yelp.com"));
  assert.ok(b.fanOut.some((x) => x.query === "ceramic coating cost naples"));
  assert.ok(b.competitors.some((x) => x.name === "rival.invalid" && x.mentions > 0), "the competitor, by mentions");
  const off = await srv.v1(T, "GET", `/api/v1/clients/${OFF.id}/ai`);
  assert.equal(off.status, 200, "a client with nothing tracked still answers");
  assert.equal(off.body.tracking.on, false);
  assert.deepEqual([off.body.platforms, off.body.prompts, off.body.sources, off.body.fanOut], [[], [], [], []]);
  ok("/api/v1/clients/:id/ai: 401 without a token, 403 without the read scope, 404 for an unknown client, counts as {hits, of}, API answers labelled, empty (not 404) for a client with nothing tracked");
} finally {
  await srv.stop();
  await fake.close();
}

// A text that breaks a hard rule is withheld from LinkMap, never passed on.
{
  const f = await startFakeDataforseo({
    answer: (platform, body) => {
      const base = answer(platform, body, 1);
      if (platform === "chatgpt") return { ...base, fan_out_queries: ["Shop Positioner reviews", "ceramic coating cost naples"] };
      return base;
    },
  });
  const s = await startThrowawayServer({ env: { DATAFORSEO_BASE_URL: f.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p" } });
  try {
    await s.putVault(vaultOf(ON));
    await s.app("POST", `/api/ai/tick?client=${P0.id}`);
    await s.app("POST", `/api/ai/tick?client=${P0.id}`);
    const T = (await s.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
    const b = (await s.v1(T, "GET", `/api/v1/clients/${P0.id}/ai`)).body;
    assert.ok(b.fanOut.length >= 1);
    assert.ok(!JSON.stringify(b).toLowerCase().includes("positioner"), "the agency's name is never passed on");
    assert.ok(b.fanOut.some((x) => /withheld/.test(x.query)), "withheld, with the notice");
    ok("a fan-out search that names the agency is withheld in the LinkMap endpoint");
  } finally {
    await s.stop();
    await f.close();
  }
}
console.log("ai_stage2_check: all passed");
process.exit(0);
