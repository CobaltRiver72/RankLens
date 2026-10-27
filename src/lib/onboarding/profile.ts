// ---------------------------------------------------------------------------
// The onboarding profile (docs/ONBOARDING-PLAN.md Part 2 #6): Kalraj's defaults for a new client, saved ONCE, applied with ONE confirm that shows
// every switch it sets and the whole monthly cost. A second, lighter profile is for small clients.
//
// What a profile sets (each through the same normalisers and cost helpers the screens use, so the total is the sum of what the screens show):
//   Google checks (cadence, depth, device), Google Maps checks (same schedule), the city keywords' own cadence, the map grid's size, spacing and
//   zoom, Business Profile reading (reviews, posts, an explicit list of the chosen map competitors with a cap, NEVER a backfill), AI visibility
//   (Core, weekly, its platforms) and AI per keyword, and keyword volumes.
// What it never does: connect Search Console or Google Analytics (only Kalraj does, in Imports), choose the grid's keywords (gate 8), write the AI
// prompts (build_ai_prompts drafts them, set_ai_prompts saves them), track a filed keyword, or start any one-off paid read.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { aiCost, trackingForTier, type MeasuredPrices } from "../ai/cost.ts";
import { keywordPlatformsOf } from "../ai/keywords.ts";
import { platformOf, type PlatformId } from "../ai/platforms.ts";
import { DEFAULT_TRACKING as AI_DEFAULT, type AiPrompt, type AiTracking, type PromptKind } from "../ai/types.ts";
import { savedGrid } from "../grid/geometry.ts";
import { GRID_CADENCE_LABEL, gridSchedule, withGridSchedule, type MapGridSetting } from "../grid/schedule.ts";
import { DEFAULT_READ_CAP, MAX_BUSINESSES, normalizeTracking as gbpTracking } from "../gbp/tracking.ts";
import type { GbpTracking } from "../gbp/types.ts";
import { keywordState } from "../rank/keywordState.ts";
import { normalizeMapsSchedule, type MapsSchedule } from "../rank/mapsSchedule.ts";
import { CADENCE_LABEL, DEVICE_LABEL, isDeviceChoice, normalizeSchedule, type DeviceChoice, type KeywordSchedule, type RankSchedule } from "../rank/schedule.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import { DEFAULT_MAPS_DEPTH } from "../serp/depth.ts";
import { DEFAULT_PROBES, DEFAULT_STRONG_PCT, probeKeywords, sizeLadder, stepLabel } from "../grid/sizePlan.ts";
import { scanCost } from "../grid/geometry.ts";
import { volumesOneTimeCost } from "../rank/trackingCost.ts";
import { switchCosts as allSwitchCosts } from "../rank/switchCosts.ts";
import { normalizeOnboarding, type Onboarding } from "./state.ts";

// --- the profile ------------------------------------------------------------------------------------------------------------------------

export type ProfileId = "standard" | "light";
export const PROFILE_IDS: readonly ProfileId[] = ["standard", "light"];

type SetCadence = "daily" | "weekly" | "biweekly" | "monthly";
const SET_CADENCES: readonly SetCadence[] = ["daily", "weekly", "biweekly", "monthly"];
export type CityCadence = "weekly" | "biweekly" | "monthly" | "same";
const CITY_CADENCES: readonly CityCadence[] = ["weekly", "biweekly", "monthly", "same"];

export interface OnboardingProfile {
  id: ProfileId;
  name: string;
  /** One line: who this profile is for. */
  summary: string;
  /** Google checks: how often, how many results, on which devices. */
  rank: { cadence: SetCadence; depth: number; device: DeviceChoice };
  /** Google Maps checks (the map pack's top 10): on the same schedule as the Google checks. */
  maps: { on: boolean; depth: number };
  /** The city keywords' own cadence ("same" leaves them on the client's). */
  city: { cadence: CityCadence };
  /** The map grid's starting size, miles between points and zoom (a client's default; the sizing below steps a service up from it). The grid's keywords are Kalraj's gate 8 and are never set here. */
  grid: { size: number; spacingMiles: number; zoom: number };
  /**
   * Map grid size from results (src/lib/grid/sizePlan.ts): per Core service, scan its top `probes` keywords at the start size, and step up while the client is in
   * the Maps top 3 at `strongPct` percent of the points or more. Each step is a paid scan shown first (grid_size_plan); the profile only records the rule.
   */
  gridSizing: { on: boolean; strongPct: number; probes: number };
  /** Business Profile reading: the client and the chosen map competitors only (no fill-ins), at most `cap` businesses. Never a backfill. */
  gbp: { on: boolean; reviews: boolean; posts: boolean; cap: number };
  /** AI visibility: the Core platforms, weekly; and each tracked keyword asked of `keywordPlatforms`. */
  ai: { on: boolean; cadence: "weekly" | "monthly"; keywords: boolean; keywordPlatforms: PlatformId[] };
  /** Keyword volumes, read ONCE (each keyword asked a single time, never refreshed monthly): a one-time cost. Google gives one number for computer and phone together. */
  volumes: { on: boolean; once: boolean };
}

