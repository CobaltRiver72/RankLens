// ---------------------------------------------------------------------------
// AI visibility for a KEYWORD, exactly as typed ("ppf naples"), next to AI visibility for the client's PROMPTS (docs/MARKET-PLAN-2.md §2).
//
//   Google AI Overview   read from the SERP check that already runs (the box's text, the pages it cites): no extra cost, never a paid run.
//   AI Mode, ChatGPT, Gemini, Copilot, Claude, Perplexity   the keyword sent as the prompt: paid per keyword per platform, per client switch
//                        (`aiTracking.keywords`, OFF by default), one sample each, in their own weekly (or monthly) cycle.
//
// A keyword run is an ordinary AI run (server/aiStore.mjs `ai_run`) whose prompt id is `kw:<the keyword, lower case>` and whose prompt kind is
// "keyword"; the store keeps them out of every question number and reads them back with `keywordRows`. This file is the pure part: ids,
// the plan and the price (it reuses `planRuns` and `aiCost` with the keywords as pseudo-prompts), reading Google's AI Overview out of a check,
// and the keyword × platform board. Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { MIN_AI_READINGS, type OverviewCounts } from "./sample.ts";
import { normalizeDomain } from "../projectDomain.ts";
import { rosterKey } from "../rank/types.ts";
import { aiCost, type Cost, type MeasuredPrices } from "./cost.ts";
import { analyzeAnswer, clientIdentity, competitorIdentity, isBrandPrompt, type Analysis, type Identity, type Source } from "./identity.ts";
import { share, type Rate, type RunRow } from "./metrics.ts";
import { platformOf, type PlatformId } from "./platforms.ts";
import { planRuns, type Existing, type Plan } from "./schedule.ts";
import { DEFAULT_TRACKING, type AiAliases, type AiPrompt, type AiTracking } from "./types.ts";

export const KW_PREFIX = "kw:";
/** The kind a keyword run is stored with (`ai_run.prompt_kind`). */
export const KEYWORD_KIND = "keyword";

/** The prompt id of a keyword's runs: its roster key (lower case, single spaces) after the prefix. */
export const keywordId = (keyword: string): string => `${KW_PREFIX}${rosterKey(keyword)}`;
export const isKeywordId = (id: string | null | undefined): boolean => !!id && id.startsWith(KW_PREFIX);
/** The keyword (roster key) a keyword prompt id stands for. */
export const keywordOfId = (id: string): string => (isKeywordId(id) ? id.slice(KW_PREFIX.length) : id);

/** Google's AI Overview, read from the SERP check: the platform id its runs carry. */
export const OVERVIEW_PLATFORM: PlatformId = "ai_overview";
/** The paid platforms a keyword goes to by default (the AI Overview comes free with the SERP check). Claude and Perplexity wait for the price pilot. */
export const KEYWORD_PLATFORMS: PlatformId[] = ["ai_mode", "chatgpt", "gemini", "copilot", "claude", "perplexity"];
/**
 * The first day a SERP check kept its AI Overview (the check's trimming, docs/MARKET-PLAN-2.md §2). A check made before it has no `ai_overview`
 * item whether or not Google showed one, so it says nothing: only a check made on or after this day reads "no AI Overview on this search".
 * Set to the day the change is deployed.
 */
export const OVERVIEW_KEPT_FROM = Date.UTC(2026, 9, 14);

/** What the Keywords tab shows, in order: the free Google read first. */
export const KEYWORD_COLUMNS: PlatformId[] = [OVERVIEW_PLATFORM, ...KEYWORD_PLATFORMS];

/** A finished keyword run, as the store returns it: an ordinary run row plus the keyword it was asked. */
export type KeywordRun = RunRow & { keyword: string };

/**
 * Who an answer is read against: the client, and each competitor (the project's, and each keyword's chosen ones), with the business name known
 * for each domain (the map listing's title). The same identities the scheduler reads questions' answers with, so a keyword answer names the same
 * people.
 */
