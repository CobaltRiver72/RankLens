// The AI visibility tracker's pure rules: the cost model (the plan's tiers), identity matching and answer analysis, parsing each
// platform's result, prompt generation, the run plan (cycles, retries, daily starred), the metrics.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ai_lib_check.ts
import assert from "node:assert/strict";
import { NOT_OFFERED, PLATFORMS, isApiAnswer } from "../src/lib/ai/platforms";
import { aiCost, apiPrompts, platformsFor, trackingForTier } from "../src/lib/ai/cost";
import { analyzeAnswer, clientIdentity, competitorIdentity, nameVariants, norm } from "../src/lib/ai/identity";
import { moneySpent, parseAiResult } from "../src/lib/ai/parse";
import { generatePrompts, promptId, promptProblem, serviceOf } from "../src/lib/ai/prompts";
import { planRuns, startOfDay, type Existing } from "../src/lib/ai/schedule";
import { changes, cellStats, citedPages, competitorBoard, fanOutBoard, platformScores, portfolioLine, shareOfVoice, sourceLeaderboard, visibilityTrend, type RunRow } from "../src/lib/ai/metrics";
import { ideaItemId, ideaKey, ideaWorkInput } from "../src/lib/ai/ideas";
import { aiReportPart } from "../src/lib/ai/report";
import { MENTIONS_MONTHLY_USD, SENTIMENT_USD } from "../src/lib/ai/cost";
import { sentimentBoard } from "../src/lib/ai/metrics";
import { buildReport, renderReportHtml, type ReportInput } from "../src/lib/report/monthly";
import type { AiPrompt } from "../src/lib/ai/types";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const mkPrompts = (n: number, o: Partial<AiPrompt> = {}): AiPrompt[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, text: `best thing ${i}`, kind: "commercial" as const, starred: false, active: true, createdAt: 1, ...o }));

// --- the catalog and the cost (the plan's tiers) ----------------------------------------------------------
{
  assert.deepEqual(PLATFORMS.map((p) => p.id), ["chatgpt", "gemini", "ai_overview", "ai_mode", "copilot", "claude", "perplexity"]);
  assert.ok(isApiAnswer("claude") && isApiAnswer("perplexity") && !isApiAnswer("chatgpt"));
  assert.deepEqual(NOT_OFFERED.map((n) => n.id), ["grok", "meta_ai", "deepseek", "copilot_chat"]);
  const prompts = mkPrompts(30);
  const core = aiCost(trackingForTier("core"), prompts);
  assert.equal(core.cycleRuns, 30 * (3 + 3 + 1 + 1 + 1), "3 samples on ChatGPT and Gemini, 1 on the rest");
  assert.equal(core.cycleUsd, 0.306);
  assert.equal(core.monthlyUsd, 1.33, "the plan's Core: about $1.30 a client a month");
  assert.equal(core.estimate, false);
  const standard = aiCost(trackingForTier("standard"), prompts);
  assert.equal(standard.monthlyUsd, 2.97, "the plan's Standard: about $3");
  assert.equal(standard.estimate, true, "Claude and Perplexity are estimates until the pilot");
  assert.deepEqual(standard.needsPilot, ["claude", "perplexity"]);
  assert.equal(standard.byPlatform.find((p) => p.platform === "claude")!.runs, 10, "only the 10 most important prompts");
  const full = aiCost(trackingForTier("full"), prompts);
  assert.ok(full.monthlyUsd > 15 && full.monthlyUsd < 17, `Full is about $16 (${full.monthlyUsd})`);
  const measured = aiCost(trackingForTier("standard"), prompts, { claude: 0.02, perplexity: 0.005 });
  assert.equal(measured.estimate, false, "the pilot's measured prices replace the estimates");
  assert.deepEqual(measured.needsPilot, []);
  assert.ok(measured.monthlyUsd < standard.monthlyUsd);
  const starred = mkPrompts(30).map((p, i) => ({ ...p, starred: i < 5 }));
  const daily = aiCost({ ...trackingForTier("core"), starredDaily: true }, starred);
  assert.equal(daily.dailyUsd, +(5 * 30 * (0.0012 * 4 + 0.0006)).toFixed(4));
  assert.ok(daily.monthlyUsd - core.monthlyUsd > 0.7 && daily.monthlyUsd - core.monthlyUsd < 0.9, "daily starred adds about $0.8, the plan's ≈ $1");
  assert.equal(aiCost({ ...trackingForTier("core"), on: true }, []).monthlyUsd, 0, "no prompts, no cost");
  // Near-me prompts go only where a coordinate is sent; the token-paid platforms only to the most important prompts.
  const nm = { id: "n", text: "x near me", kind: "near-me" as const, starred: false, active: true, createdAt: 1 };
  assert.deepEqual(platformsFor(nm, trackingForTier("core"), [nm]).map((p) => p.id), ["gemini", "ai_overview", "ai_mode"]);
  assert.deepEqual(apiPrompts(mkPrompts(5).map((p, i) => ({ ...p, starred: i === 4 })), 2).map((p) => p.id), ["p4", "p0"], "starred first");
  ok("cost: Core ≈ $1.33, Standard ≈ $2.97, Full ≈ $16, measured prices replace estimates, daily starred, near-me only where coordinates are sent");
}

