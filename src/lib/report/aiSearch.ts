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

const x = (r: Rate) => `${r.hits} of ${r.of}`;
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

/** The headline lines these two parts give the report's opening. */
export function aiHeadline(ai: AiReportPart | null | undefined, k: AiKeywordsPart | null | undefined, client: string): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  if (ai?.platforms.some(p=>p.named.of>0)) {
    const hits = ai.platforms.reduce((n, p) => n + p.named.hits, 0);
    const of = ai.platforms.reduce((n, p) => n + p.named.of, 0);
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

const OVERVIEW_TEXT: Record<Exclude<AiOverviewWord, null>, string> = { "shown-you": "Shown, and it names you", "shown-other": "Shown, without you", none: "No AI box", unread: "Shown, not read" };

/** "AI answers for your main searches". At most `max` searches; the rest are summed. */
export function renderAiKeywordsHtml(k: AiKeywordsPart, max = 15): string {
  const shown = k.rows.slice(0, max);
  const answers = k.answersOn !== false;
  const unavailableCounts=k.unavailableCounts;
  const unavailableLine=unavailableCounts?([['failed','failed'],['unread','unread'],['noAnswer','with no readable reply'],['queued','queued'],['posted','awaiting a result']] as const).filter(([key])=>unavailableCounts[key]>0).map(([key,label])=>`${unavailableCounts[key]} ${label}`).join('; '):'';
  const dateRange=(d:{firstAt:number;lastAt:number}|null|undefined)=>d?`${new Date(d.firstAt).toISOString().slice(0,10)} to ${new Date(d.lastAt).toISOString().slice(0,10)} UTC`:"source dates not retained";
  const overview = k.overviewOn !== false;
  const rest = k.rows.slice(max);
  const cellOv = (o: AiOverviewWord) => (o ? `<td>${OVERVIEW_TEXT[o]}</td>` : `<td class="was">Not checked</td>`);
  const restRate = {hits:rest.reduce((n,r)=>n+r.named.hits,0),of:rest.reduce((n,r)=>n+r.named.of,0)};
  const restLine = answers && rest.length ? `<p class="sub">And ${rest.length} more search${rest.length === 1 ? "" : "es"}: ${restRate.of ? `the AI tools named you in ${x(restRate)} readable answers` : "no readable search-based AI answer was retained"}.</p>` : "";
  return `<section><h2>AI answers for your main searches</h2><p class="sub">${answers ? `Each search typed to the AI tools (${esc(k.tools.filter((t) => !/overview/i.test(t)).join(", "))}). ${esc(monthName(k.month))}: ${k.named.of?`the AI tools named you in <strong>${esc(x(k.named))}</strong> readable answers${k.before ? `, against ${esc(x(k.before))} the month before` : ""}`:"no readable search-based AI answer was saved"}.` : ""}${overview ? " Google’s AI box is counted separately below." : ""}</p>${answers&&unavailableLine?`<p class="sub">Other stored answer attempts: ${esc(unavailableLine)}. These are outside the readable-answer mention and citation counts.</p>`:""}${answers?`<p class="sub">${esc(k.comparisonReason??"Earlier search samples have not been verified comparable.")} Source dates: ${esc(dateRange(k.sourceDates))}. ${esc(k.sourceScope??"")}</p>`:""}${table(
    `<th>Search</th>${answers ? '<th class="n">Named by</th><th class="n">The month before</th>' : ""}${overview ? "<th>Google's AI box</th>" : ""}${answers ? "<th>Named instead</th>" : ""}`,
    shown.map((r) => `<tr><td>${esc(r.keyword)}${r.sourceDates?`<div class="sub">${esc(dateRange(r.sourceDates))}</div>`:""}</td>${answers ? `<td class="now n">${r.named.of ? `${esc(x(r.named))}${r.sufficient ? "" : " (too few readings yet)"}` : "No readable answer"}</td><td class="was n">${r.before ? esc(x(r.before)) : r.previousObserved ? `${esc(x(r.previousObserved))} (not comparable)` : "Not asked"}</td>` : ""}${overview ? (r.overviewCounts ? `<td>${esc(overviewWords(r.overviewCounts))}</td>` : cellOv(r.overview)) : ""}${answers ? `<td>${r.instead.length ? esc(r.instead.join(", ")) : r.named.of ? '<span class="was">Nobody named</span>' : '<span class="was">No readable answer</span>'}</td>` : ""}</tr>`).join(""),
  )}${answers&&shown.some(r=>r.platforms?.length)?`<h3>Answers by search and tool</h3>${table('<th>Search and tool</th><th class="n">Named in</th><th class="n">Cited your site</th><th>Actual source dates</th>',shown.flatMap(r=>(r.platforms??[]).map(p=>`<tr><td>${esc(r.keyword)}: ${esc(p.label)}</td><td class="n">${p.named.of ? `${esc(x(p.named))}${p.named.of<MIN_AI_READINGS?" (too few readings yet)":""}` : "No readable answer"}</td><td class="n">${p.cited.of ? esc(x(p.cited)) : "No readable answer"}</td><td>${esc(dateRange(p))}</td></tr>`)).join(''))}`:""}${answers&&k.unavailable?.length?`<h3>Searches without a readable answer</h3><p class="sub">${k.coverage?.readableSearches??k.rows.filter(r=>r.named.of>0).length} searches have readable answer evidence; ${k.unavailable.length} do not. These missing answers are outside the mention and citation counts.</p><ul>${k.unavailable.map(r=>`<li>${esc(r.keyword)}: ${esc(r.reason)}</li>`).join("")}</ul>`:""}${restLine}</section>`;
}
