// ---------------------------------------------------------------------------
// Coverage before share (docs/MARKET-PLAN.md, rule 4): for each of the five places and for demand, whether it is measured at all, how often,
// when it was last read, and what switching it on costs a month. Nothing blank pretends to be a zero. Costs come from the cost helpers the
// switches themselves show (monthlyCost, mapsMonthlyCost, scanCost, aiCost, monthlyVolumesCost): no price is written here.
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { aiCost, trackingForTier } from "../ai/cost.ts";
import { keywordCost, keywordsOn } from "../ai/keywords.ts";
import { generatePrompts } from "../ai/prompts.ts";
import type { AiPrompt, AiTracking } from "../ai/types.ts";
import { DEFAULT_GRID, savedGrid, scanCost } from "../grid/geometry.ts";
import { GRID_CADENCE_LABEL, gridSchedule, type MapGridSetting } from "../grid/schedule.ts";
import { DEFAULT_RANK_SCHEDULE, CADENCE_LABEL, cadenceDays, monthlyCost, type RankSchedule } from "../rank/schedule.ts";
import { rosterKey } from "../rank/types.ts";
import { mapsMonthlyCost, normalizeMapsSchedule, type MapsSchedule } from "../rank/mapsSchedule.ts";
import { monthlyVolumesCost } from "../volumes/volumes.ts";
import type { CoveragePlace, CoverageRow, CoverageState } from "./types.ts";

export interface CoverageKeyword {
  query: string;
  status?: "active" | "retired";
  tier?: "money" | "supporting";
  location?: string;
  schedule?: { cadence: RankSchedule["cadence"]; everyDays?: number } | null;
  device?: "desktop" | "mobile";
}

export interface CoverageInputs {
  project: {
    name?: string;
    rankSchedule?: RankSchedule | null;
    mapsSchedule?: MapsSchedule | null;
    mapGrid?: MapGridSetting | null;
    aiTracking?: Partial<AiTracking> | null;
    keywordVolumes?: { on?: boolean } | null;
  };
  keywords: readonly CoverageKeyword[];
  aiPrompts: readonly AiPrompt[];
  /**
   * What the stores hold: how many keywords have a reading, and when the newest was taken (ms). `checks` (with `now`) is each keyword's NEWEST good check:
   * with it a keyword whose newest check is older than twice its cadence (and a day) is "read" but not current, and the card says so.
   */
  organic: { read: number; lastAt: number | null; checks?: readonly { keyword: string; at: number }[] };
  maps: { read: number; lastAt: number | null; checks?: readonly { keyword: string; at: number }[] };
  /** The moment the readings are judged against (ms); absent = no freshness check. */
  now?: number;
  grid: { read: number; lastAt: number | null };
  /** Counted AI answers (brand checks left out), the settled cycles read, and the newest answer (ms); AI Overview answers apart. */
  ai: { answers: number; cycles: number; lastAt: number | null; aoAnswers: number; aoLastAt: number | null };
  /** The answers to the keywords as typed: counted (the newest per keyword × platform), the paid ones and Google's AI Overview read from the checks apart, the settled paid cycles, the newest (ms). */
  aiKeyword?: { answers: number; paid: number; overviews: number; cycles: number; lastAt: number | null };
  /** `read`: keywords with a number; `asked`: keywords asked at all (a "no data at Google" answer is final and counts as asked), absent = not told. */
  volumes: { read: number; lastAt: number | null; asked?: number };
  /** Prices the pilot measured, per platform (USD a run). */
  measuredPrices?: Record<string, number>;
}

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);
const day = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : "");
const usd2 = (n: number) => Math.round(n * 100) / 100;
const MAX_GRID_KEYWORDS = 5;

