// The app's reads of the AI visibility routes (server/aiApi.mjs). docs/LOCAL-AND-AI-PLAN.md, Phase AI.

import type { Cost } from "./cost";
import type { CellStats, CompetitorRow, PlatformScore, Rate, SentimentTally } from "./metrics";
import type { AiReportPart } from "./report";
import type { PlatformId } from "./platforms";
import type { KeywordBoard } from "./keywords";
import type { AiPrompt, AiTracking } from "./types";

/** Posting that failed as a whole (a network error, no funds): the runs stay queued and are tried again, with the error and when. */
export interface AiFailing {
  platform: PlatformId;
  label: string;
  /** How many runs (of this client; of every client when read for the scheduler) wait on it. */
  runs: number;
  error: string | null;
  tries: number;
  since: number | null;
  at: number | null;
  retryAt: number | null;
}

export interface AiStatus {
  counts: { queued: number; posted: number; done: number; error: number; /** Paid runs whose reply could not be read ("no answer"). */ noAnswer?: number };
  lastError: { error: string; at: number } | null;
  lastDoneAt: number | null;
  /** What is held back because posting failed as a whole (see AiFailing). */
  failing?: AiFailing[];
}

/** What a pass reports (POST /api/ai/run, /tick, /keywords/run, /pilot). */
export interface AiRunResult {
  posted: number;
  queued: number;
  costUsd: number;
  ingested?: number;
  stopped?: string;
  /** The request itself failed: the runs stay queued and are tried again by themselves. */
  error?: string;
  /** Runs the provider refused one by one. */
  errors?: number;
  /** Runs left queued because posting failed as a whole. */
  postFailed?: number;
}

/**
 * The note for a pass that went wrong, or null when it went fine: a stop at the ceiling is a warning; an error is bad when nothing was sent
 * ("0 sent: <error>") and a warning when only part of it went. The old notes said "Queued and sent 0 answers ($0.12)" over a failure.
 */
export function runTrouble(run: AiRunResult | undefined | null): { tone: "warning" | "bad"; text: string } | null {
  if (!run) return null;
  if (run.stopped) return { tone: "warning", text: `Stopped: ${run.stopped}` };
  if (!run.error && !run.errors) return null;
  const sent = run.posted ?? 0;
  const text = `${sent} sent${run.errors ? `, ${run.errors} refused` : ""}${run.error ? `: ${run.error}` : ""}${run.postFailed ? `. ${run.postFailed} stay queued and are tried again by themselves.` : ""}`;
  return { tone: sent === 0 ? "bad" : "warning", text };
}

/** What the keyword switch would do as set (GET /api/ai/settings → `keywords`, and the Keywords tab). */
export interface AiKeywordsPreview {
  on: boolean;
  keywords: number;
  platforms: PlatformId[];
  cost: Cost;
  needsPilot: PlatformId[];
  due: number;
  newCycle: boolean;
}

export interface AiKeywords {
  on: boolean;
  board: KeywordBoard;
  columns: PlatformId[];
  preview: AiKeywordsPreview;
  status: AiStatus;
  clientDomain: string | null;
  /** The day SERP checks began keeping the AI Overview ("2026-10-14"). */
  overviewKeptFrom: string;
}

export interface AiSettings {
  tracking: AiTracking;
  keywords?: AiKeywordsPreview | null;
  cost: Cost;
  measured: Partial<Record<PlatformId, { usd: number; runs: number }>>;
  status: AiStatus;
  scheduler: { on: boolean; lastTickAt: number | null; lastError: { at: number; message: string } | null };
  dataforseoKey: boolean;
  sandbox: boolean;
  spentThisMonth: { usd: number; n: number };
}

export interface AiOverview {
  platforms: PlatformScore[];
  trend: { cycleAt: number; share: number | null; rolling: number | null }[];
  shareOfVoice: { key: string; name: string; mentions: number; citations: number; share: number | null; citationShare: number | null }[];
  changes: { promptId: string; platform: PlatformId; kind: "lost" | "gained"; before: { hits: number; of: number }; now: { hits: number; of: number }; prompt: string }[];
  cycleAt: number | null;
  /** Every stored answer, brand checks included. */
  runs: number;
  /** The answers the numbers are made of (brand checks left out). */
  counted: number;
  /** Prompts naming the client: their answers per platform, never counted in the numbers above. */
  brand: { prompts: { id: string; text: string }[]; platforms: PlatformScore[] };
  status: AiStatus;
  /** Sentiment of the sentences that name the client, by platform (only when the switch is on and some were read). */
  sentiment?: Partial<Record<PlatformId, SentimentTally>> | null;
}

export interface AiMatrix {
  prompts: AiPrompt[];
  platforms: PlatformId[];
  cells: Record<string, Record<string, (CellStats & { runIds: string[] }) | null>>;
  cycleAt: number | null;
  /** Prompts naming the client (brand checks): shown, never counted in the visibility numbers. */
  brandPromptIds: string[];
}

export interface AiAnswerRun {
  id: string;
  promptText: string;
  platform: PlatformId;
  sample: number;
  kind: "cycle" | "daily" | "manual";
  cycleAt: number;
  doneAt: number | null;
  model: string | null;
  askedLocation: string | null;
  locationMode: string | null;
  costUsd: number | null;
  checkUrl: string | null;
  status: string;
  error: string | null;
  answer: null | {
    mentioned: boolean;
    rank: number | null;
    cited: boolean;
    citedUrls: string[];
    competitors: { key: string; name: string; mentioned: boolean; rank: number | null; cited: boolean }[];
    sources: { domain: string; url?: string; title?: string; rank: number }[];
    fanOut: string[];
    named: { name: string; who: string | null }[];
    sentiment?: string | null;
    snippet: string | null;
    markdown: string | null;
  };
}

