// ---------------------------------------------------------------------------
// "Showing up in AI search" and "AI answers for your main searches" in the monthly client report.
//   - the first is the questions customers ask the AI tools (src/lib/ai/report.ts): per tool, named in X of Y answers against the month before, who the
//     answers name instead, and which of the client's pages they cite;
//   - the second is each tracked search typed to the AI tools and read off Google's own AI box (src/lib/ai/keywords.ts): named by X of Y tools, who they
//     named instead, whether Google showed an AI box, and the same against the month before.
// Never a bare percentage: always "X of Y". Brand checks (a question that names the client) are left out, as everywhere. A search with no answer behind it
// is not listed. Pure: the server reads the boards (server/aiApi.mjs `/api/ai/report-keywords`) and passes them in.
// ---------------------------------------------------------------------------

import { MIN_AI_READINGS, overviewWords, type OverviewCounts } from "../ai/sample.ts";
import type { AiReportPart } from "../ai/report.ts";
import type { KeywordBoard } from "../ai/keywords.ts";
import { platformLabel } from "../ai/keywords.ts";
import type { Rate } from "../ai/metrics.ts";
import { esc } from "./brand/parts.ts";
import { pageName } from "./brand/plain.ts";

export type AiOverviewWord = "shown-you" | "shown-other" | "none" | "unread" | null;

export interface AiKeywordRow {
  keyword: string;
  /** Named by how many of the places that answered this search (the AI tools and Google's AI box). */
  named: Rate;
  /** The same a month before (null: no answer then). */
  before: Rate | null;
  /** What Google's AI box did for this search: shown naming you, shown naming others, no AI box, a box nothing was kept of, or not checked. */
  overview: AiOverviewWord;
  overviewCounts?: OverviewCounts;
  sufficient?: boolean;
  /** Businesses the answers named instead of the client (most first, at most three). */
  instead: string[];
}
export interface AiKeywordsPart {
  overviewOn?: boolean;
  answersOn?: boolean;
  month: string;
  /** The AI tools asked (labels), Google's AI box among them when it was read. */
  tools: string[];
  rows: AiKeywordRow[];
  /** Over every search counted. */
  named: Rate;
  before: Rate | null;
}

/** The part from the board as of the month's end and the one as of the month before's end. Null when no counted search has an answer. */
export function buildAiKeywordsPart(now: KeywordBoard, before: KeywordBoard | null, o: { month: string; clientKey?: string }): AiKeywordsPart | null {
  const ck = o.clientKey ?? "client";
  const prev = new Map((before?.rows ?? []).map((r) => [r.keyword.trim().toLowerCase(), r]));
  const rows: AiKeywordRow[] = now.rows
    .filter((r) => (!r.brand && r.named.of > 0) || (r.samples?.overview.searches ?? 0) > 0)
    .map((r) => {
      const tally = new Map<string, { name: string; n: number }>();
      for (const read of Object.values(r.reads)) for (const x of read?.named ?? []) if (x.who !== ck && x.name.trim()) tally.set(x.name.trim().toLowerCase(), { name: x.name.trim(), n: (tally.get(x.name.trim().toLowerCase())?.n ?? 0) + 1 });
      const ov = r.overview?.state;
      const overview: AiOverviewWord = ov === "shown" ? (r.reads.ai_overview?.mentioned ? "shown-you" : "shown-other") : ov === "none" ? "none" : ov === "unread" ? "unread" : null;
      const b = prev.get(r.keyword.trim().toLowerCase());
      return { keyword: r.keyword, named: r.brand ? { hits: 0, of: 0 } : r.samples?.named ?? r.named, sufficient: !r.brand && (r.samples?.sufficient ?? false), overviewCounts: r.samples?.overview, before: b && !b.brand && (b.samples?.named.of ?? b.named.of) > 0 ? b.samples?.named ?? b.named : null, overview, instead: [...tally.values()].sort((a, c) => c.n - a.n || a.name.localeCompare(c.name)).slice(0, 3).map((x) => x.name) };
    });
  if (!rows.length) return null;
  const hits = rows.reduce((n, r) => n + r.named.hits, 0);
  const of = rows.reduce((n, r) => n + r.named.of, 0);
  const bRows = rows.filter((r) => r.before);
  return { month: o.month, tools: now.platforms.map(platformLabel), rows, named: { hits, of }, before: bRows.length ? { hits: bRows.reduce((n, r) => n + (r.before as Rate).hits, 0), of: bRows.reduce((n, r) => n + (r.before as Rate).of, 0) } : null };
}