const SWITCH = {
  rankSchedule: { kind: "rankSchedule", label: "Google rank checks (daily, top 20)", tool: "set_rank_schedule" },
  mapsSchedule: { kind: "mapsSchedule", label: "Google Maps rank (daily)", tool: "set_maps_schedule" },
  gridSchedule: { kind: "gridSchedule", label: "Map grid scans (weekly, every 2 weeks or monthly)", tool: "set_grid_schedule" },
  aiTracking: { kind: "aiTracking", label: "AI visibility Core (weekly)", tool: "set_ai_tracking" },
  aiOverview: { kind: "aiTracking", label: "Included in AI visibility Core", tool: "set_ai_tracking" },
  aiKeywords: { kind: "aiKeywords", label: "AI for each keyword (AI Mode + chat assistants, weekly)", tool: "set_ai_tracking" },
  volumes: { kind: "volumes", label: "Keyword volumes + $ worth (monthly)", tool: "set_keyword_volumes" },
} as const;

export function coverageRows(i: CoverageInputs): CoverageRow[] {
  const active = i.keywords.filter((k) => k && k.status !== "retired");
  const n = active.length;
  const rank = i.project.rankSchedule ?? null;
  const rankOn = !!rank && rank.cadence !== "off";
  const mapsOn = !!i.project.mapsSchedule?.on;
  // The map pack runs on its own cadence when it has one, else with the SERP checks (lib/rank/schedule.ts, followSchedule).
  const mapsOwn = normalizeMapsSchedule(i.project.mapsSchedule).cadence;
  const mapsRuns = mapsOn && (rankOn || !!mapsOwn);
  const gridList = gridSchedule(i.project.mapGrid);
  const ai = { ...(i.project.aiTracking ?? {}) } as Partial<AiTracking>;
  const aiOn = !!ai.on;
  const volOn = !!i.project.keywordVolumes?.on;

  const state = (read: number, on: boolean, of: number): CoverageState => (read <= 0 ? "off" : on && read >= Math.max(1, of) ? "measured" : "partial");

  // A keyword counts as read however old its newest check is, so a client whose checks had stopped looked "Measured, last read today" off the
  // keywords that still ran. A keyword is CURRENT when its newest good check is within twice its cadence and a day (a daily keyword: 3 days, a
  // weekly one: 15); one with no cadence to judge by (checked by hand, schedule off) is never called stale.
  const byKey = new Map(active.map((k) => [rosterKey(k.query), k]));
  const DAY = 86_400_000;
  const freshness = (checks: readonly { keyword: string; at: number }[] | undefined, ownCadence: Parameters<typeof cadenceDays>[0]) => {
    if (!checks || i.now == null) return null;
    let current = 0;
    let oldest: number | null = null;
    for (const c of checks) {
      const k = byKey.get(rosterKey(c.keyword));
      const days = cadenceDays(ownCadence ?? k?.schedule ?? rank);
      if (oldest == null || c.at < oldest) oldest = c.at;
      if (days == null || i.now - c.at <= (2 * days + 1) * DAY) current++;
    }
    return { current, oldestDays: oldest == null ? 0 : Math.floor((i.now - oldest) / DAY) };
  };
  /** "3 of 12 current, oldest read 9 days ago", or null when every read keyword is current. */
  const staleNote = (f: ReturnType<typeof freshness>, read: number) => (f && f.current < read ? `${f.current} of ${n} current, oldest read ${f.oldestDays} day${f.oldestDays === 1 ? "" : "s"} ago` : null);

  // --- organic ---
  const orgFresh = freshness(i.organic.checks, null);
  const orgStale = staleNote(orgFresh, i.organic.read);
  const orgState: CoverageState = orgStale ? "partial" : state(i.organic.read, rankOn, n);
  const organic: CoverageRow = {
    place: "organic",
    state: orgState,
    cadence: rankOn ? CADENCE_LABEL[rank!.cadence].toLowerCase() : i.organic.read ? "one reading" : "off",
    lastAt: iso(i.organic.lastAt),
    costPerMonthUsd: rankOn ? null : usd2(monthlyCost({ rankSchedule: DEFAULT_RANK_SCHEDULE }, active).usd),
    switch: rankOn ? null : SWITCH.rankSchedule,
    note: i.organic.read ? orgStale ?? `${i.organic.read} of ${n} keywords read${rank?.depth ? `, top ${rank.depth}` : ""}` : "not measured",
  };

  // --- map pack ---
  const mapFresh = freshness(i.maps.checks, mapsOwn ? { cadence: mapsOwn } : null);
  const mapStale = staleNote(mapFresh, i.maps.read);
  const mapState: CoverageState = mapStale ? "partial" : state(i.maps.read, mapsRuns, n);
  const mapPack: CoverageRow = {
    place: "mapPack",
    state: mapState,
    cadence: mapsRuns ? CADENCE_LABEL[mapsOwn ?? rank!.cadence].toLowerCase() : i.maps.read ? "one reading" : "off",
    lastAt: iso(i.maps.lastAt),
    costPerMonthUsd: mapsRuns ? null : usd2(mapsMonthlyCost({ rankSchedule: rank && rankOn ? rank : DEFAULT_RANK_SCHEDULE, mapsSchedule: { on: true } }, active).usd),
    switch: mapsRuns ? null : SWITCH.mapsSchedule,
    note: i.maps.read ? mapStale ?? `${i.maps.read} of ${n} keywords read` : "not measured",
  };

  // --- grid ---
  const money = active.filter((k) => k.tier === "money");
  const gridKeywords = (money.length ? money : active).slice(0, MAX_GRID_KEYWORDS).length;
  const gridCfg = savedGrid({ ...DEFAULT_GRID, ...(i.project.mapGrid ?? {}) });
  const gridMonthly = usd2(scanCost(gridCfg, gridKeywords).usd * (52 / 12));
  const gridOn = gridList.length > 0;
  // "weekly", or "weekly, every 2 weeks" when the keywords differ.
  const gridCadences = [...new Set(gridList.map((g) => GRID_CADENCE_LABEL[g.cadence].toLowerCase()))].join(", ");
  const grid: CoverageRow = {
    place: "grid",
    state: i.grid.read <= 0 ? "off" : gridOn ? "measured" : "partial",
    cadence: gridOn ? gridCadences : i.grid.read ? "one reading" : "off",
    lastAt: iso(i.grid.lastAt),
    costPerMonthUsd: gridOn ? null : gridMonthly,
    switch: gridOn ? null : SWITCH.gridSchedule,
    note: i.grid.read ? `${i.grid.read} keyword${i.grid.read === 1 ? "" : "s"} scanned${gridOn ? `, ${gridList.length} on a schedule (${gridCadences})` : ", by hand"}` : "not measured",
  };

  // --- AI answers ---
  // A client with no prompts yet is priced with the ones the AI screen would suggest from its keywords (never $0 for a thing that costs money).
  const prompts = i.aiPrompts.length ? i.aiPrompts : generatePrompts({ clientName: i.project.name ?? "", keywords: active.map((k) => ({ query: k.query, location: k.location, tier: k.tier })), competitors: [] }).prompts;
  const coreCost = aiCost(trackingForTier("core", { on: true, cadence: ai.cadence ?? "weekly" }), prompts, i.measuredPrices).monthlyUsd;
  const aiRead = i.ai.answers;
  const aiState: CoverageState = aiRead <= 0 ? "off" : aiOn && i.ai.cycles >= 2 ? "measured" : "partial";
  const aiRow: CoverageRow = {
    place: "ai",
    state: aiState,
    cadence: aiOn ? (ai.cadence ?? "weekly") : aiRead ? "one reading" : "off",
    lastAt: iso(i.ai.lastAt),
    costPerMonthUsd: aiOn ? null : usd2(coreCost),
    switch: aiOn ? null : SWITCH.aiTracking,
    note: aiRead ? `${i.ai.cycles <= 1 ? `one reading (${day(i.ai.lastAt)}), ` : `${i.ai.cycles} cycles, `}${aiRead} answers` : "not measured",
  };

  // --- Google AI Overview (an AI platform of the same switch) ---
  const aoOn = aiOn && (ai.platforms ?? trackingForTier("core").platforms).includes("ai_overview");
  const aoRead = i.ai.aoAnswers;
  const ao: CoverageRow = {
    place: "aiOverview",
    state: aoRead <= 0 ? "off" : aoOn && i.ai.cycles >= 2 ? "measured" : "partial",
    cadence: aoOn ? (ai.cadence ?? "weekly") : aoRead ? "one reading" : "off",
    lastAt: iso(i.ai.aoLastAt),
    costPerMonthUsd: null,
    switch: aoOn ? null : SWITCH.aiOverview,
    note: aoRead ? `${i.ai.cycles <= 1 ? `one reading (${day(i.ai.aoLastAt)}), ` : ""}${aoRead} answer${aoRead === 1 ? "" : "s"}` : "not measured",
  };

  // --- AI for the keyword as typed ---
  // Google's AI Overview on the keyword is read from the SERP check (the computer check of a keyword that shows one asks for its text: +$0.0006 a check, see lib/rank/aiBox.ts); AI Mode and the chat assistants are the keyword switch (its own cost).
  const kwIn = i.aiKeyword ?? { answers: 0, paid: 0, overviews: 0, cycles: 0, lastAt: null };
  const kwOn = keywordsOn(ai);
  const kwState: CoverageState = kwIn.answers <= 0 ? "off" : kwOn && kwIn.paid > 0 && kwIn.cycles >= 2 ? "measured" : "partial";
  const kwCost = keywordCost({ ...ai, keywords: true, cadence: ai.cadence ?? "weekly" }, active, i.measuredPrices).monthlyUsd;
  const kwNote = kwIn.answers
    ? `${kwIn.overviews} Google AI Overview${kwIn.overviews === 1 ? "" : "s"} read with the rank check, $0.0006 each${kwIn.paid ? `, ${kwIn.paid} answer${kwIn.paid === 1 ? "" : "s"} from the other platforms` : kwOn ? ", the other platforms are on, waiting for their first cycle" : ", the other platforms are off"}`
    : kwOn
      ? "on, waiting for the first answers"
      : "not measured";
  const aiKeyword: CoverageRow = {
    place: "aiKeyword",
    state: kwState,
    cadence: kwOn ? (ai.cadence ?? "weekly") : kwIn.answers ? "with each SERP check" : "off",
    lastAt: iso(kwIn.lastAt),
    costPerMonthUsd: kwOn ? null : usd2(kwCost),
    switch: kwOn ? null : SWITCH.aiKeywords,
    note: kwNote,
  };

  // --- demand ---
  const vol = monthlyVolumesCost(active);
  // A keyword Google has no number for ("no data") was ASKED and its answer is final; one never asked is still to do. With the switch on but some
  // keywords never asked, the card is "partly measured", not "Measured". (`asked` absent: not told, judged as before.)
  const asked = i.volumes.asked ?? i.volumes.read;
  const noNumber = Math.max(0, asked - i.volumes.read);
  const neverAsked = i.volumes.asked == null ? 0 : Math.max(0, n - asked);
  const demand: CoverageRow = {
    place: "demand",
    state: i.volumes.read <= 0 ? "off" : volOn && neverAsked === 0 ? "measured" : "partial",
    cadence: volOn ? "monthly" : i.volumes.read ? "one reading" : "off",
    lastAt: iso(i.volumes.lastAt),
    costPerMonthUsd: volOn ? null : usd2(vol.usd),
    switch: volOn ? null : SWITCH.volumes,
    note: i.volumes.read ? `${i.volumes.read} of ${n} keywords have a number${noNumber ? `, ${noNumber} have no number at Google` : ""}${neverAsked ? `, ${neverAsked} not asked yet` : ""}` : asked ? `${asked} asked, none has a number at Google` : "not measured: every market weighs the same",
  };

  return [organic, mapPack, grid, aiRow, aiKeyword, ao, demand];
}

/** What it costs a month to switch on every place that is off, once each (the AI Overview rides on the AI switch, and Google's AI Overview on a keyword on the SERP check). */
export const switchOnTotalUsd = (rows: readonly CoverageRow[]): number => usd2(rows.reduce((n, r) => n + (r.costPerMonthUsd ?? 0), 0));

export const isMeasured = (rows: readonly CoverageRow[], place: CoveragePlace) => rows.find((r) => r.place === place)?.state !== "off";