export interface AiCell {
  platform: { id: PlatformId; label: string; caveat: string | null; source: string };
  prompt: AiPrompt | null;
  runs: AiAnswerRun[];
  clientDomain: string | null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/ai/${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !out?.ok) throw Object.assign(new Error(out?.message || `AI visibility: HTTP ${res.status}`), { code: out?.code });
  return out;
}
const q = encodeURIComponent;
export const aiSettings = (c: string) => call<AiSettings>("GET", `settings?client=${q(c)}`);
export const aiOverview = (c: string) => call<AiOverview>("GET", `overview?client=${q(c)}`);
export const aiMatrix = (c: string) => call<AiMatrix>("GET", `matrix?client=${q(c)}`);
export const aiCell = (c: string, prompt: string, platform: string) => call<AiCell>("GET", `cell?client=${q(c)}&prompt=${q(prompt)}&platform=${q(platform)}`);
export const aiSuggest = (c: string) => call<{ prompts: AiPrompt[]; notes: string[] }>("POST", `suggest?client=${q(c)}`);
export const aiRunPreview = (c: string, o: { promptIds?: string[]; platforms?: string[] } = {}) => call<{ dryRun: true; runs: number; costUsd: number; estimate: boolean; needsPilot: string[] }>("POST", `run?client=${q(c)}`, o);
export const aiRunNow = (c: string, o: { promptIds?: string[]; platforms?: string[] } = {}) => call<{ run: AiRunResult }>("POST", `run?client=${q(c)}`, { ...o, confirm: true });
export const aiKeywords = (c: string) => call<AiKeywords>("GET", `keywords?client=${q(c)}`);
export const aiKeywordsRunPreview = (c: string) => call<{ dryRun: true; runs: number; costUsd: number; estimate: boolean; needsPilot: string[]; platforms: PlatformId[]; keywords: number }>("POST", `keywords/run?client=${q(c)}`, {});
export const aiKeywordsRunNow = (c: string) => call<{ run: AiRunResult }>("POST", `keywords/run?client=${q(c)}`, { confirm: true });
export const aiTick = (c: string) => call<{ run: AiRunResult }>("POST", `tick?client=${q(c)}`);

export interface AiCompetitors {
  competitors: CompetitorRow[];
  alsoNamed: { name: string; count: number }[];
  runs: number;
  prompts: { id: string; text: string }[];
}
export interface AiSources {
  clientDomain: string | null;
  leaderboard: { domain: string; citations: number; promptsCiting: number; clientCited: boolean; example?: string }[];
  citedPages: { url: string; citations: number; prompts: number }[];
  fanOut: { query: string; count: number; prompts: number }[];
  runs: number;
}
export interface AiPortfolioLine {
  on: boolean;
  cycleAt: number | null;
  named: Rate;
  change: number | null;
  lost: number;
}
export interface AiPilot {
  dryRun: boolean;
  platforms: string[];
  calls: number;
  estimateUsd: number;
  alreadyMeasured: string[];
  prompts: number;
  done?: boolean;
  blocked?: string;
  run?: AiRunResult;
}
export const aiCompetitors = (c: string) => call<AiCompetitors>("GET", `competitors?client=${q(c)}`);
export const aiSources = (c: string) => call<AiSources>("GET", `sources?client=${q(c)}`);
export const aiPortfolio = () => call<{ clients: Record<string, AiPortfolioLine> }>("GET", "portfolio");
export const aiPilotPreview = (c: string) => call<AiPilot>("POST", `pilot?client=${q(c)}`, {});
export const aiPilotRun = (c: string) => call<AiPilot>("POST", `pilot?client=${q(c)}`, { confirm: true });

export interface AiMentions {
  on: boolean;
  pulledAt: string | null;
  /** The newest pull stopped part way (some requests worked, one failed): what is shown is what it got. */
  partial?: boolean;
  /** The last automatic or manual pull failed: why, when, and how many in a row (a failure is tried again a day later, twice at most). */
  lastFailure?: { at: number | null; error: string | null; failsInRow: number } | null;
  domain?: Record<string, { total: number }>;
  questions?: { platform: string; question: string; cited: boolean }[];
  topSources?: { domain: string; mentions: number }[];
  cost: number;
}
export interface AiMentionsPreview {
  dryRun?: boolean;
  requests: number;
  maxUsd: number;
  domain: string | null;
  topics: string[];
  lastPulledAt: number | null;
  on: boolean;
  run?: { pulled?: number; costUsd?: number; stopped?: string; skipped?: string; error?: string; failed?: string; partial?: boolean };
}
export const aiMentions = (c: string) => call<AiMentions>("GET", `mentions?client=${q(c)}`);
export const aiMentionsPreview = (c: string) => call<AiMentionsPreview>("POST", `mentions?client=${q(c)}`, {});
export const aiMentionsRun = (c: string) => call<AiMentionsPreview>("POST", `mentions?client=${q(c)}`, { confirm: true });
export const aiReport = (c: string, month: string) => call<{ part: AiReportPart | null }>("GET", `report?client=${q(c)}&month=${q(month)}`);