export function identitiesFor(o: { name: string; domain: string | null; aliases?: AiAliases | null; competitorDomains?: readonly string[]; tracked: readonly { competitors?: readonly { domain: string }[] }[]; names?: ReadonlyMap<string, string> }): { client: Identity; competitors: Identity[] } {
  const domains = new Set<string>([...(o.competitorDomains ?? []), ...o.tracked.flatMap((k) => (k.competitors ?? []).map((c) => c.domain))]);
  return {
    client: clientIdentity({ name: o.name, domain: o.domain, aliases: o.aliases?.client }),
    competitors: [...domains].map((d) => competitorIdentity({ domain: d, names: o.names?.get(d) ? [o.names.get(d) as string] : [], aliases: o.aliases?.competitors?.[d] })),
  };
}

// --- the plan and the price -----------------------------------------------------------------------------------------------

/** The client's tracked keywords as pseudo-prompts (one per distinct keyword, the first spelling kept): what `planRuns` and `aiCost` take. */
export function keywordPrompts(keywords: readonly { query: string }[]): AiPrompt[] {
  const seen = new Map<string, AiPrompt>();
  for (const k of keywords) {
    const text = String(k.query ?? "").trim().replace(/\s+/g, " ");
    const key = rosterKey(text);
    if (!key || seen.has(key)) continue;
    seen.set(key, { id: keywordId(text), text, kind: "commercial", keyword: text, starred: false, active: true, createdAt: 0 });
  }
  return [...seen.values()];
}

/** Whether a client's keyword switch is on (it is its own switch: it needs neither the questions' tracking nor the monthly discovery). */
export const keywordsOn = (t: Partial<AiTracking> | null | undefined): boolean => !!t?.keywords;

/** The platforms a client sends keywords to: its own choice when it saved one (an empty list is no platform at all), else the default six. */
export const keywordPlatformsOf = (t: Partial<AiTracking> | null | undefined): PlatformId[] =>
  Array.isArray(t?.keywordPlatforms) ? t.keywordPlatforms.filter((id) => KEYWORD_PLATFORMS.includes(id)) : KEYWORD_PLATFORMS;

/** The settings keyword runs are planned and priced with: their own platforms, one sample each, the cadence of the client's tracking. */
export function keywordTracking(t: Partial<AiTracking> | null | undefined): AiTracking {
  const base = { ...DEFAULT_TRACKING, ...(t ?? {}) };
  const platforms = keywordPlatformsOf(t);
  return {
    ...DEFAULT_TRACKING,
    on: true,
    tier: "custom",
    cadence: base.cadence,
    platforms,
    samples: Object.fromEntries(platforms.map((id) => [id, 1])),
    starredDaily: false,
    // The paid-by-token platforms run on every keyword (the list is short and they are what the keyword switch is for).
    apiPromptLimit: 1000,
    mentions: false,
    sentiment: false,
  };
}

/** What the keyword runs cost: per cycle and a month, by platform (the same helper as the questions, so the two cannot disagree). */
export function keywordCost(t: Partial<AiTracking> | null | undefined, keywords: readonly { query: string }[], measured?: MeasuredPrices): Cost {
  return aiCost(keywordTracking(t), keywordPrompts(keywords), measured);
}

/** The keyword runs due now: a cycle (weekly or monthly) of every keyword × platform, one sample. `existing` is the client's stored runs (any kind). */
export function keywordPlan(o: { tracking: Partial<AiTracking> | null | undefined; keywords: readonly { query: string }[]; existing: readonly Existing[]; now: number; force?: boolean }): Plan {
  if (!keywordsOn(o.tracking)) return { specs: [], newCycle: false, cycleAt: null };
  return planRuns({ tracking: keywordTracking(o.tracking), prompts: keywordPrompts(o.keywords), existing: o.existing.filter((e) => isKeywordId(e.promptId)), now: o.now, force: o.force });
}

// --- Google's AI Overview, read out of a SERP check ---------------------------------------------------------------------------