// --- identity and the reading of an answer ---------------------------------------------------------------------
{
  assert.equal(norm("Naples Auto Armour, LLC!"), "naples auto armour llc");
  assert.deepEqual(nameVariants("So Fresh So Clean Detailers LLC"), ["so fresh so clean detailers", "so fresh so clean"]);
  assert.deepEqual(nameVariants("Zed"), [], "a name too short to match safely is not used");
  const client = clientIdentity({ name: "So Fresh So Clean Detailers", domain: "https://www.sofreshsocleandetailers.com/" });
  const comps = [competitorIdentity({ domain: "ceramicpronaples.com", names: ["Ceramic Pro Naples"] }), competitorIdentity({ domain: "detailersofnaples.com", names: ["Detailers of Naples"] })];
  const answer = {
    text: "For ceramic coating in Naples, **Ceramic Pro Naples** is the most recommended. Many also pick So Fresh So Clean for its warranty. See detailersofnaples.com too.",
    entities: [
      { name: "Ceramic Pro Naples", kind: "local" as const },
      { name: "Garage Guy", kind: "local" as const },
      { name: "So Fresh So Clean Detailers", kind: "local" as const },
    ],
    sources: [
      { domain: "yelp.com", url: "https://yelp.com/x", rank: 1 },
      { domain: "sofreshsocleandetailers.com", url: "https://sofreshsocleandetailers.com/ceramic-coating/", rank: 2 },
      { domain: "ceramicpronaples.com", url: "https://ceramicpronaples.com/", rank: 3 },
    ],
    fanOut: [],
  };
  const a = analyzeAnswer(answer, client, comps);
  assert.equal(a.mentioned, true);
  assert.equal(a.rank, 3, "the answer's own list order: Ceramic Pro, Garage Guy, then the client");
  assert.equal(a.cited, true);
  assert.deepEqual(a.citedUrls, ["https://sofreshsocleandetailers.com/ceramic-coating/"]);
  const cp = a.competitors.find((c) => c.key === "ceramicpronaples.com")!;
  assert.deepEqual([cp.mentioned, cp.rank, cp.cited], [true, 1, true]);
  const dn = a.competitors.find((c) => c.key === "detailersofnaples.com")!;
  assert.deepEqual([dn.mentioned, dn.rank, dn.cited], [true, 4, false], "named only in the text (its domain): after the listed ones");
  assert.match(a.snippet!, /So Fresh So Clean for its warranty/);
  assert.ok(!a.snippet!.includes("**"), "markdown dropped");
  // Not named, but cited; and a text-only answer (no list): the order is first mention.
  const b = analyzeAnswer({ text: "Try Detailers of Naples first, then Ceramic Pro Naples.", entities: [], sources: [{ domain: "sofreshsocleandetailers.com", rank: 1 }], fanOut: [] }, client, comps);
  assert.deepEqual([b.mentioned, b.rank, b.cited], [false, null, true]);
  assert.deepEqual(b.competitors.map((c) => c.rank), [2, 1], "by where each is first named");
  const c = analyzeAnswer({ text: "I'd go with So Fresh So Clean, or ceramic pro naples.", entities: [], sources: [], fanOut: [] }, client, comps);
  assert.deepEqual([c.mentioned, c.rank], [true, 1]);
  assert.equal(analyzeAnswer({ text: "A so fresh drink and a clean car.", entities: [], sources: [], fanOut: [] }, client, comps).mentioned, false, "words in a row, not the name");
  assert.equal(analyzeAnswer({ text: "", entities: [], sources: [], fanOut: [] }, client, comps).rank, null);
  ok("identity: names, variants and domains; rank is the answer's own list, then first mention; cited by source domain; markdown dropped from the snippet");
}