const x = (r: Rate) => `${r.hits} of ${r.of}`;
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

/** The headline lines these two parts give the report's opening. */
export function aiHeadline(ai: AiReportPart | null | undefined, k: AiKeywordsPart | null | undefined, client: string): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  if (ai) {
    const hits = ai.platforms.reduce((n, p) => n + p.named.hits, 0);
    const of = ai.platforms.reduce((n, p) => n + p.named.of, 0);
    out.push({ s: 50, t: `When we asked the AI tools, they named ${client} in ${hits} of ${of} answers this month.` });
  }
  if (k && k.answersOn !== false && k.rows.every((r) => r.sufficient)) out.push({ s: 47, t: `On your main searches, the AI tools named you in ${x(k.named)} answers${k.before ? ` (${x(k.before)} the month before)` : ""}.` });
  return out;
}

/** What went the wrong way. */
export function aiDeclines(ai: AiReportPart | null | undefined, k: AiKeywordsPart | null | undefined): string[] {
  const out: string[] = [];
  if (ai?.lost.length) out.push(`${ai.lost.length} AI question${ai.lost.length === 1 ? " no longer names" : "s no longer name"} the business.`);
  for (const p of ai?.platforms ?? []) {
    const b = p.namedBefore;
    if (b && b.of > 0 && p.named.of > 0 && p.named.hits / p.named.of < b.hits / b.of - 0.1) out.push(`${p.label} named you in ${x(p.named)} answers, down from ${x(b)}.`);
  }
  if (k?.before && k.before.of >= MIN_AI_READINGS && k.rows.every((r) => r.sufficient) && k.named.hits / k.named.of < k.before.hits / k.before.of - 0.1) out.push(`On your main searches the AI tools named you in ${x(k.named)} answers, down from ${x(k.before)}.`);
  return out;
}

const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

/** "Showing up in AI search": the questions customers ask, per tool. Empty when the month has no answers. */
export function renderAiSearchHtml(a: AiReportPart, client: string, monthLabel: string): string {
  const blocks: string[] = [];
  blocks.push(`<p class="sub">When people ask the AI tools the questions customers ask, this is how often ${esc(client)} is named. ${a.runs} answers were read in ${esc(monthLabel)}.</p>${table(
    '<th>Where</th><th class="n">Named in</th><th class="n">The month before</th><th class="n">Your site cited in</th><th class="n">Average place</th>',
    a.platforms.map((p) => `<tr><td>${esc(p.label)}${p.apiAnswer ? ` <span class="sub">(read straight from the provider)</span>` : ""}</td><td class="now n">${esc(x(p.named))}</td>${p.namedBefore && p.namedBefore.of > 0 ? `<td class="was n">${esc(x(p.namedBefore))}</td>` : `<td class="was n">${p.changePoints === null ? "First month read" : "Not asked"}</td>`}<td class="n">${esc(x(p.cited))}</td>${p.avgRank === null ? `<td class="n was">Not given</td>` : `<td class="n">${p.avgRank}</td>`}</tr>`).join(""),
  )}`);
  if (a.competitors?.length || a.alsoNamed?.length) {
    const rows = [...(a.competitors ?? []).map((c) => ({ name: c.name, named: c.named, tracked: true })), ...(a.alsoNamed ?? []).map((c) => ({ name: c.name, named: c.named, tracked: false }))].slice(0, 8);
    blocks.push(`<h3>Who the AI tools name instead</h3>${table('<th>Business</th><th class="n">Named in</th>', rows.map((r) => `<tr><td>${esc(r.name)}${r.tracked ? ' <span class="tag">a competitor you track</span>' : ""}</td><td class="n">${esc(x(r.named))} answers</td></tr>`).join(""))}`);
  }
  if (a.citedPages?.length) {
    blocks.push(`<h3>Your pages the AI tools cite</h3>${table('<th>Page</th><th class="n">Cited in</th>', a.citedPages.map((c) => `<tr><td>${esc(pageName(c.url, { cap: true }))}</td><td class="n">${esc(x(c.cited))} answers</td></tr>`).join(""))}`);
  } else if (a.platforms.length) blocks.push(`<p class="sub">None of the answers read this month cited a page of your site.</p>`);
  if (a.lost.length) blocks.push(`<h3>No longer named</h3><ul class="work">${a.lost.map((c) => `<li>${esc(c.platform)}: “${esc(c.prompt)}” <span class="sub">(was ${esc(x(c.before))}, now ${esc(x(c.now))})</span></li>`).join("")}</ul>`);
  if (a.gained.length) blocks.push(`<h3>Newly named</h3><ul class="work">${a.gained.map((c) => `<li>${esc(c.platform)}: “${esc(c.prompt)}” <span class="sub">(was ${esc(x(c.before))}, now ${esc(x(c.now))})</span></li>`).join("")}</ul>`);
  if (a.topSources.length) blocks.push(`<h3>Sites the AI tools lean on most</h3><p class="sub">Other sites these answers cite, apart from ${esc(client)}'s own. Worth checking whether the business is listed on them.</p><p class="sub">${a.topSources.map((s) => `${esc(s.domain)} (${s.citations})`).join(" · ")}</p>`);
  const mood = a.sentiment ? Object.entries(a.sentiment).map(([pl, t]) => `${esc(a.platforms.find((p) => p.platform === pl)?.label ?? pl)}: ${t.positive} positive, ${t.neutral} neutral, ${t.negative} negative`).join(" · ") : "";
  if (mood) blocks.push(`<h3>How the sentences about ${esc(client)} read</h3><p class="sub">${mood}</p>`);
  return `<section><h2>Showing up in AI search</h2>${blocks.join("")}</section>`;
}

