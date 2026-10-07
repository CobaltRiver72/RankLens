// What AI tracking costs a month, shown live in Settings, in the MCP's dry runs and in the server's spend check: one function so
// they cannot differ. Prices come from the platform catalog (DataForSEO's standard queue); Claude and Perplexity are estimates
// until the 10-call pilot has measured them. docs/LOCAL-AND-AI-PLAN.md, "Cost".

import { PLATFORMS, platformOf, type Platform, type PlatformId, type Tier } from "./platforms.ts";
import { DEFAULT_TRACKING, MAX_STARRED, type AiPrompt, type AiTracking } from "./types.ts";

/** Weeks in a month, for a weekly cycle's runs a month. */
export const CYCLES_PER_MONTH = { weekly: 52 / 12, monthly: 1 } as const;

/** The platforms a tier switches on. */
export function tierPlatforms(tier: Tier): PlatformId[] {
  if (tier === "core") return PLATFORMS.filter((p) => p.core).map((p) => p.id);
  return PLATFORMS.map((p) => p.id);
}

/** The settings for a tier (custom keeps whatever is given). */
export function trackingForTier(tier: Tier, base: Partial<AiTracking> = {}): AiTracking {
  const t: AiTracking = { ...DEFAULT_TRACKING, ...base, tier, platforms: tier === "custom" ? (base.platforms ?? DEFAULT_TRACKING.platforms) : tierPlatforms(tier) };
  // Standard: Claude and Perplexity on the 10 most important prompts, one sample. Full: every prompt, 3 samples everywhere.
  if (tier === "standard") return { ...t, apiPromptLimit: 10, samples: { ...t.samples, claude: 1, perplexity: 1 } };
  if (tier === "full") return { ...t, apiPromptLimit: 100, samples: { ...t.samples, claude: 3, perplexity: 3 } };
  return t;
}

export interface RunPrice {
  /** Real price once measured (`money_spent`), else the estimate. */
  usd: number;
  estimate: boolean;
}
/** Measured prices by platform (from the cost pilot), when there are any. */
export type MeasuredPrices = Partial<Record<PlatformId, number>>;

export const priceOf = (p: Platform, measured?: MeasuredPrices): RunPrice => (measured?.[p.id] != null ? { usd: measured[p.id] as number, estimate: false } : { usd: p.usd, estimate: p.estimate });

/** Samples per cycle for a platform: the client's override, else the platform's default. */
export const samplesOf = (t: Pick<AiTracking, "samples">, p: Platform) => Math.max(1, Math.min(5, Math.round(t.samples?.[p.id] ?? p.samples)));

/**
 * The prompts that go to Claude and Perplexity: the `limit` most important active ones (starred first, then in list order).
 */
export function apiPrompts(prompts: readonly AiPrompt[], limit: number): AiPrompt[] {
  const active = prompts.filter((p) => p.active);
  return [...active.filter((p) => p.starred), ...active.filter((p) => !p.starred)].slice(0, Math.max(0, limit));
}

/** The platforms one prompt goes to, given the client's settings. */
export function platformsFor(prompt: AiPrompt, t: AiTracking, prompts: readonly AiPrompt[]): Platform[] {
  const on = new Set(t.platforms);
  let list = PLATFORMS.filter((p) => on.has(p.id) && (!prompt.platforms || prompt.platforms.includes(p.id)));
  // A "near me" prompt only means something where a coordinate is sent.
  if (prompt.kind === "near-me") list = list.filter((p) => p.coordinates);
  // The paid-by-token platforms run only on the most important prompts.
  const api = new Set(apiPrompts(prompts, t.apiPromptLimit).map((p) => p.id));
  return list.filter((p) => p.source !== "api" || api.has(prompt.id));
}

/** LLM Mentions: pay-as-you-go, $0.1 a request and $0.001 a row (DataForSEO, 2026-07-01). The monthly pull: the client's domain on Google and on ChatGPT (30 rows each), then the domains cited for up to 3 topics (20 rows each). */
export const MENTIONS_REQUEST_USD = 0.1;
export const MENTIONS_ROW_USD = 0.001;
export const MENTIONS_PLAN = { domainRows: 30, topicRows: 20, topics: 3, platforms: ["google", "chat_gpt"] as const };
export const mentionsRequests = () => MENTIONS_PLAN.platforms.length + MENTIONS_PLAN.topics;
export const MENTIONS_MONTHLY_USD = +(mentionsRequests() * MENTIONS_REQUEST_USD + (MENTIONS_PLAN.platforms.length * MENTIONS_PLAN.domainRows + MENTIONS_PLAN.topics * MENTIONS_PLAN.topicRows) * MENTIONS_ROW_USD).toFixed(4);
/** Sentiment: one tiny LLM Responses call per answer that names the client (about $0.001: the model's tokens). An upper bound is shown: every run counted. */
export const SENTIMENT_USD = 0.001;