/** The two profiles as shipped: Kalraj's defaults (brief §3, 2026-10-22) and a lighter one. Both are editable in the app. */
export const DEFAULT_PROFILES: Record<ProfileId, OnboardingProfile> = {
  standard: {
    id: "standard",
    name: "Standard",
    summary: "Computer and phone, weekly, depth 20, Maps the same, city keywords every 2 weeks, map grid sized from results (start 7×7 at 2 miles), Business Profile reviews and posts, AI Core and each keyword asked of the AIs monthly, keyword volumes read once.",
    rank: { cadence: "weekly", depth: 20, device: "both" },
    maps: { on: true, depth: DEFAULT_MAPS_DEPTH },
    city: { cadence: "biweekly" },
    grid: { size: 7, spacingMiles: 2, zoom: 12 },
    gridSizing: { on: true, strongPct: DEFAULT_STRONG_PCT, probes: DEFAULT_PROBES },
    gbp: { on: true, reviews: true, posts: true, cap: DEFAULT_READ_CAP },
    ai: { on: true, cadence: "monthly", keywords: true, keywordPlatforms: ["ai_mode", "chatgpt", "gemini", "copilot"] },
    volumes: { on: true, once: true },
  },
  light: {
    id: "light",
    name: "Light",
    summary: "For small clients: computer only, weekly, Maps the same, city keywords every 2 weeks, map grid sized from results (start 7×7), Business Profile reviews for a few competitors, AI Core monthly, nothing per keyword, keyword volumes read once.",
    rank: { cadence: "weekly", depth: 20, device: "desktop" },
    maps: { on: true, depth: DEFAULT_MAPS_DEPTH },
    city: { cadence: "biweekly" },
    grid: { size: 7, spacingMiles: 2, zoom: 12 },
    gridSizing: { on: true, strongPct: DEFAULT_STRONG_PCT, probes: DEFAULT_PROBES },
    gbp: { on: true, reviews: true, posts: false, cap: 6 },
    ai: { on: true, cadence: "monthly", keywords: false, keywordPlatforms: ["ai_mode", "chatgpt", "gemini", "copilot"] },
    volumes: { on: true, once: true },
  },
};

const num = (v: unknown, dflt: number, lo: number, hi: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);
const KEYWORD_PLATFORMS_ALLOWED: readonly PlatformId[] = ["ai_mode", "chatgpt", "gemini", "copilot"];

/** One profile as stored or typed, made safe; what is missing or wrong takes the shipped value of that profile. */
export function normalizeProfile(raw: unknown, id: ProfileId): OnboardingProfile {
  const d = DEFAULT_PROFILES[id];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const rank = r.rank ?? {};
  const grid = r.grid ?? {};
  const gbp = r.gbp ?? {};
  const ai = r.ai ?? {};
  const kp = Array.isArray(ai.keywordPlatforms) ? (ai.keywordPlatforms.filter((p: unknown) => KEYWORD_PLATFORMS_ALLOWED.includes(p as PlatformId)) as PlatformId[]) : d.ai.keywordPlatforms;
  const sp = Number(grid.spacingMiles);
  return {
    id,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 40) : d.name,
    summary: typeof r.summary === "string" && r.summary.trim() ? r.summary.trim().slice(0, 300) : d.summary,
    rank: {
      cadence: SET_CADENCES.includes(rank.cadence) ? rank.cadence : d.rank.cadence,
      depth: [10, 20, 30, 50, 100].includes(Number(rank.depth)) ? Number(rank.depth) : d.rank.depth,
      device: isDeviceChoice(rank.device) ? rank.device : d.rank.device,
    },
    maps: { on: bool(r.maps?.on, d.maps.on), depth: num(r.maps?.depth, d.maps.depth, 10, 100) },
    city: { cadence: CITY_CADENCES.includes(r.city?.cadence) ? r.city.cadence : d.city.cadence },
    grid: { size: [3, 5, 7, 9, 11, 13, 15].includes(Number(grid.size)) ? Number(grid.size) : d.grid.size, spacingMiles: Number.isFinite(sp) && sp >= 0.1 && sp <= 10 ? Math.round(sp * 100) / 100 : d.grid.spacingMiles, zoom: num(grid.zoom, d.grid.zoom, 3, 21) },
    gridSizing: { on: bool(r.gridSizing?.on, d.gridSizing.on), strongPct: num(r.gridSizing?.strongPct, d.gridSizing.strongPct, 50, 100), probes: num(r.gridSizing?.probes, d.gridSizing.probes, 1, 5) },
    gbp: { on: bool(gbp.on, d.gbp.on), reviews: bool(gbp.reviews, d.gbp.reviews), posts: bool(gbp.posts, d.gbp.posts), cap: num(gbp.cap, d.gbp.cap, 1, MAX_BUSINESSES) },
    ai: { on: bool(ai.on, d.ai.on), cadence: ai.cadence === "monthly" ? "monthly" : "weekly", keywords: bool(ai.keywords, d.ai.keywords), keywordPlatforms: kp },
    volumes: { on: bool(r.volumes?.on, d.volumes.on), once: bool(r.volumes?.once, d.volumes.once) },
  };
}

