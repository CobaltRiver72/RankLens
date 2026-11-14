import {formatNumber} from './formatNumber.ts';
import { competingShop } from './resultWords.ts';
// ---------------------------------------------------------------------------
// "Showing up in AI search" and "AI answers for your main searches" in the monthly client report.
//   - the first is the questions customers ask the AI tools (src/lib/ai/report.ts): per tool, named in X of Y answers against the month before, who the
//     answers name instead, and which of the client's pages they cite;
//   - the second is each tracked search typed to the AI tools and read off Google's own AI box (src/lib/ai/keywords.ts): named by X of Y tools, who they
//     named instead, whether Google showed an AI box, and the same against the month before.
// Never a bare percentage: always "X of Y". Brand checks (a question that names the client) are left out, as everywhere. A search with no answer behind it
// is not listed. Pure: the server reads the boards (server/aiApi.mjs `/api/ai/report-keywords`) and passes them in.
// ---------------------------------------------------------------------------

import { MIN_AI_READINGS, type OverviewCounts } from "../ai/sample.ts";
import type { AiReportPart } from "../ai/report.ts";
import type { KeywordBoard, UnavailableAiCounts } from "../ai/keywords.ts";
import { platformLabel } from "../ai/keywords.ts";
import type { Rate } from "../ai/metrics.ts";
import { esc } from "./brand/parts.ts";
import { pageName } from "./brand/plain.ts";

export type AiOverviewWord = "shown-you" | "shown-other" | "none" | "unread" | null;