const OVERVIEW_TEXT: Record<Exclude<AiOverviewWord, null>, string> = { "shown-you": "Shown, and it names you", "shown-other": "Shown, without you", none: "No AI box", unread: "Shown, not read" };

/** "AI answers for your main searches". At most `max` searches; the rest are summed. */
export function renderAiKeywordsHtml(k: AiKeywordsPart, max = 15): string {
  const shown = k.rows.slice(0, max);
  const answers = k.answersOn !== false;
  const overview = k.overviewOn !== false;
  const rest = k.rows.slice(max);
  const cellOv = (o: AiOverviewWord) => (o ? `<td>${OVERVIEW_TEXT[o]}</td>` : `<td class="was">Not checked</td>`);
  const restLine = answers && rest.length ? `<p class="sub">And ${rest.length} more search${rest.length === 1 ? "" : "es"}: the AI tools named you in ${x({ hits: rest.reduce((n, r) => n + r.named.hits, 0), of: rest.reduce((n, r) => n + r.named.of, 0) })} answers.</p>` : "";
  return `<section><h2>AI answers for your main searches</h2><p class="sub">${answers ? `Each search typed to the AI tools (${esc(k.tools.filter((t) => !/overview/i.test(t)).join(", "))}). ${esc(monthName(k.month))}: the AI tools named you in <strong>${esc(x(k.named))}</strong> answers${k.before ? `, against ${esc(x(k.before))} the month before` : ""}.` : ""}${overview ? " Google’s AI box is counted separately below." : ""}</p>${table(
    `<th>Search</th>${answers ? '<th class="n">Named by</th><th class="n">The month before</th>' : ""}${overview ? "<th>Google's AI box</th>" : ""}${answers ? "<th>Named instead</th>" : ""}`,
    shown.map((r) => `<tr><td>${esc(r.keyword)}</td>${answers ? `<td class="now n">${esc(x(r.named))}${r.sufficient ? "" : " (too few readings yet)"}</td><td class="was n">${r.before ? esc(x(r.before)) : "Not asked"}</td>` : ""}${overview ? (r.overviewCounts ? `<td>${esc(overviewWords(r.overviewCounts))}</td>` : cellOv(r.overview)) : ""}${answers ? `<td>${r.instead.length ? esc(r.instead.join(", ")) : '<span class="was">Nobody named</span>'}</td>` : ""}</tr>`).join(""),
  )}${restLine}</section>`;
}