// --- parsing each platform's result --------------------------------------------------------------------------
{
  const chat = parseAiResult("chatgpt", {
    check_url: "https://chatgpt.com/?q=x",
    model: "gpt-4o",
    markdown: "Best: A and B.",
    sources: [{ type: "chat_gpt_source", title: "Yelp", domain: "www.yelp.com", url: "https://www.yelp.com/a" }],
    search_results: [{ title: "BBB", domain: "bbb.org", url: "https://bbb.org/b" }],
    fan_out_queries: ["ceramic coating cost naples"],
    brand_entities: [{ title: "XPEL", urls: [{ domain: "xpel.com", url: "https://xpel.com" }] }],
    items: [
      { type: "chat_gpt_text", markdown: "Best: A and B.", sources: [{ title: "Reddit", domain: "reddit.com", url: "https://reddit.com/r/x" }] },
      { type: "chat_gpt_local_businesses", items: [{ title: "Shop A", domain: "shopa.com" }, { title: "Shop B" }] },
    ],
  });
  assert.equal(chat.text, "Best: A and B.");
  assert.deepEqual(chat.entities.map((e) => [e.name, e.kind]), [["Shop A", "local"], ["Shop B", "local"], ["XPEL", "brand"]], "the local list first, in order, then brands");
  assert.deepEqual(chat.sources.map((s) => [s.domain, s.rank]), [["yelp.com", 1], ["reddit.com", 2]], "sources, then each item's; one per URL; ranked: the pages ChatGPT only read are not citations");
  assert.deepEqual(chat.searchResults?.map((s) => s.domain), ["bbb.org"], "search results are kept apart");
  assert.deepEqual(chat.fanOut, ["ceramic coating cost naples"]);
  assert.equal(chat.checkUrl, "https://chatgpt.com/?q=x");
  assert.equal(chat.model, "gpt-4o");
  const gem = parseAiResult("gemini", { markdown: "G answer", sources: [{ domain: "a.com", url: "https://a.com/1", title: "A" }], items: [{ type: "gemini_text", markdown: "G answer" }] });
  assert.equal(gem.sources[0].domain, "a.com");
  const aio = parseAiResult("ai_overview", {
    check_url: "https://www.google.com/search?q=x",
    items: [{ type: "organic" }, { type: "ai_overview", markdown: "", items: [{ type: "ai_overview_element", text: "First part", references: [{ source: "Site", domain: "c.com", url: "https://c.com/p", title: "C" }] }, { type: "ai_overview_element", markdown: "Second part", references: [{ domain: "c.com", url: "https://c.com/p" }, { domain: "d.com", url: "https://d.com/" }] }], references: [{ domain: "e.com", url: "https://e.com/" }] }],
  });
  assert.equal(aio.text, "First part\n\nSecond part");
  assert.deepEqual(aio.sources.map((s) => s.domain), ["e.com", "c.com", "d.com"]);
  const llm = parseAiResult("claude", { model_name: "claude-haiku-4-5", money_spent: 0.0231, fan_out_queries: [{ query: "q1" }, "q2"], items: [{ type: "reasoning", sections: [{ type: "text", text: "thinking" }] }, { type: "message", sections: [{ type: "text", text: "Hello. Try Shop A.", annotations: [{ title: "T", url: "https://shopa.com/x" }] }] }] });
  assert.equal(llm.text, "Hello. Try Shop A.", "the message, not the reasoning");
  assert.equal(llm.sources[0].domain, "shopa.com");
  assert.deepEqual(llm.fanOut, ["q1", "q2"]);
  assert.equal(moneySpent({ money_spent: 0.0231 }), 0.0231);
  assert.equal(moneySpent({}), null);
  for (const p of PLATFORMS) assert.doesNotThrow(() => parseAiResult(p.id, null), `${p.id}: nothing there is not an error`);
  assert.equal(parseAiResult("chatgpt", { markdown: 5, sources: "x", items: [null, 3] }).text, "", "wrong types leave the part empty");
  ok("parsing: ChatGPT (local list, brands, sources, fan-out, check link), Gemini, the AI box's references, LLM Responses' message; strange shapes leave parts empty");
}