export type AiComparisonState = "comparable" | "cohort-changed" | "baseline" | "insufficient-sample";
export interface AiKeywordRow {
  keyword: string;
  comparisonState?: AiComparisonState;
  comparisonReason?: string;
  previousObserved?: Rate | null;
  platforms?: {platform:string;label:string;named:Rate;cited:Rate;firstAt:number;lastAt:number}[];
  sourceDates?: {firstAt:number;lastAt:number} | null;
  cohort?: {platform:string;of:number}[];
  unavailableByState?:UnavailableAiCounts;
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
  unavailable?: {keyword:string;state:string;reason:string;unavailableByState?:UnavailableAiCounts}[];
  unavailableCounts?:UnavailableAiCounts;
  coverage?: {readableSearches:number;unavailableSearches:number};
  comparisonState?: AiComparisonState;
  comparisonReason?: string;
  sourceScope?: string;
  sourceDates?: {firstAt:number;lastAt:number} | null;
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
  const norm=(text:string)=>text.trim().toLowerCase().replace(/\s+/g," ");
  const prev = new Map((before?.rows ?? []).map((r) => [norm(r.keyword), r]));
  const cohortOf=(r:KeywordBoard["rows"][number])=>{
    const data=r.samples?.byPlatform;
    if(data)return Object.entries(data).map(([platform,v])=>({platform,of:v!.named.of})).filter(x=>x.of>0).sort((a,b)=>a.platform.localeCompare(b.platform));
    const platforms=Object.keys(r.reads).filter(p=>p!=="ai_overview").sort();
    // Older boards do not retain the platform distribution. A single-platform sample remains unambiguous.
    return platforms.length===1?[{platform:platforms[0],of:r.samples?.named.of??r.named.of}]:null;
  };
  const rows: AiKeywordRow[] = now.rows
    .filter((r) => (!r.brand && r.named.of > 0) || (r.samples?.overview.searches ?? 0) > 0)
    .map((r) => {
      const tally = new Map<string, { name: string; n: number }>();
      for (const read of Object.values(r.reads)) for (const x of read?.named ?? []) if (x.who !== ck && x.name.trim()) tally.set(x.name.trim().toLowerCase(), { name: x.name.trim(), n: (tally.get(x.name.trim().toLowerCase())?.n ?? 0) + 1 });
      const ov = r.overview?.state;
      const overview: AiOverviewWord = ov === "shown" ? (r.reads.ai_overview?.mentioned ? "shown-you" : "shown-other") : ov === "none" ? "none" : ov === "unread" ? "unread" : null;
      const b = prev.get(norm(r.keyword));
      const cohort=cohortOf(r),oldCohort=b?cohortOf(b):null;
      const same=!!cohort?.length&&!!oldCohort?.length&&JSON.stringify(cohort)===JSON.stringify(oldCohort);
      const previousObserved=b&&!b.brand&&(b.samples?.named.of??b.named.of)>0?b.samples?.named??b.named:null;
      const comparisonState:AiComparisonState=!previousObserved?"baseline":!same?"cohort-changed":!(r.samples?.sufficient&&b?.samples?.sufficient)?"insufficient-sample":"comparable";
      const platforms=Object.entries(r.samples?.byPlatform??{}).map(([platform,v])=>({platform,label:platformLabel(platform),...v!}));
      const ats=platforms.flatMap(p=>[p.firstAt,p.lastAt]);
      const sourceDates=ats.length?{firstAt:Math.min(...ats),lastAt:Math.max(...ats)}:null;
      return { keyword: r.keyword, unavailableByState:!r.brand?r.samples?.unavailableByState:undefined, comparisonState, comparisonReason:comparisonState==="cohort-changed"?"The searches, tools or number of answers changed; no change is claimed.":comparisonState==="insufficient-sample"?"Too few readings for a comparison.":comparisonState==="baseline"?"No earlier comparable sample.":"Same search, tools and number of answers.", previousObserved, platforms, sourceDates, cohort:cohort??undefined, named: r.brand ? { hits: 0, of: 0 } : r.samples?.named ?? r.named, sufficient: !r.brand && (r.samples?.sufficient ?? false), overviewCounts: r.samples?.overview, before: comparisonState==="comparable" ? previousObserved : null, overview, instead: [...tally.values()].sort((a, c) => c.n - a.n || a.name.localeCompare(c.name)).slice(0, 3).map((x) => x.name) };
    });
  const unavailable=now.rows.filter(r=>!r.brand&&(r.samples?.named.of??r.named.of)===0&&(r.samples?.overview.readable??(r.overview?.state==="shown"?1:0))===0).map(r=>({keyword:r.keyword,unavailableByState:r.samples?.unavailableByState,state:r.answerState??(r.overview?.state==="unread"?"unread":"not-checked-in-period"),reason:r.answerReason??(r.overview?.state==="unread"?"Google showed an AI box, but no readable answer was retained.":"No readable answer was saved in this period.")}));
  if (!rows.length && !unavailable.length) return null;
  const counted=rows.filter(r=>r.named.of>0),previousCounted=(before?.rows??[]).filter(r=>!r.brand&&(r.samples?.named.of??r.named.of)>0);
  const sameKeywords=counted.length===previousCounted.length && counted.every(r=>previousCounted.some(b=>norm(b.keyword)===norm(r.keyword)));
  const comparable=sameKeywords && counted.length>0 && counted.every(r=>r.comparisonState==="comparable");
  const comparisonState:AiComparisonState=!previousCounted.length?"baseline":!sameKeywords||counted.some(r=>r.comparisonState==="cohort-changed")?"cohort-changed":!comparable?"insufficient-sample":"comparable";
  const part:AiKeywordsPart={unavailable,coverage:{readableSearches:now.rows.filter(r=>!r.brand&&((r.samples?.named.of??r.named.of)>0||(r.samples?.overview.readable??0)>0)).length,unavailableSearches:unavailable.length},month:o.month,tools:now.platforms.map(platformLabel),rows,named:{hits:0,of:0},before:null,comparisonState,comparisonReason:comparisonState==="cohort-changed"?"The searches, tools or number of answers changed. Current totals are not compared with an incomplete earlier sample.":comparisonState==="insufficient-sample"?"Too few readings for a change claim.":comparisonState==="baseline"?"First available monthly search sample.":"Same searches, tools and number of answers across the two months.",sourceScope:"Search-based answers cover the source dates shown; observed Google AI boxes are separate. Answer timestamps are UTC."};
  return recountAiKeywordsPart(part,rows);
}


