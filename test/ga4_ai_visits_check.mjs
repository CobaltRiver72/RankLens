// Visits from AI assistants (F16): /api/ga4/channels/ai, the assistant names, a source tagged utm_source=chatgpt.com.
import assert from "node:assert/strict";
import { assistantName } from "../src/lib/ga4/referrers.ts";
import { makeFixture, START, END } from "./lib/ga4ChannelsFixture.mjs";

for (const [src, name] of [
  ["chatgpt.com", "ChatGPT"],
  ["chat.openai.com", "ChatGPT"],
  ["ChatGPT", "ChatGPT"],
  ["www.perplexity.ai", "Perplexity"],
  ["gemini.google.com", "Gemini"],
  ["copilot.microsoft.com", "Copilot"],
  ["bing copilot", "Copilot"],
  ["claude.ai", "Claude"],
  ["something.example", "something.example"],
]) assert.equal(assistantName(src), name, src);

const f = await makeFixture();
try {
  const b = (await f.get(`/api/ga4/channels/ai?client=p-1&start=${START}&end=${END}`)).body;
  const byName = Object.fromEntries(b.rows.map((r) => [r.assistant, r]));
  // ChatGPT: 1 a day from chatgpt.com/referral plus every third day tagged chatgpt.com/(not set): 28 + 9 or 10 days.
  assert.ok(byName.ChatGPT.sessions >= 28 + 9, "a link tagged utm_source=chatgpt.com still counts as ChatGPT");
  assert.deepEqual([...new Set(byName.ChatGPT.sources)], ["chatgpt.com"]);
  assert.equal(byName.Perplexity.sessions, 14);
  assert.equal(byName.Perplexity.leads, 14, "its click_call events");
  assert.equal(b.totals.sessions, byName.ChatGPT.sessions + byName.Perplexity.sessions);
  assert.equal(b.rows[0].assistant, "ChatGPT", "most visits first");
  assert.ok(b.pages.length >= 1 && b.pages.every((p) => p.sessions > 0));
  assert.ok(b.pages.find((p) => p.page === "precisionx.com/ppf"), "the pages they land on");
  assert.ok(b.previous && b.change, "this period against the one before");
  assert.ok(!JSON.stringify(b).includes("othershop"), "clients never mix");
  assert.deepEqual((await f.get(`/api/ga4/channels/ai?client=p-none`)).body, { ok: true, client: "p-none", connected: false });
} finally {
  f.close();
}
console.log("ga4_ai_visits_check: ok");