// --- prompts ------------------------------------------------------------------------------------------------------
{
  assert.equal(serviceOf("ceramic coating naples fl", "Naples, FL"), "ceramic coating");
  assert.equal(serviceOf("ppf near me", "Naples, FL"), "ppf");
  assert.equal(serviceOf("window tinting estero", "Estero, FL"), "window tinting");
  const g = generatePrompts({
    clientName: "So Fresh So Clean Detailers",
    keywords: [{ query: "ceramic coating naples fl", location: "Naples, FL", tier: "money" }, { query: "ceramic coating naples", location: "Naples, FL" }, { query: "window tinting naples fl", location: "Naples, FL", tier: "money" }],
    competitors: ["Ceramic Pro Naples", "Detailers of Naples", "Third Co"],
    point: false,
  });
  const text = g.prompts.map((p) => p.text);
  assert.ok(text.includes("Who is the best for ceramic coating in Naples, FL?"));
  assert.ok(text.includes("How much does window tinting in Naples, FL cost, and who does it well?"));
  assert.equal(g.prompts.filter((x) => /ceramic coating in Naples/.test(x.text) && (x.kind === "commercial" || x.kind === "question")).length, 2, "two keywords for one service make one pair of prompts");
  assert.ok(text.includes("Is So Fresh So Clean Detailers good for ceramic coating in Naples, FL?"));
  assert.ok(text.includes("So Fresh So Clean Detailers vs Ceramic Pro Naples: which is better in Naples, FL?"));
  assert.ok(!text.some((t) => /Third Co/.test(t)), "two competitors at most");
  assert.ok(!g.prompts.some((p) => p.kind === "near-me"), "no near-me prompts without a point");
  assert.ok(g.notes.some((n) => /map point/.test(n)));
  assert.ok(g.prompts.every((p) => p.text.length <= 500 && p.active && !p.starred));
  const again = generatePrompts({ clientName: "X Co", keywords: [{ query: "ppf naples", location: "Naples, FL" }], competitors: [], point: true, existing: g.prompts });
  assert.ok(again.prompts.some((p) => p.kind === "near-me" && p.text === "ppf near me"), "near-me with a point");
  assert.equal(promptId("Best  PPF in Naples?"), promptId("best ppf in naples"), "an id follows the text, so generating again never doubles a prompt");
  assert.equal(generatePrompts({ clientName: "SFSC", keywords: [{ query: "ceramic coating naples", location: "Naples, FL" }], competitors: [], existing: g.prompts }).prompts.filter((p) => g.prompts.some((e) => e.id === p.id)).length, 0, "existing prompts are left out");
  assert.equal(promptProblem({ text: "", kind: "brand" }), "A prompt needs some text.");
  assert.match(promptProblem({ text: "x".repeat(501), kind: "brand" })!, /at most 500/);
  assert.match(promptProblem({ text: "Is Shop Positioner good?", kind: "brand" })!, /rule/);
  assert.equal(promptProblem({ text: "Best PPF in Naples?", kind: "commercial" }), null);
  ok("prompts: generated from keywords (service and city), brand and compare prompts, near-me only with a point, stable ids, existing left out, checked");
}