/** Every profile, the two ids always present (a stored list may be missing, damaged or have only one). */
export function normalizeProfiles(raw: unknown): OnboardingProfile[] {
  const list = Array.isArray(raw) ? raw : [];
  return PROFILE_IDS.map((id) => normalizeProfile(list.find((p) => p && typeof p === "object" && (p as { id?: unknown }).id === id), id));
}

/** A profile by id or by name ("standard", "Light"); the standard one when nothing is asked for. */
export function pickProfile(profiles: readonly OnboardingProfile[], want?: string | null): OnboardingProfile | null {
  const all = profiles.length ? profiles : normalizeProfiles(null);
  if (!want || !want.trim()) return all.find((p) => p.id === "standard") ?? all[0] ?? null;
  const w = want.trim().toLowerCase();
  return all.find((p) => p.id === w || p.name.toLowerCase() === w) ?? null;
}

// --- what the switches cost a month, as they are set (the ONE place; the Setup tab's totals, onboarding_status and the profile all read it) ---

export interface CostableProject {
  rankSchedule?: RankSchedule | null;
  mapsSchedule?: MapsSchedule | null;
  finderSchedule?: unknown;
  mapGrid?: MapGridSetting | null;
  keywordVolumes?: { on?: boolean; once?: boolean; since?: number } | null;
  reportShots?: unknown;
  gbpTracking?: GbpTracking | null;
  aiTracking?: Partial<AiTracking> | null;
  aiPrompts?: readonly AiPrompt[] | null;
}
export interface CostableKeyword {
  query: string;
  status?: string;
  location?: string;
  device?: DeviceChoice;
  schedule?: KeywordSchedule | null;
  depth?: number | null;
}

/** Each switch's dollars over 30 days, keyed as onboarding_status's items are. A switch that is off has no line. */
export type SwitchCosts = Partial<Record<"rankings" | "maps" | "grid" | "demand" | "gbp" | "ai" | "aiKeywords", number>>;

/**
 * The monthly cost of each switch as set, keyed as onboarding_status's items are. `activeKeywords` are the TRACKING keywords (filed ones cost
 * nothing). It reads src/lib/rank/switchCosts.ts, the one function tracking_cost_summary and onboarding_status use, so a profile's totals and
 * the status costs can never disagree.
 */
export function switchCosts(p: CostableProject, activeKeywords: readonly CostableKeyword[], o: { measured?: MeasuredPrices } = {}): SwitchCosts {
  const out: SwitchCosts = {};
  try {
    const { lines } = allSwitchCosts({ project: p as Parameters<typeof allSwitchCosts>[0]["project"], keywords: activeKeywords as Parameters<typeof allSwitchCosts>[0]["keywords"], measured: o.measured });
    const by = Object.fromEntries(lines.map((l) => [l.key, l.usd])) as Partial<Record<string, number>>;
    // A switch that is on keeps its line even at $0 (AI Core with no prompts saved yet); one that is off has none.
    if (by.google || (p.rankSchedule && p.rankSchedule.cadence !== "off")) out.rankings = by.google ?? 0;
    if (by.maps || by.finder || p.mapsSchedule?.on) out.maps = (by.maps ?? 0) + (by.finder ?? 0);
    if (by.grid) out.grid = by.grid;
    if (by.volumes) out.demand = by.volumes;
    if (by.gbp || p.gbpTracking?.on) out.gbp = by.gbp ?? 0;
    if (by.ai || p.aiTracking?.on) out.ai = by.ai ?? 0;
    if (by.aiKeywords || p.aiTracking?.keywords) out.aiKeywords = by.aiKeywords ?? 0;
  } catch {
    /* a cost that cannot be worked out is left off */
  }
  for (const k of Object.keys(out) as (keyof SwitchCosts)[]) out[k] = +Number(out[k]).toFixed(2);
  return out;
}

export const sumCosts = (c: SwitchCosts): number => +Object.values(c).reduce((n, v) => n + (v ?? 0), 0).toFixed(2);

// --- the plan -----------------------------------------------------------------------------------------------------------------------------