/** A check's item as far as the AI Overview goes (the serp item shape: `description` is the text, `references` the pages cited). */
export interface OverviewItem {
  type: string;
  description?: string;
  references?: { url?: string; domain?: string; title?: string }[];
}
export interface OverviewCheck {
  id: string;
  keyword: string;
  checkedAt: number;
  items: readonly OverviewItem[];
}

/** shown: Google showed an AI Overview and RankLens read it; none: this search had no AI Overview; unread: a box was shown but nothing of it was kept. */
export type OverviewState = "shown" | "none" | "unread";

export interface OverviewRead {
  keyword: string;
  checkId: string;
  at: number;
  state: OverviewState;
  /** Present when `state` is "shown": the overview, read for who it names. */
  run: KeywordRun | null;
  text: string;
  sources: Source[];
}

const sourcesOfRefs = (refs: OverviewItem["references"]): Source[] => {
  const out: Source[] = [];
  const seen = new Set<string>();
  for (const r of refs ?? []) {
    const url = typeof r?.url === "string" ? r.url : "";
    const domain = normalizeDomain(r?.domain || url) ?? "";
    if (!domain) continue;
    const key = url || domain;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ domain, ...(url ? { url } : {}), ...(r?.title ? { title: String(r.title) } : {}), rank: out.length + 1 });
  }
  return out;
};

/**
 * What a SERP check says about the AI Overview on its keyword: none, unread (a box with no text and no pages kept: Google loads it late, and the
 * check did not wait), or shown, with the overview read like any AI answer (who it names, in order, whose pages it cites). A check made before
 * RankLens kept the box has no `ai_overview` item and would read "none": a check made before `OVERVIEW_KEPT_FROM` is left out by the caller.
 */
export function overviewRead(check: OverviewCheck, client: Identity, competitors: readonly Identity[]): OverviewRead {
  const item = check.items.find((it) => it?.type === "ai_overview");
  const base = { keyword: check.keyword, checkId: check.id, at: check.checkedAt };
  if (!item) return { ...base, state: "none", run: null, text: "", sources: [] };
  const text = String(item.description ?? "").trim();
  const sources = sourcesOfRefs(item.references);
  if (!text && !sources.length) return { ...base, state: "unread", run: null, text: "", sources: [] };
  const a: Analysis = analyzeAnswer({ text, entities: [], sources, fanOut: [] }, client, competitors);
  const run: KeywordRun = {
    id: `serp|${check.id}`,
    promptId: keywordId(check.keyword),
    keyword: check.keyword,
    platform: OVERVIEW_PLATFORM,
    sample: 1,
    at: check.checkedAt,
    cycleAt: check.checkedAt,
    kind: "daily",
    mentioned: a.mentioned,
    rank: a.rank,
    cited: a.cited,
    citedUrls: a.citedUrls,
    competitors: a.competitors,
    sources: sources.map((s) => ({ domain: s.domain, ...(s.url ? { url: s.url } : {}), rank: s.rank })),
    named: a.named,
  };
  return { ...base, state: "shown", run, text, sources };
}

// --- the board ------------------------------------------------------------------------------------------------------------

export interface KeywordRead {
  platform: PlatformId;
  /** The run id (`serp|<check id>` for Google's AI Overview read from a SERP check). */
  runId: string;
  at: number;
  mentioned: boolean;
  rank: number | null;
  cited: boolean;
  named: { name: string; who: string | null }[];
  sources: { domain: string; url?: string; rank: number }[];
  /** True for the AI Overview read from the SERP check (free); false for a paid run. */
  fromGoogleCheck: boolean;
  /** Google's AI Overview: its text as kept (up to 1200 characters), and the SERP check it was read from. */
  text?: string;
  checkId?: string;
}