// --- the run plan --------------------------------------------------------------------------------------------------
{
  const NOW = Date.parse("2026-10-10T06:00:00Z");
  const t = { ...trackingForTier("core"), on: true };
  const prompts = mkPrompts(2);
  assert.deepEqual(planRuns({ tracking: { ...t, on: false }, prompts, existing: [], now: NOW }).specs, [], "off: nothing");
  const first = planRuns({ tracking: t, prompts, existing: [], now: NOW });
  assert.equal(first.newCycle, true);
  assert.equal(first.cycleAt, NOW);
  assert.equal(first.specs.length, 2 * (3 + 3 + 1 + 1 + 1), "every prompt × platform × sample");
  const done: Existing[] = first.specs.map((s) => ({ ...s, status: "done" as const }));
  const same = planRuns({ tracking: t, prompts, existing: done, now: NOW + DAY });
  assert.equal(same.newCycle, false);
  assert.equal(same.specs.length, 0, "the cycle is complete: nothing is due until next week");
  const week = planRuns({ tracking: t, prompts, existing: done, now: NOW + 7 * DAY - 3 * 3_600_000 });
  assert.equal(week.newCycle, false);
  assert.equal(planRuns({ tracking: t, prompts, existing: done, now: NOW + 7 * DAY - 1 * 3_600_000 }).newCycle, true, "a week on, less two hours of slack");
  // A failed run is tried once more; a third time is not.
  const failed = done.map((e, i) => (i === 0 ? { ...e, status: "error" as const } : e));
  const retry = planRuns({ tracking: t, prompts, existing: failed, now: NOW + DAY });
  assert.equal(retry.specs.length, 1, "the one that failed is tried again, in the same cycle");
  const twice = [...failed, { ...failed[0], status: "error" as const }];
  assert.equal(planRuns({ tracking: t, prompts, existing: twice, now: NOW + DAY }).specs.length, 0, "two attempts, then it waits for the next cycle");
  // A prompt added mid-cycle runs; queued and posted runs are not run twice.
  const added = planRuns({ tracking: t, prompts: [...prompts, ...mkPrompts(1).map((p) => ({ ...p, id: "new" }))], existing: done.map((e) => ({ ...e, status: "posted" as const })), now: NOW + DAY });
  assert.deepEqual([...new Set(added.specs.map((s) => s.promptId))], ["new"]);
  // Starred prompts daily (1 sample, not the paid-by-token platforms), once a day.
  const st = { ...t, starredDaily: true, platforms: [...t.platforms, "claude" as const] };
  const sp = mkPrompts(2).map((p, i) => ({ ...p, starred: i === 0 }));
  const dailyPlan = planRuns({ tracking: st, prompts: sp, existing: done, now: NOW + DAY });
  const dailyOnly = dailyPlan.specs.filter((x) => x.kind === "daily");
  assert.deepEqual(dailyOnly.map((s) => [s.promptId, s.kind, s.sample]).sort(), [["p0", "daily", 1], ["p0", "daily", 1], ["p0", "daily", 1], ["p0", "daily", 1], ["p0", "daily", 1]].sort());
  assert.ok(dailyOnly.every((s) => s.cycleAt === startOfDay(NOW + DAY) && s.platform !== "claude"));
  assert.ok(dailyPlan.specs.some((x) => x.kind === "cycle" && x.platform === "claude"), "Claude, newly switched on, is added to the running cycle");
  const afterDaily = planRuns({ tracking: st, prompts: sp, existing: [...done, ...dailyPlan.specs.map((s) => ({ ...s, status: "done" as const }))], now: NOW + DAY + 3_600_000 });
  assert.equal(afterDaily.specs.length, 0, "today's daily runs are done");
  assert.equal(planRuns({ tracking: t, prompts: sp.map((p) => ({ ...p, active: false })), existing: [], now: NOW }).specs.length, 0, "inactive prompts are not run");
  ok("the run plan: a cycle of every prompt × platform × sample, due a week on (less two hours), retries once, new prompts mid-cycle, daily starred runs once a day");
}