/** Selection changes the aggregate sample as well as the visible keyword rows. */
export function recountAiKeywordsPart(part:AiKeywordsPart,rows:AiKeywordRow[]):AiKeywordsPart{
  const counted=rows.filter(r=>r.named.of>0),ats=rows.flatMap(r=>r.sourceDates?[r.sourceDates.firstAt,r.sourceDates.lastAt]:[]);
  const comparable=part.comparisonState==="comparable" && counted.length>0 && counted.every(r=>r.before&&r.comparisonState==="comparable");
  const counts:UnavailableAiCounts={failed:0,unread:0,noAnswer:0,queued:0,posted:0};
  const bySearch=new Map([...rows,...(part.unavailable??[])].map(r=>[r.keyword.trim().toLowerCase(),r.unavailableByState]));
  for(const source of bySearch.values())for(const key of Object.keys(counts) as (keyof UnavailableAiCounts)[])counts[key]+=source?.[key]??0;
  return {...part,rows,unavailableCounts:counts,coverage:{readableSearches:rows.filter(r=>r.named.of>0||(r.overviewCounts?.readable??0)>0).length,unavailableSearches:part.unavailable?.length??0},named:{hits:counted.reduce((n,r)=>n+r.named.hits,0),of:counted.reduce((n,r)=>n+r.named.of,0)},before:comparable?{hits:counted.reduce((n,r)=>n+(r.before?.hits??0),0),of:counted.reduce((n,r)=>n+(r.before?.of??0),0)}:null,sourceDates:ats.length?{firstAt:Math.min(...ats),lastAt:Math.max(...ats)}:null};
}

const x = (r: Rate) => `${formatNumber(r.hits)} of ${formatNumber(r.of)}`;

/** The headline lines these two parts give the report's opening. */
/** A tool is counted (in the table, the headline, the tile and the card) once it has this many answers; one total, from the same tools, everywhere (FIX 17 stage 6: 99 and 101). */
export const AI_COUNTED_MIN = 5;
/** The AI answers that named the shop, over the tools that have enough answers; null when none has. */
export function aiTotalOf(platforms: readonly { named: { hits: number; of: number }; namedBefore?: { hits: number; of: number } | null }[] | null | undefined): { hits: number; of: number; before: number | null; beforeOf: number | null } | null {
  const c = (platforms ?? []).filter((p) => p.named.of >= AI_COUNTED_MIN);
  if (!c.length) return null;
  const every = c.every((p) => p.namedBefore);
  return { hits: c.reduce((n, p) => n + p.named.hits, 0), of: c.reduce((n, p) => n + p.named.of, 0), before: every ? c.reduce((n, p) => n + (p.namedBefore?.hits ?? 0), 0) : null, beforeOf: every ? c.reduce((n, p) => n + (p.namedBefore?.of ?? 0), 0) : null };
}
export function aiHeadline(ai: AiReportPart | null | undefined, k: AiKeywordsPart | null | undefined, client: string): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  const total = aiTotalOf(ai?.platforms);
  if (total) {
    const { hits, of } = total;
    out.push({ s: 50, t: `When we asked the AI tools, they named ${client} in ${hits} of ${of} answers this month.` });
  }
  if (k && k.named.of>0 && k.answersOn !== false && k.rows.every((r) => r.sufficient)) out.push({ s: 47, t: `On your main searches, the AI tools named you in ${x(k.named)} answers${k.before ? ` (${x(k.before)} the month before)` : ""}.` });
  return out;
}