export interface UnavailableAiCounts {failed:number;unread:number;noAnswer:number;queued:number;posted:number}
export interface KeywordBoardRow {
  /** As typed (the first spelling). */
  keyword: string;
  answerState?: "failed" | "unread" | "no-answer" | "queued" | "posted" | "not-checked-in-period";
  answerReason?: string;
  samples?: { named: Rate; overview: OverviewCounts; sufficient: boolean; unavailableByState?:UnavailableAiCounts;
    byPlatform?: Partial<Record<PlatformId,{named:Rate;cited:Rate;firstAt:number;lastAt:number}>>;
  };
  id: string;
  /** The newest answer per platform; a platform not asked (or whose answer is still on its way) has none. */
  reads: Partial<Record<PlatformId, KeywordRead>>;
  /** What Google's check says about the AI Overview on this keyword: absent when no SERP check was read. */
  overview: { state: OverviewState; at: number; checkId: string } | null;
  /** Named in how many of the platforms read. */
  named: Rate;
  /** Cited (one of the client's pages) in how many. */
  cited: Rate;
  /** Whether the client's own name makes it a brand check (left out of the counts). */
  brand: boolean;
}

export interface KeywordBoard {
  rows: KeywordBoardRow[];
  /** All keyword answers counted, named in how many (brand checks left out). */
  named: Rate;
  platforms: PlatformId[];
}

const readOf = (r: KeywordRun, fromGoogleCheck: boolean, ov?: OverviewRead): KeywordRead => ({
  platform: r.platform,
  runId: r.id,
  at: r.at,
  mentioned: r.mentioned,
  rank: r.rank,
  cited: r.cited,
  named: r.named ?? [],
  sources: r.sources,
  fromGoogleCheck,
  ...(ov ? { text: ov.text, checkId: ov.checkId } : {}),
});

/**
 * The keyword × platform board: for each keyword the newest answer per platform (a paid run's, or Google's AI Overview from the newest Google
 * check), and how many platforms name the client. `since` leaves out answers older than that (ms). Brand keywords (naming the client) are
 * shown but never counted, as brand prompts are not.
 */