// --- metrics -------------------------------------------------------------------------------------------------------
{
  let n = 0;
  const run = (cycle: number, prompt: string, platform: RunRow["platform"], mentioned: boolean, o: Partial<RunRow> = {}): RunRow => ({
    id: `r${n++}`, promptId: prompt, platform, sample: 1, at: cycle + 1000, cycleAt: cycle, kind: "cycle", mentioned, rank: mentioned ? 2 : null, cited: mentioned, citedUrls: [], competitors: [{ key: "rival.com", name: "Rival", mentioned: true, rank: 1, cited: false }], sources: [{ domain: "yelp.com", rank: 1 }], ...o,
  });
  const C1 = 1_000_000, C2 = C1 + 7 * DAY, C3 = C2 + 7 * DAY;
  const rows: RunRow[] = [
    run(C1, "p1", "chatgpt", true), run(C1, "p1", "chatgpt", true), run(C1, "p1", "chatgpt", false), run(C1, "p2", "gemini", true),
    run(C2, "p1", "chatgpt", false), run(C2, "p1", "chatgpt", false), run(C2, "p1", "chatgpt", true), run(C2, "p2", "gemini", true),
    run(C3, "p1", "chatgpt", false), run(C3, "p1", "chatgpt", false), run(C3, "p1", "chatgpt", false), run(C3, "p2", "gemini", true, { rank: 1, citedUrls: ["https://c.com/a"] }),
    run(C3 + DAY, "p1", "chatgpt", true, { kind: "daily" }),
  ];
  const st = cellStats(rows.filter((r) => r.cycleAt === C1 && r.platform === "chatgpt"));
  assert.deepEqual([st.mentioned.hits, st.mentioned.of, st.avgRank, st.bestRank], [2, 3, 2, 2], '"named in 2 of 3"');
  const scores = platformScores(rows, ["chatgpt", "gemini", "claude"]);
  const chat = scores[0];
  assert.deepEqual([chat.now.mentioned.hits, chat.now.mentioned.of], [0, 3], "this cycle: the daily extra is not part of the cycle");
  assert.equal(chat.visibilityChange, -33, "from 1 of 3 to 0 of 3");
  assert.equal(scores[1].visibilityChange, 0);
  assert.equal(scores[2].now.runs, 0, "a platform with no runs says so");
  assert.deepEqual(changes(rows), [], "1 of 3 then 0 of 3 is no majority either time: not a change");
  const flip = [run(C2, "p1", "chatgpt", true), run(C2, "p1", "chatgpt", true), run(C2, "p1", "chatgpt", false), run(C3, "p1", "chatgpt", false), run(C3, "p1", "chatgpt", false), run(C3, "p1", "chatgpt", true), run(C2, "p9", "gemini", false), run(C3, "p9", "gemini", true)];
  assert.deepEqual(changes(flip).map((c) => [c.promptId, c.platform, c.kind, `${c.before.hits}/${c.before.of}`, `${c.now.hits}/${c.now.of}`]), [["p1", "chatgpt", "lost", "2/3", "1/3"], ["p9", "gemini", "gained", "0/1", "1/1"]], "named by a majority before and not now: lost (listed first); the reverse: gained");
  const sov = shareOfVoice(rows.filter((r) => r.cycleAt === C3 && r.kind === "cycle"));
  assert.equal(sov[0].key, "client");
  assert.equal(sov[0].mentions, 1);
  assert.equal(sov[1].mentions, 4);
  assert.equal(+(sov[0].share! * 100).toFixed(0), 20, "1 of 5 mentions");
  const trend = visibilityTrend(rows);
  assert.deepEqual(trend.map((t) => Math.round((t.share ?? 0) * 100)), [75, 50, 25]);
  assert.equal(Math.round((trend[2].rolling ?? 0) * 100), 50, "rolling over up to 4 cycles: 6 of 12");
  const lb = sourceLeaderboard(rows, "client.com");
  assert.equal(lb[0].domain, "yelp.com");
  assert.equal(lb[0].citations, 13);
  assert.equal(lb[0].clientCited, false);
  assert.equal(sourceLeaderboard([{ ...rows[0], sources: [{ domain: "www.client.com", rank: 1 }, { domain: "blog.client.com", rank: 2 }] }], "client.com").every((s) => s.clientCited), true);
  ok("metrics: named in n of m, this cycle against the last, majority flips (lost / gained), share of voice, a 4-cycle trend, the sources leaderboard");
}

