// Fix 15 (PM, 2026-11-13): the AI rule of Fix 11 also holds for "Since we started" and "Year in review". A client whose package shows no AI data gets no AI part,
// number, word, work line or chart in either; a client with AI keeps all of it. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_since_year_ai_check.ts
import assert from "node:assert/strict";
import { buildSinceReport, renderSinceHtml } from "../src/lib/report/since.ts";
import { buildYearReport, renderYearHtml } from "../src/lib/report/year.ts";
import { hasAiTrace } from "../src/lib/report/aiOff.ts";
import { assemble, type Snapshot } from "../src/lib/report/snapshot.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const client = { id: "c1", name: "Demo Shop", domain: "demo-shop.invalid" };
const ai = (hits: number, of: number) => ({
  day: "2026-10-05", source: "RankLens AI checks", runs: of, named: { hits, of }, cited: { hits: 0, of }, rank: null,
  platforms: [{ platform: "chatgpt", label: "ChatGPT", named: { hits, of }, cited: { hits: 0, of }, apiAnswer: true }],
  answers: [{ promptId: "p1", platform: "chatgpt", promptText: "Who is best for tint?", mentioned: hits > 0, rank: null, cited: false, snippet: "ChatGPT said Demo Shop." }],
}) as never;
const snap = (kind: "baseline" | "now" | "month", asOf: string, o: { aiHits: number; month?: string }): Snapshot =>
  assemble({ kind, day: asOf, ...(o.month ? { month: o.month } : {}) } as never, client, {
    search: { period: { start: "2026-09-01", end: "2026-09-28" }, days: 28, clicks: 100, impressions: 2000, ctr: 0.05, position: 12, topQueries: [], source: "Google Search Console" } as never,
    ai: ai(o.aiHits, 10),
    gaps: ["AI answers were read for only one round.", "Search Console had 2 missing days."],
  } as never, Date.parse(`${asOf}T10:00:00Z`));
const base = snap("baseline", "2026-09-01", { aiHits: 1 });
const now = snap("now", "2026-11-13", { aiHits: 5 });
const work = [
  { id: "w1", projectId: "c1", kind: "audit", title: "AI review", status: "done", doneOn: "2026-10-08", clientLine: "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop." },
  { id: "w2", projectId: "c1", kind: "ai-sources", title: "Sources", status: "done", doneOn: "2026-10-09" },
  { id: "w3", projectId: "c1", kind: "gmb-categories", title: "Update categories", status: "done", doneOn: "2026-10-10" },
] as never;
const words = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const aiWords = (html: string) => (words(html).match(/\bAI\b|ChatGPT|Gemini|Perplexity|AI answers|AI tools|AI search/g) ?? []);

// --- Since we started ---
const on = buildSinceReport({ client, startedOn: "2026-09-01", baselineId: 1, baseline: base, now, work, aiInReport: true });
const off = buildSinceReport({ client, startedOn: "2026-09-01", baselineId: 1, baseline: base, now, work, aiInReport: false });
assert.ok(aiWords(renderSinceHtml(on)).length > 0, "a client with AI keeps the AI part");
assert.match(words(renderSinceHtml(on)), /Showing up in AI search/);
assert.deepEqual(aiWords(renderSinceHtml(off)), [], "Since we started: no AI word for an AI-off client");
assert.equal(off.aiOff, true);
assert.equal(off.baseline.ai, null);
assert.equal(off.now.ai, null);
assert.equal(off.figures.aiNamed.baseOf, 0, "no AI figure is worked out");
assert.ok(![...off.headline, ...off.notes].some(hasAiTrace), "no AI headline line or note");
assert.ok(off.workGroups.flatMap((g) => g.items).every((w) => !hasAiTrace(w.line) && w.kind !== "ai-sources"), "no AI work line");
assert.ok(off.workGroups.flatMap((g) => g.items).some((w) => w.kind === "gmb-categories"), "other work stays");
assert.equal(base.ai !== null, true, "the stored snapshot is not changed");
assert.equal(buildSinceReport({ client, startedOn: "2026-09-01", baselineId: 1, baseline: base, now, work }).aiOff, undefined, "no flag: the report is as before");
ok("Since we started: an AI-off client gets no AI figure, headline line, note, work line or section; an AI client keeps them");

// --- Year in review ---
const months = [snap("month", "2026-09-30", { aiHits: 2, month: "2026-09" }), snap("month", "2026-10-31", { aiHits: 6, month: "2026-10" })];
const yOn = buildYearReport({ client, startedOn: "2026-09-01", baseline: base, summaries: months, aiInReport: true });
const yOff = buildYearReport({ client, startedOn: "2026-09-01", baseline: base, summaries: months, aiInReport: false });
assert.match(words(renderYearHtml(yOn)), /AI named/, "a client with AI keeps the AI column");
assert.deepEqual(aiWords(renderYearHtml(yOff)), [], "Year in review: no AI word for an AI-off client");
assert.ok(!/AI named|AI answers naming/.test(renderYearHtml(yOff)), "no AI column or chart");
assert.ok(![...yOff.headline, ...yOff.notes, ...yOff.wins.map((w) => w.text)].some(hasAiTrace));
assert.ok(yOff.series.every((t) => t.aiNamedPct == null) && (yOff.baseline?.aiNamedPct ?? null) == null);
assert.ok(yOn.series.some((t) => t.aiNamedPct != null));
ok("Year in review: an AI-off client gets no AI column, chart, win, note or word; an AI client keeps them");
console.log("report_since_year_ai_check: passed");