export interface ProfileKeyword extends CostableKeyword {
  id: string;
  tier?: "money" | "supporting";
  priority?: "low" | "medium" | "high";
  stoppedAt?: number | null;
  pageUrl?: string;
  tags?: string[];
}

/** What the server says about reading Business Profiles for the proposed list and cap (GET /api/market/gbp/plan). */
export interface GbpPreview {
  hasMaps: boolean;
  /** The businesses it would read, the client included. */
  businesses: number;
  /** Map competitors chosen in all, and how many of them are in the read (the cap can leave some out). */
  chosenTotal: number;
  chosen: number;
}

export interface SwitchLine {
  key: "rankings" | "maps" | "cityCadence" | "grid" | "gridSizing" | "gbp" | "ai" | "aiKeywords" | "demand";
  label: string;
  /** What it is now and what the profile sets, in words. */
  before: string;
  after: string;
  /** The profile changes this (false: already so). */
  changes: boolean;
  /** Not set by this run, and why (e.g. no map checks stored yet). */
  skipped?: string;
  /** A line worth saying beside it. */
  note?: string;
  /** What it costs a month before and after (0 when off). */
  beforeUsd: number;
  afterUsd: number;
  /** A one-time cost this switch will spend (a read-once volumes pull, the first map grid scans), NOT part of the monthly total. */
  oneTimeUsd?: number;
}

export interface ProfilePlan {
  profile: { id: ProfileId; name: string };
  lines: SwitchLine[];
  /** Each switch's cost after, keyed as onboarding_status's items; `totalUsd` is their sum: what the screens add up to. */
  costs: SwitchCosts;
  totalUsd: number;
  beforeTotalUsd: number;
  deltaUsd: number;
  /** The same total if every FILED keyword were tracked and the 16 prompts of the pattern were saved: what the client costs once the roster and the prompts exist. */
  whenFilled: { totalUsd: number; filedKeywords: number; promptsAssumed: number; oneTimeUsd: number };
  /** What the profile's read-once and first-step switches spend ONCE for the keywords tracking now (volumes; the first map grid scans). Not monthly. */
  oneTimeUsd: number;
  /** True when at least one switch changes. */
  changes: boolean;
  /** Raises what is spent (a switch goes on or a cost rises): the apply needs a confirm either way; the app's button says "Yes, set up". */
  spendsMore: boolean;
  /** What is written: the project's columns and the city keywords' own cadence. */
  patch: Partial<{ rankSchedule: RankSchedule; mapsSchedule: MapsSchedule; mapGrid: MapGridSetting; gbpTracking: GbpTracking; aiTracking: AiTracking; keywordVolumes: { on: boolean; since?: number; once?: boolean } }>;
  keywordSchedules: { id: string; query: string; schedule: KeywordSchedule }[];
  /** Said in every dry run. */
  notDone: string[];
  notes: string[];
}

/** The synthetic prompt list of Kalraj's pattern (6 best, 3 cost, 3 near-me, 2 compare, 2 brand), for pricing AI before the real prompts are saved. */
export const PATTERN_COUNTS: Record<PromptKind, number> = { commercial: 6, question: 3, "near-me": 3, compare: 2, brand: 2 };
export function patternPrompts(): AiPrompt[] {
  const out: AiPrompt[] = [];
  for (const kind of Object.keys(PATTERN_COUNTS) as PromptKind[]) for (let i = 0; i < PATTERN_COUNTS[kind]; i++) out.push({ id: `pattern|${kind}|${i}`, text: `${kind} ${i}`, kind, starred: false, active: true, createdAt: 0 });
  return out;
}