export interface Cost {
  /** Runs in one cycle, and what they cost. */
  cycleRuns: number;
  cycleUsd: number;
  /** Starred prompts' daily runs a month. */
  dailyRuns: number;
  dailyUsd: number;
  /** Over 30 days (a weekly cycle is 52/12 a month). */
  monthlyUsd: number;
  /** Part of it is an estimate (Claude / Perplexity before the pilot). */
  estimate: boolean;
  /** By platform, per cycle. */
  byPlatform: { platform: PlatformId; runs: number; usd: number; estimate: boolean }[];
  /** Platforms that need the cost pilot before they can run. */
  needsPilot: PlatformId[];
  /** A month of LLM Mentions discovery, when its switch is on (included in monthlyUsd). */
  mentionsUsd: number;
  /** A month of sentiment reading, when its switch and tracking are on: an upper bound, counting every run (included in monthlyUsd). */
  sentimentUsd: number;
}

/** The cost of a client's AI tracking as set: per cycle, per month, by platform. */
export function aiCost(t: AiTracking, prompts: readonly AiPrompt[], measured?: MeasuredPrices): Cost {
  const by = new Map<PlatformId, { runs: number; usd: number; estimate: boolean }>();
  let cycleRuns = 0;
  let cycleUsd = 0;
  let estimate = false;
  for (const pr of prompts.filter((p) => p.active)) {
    for (const p of platformsFor(pr, t, prompts)) {
      const n = samplesOf(t, p);
      const price = priceOf(p, measured);
      cycleRuns += n;
      cycleUsd += n * price.usd;
      estimate ||= price.estimate;
      const e = by.get(p.id) ?? { runs: 0, usd: 0, estimate: price.estimate };
      e.runs += n;
      e.usd += n * price.usd;
      by.set(p.id, e);
    }
  }
  // Starred prompts also run every day, once, on the platforms that aren't paid by the token.
  let dailyRuns = 0;
  let dailyUsd = 0;
  if (t.starredDaily) {
    for (const pr of prompts.filter((p) => p.active && p.starred).slice(0, MAX_STARRED)) {
      for (const p of platformsFor(pr, t, prompts).filter((x) => x.source !== "api")) {
        dailyRuns += 30;
        dailyUsd += 30 * priceOf(p, measured).usd;
      }
    }
  }
  const mentionsUsd = t.mentions ? MENTIONS_MONTHLY_USD : 0;
  const sentimentUsd = t.sentiment && t.on ? (cycleRuns * CYCLES_PER_MONTH[t.cadence] + dailyRuns) * SENTIMENT_USD : 0;
  const monthlyUsd = cycleUsd * CYCLES_PER_MONTH[t.cadence] + dailyUsd + mentionsUsd + sentimentUsd;
  return {
    cycleRuns,
    cycleUsd: +cycleUsd.toFixed(4),
    dailyRuns,
    dailyUsd: +dailyUsd.toFixed(4),
    monthlyUsd: +monthlyUsd.toFixed(2),
    estimate,
    byPlatform: [...by.entries()].map(([platform, v]) => ({ platform, runs: v.runs, usd: +v.usd.toFixed(4), estimate: v.estimate })),
    needsPilot: t.platforms.filter((id) => platformOf(id)?.needsPilot && measured?.[id] == null),
    mentionsUsd: +mentionsUsd.toFixed(4),
    sentimentUsd: +sentimentUsd.toFixed(4),
  };
}

/** What a client's switches would spend in a month as set: with tracking off only the monthly discovery can still spend (its switch is its own). */
export const monthlySpend = (t: AiTracking, c: Cost): number => (t.on ? c.monthlyUsd : c.mentionsUsd);

/**
 * Whether saving `t` over `saved` spends more than before, so the screen must ask a second time. Tracking turned on, a higher monthly cost, or the
 * monthly discovery turned on or made dearer: that last one spends ($0.62 a month) even while AI tracking itself is off.
 */
export function spendsMoreThanSaved(t: AiTracking, saved: AiTracking, c: Cost, savedC: Cost): boolean {
  return (t.on && !saved.on) || monthlySpend(t, c) > monthlySpend(saved, savedC) + 0.004;
}