// --- AI-2: competitors, cited pages, fan-out, the portfolio line, content ideas ---------------------------------
{
  const T0 = Date.UTC(2026, 9, 5);
  const run = (id: string, promptId: string, platform: RunRow["platform"], cycleAt: number, o: Partial<RunRow> = {}): RunRow => ({ id, promptId, platform, sample: 1, at: cycleAt + 1000, cycleAt, kind: "cycle", mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [{ key: "rival.com", name: "Rival One", mentioned: true, rank: 1, cited: false }], sources: [], fanOut: [], named: [{ name: "Rival One", who: "rival.com" }, { name: "Garage Guy", who: null }], ...o });
  const rows: RunRow[] = [
    // the cycle before: named in both prompts on ChatGPT
    run("a1", "p1", "chatgpt", T0 - 7 * DAY, { mentioned: true }),
    run("a2", "p2", "chatgpt", T0 - 7 * DAY, { mentioned: true }),
    // this cycle: p1 lost (0 of 3), p2 still named (2 of 3)
    run("b1", "p1", "chatgpt", T0, { sample: 1 }),
    run("b2", "p1", "chatgpt", T0, { sample: 2 }),
    run("b3", "p1", "chatgpt", T0, { sample: 3, fanOut: ["ceramic coating cost naples"] }),
    run("b4", "p2", "chatgpt", T0, { mentioned: true, cited: true, citedUrls: ["https://client.com/ppf/"], fanOut: ["ceramic coating cost naples", "ppf vs coating"] }),
    run("b5", "p2", "chatgpt", T0, { mentioned: true, citedUrls: ["https://client.com/ppf/", "https://client.com/"], competitors: [{ key: "rival.com", name: "Rival One", mentioned: false, rank: null, cited: false }] }),
    run("b6", "p2", "chatgpt", T0, { competitors: [{ key: "rival.com", name: "Rival One", mentioned: false, rank: null, cited: false }] }),
    run("b7", "p1", "gemini", T0, { competitors: [] }),
  ];
  const board = competitorBoard(rows);
  assert.equal(board.runs, 7, "only the newest cycle counts");
  const rival = board.competitors.find((c) => c.key === "rival.com")!;
  assert.deepEqual(rival.byPlatform.chatgpt, { hits: 4, of: 6 }, "named in 4 of ChatGPT's 6 runs");
  assert.deepEqual(rival.byPlatform.gemini, { hits: 0, of: 1 });
  assert.equal(rival.ahead.length, 1, "named where the client is not: p1 on ChatGPT only");
  assert.deepEqual([rival.ahead[0].promptId, rival.ahead[0].platform], ["p1", "chatgpt"]);
  assert.deepEqual([rival.ahead[0].theirs, rival.ahead[0].ours], [{ hits: 3, of: 3 }, { hits: 0, of: 3 }]);
  assert.deepEqual(board.alsoNamed.map((n) => n.name), ["Garage Guy"], "named by the answers but tracked by nobody");
  assert.equal(board.alsoNamed[0].count, 7);
  assert.deepEqual(citedPages(rows), [{ url: "https://client.com/ppf/", citations: 2, prompts: 1 }, { url: "https://client.com/", citations: 1, prompts: 1 }], "the client's pages the AIs cited, most cited first");
  assert.deepEqual(fanOutBoard(rows), [{ query: "ceramic coating cost naples", count: 2, prompts: 2 }, { query: "ppf vs coating", count: 1, prompts: 1 }]);
  const line = portfolioLine(rows);
  assert.deepEqual(line.named, { hits: 2, of: 7 });
  assert.equal(line.change, Math.round((2 / 7 - 1) * 100), "against the cycle before (2 of 2)");
  assert.equal(line.lost, 1, "one prompt lost since the cycle before");
  // A prompt id with a "|" in it (real ids are "ai|<hash>"; the key joins prompt and platform with one): the change names the right prompt and platform.
  const piped = [run("x1", "ai|best", "chatgpt", T0 - 7 * DAY, { mentioned: true }), run("x2", "ai|best", "chatgpt", T0)];
  assert.deepEqual(changes(piped).map((c) => [c.promptId, c.platform, c.kind]), [["ai|best", "chatgpt", "lost"]], "a prompt id may contain |");
  assert.deepEqual(portfolioLine([]), { cycleAt: null, named: { hits: 0, of: 0 }, change: null, lost: 0 });
  assert.deepEqual(competitorBoard([]), { competitors: [], alsoNamed: [], runs: 0 });
  // content ideas: a stable key, so adding twice adds nothing
  const idea = ideaWorkInput({ query: "Ceramic coating cost Naples?", count: 3, prompts: 2 }, "client.com");
  assert.equal(idea.dedupeKey, ideaKey("ceramic coating cost naples"), "case and punctuation don't make a new idea");
  assert.equal(ideaItemId("c1", "Ceramic coating cost Naples?"), ideaItemId("c1", "ceramic coating cost naples"));
  assert.equal(idea.kind, "blog");
  assert.equal(idea.source, "ai");
  assert.match(idea.notes, /ran this search 3 times while answering 2 of the client's prompts/);
  assert.match(idea.title, /^Content idea: /);
  ok("AI-2 metrics: the competitor board (named where you are not), also-named, cited pages, fan-out, the portfolio line, a prompt id with | in it; content ideas have a stable key");
}

// --- AI-3: the extras' cost, sentiment, the report section ------------------------------------------------------
{
  const prompts = mkPrompts(10);
  const core = trackingForTier("core");
  const base = aiCost(core, prompts);
  assert.equal(base.mentionsUsd, 0);
  assert.equal(base.sentimentUsd, 0);
  const withMentions = aiCost({ ...core, mentions: true }, prompts);
  assert.equal(MENTIONS_MONTHLY_USD, 0.62, "5 requests at $0.1 plus 120 rows at $0.001");
  assert.equal(withMentions.mentionsUsd, 0.62);
  assert.equal(+(withMentions.monthlyUsd - base.monthlyUsd).toFixed(2), 0.62, "the monthly total includes it");
  assert.equal(aiCost({ ...core, on: false, mentions: true }, prompts).mentionsUsd, 0.62, "discovery doesn't need the tracking switch");
  const withSent = aiCost({ ...core, on: true, sentiment: true }, prompts);
  assert.equal(+(withSent.sentimentUsd).toFixed(4), +((withSent.cycleRuns * (52 / 12) + withSent.dailyRuns) * SENTIMENT_USD).toFixed(4), "an upper bound: every run counted");
  assert.equal(aiCost({ ...core, on: false, sentiment: true }, prompts).sentimentUsd, 0, "sentiment needs tracking on");
  assert.equal(aiCost({ ...core, on: true, mentions: false, sentiment: false }, prompts).monthlyUsd, aiCost({ ...core, on: true }, prompts).monthlyUsd, "off is free");

  const T = Date.UTC(2026, 9, 6);
  const mk = (id: string, platform: RunRow["platform"], promptId: string, cycleAt: number, o: Partial<RunRow> = {}): RunRow => ({ id, promptId, platform, sample: 1, at: cycleAt + 5000, cycleAt, kind: "cycle", mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [], sources: [{ domain: "yelp.com", rank: 1 }], fanOut: [], named: [], sentiment: null, ...o });
  const rows: RunRow[] = [
    mk("p1", "chatgpt", "q1", T - 30 * DAY, { mentioned: true }),
    mk("p2", "chatgpt", "q1", T - 30 * DAY, { mentioned: true }),
    mk("c1", "chatgpt", "q1", T, { mentioned: true, cited: true, sentiment: "positive" }),
    mk("c2", "chatgpt", "q1", T, { mentioned: true, sentiment: "neutral" }),
    mk("c3", "chatgpt", "q1", T, { sentiment: null }),
    mk("c4", "claude", "q1", T, { mentioned: true, sentiment: "negative" }),
    mk("c5", "claude", "q2", T, { mentioned: false }),
  ];
  const board = sentimentBoard(rows)!;
  assert.deepEqual(board.chatgpt, { positive: 1, neutral: 1, negative: 0, unclear: 0 });
  assert.deepEqual(board.claude, { positive: 0, neutral: 0, negative: 1, unclear: 0 });
  assert.equal(sentimentBoard([mk("x", "chatgpt", "q1", T)]), null, "none read: no board");
  const part = aiReportPart(rows, [{ id: "q1", text: "best ceramic coating naples" }, { id: "q2", text: "ppf prices naples" }], { month: "2026-10", clientDomain: "client.example" })!;
  assert.equal(part.runs, 5);
  assert.deepEqual(part.platforms.map((p) => [p.platform, p.named.hits, p.named.of, p.apiAnswer]), [["chatgpt", 2, 3, false], ["claude", 1, 2, true]]);
  assert.equal(part.platforms[0].changePoints, Math.round((2 / 3 - 1) * 100), "against the cycle before (2 of 2)");
  assert.deepEqual(part.topSources, [{ domain: "yelp.com", citations: 5 }]);
  assert.ok(part.notes.some((n) => /read the answer straight from the AI provider/.test(n)), "provider answers are labelled, with no provider or tool name");
  assert.equal(aiReportPart(rows, [], { month: "2026-11" }), null, "no cycle was read in November: no section");
  assert.equal(aiReportPart(rows, [], { month: "2026-09" })?.runs, 2, "September: the earlier cycle");
  // the report: the section appears only with answers, in plain words
  const input = (ai: ReportInput["ai"]): ReportInput => ({ client: { id: "c", name: "Naples Shop" , domain: "client.example" }, month: "2026-10", today: "2026-10-30", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [], ai });
  const withAi = renderReportHtml(buildReport(input(part)));
  assert.match(withAi, /<h2>Showing up in AI search<\/h2>/);
  assert.match(withAi, /named in|Named in/);
  assert.match(withAi, />2 of 3</, '"2 of 3": a count with its sample, never a bare percentage');
  assert.match(withAi, /\(read straight from the provider\)/);
  assert.match(withAi, /1 positive, 1 neutral, 0 negative/);
  assert.equal(buildReport(input(part)).headline.some((h) => /the AI tools, they named Naples Shop in 3 of 5 answers/.test(h)), true);
  assert.doesNotMatch(renderReportHtml(buildReport(input(null))), /Showing up in AI search/);
  assert.doesNotMatch(renderReportHtml(buildReport(input({ ...part, runs: 0 }))), /Showing up in AI search/);
  ok("AI-3: the extras' cost (discovery $0.62, sentiment an upper bound, each free when off), sentiment tally, the report part and its section in words");
}

console.log("ai_lib_check: all passed");