const cad = (s: { cadence?: string; everyDays?: number } | null | undefined) => (s && s.cadence && s.cadence !== "off" ? CADENCE_LABEL[s.cadence as keyof typeof CADENCE_LABEL] ?? s.cadence : "Off");
const rankText = (s: RankSchedule | null | undefined) => (s && s.cadence !== "off" ? `${cad(s)}, ${s.depth ?? 20} results, ${DEVICE_LABEL[s.device ?? "desktop"].toLowerCase()}` : "Off");
const usdText = (n: number) => `$${n.toFixed(2)}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Is this keyword a city keyword: aimed at a location page, or tagged "location" (the same rule onboarding_status counts city keywords by). */
export const isCityKeyword = (k: { pageUrl?: string; tags?: string[] }, locationPageKeys: ReadonlySet<string>): boolean => (!!k.pageUrl && locationPageKeys.has(pageKey(k.pageUrl))) || (k.tags ?? []).some((t) => String(t).toLowerCase() === "location");

/**
 * What applying `profile` to this client would set, switch by switch, and what it would cost a month. Pure: it reads, it never writes.
 * `keywords` are ALL the client's keyword rows (tracking, filed and retired). `gbp` is the server's read of who GBP tracking would read for the
 * profile's list and cap (null: not asked, so the GBP line says it could not be worked out).
 */
export function planProfile(o: {
  profile: OnboardingProfile;
  project: CostableProject & { onboarding?: Onboarding | null };
  keywords: readonly ProfileKeyword[];
  locationPageKeys: ReadonlySet<string>;
  gbp: GbpPreview | null;
  /** The client's services (Core ones are sized from results). */
  services?: readonly { name: string; core?: boolean; url?: string; mainKeyword?: string }[];
  measured?: MeasuredPrices;
  now: number;
}): ProfilePlan {
  const { profile, project: p, now } = o;
  const lines: SwitchLine[] = [];
  const notes: string[] = [];
  const rows = o.keywords;
  const tracking = rows.filter((k) => k.status === "active");
  const filed = rows.filter((k) => keywordState(k) === "filed");
  const beforeCosts = switchCosts(p, tracking, { measured: o.measured });

  const patch: ProfilePlan["patch"] = {};
  // The project as it will be, built switch by switch, so the "after" cost comes from the same helpers on the same row.
  const next: CostableProject = { ...p };

  // 1. Google checks.
  const rank = normalizeSchedule({ cadence: profile.rank.cadence, depth: profile.rank.depth, device: profile.rank.device, autoDepth: p.rankSchedule?.autoDepth });
  next.rankSchedule = rank;
  if (!same(p.rankSchedule ?? null, rank)) patch.rankSchedule = rank;

  // 2. Maps (the same schedule as Google). Its depth and the other map options of the client are kept.
  const wasMaps = normalizeMapsSchedule(p.mapsSchedule);
  const maps = normalizeMapsSchedule({ ...wasMaps, on: profile.maps.on, depth: profile.maps.depth, cadence: undefined });
  next.mapsSchedule = profile.maps.on ? maps : { ...wasMaps, on: false };
  if (!same(p.mapsSchedule ?? null, next.mapsSchedule)) patch.mapsSchedule = next.mapsSchedule as MapsSchedule;

  // 3. The city keywords' own cadence (a cadence a keyword already has of its own is kept).
  const keywordSchedules: ProfilePlan["keywordSchedules"] = [];
  let cityRows = 0;
  let cityKept = 0;
  if (profile.city.cadence !== "same") {
    for (const k of rows) {
      if (keywordState(k) === "retired" || !isCityKeyword(k, o.locationPageKeys)) continue;
      cityRows++;
      if (k.schedule?.cadence) {
        cityKept++;
        continue;
      }
      keywordSchedules.push({ id: k.id, query: k.query, schedule: { cadence: profile.city.cadence } });
    }
  }
  const scheduled = new Map(keywordSchedules.map((s) => [s.id, s.schedule]));
  const withCity = (list: readonly ProfileKeyword[]): ProfileKeyword[] => list.map((k) => (scheduled.has(k.id) ? { ...k, schedule: scheduled.get(k.id) } : k));
  const trackingAfter = withCity(tracking);

  // 4. The map grid: size, spacing, zoom. Its keywords are gate 8 and stay as they are.
  const gridNow = savedGrid(p.mapGrid);
  const gridCfg = { ...gridNow, size: profile.grid.size as typeof gridNow.size, spacingMiles: profile.grid.spacingMiles, zoom: profile.grid.zoom };
  const gridNext = withGridSchedule({ ...(p.mapGrid ?? {}), ...gridCfg }, gridSchedule(p.mapGrid));
  next.mapGrid = gridNext;
  if (!same({ size: gridNow.size, spacingMiles: gridNow.spacingMiles, zoom: gridNow.zoom }, { size: gridCfg.size, spacingMiles: gridCfg.spacingMiles, zoom: gridCfg.zoom })) patch.mapGrid = gridNext;

  // 5. Volumes.
  const volOnce = profile.volumes.on && profile.volumes.once;
  next.keywordVolumes = profile.volumes.on ? { on: true, ...(volOnce ? { once: true } : {}) } : p.keywordVolumes?.on ? { on: false } : p.keywordVolumes ?? null;
  if (!!p.keywordVolumes?.on !== profile.volumes.on || (profile.volumes.on && !!p.keywordVolumes?.once !== volOnce)) patch.keywordVolumes = profile.volumes.on ? { on: true, since: p.keywordVolumes?.on ? p.keywordVolumes.since ?? now : now, ...(volOnce ? { once: true } : {}) } : { on: false };

  // 6. Business Profile reading.
  let gbpSkipped: string | undefined;
  let gbpNote: string | undefined;
  if (profile.gbp.on) {
    if (!o.gbp) gbpSkipped = "Could not ask the server who would be read, so Business Profile reading was left as it is.";
    else if (!o.gbp.hasMaps) gbpSkipped = "Needs stored Google Maps checks first (they say which businesses to read): apply the profile again after the first Maps check.";
    else {
      const cfg = gbpTracking({ on: true, reviews: profile.gbp.reviews, posts: profile.gbp.posts, backfill: false, list: "chosen", businesses: Math.max(1, Math.min(profile.gbp.cap, o.gbp.businesses)), since: p.gbpTracking?.on ? p.gbpTracking.since ?? now : now });
      next.gbpTracking = cfg;
      if (!same(gbpTracking(p.gbpTracking), cfg)) patch.gbpTracking = cfg;
      const left = Math.max(0, o.gbp.chosenTotal - o.gbp.chosen);
      gbpNote = `Reads the client and ${o.gbp.chosen} chosen map competitor(s)${left ? `, ${left} more chosen are left out by the cap of ${profile.gbp.cap}` : ""}, no nearby fill-ins, no backfill.${o.gbp.chosen === 0 ? " No map competitors are chosen yet (gate 7): apply again after they are, to read them." : ""}`;
    }
  } else if (p.gbpTracking?.on) {
    next.gbpTracking = { ...gbpTracking(p.gbpTracking), on: false };
    patch.gbpTracking = next.gbpTracking;
  }

  // 7. AI visibility: Core, weekly, its platforms; and each keyword asked.
  const ai0 = { ...AI_DEFAULT, ...(p.aiTracking ?? {}) } as AiTracking;
  let ai1: AiTracking = trackingForTier("core", { ...ai0, on: profile.ai.on, cadence: profile.ai.cadence, starredDaily: false });
  ai1 = { ...ai1, keywords: profile.ai.keywords, keywordPlatforms: profile.ai.keywordPlatforms, ...(profile.ai.on && !ai0.on ? { since: now } : {}) };
  const pricedPlatforms = ai1.platforms.filter((id) => !platformOf(id)?.needsPilot || o.measured?.[id] != null);
  ai1 = { ...ai1, platforms: pricedPlatforms.length ? pricedPlatforms : ai1.platforms };
  next.aiTracking = ai1;
  if (!same(ai0, ai1)) patch.aiTracking = ai1;
  const prompts = (p.aiPrompts ?? []).filter((x) => x?.active !== false);

  // ---- the numbers, from the project as it will be ----
  const afterCosts = switchCosts(next, trackingAfter, { measured: o.measured });
  const beforeTotal = sumCosts(beforeCosts);
  const total = sumCosts(afterCosts);

  // What it would cost with the filed keywords tracked and the 16 prompts of the pattern saved.
  const allActive = withCity([...tracking, ...filed.map((k) => ({ ...k, status: "active" }))]);
  const filledProject: CostableProject = { ...next, aiPrompts: prompts.length >= 16 ? prompts : patternPrompts() };
  const filledTotal = sumCosts(switchCosts(filledProject, allActive, { measured: o.measured }));

  // One-time costs: the read-once volumes pull, and the first map grid scans (each Core service's top keywords at the start size). Never in the monthly total.
  const volOneTime = volumesOneTimeCost(next as Parameters<typeof volumesOneTimeCost>[0], trackingAfter);
  const volOneTimeFilled = volumesOneTimeCost(next as Parameters<typeof volumesOneTimeCost>[0], allActive);
  const coreServices = (o.services ?? []).filter((s) => s.core);
  const isCity = (r: { pageUrl?: string; tags?: string[] }) => isCityKeyword(r, o.locationPageKeys);
  const firstStep = sizeLadder({ spacingMiles: profile.grid.spacingMiles, zoom: profile.grid.zoom })[0];
  const sizing = coreServices.map((s) => {
    const probes = probeKeywords(s, tracking as Parameters<typeof probeKeywords>[1], isCity, profile.gridSizing.probes);
    const probesFilled = probeKeywords(s, allActive as Parameters<typeof probeKeywords>[1], isCity, profile.gridSizing.probes);
    return { name: s.name, probes, probesFilled };
  });
  const gridFirstUsd = +sizing.reduce((n, s) => n + scanCost(firstStep, s.probes.length).usd, 0).toFixed(4);
  const gridFirstFilledUsd = +sizing.reduce((n, s) => n + scanCost(firstStep, s.probesFilled.length).usd, 0).toFixed(4);
  const oneTimeUsd = +(volOneTime + (profile.gridSizing.on ? gridFirstUsd : 0)).toFixed(4);
  const oneTimeFilledUsd = +(volOneTimeFilled + (profile.gridSizing.on ? gridFirstFilledUsd : 0)).toFixed(4);

  lines.push({
    key: "rankings",
    label: "Google checks",
    before: rankText(p.rankSchedule),
    after: rankText(rank),
    changes: !!patch.rankSchedule,
    beforeUsd: beforeCosts.rankings ?? 0,
    afterUsd: afterCosts.rankings ?? 0,
    ...(tracking.length === 0 ? { note: "No keyword is tracking yet (they are only filed), so this costs nothing until some are switched on." } : {}),
  });
  lines.push({
    key: "maps",
    label: "Google Maps checks",
    before: p.mapsSchedule?.on ? `On, ${wasMaps.cadence ? CADENCE_LABEL[wasMaps.cadence] : "same as Google"}, ${wasMaps.depth} deep` : "Off",
    after: profile.maps.on ? `On, same as Google, ${maps.depth} deep` : "Off",
    changes: !!patch.mapsSchedule,
    beforeUsd: beforeCosts.maps ?? 0,
    afterUsd: afterCosts.maps ?? 0,
  });
  if (profile.city.cadence !== "same") {
    lines.push({
      key: "cityCadence",
      label: "City keywords",
      before: cityRows ? `${cityRows} city keyword(s) on the client's cadence${cityKept ? `, ${cityKept} with their own` : ""}` : "None filed yet",
      after: cityRows ? `${keywordSchedules.length} set to ${CADENCE_LABEL[profile.city.cadence as keyof typeof CADENCE_LABEL].toLowerCase()}${cityKept ? `; ${cityKept} keep the cadence they have` : ""}` : `Every 2 weeks when some are filed`,
      changes: keywordSchedules.length > 0,
      beforeUsd: 0,
      afterUsd: 0,
      note: "Their cost is inside Google checks and Maps checks above.",
    });
  }
  lines.push({
    key: "grid",
    label: "Map grid",
    before: `${gridNow.size}×${gridNow.size}, ${gridNow.spacingMiles} mi, zoom ${gridNow.zoom}`,
    after: `${gridCfg.size}×${gridCfg.size}, ${gridCfg.spacingMiles} mi, zoom ${gridCfg.zoom}`,
    changes: !!patch.mapGrid,
    beforeUsd: beforeCosts.grid ?? 0,
    afterUsd: afterCosts.grid ?? 0,
    note: gridSchedule(p.mapGrid).length ? `${gridSchedule(p.mapGrid).length} keyword(s) scanned (${gridSchedule(p.mapGrid).map((g) => `${g.keyword}: ${GRID_CADENCE_LABEL[g.cadence].toLowerCase()}`).join("; ")}).` : "The client's starting size. Which keywords are scanned, and how often, is Kalraj's gate 8, so nothing is scanned until they are chosen.",
  });
  lines.push({
    key: "gridSizing",
    label: "Map grid size from results",
    before: p.onboarding?.gridSizing?.services && Object.keys(p.onboarding.gridSizing.services).length ? `${Object.keys(p.onboarding.gridSizing.services).length} service(s) sized` : "Not sized yet",
    after: profile.gridSizing.on ? `Per Core service: scan its top ${profile.gridSizing.probes} keywords at ${stepLabel(firstStep)}, step up while the client is in the top 3 at ${profile.gridSizing.strongPct}% of points or more` : "Off",
    changes: false,
    beforeUsd: 0,
    afterUsd: 0,
    ...(profile.gridSizing.on ? { oneTimeUsd: gridFirstUsd } : {}),
    note: profile.gridSizing.on
      ? `Nothing is scanned by applying the profile: grid_size_plan shows each step's price and scans only on a confirm. The first step for ${sizing.filter((s) => s.probes.length).length} Core service(s) is ${usdText(gridFirstUsd)} one time${gridFirstFilledUsd > gridFirstUsd ? ` (${usdText(gridFirstFilledUsd)} once their keywords are tracked)` : ""}; each wider step costs more.`
      : "Not used: the grid keeps the client's size.",
  });
  lines.push({
    key: "gbp",
    label: "Business Profile reading",
    before: p.gbpTracking?.on ? `On, ${p.gbpTracking.businesses ?? 10} businesses${p.gbpTracking.list === "chosen" ? ", chosen only" : ""}` : "Off",
    after: !profile.gbp.on ? "Off" : gbpSkipped ? "Left as it is" : `On: reviews ${profile.gbp.reviews ? "weekly" : "off"}, posts ${profile.gbp.posts ? "weekly" : "off"}, chosen competitors only, at most ${profile.gbp.cap}`,
    changes: !!patch.gbpTracking,
    ...(gbpSkipped ? { skipped: gbpSkipped } : {}),
    ...(gbpNote ? { note: gbpNote } : {}),
    beforeUsd: beforeCosts.gbp ?? 0,
    afterUsd: afterCosts.gbp ?? 0,
  });
  lines.push({
    key: "ai",
    label: "AI visibility (Core)",
    before: p.aiTracking?.on ? `On, ${ai0.cadence}, ${ai0.platforms.length} platforms` : "Off",
    after: profile.ai.on ? `On, ${ai1.cadence}, ${ai1.platforms.map((id) => platformOf(id)?.label ?? id).join(", ")}` : "Off",
    changes: !same({ on: ai0.on, tier: ai0.tier, cadence: ai0.cadence, platforms: ai0.platforms, starredDaily: ai0.starredDaily }, { on: ai1.on, tier: ai1.tier, cadence: ai1.cadence, platforms: ai1.platforms, starredDaily: ai1.starredDaily }),
    beforeUsd: beforeCosts.ai ?? 0,
    afterUsd: afterCosts.ai ?? 0,
    ...(prompts.length ? {} : { note: `No prompts are saved yet, so it asks nothing and costs nothing until they are (build_ai_prompts drafts the 16, set_ai_prompts saves them). With 16 it would add about ${usdText(+(sumCosts({ ai: aiCost(ai1, patternPrompts(), o.measured).monthlyUsd })).toFixed(2))} a month.` }),
  });
  lines.push({
    key: "aiKeywords",
    label: "AI per keyword",
    before: p.aiTracking?.keywords ? `On, ${keywordPlatformsOf(p.aiTracking).length} platforms` : "Off",
    after: profile.ai.keywords ? `On, ${keywordPlatformsOf(ai1).map((id) => platformOf(id)?.label ?? id).join(", ")}` : "Off",
    changes: !!p.aiTracking?.keywords !== profile.ai.keywords || (profile.ai.keywords && !same(keywordPlatformsOf(p.aiTracking), keywordPlatformsOf(ai1))),
    beforeUsd: beforeCosts.aiKeywords ?? 0,
    afterUsd: afterCosts.aiKeywords ?? 0,
    note: "Priced on the tracking keywords; it grows with the roster.",
  });
  lines.push({
    key: "demand",
    label: "Keyword volumes",
    before: p.keywordVolumes?.on ? (p.keywordVolumes.once ? "On, read once" : "On, monthly") : "Off",
    after: profile.volumes.on ? (volOnce ? "On, read once" : "On, monthly") : "Off",
    changes: !!patch.keywordVolumes,
    beforeUsd: beforeCosts.demand ?? 0,
    afterUsd: afterCosts.demand ?? 0,
    ...(volOnce ? { oneTimeUsd: volOneTime, note: `Read ONCE: each tracked keyword is asked a single time (${volOneTime > 0 ? `${usdText(volOneTime)} one time for the ${tracking.length} tracking now` : "nothing is tracking yet, so nothing is asked yet"}), never refreshed monthly, so it is not in the monthly total. Google gives one number for computer and phone together: there is no device split.` } : {}),
  });

  const changes = lines.some((l) => l.changes);
  const spendsMore = total > beforeTotal + 0.004 || (!p.rankSchedule || p.rankSchedule.cadence === "off") && rank.cadence !== "off" || (!p.gbpTracking?.on && !!patch.gbpTracking?.on) || (!p.aiTracking?.on && ai1.on) || (!p.aiTracking?.keywords && !!ai1.keywords) || (!p.mapsSchedule?.on && next.mapsSchedule?.on === true);
  if (filed.length) notes.push(`${filed.length} filed keyword(s) are not tracked: filing never starts tracking. Once they are tracked the total rises to about ${usdText(filledTotal)} (with 16 AI prompts).`);
  return {
    profile: { id: profile.id, name: profile.name },
    lines,
    costs: afterCosts,
    totalUsd: total,
    beforeTotalUsd: beforeTotal,
    deltaUsd: +(total - beforeTotal).toFixed(2),
    whenFilled: { totalUsd: filledTotal, filedKeywords: filed.length, promptsAssumed: prompts.length >= 16 ? prompts.length : 16, oneTimeUsd: oneTimeFilledUsd },
    oneTimeUsd,
    changes,
    spendsMore,
    patch,
    keywordSchedules,
    notDone: [
      "Search Console and Google Analytics are not connected: only Kalraj connects them (Imports).",
      "No backfill and no map grid scan is started. The switches take effect on the scheduler's next pass, inside the daily limits; the read-once keyword volumes are asked a single time when keywords are tracking.",
      "The map grid's keywords (gate 8) and the AI prompts (gate 10) are not set: build_ai_prompts drafts the prompts for review, and grid_size_plan sizes the grid step by step with each price shown first.",
    ],
    notes,
  };
}

/** The project row with the plan applied and the profile use recorded in `onboarding.profile`. */
export function applyProfilePatch<P extends { onboarding?: Onboarding | null }>(project: P, plan: ProfilePlan, who: { by: string; now: number }): P & { updatedAt: number } {
  const ob = normalizeOnboarding(project.onboarding);
  return {
    ...project,
    ...plan.patch,
    onboarding: { ...ob, profile: { id: plan.profile.id, name: plan.profile.name, by: who.by, at: who.now, monthlyUsd: plan.totalUsd }, updatedAt: who.now },
    updatedAt: who.now,
  };
}