export function keywordBoard(o: { keywords: readonly { query: string }[]; runs: readonly KeywordRun[]; overviews: readonly OverviewRead[]; client: Identity; since?: number }): KeywordBoard {
  const since = o.since ?? 0;
  const rows: KeywordBoardRow[] = keywordPrompts(o.keywords).map((p) => {
    const key = rosterKey(p.text);
    const reads: Partial<Record<PlatformId, KeywordRead>> = {};
    for (const r of o.runs) {
      if (rosterKey(r.keyword) !== key || r.at < since || ["error","failed","unread","no-answer","queued","posted"].includes(String((r as KeywordRun & {status?:string}).status??""))) continue;
      const cur = reads[r.platform];
      if (!cur || r.at > cur.at) reads[r.platform] = readOf(r, false);
    }
    const ovs = o.overviews.filter((v) => rosterKey(v.keyword) === key && v.at >= since).sort((a, b) => b.at - a.at);
    // A keyword checked on a computer AND a phone has two checks a due day, and only the computer one asks for the AI Overview's text
    // (src/lib/rank/aiBox.ts): when the newest is the phone's "unread" box, the computer check of the same days that read it speaks for the keyword.
    const newest = ovs[0] ?? null;
    const ov = newest?.state === "unread" ? (ovs.find((v) => v.state === "shown" && newest.at - v.at <= 2 * 86_400_000) ?? newest) : newest;
    if (ov?.run) reads[OVERVIEW_PLATFORM] = readOf(ov.run, true, ov);
    const attempts=[...new Map(o.runs.filter(r=>rosterKey(r.keyword)===key&&r.at>=since&&r.platform!==OVERVIEW_PLATFORM).map(r=>[r.id,r])).values()];
    const unavailableByState:UnavailableAiCounts={failed:0,unread:0,noAnswer:0,queued:0,posted:0};
    for(const r of attempts){const state=String((r as KeywordRun & {status?:string}).status??'');if(state==='error'||state==='failed')unavailableByState.failed++;else if(state==='no-answer')unavailableByState.noAnswer++;else if(state==='unread')unavailableByState.unread++;else if(state==='queued')unavailableByState.queued++;else if(state==='posted')unavailableByState.posted++;}
    const paid = [...new Map(o.runs.filter((r) => rosterKey(r.keyword) === key && r.at >= since && r.platform !== OVERVIEW_PLATFORM && !["error","failed","unread","no-answer","queued","posted"].includes(String((r as KeywordRun & {status?:string}).status??""))).map(r=>[r.id,r])).values()];
    const groups = new Map<string, number>();
    for (const r of paid) groups.set(r.platform, (groups.get(r.platform) ?? 0) + 1);
    const byPlatform:NonNullable<KeywordBoardRow["samples"]>["byPlatform"]={};
    for(const platform of new Set(paid.map(r=>r.platform))){const samples=paid.filter(r=>r.platform===platform);byPlatform[platform]={named:{hits:samples.filter(r=>r.mentioned).length,of:samples.length},cited:{hits:samples.filter(r=>r.cited).length,of:samples.length},firstAt:Math.min(...samples.map(r=>r.at)),lastAt:Math.max(...samples.map(r=>r.at))};}
    const samples = { unavailableByState, byPlatform, named: { hits: paid.filter((r) => r.mentioned).length, of: paid.length }, sufficient: paid.length > 0 && [...groups.values()].every((n) => n >= MIN_AI_READINGS), overview: { searches: ovs.length, shown: ovs.filter((v) => v.state !== "none").length, readable: ovs.filter((v) => v.state === "shown").length, named: ovs.filter((v) => v.run?.mentioned).length } };
    const failures=attempts.filter(r=>["error","failed","unread","no-answer","queued","posted"].includes(String((r as KeywordRun & {status?:string}).status??""))).sort((a,b)=>b.at-a.at);
    const latestFailure=failures[0] as (KeywordRun & {status?:string;error?:string})|undefined;
    const answerState:NonNullable<KeywordBoardRow['answerState']>=latestFailure?(["error","failed"].includes(latestFailure.status??"")?"failed":latestFailure.status==='no-answer'?'no-answer':latestFailure.status==='queued'?'queued':latestFailure.status==='posted'?'posted':'unread'):"not-checked-in-period";
    const answerReason=latestFailure?.error||(answerState==='failed'?'A stored answer check failed.':answerState==='unread'?'A stored answer could not be read.':answerState==='no-answer'?'The provider returned no readable answer.':answerState==='queued'?'An answer check is queued; no readable result has arrived.':answerState==='posted'?'An answer check is awaiting its result.':'No readable answer was saved in this period.');
    const list = Object.values(reads);
    return {
      keyword: p.text,
      answerState,answerReason,
      samples,
      id: p.id,
      reads,
      overview: ov ? { state: ov.state, at: ov.at, checkId: ov.checkId } : null,
      named: { hits: list.filter((x) => x.mentioned).length, of: list.length },
      cited: { hits: list.filter((x) => x.cited).length, of: list.length },
      brand: isBrandPrompt({ text: p.text }, o.client),
    };
  });
  const counted = rows.filter((r) => !r.brand);
  const hits = counted.reduce((n, r) => n + r.named.hits, 0);
  const of = counted.reduce((n, r) => n + r.named.of, 0);
  const platforms = KEYWORD_COLUMNS.filter((id) => rows.some((r) => r.reads[id]));
  return { rows, named: { hits, of }, platforms };
}

/** The platform's name as the tab says it. */
export const platformLabel = (id: string): string => platformOf(id)?.label ?? id;

/** One line: "named on 3 of 5 (AI Overview, AI Mode, Gemini)" for a board row; "not read yet" when nothing was. */
export function keywordLine(row: KeywordBoardRow): string {
  if (!row.named.of) return row.overview?.state === "none" ? "Google showed no AI Overview; no AI platform read yet" : "not read yet";
  const who = Object.values(row.reads).filter((x) => x.mentioned).map((x) => platformLabel(x.platform));
  return `named on ${row.named.hits} of ${row.named.of}${who.length ? ` (${who.join(", ")})` : ""}`;
}

export const keywordShare = (b: Pick<KeywordBoard, "named">): number | null => share(b.named);
