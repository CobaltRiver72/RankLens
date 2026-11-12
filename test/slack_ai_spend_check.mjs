// The Slack bot's own ChatGPT (OpenAI) cost (2026-11-12, Kalraj: "I asked for the ChatGPT spend, not the DataForSEO ChatGPT checker").
// Each OpenAI call's real cost is kept by day (slack_ai_usage); bot_ai_spend and Settings → Slack bot read it; a ChatGPT-cost question forces it.
// Run: node test/slack_ai_spend_check.mjs
import assert from "node:assert/strict";
import { openSlackStore } from "../server/slackStore.mjs";
import { createSlackTools, monthContext } from "../server/slackTools.mjs";
import { wantsAiSpend, aiSpendSummary } from "../server/slackBot.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-11-12T20:00:00Z");
const { store } = await openSlackStore(":memory:");
store.addAiUsage({ day: "2026-10-30", usd: 0.5, tokensIn: 1000, tokensOut: 100 });
store.addAiUsage({ day: "2026-11-11", usd: 0.0021 });
store.addAiUsage({ day: "2026-11-12", usd: 0.0013 });
store.addAiUsage({ day: "2026-11-12", usd: 0.0007 });
store.addAiUsage({ day: "bad", usd: 9 });
const rows = store.aiUsage();
assert.deepEqual(rows.map((r) => [r.day, r.calls]), [["2026-10-30", 1], ["2026-11-11", 1], ["2026-11-12", 2]], "kept by day, calls counted, a bad day is ignored");
const s = aiSpendSummary(rows, monthContext(NOW));
assert.deepEqual(s.today, { usd: 0.002, calls: 2 });
assert.deepEqual(s.thisMonth, { usd: 0.0041, calls: 3 });
assert.deepEqual(s.lastMonth, { usd: 0.5, calls: 1 });
assert.equal(s.since, "2026-10-30");
ok("each call's cost is added to its day; today, this month, last month and since add up");

const tools = createSlackTools({ handlers: {}, store, listClients: async () => [], readReport: async () => null, now: () => NOW });
assert.ok(tools.definitions.some((d) => d.function.name === "bot_ai_spend"));
const out = await tools.run("bot_ai_spend", {}, { fromName: "Kalraj", fromSlackId: "U1", text: "x" });
const j = JSON.parse(out.text);
assert.equal(out.wrote, false);
assert.match(j.what, /Not DataForSEO/);
assert.equal(j.today.dollars, "$0.0020");
assert.equal(j["November 2026"].aiCalls, 3);
assert.equal(j["October 2026"].dollars, "$0.5000");
ok("bot_ai_spend answers with the bot's own cost, says it is not DataForSEO, writes nothing");

for (const t of ["Check How much ChatGPT spent?", "how much did openai cost this month", "what's the GPT bill", "how much have you... the bot spent on tokens?"]) assert.equal(wantsAiSpend(t), true, t);
for (const t of ["how much did the ChatGPT visibility checks cost?", "what did dataforseo cost", "what should Naveed work on", "send the 407 report"]) assert.equal(wantsAiSpend(t), false, t);
ok("a ChatGPT / OpenAI cost question forces bot_ai_spend; the DataForSEO ChatGPT checker and other questions do not");
{
  const { store: fresh } = await openSlackStore(":memory:");
  fresh.addAiUsage({ day: "2026-11-12", usd: 0.0015 });
  const t2 = createSlackTools({ handlers: {}, store: fresh, listClients: async () => [], readReport: async () => null, now: () => NOW });
  const k = JSON.parse((await t2.run("bot_ai_spend", {}, { fromName: "K", fromSlackId: "U1", text: "x" })).text);
  assert.match(k["October 2026"], /^not counted/, "a month before counting started is 'not counted', never $0");
  ok("a month before counting started says 'not counted', not $0");
}
console.log("slack_ai_spend_check: all passed");