/** What went the wrong way. */
export function aiDeclines(ai: AiReportPart | null | undefined, k: AiKeywordsPart | null | undefined): string[] {
  const out: string[] = [];
  if (ai?.lost.length) out.push(`${ai.lost.length} AI question${ai.lost.length === 1 ? " no longer names" : "s no longer name"} the business.`);
  for (const p of ai?.platforms ?? []) {
    const b = p.namedBefore;
    if (p.changePoints!=null && b && b.of >= MIN_AI_READINGS && p.named.of >= MIN_AI_READINGS && p.named.hits / p.named.of < b.hits / b.of - 0.1) out.push(`${p.label} named you in ${x(p.named)} answers, down from ${x(b)}.`);
  }
  if (k?.before && k.before.of >= MIN_AI_READINGS && k.rows.every((r) => r.sufficient) && k.named.hits / k.named.of < k.before.hits / k.before.of - 0.1) out.push(`On your main searches the AI tools named you in ${x(k.named)} answers, down from ${x(k.before)}.`);
  return out;
}

const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

/** "Showing up in AI search": the questions customers ask, per tool. Empty when the month has no answers. */
export function renderAiSearchHtml(a: AiReportPart, client: string, monthLabel: string): string {
  const blocks: string[] = [];
  blocks.push(`<p class="sub">When people ask the AI tools the questions customers ask, this is how often ${esc(client)} is named. ${a.runs} answers were read in ${esc(monthLabel)}. Current check: ${esc(new Date(a.cycleAt).toISOString().slice(0,10))}; previous check: ${a.previousCycleAt?esc(new Date(a.previousCycleAt).toISOString().slice(0,10)):"date not recorded"}.</p>${table(
    '<th>Where</th><th class="n">Named in</th><th class="n">Previous check</th><th class="n">Your site cited in</th><th class="n">Average place</th>',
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


/** "AI answers for your main searches". At most `max` searches; the rest are summed. */
export function renderAiKeywordsHtml(k:AiKeywordsPart,max=1000,_label?:(query:string)=>string):string {
 const by=new Map<string,AiKeywordRow>();
 for(const row of k.rows){const key=row.keyword.trim().toLowerCase().replace(/\s+/g,' '),old=by.get(key);if(!old||(row.sourceDates?.lastAt??0)>(old.sourceDates?.lastAt??0)||(row.sourceDates?.lastAt??0)===(old.sourceDates?.lastAt??0)&&row.named.of>old.named.of)by.set(key,row);}
 const eligible=[...by.values()].filter(r=>k.answersOn!==false&&r.named.of>=5||k.overviewOn!==false&&(r.overviewCounts?.readable??0)>=5).slice(0,max);
 const validKeys=new Set(eligible.map(r=>r.keyword.trim().toLowerCase().replace(/\s+/g,' ')));
 const few=[...new Map([...by.values(),...(k.unavailable??[])].filter(r=>!validKeys.has(r.keyword.trim().toLowerCase().replace(/\s+/g,' '))).map(r=>[r.keyword.trim().toLowerCase().replace(/\s+/g,' '),r.keyword])).values()];
 const assistants=k.answersOn!==false&&eligible.some(r=>r.named.of>=5),overview=k.overviewOn!==false&&eligible.some(r=>(r.overviewCounts?.readable??0)>=5);
 const named=eligible.some(r=>r.instead.some(competingShop));
 const rows=eligible.map(r=>`<tr><td>${esc(r.keyword)}</td>${assistants?`<td>${r.named.of>=5?`${formatNumber(r.named.hits)} of ${formatNumber(r.named.of)} answers`:'—'}</td>`:''}${overview?`<td>${(r.overviewCounts?.readable??0)>=5?`${formatNumber(r.overviewCounts!.named)} of ${formatNumber(r.overviewCounts!.readable)} answers`:'—'}</td>`:''}${named?`<td data-competitor-cell="true">${esc([...new Set(r.instead.map(competingShop).filter(Boolean))].join(', '))}</td>`:''}</tr>`).join('');
 return `<section><h2>AI answers for your main searches</h2>${eligible.length?table(`<th>Search</th>${assistants?'<th>Named you</th>':''}${overview?"<th>Google's AI box named you</th>":''}${named?'<th>Other shops mentioned</th>':''}`,rows):''}${few.length?`<p>Too few AI answers yet for: ${esc(few.join('; '))}.</p>`:eligible.length?'':'<p>No search-based AI answers are saved for your shop this month.</p>'}</section>`;
}
