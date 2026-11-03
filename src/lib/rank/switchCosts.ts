// ---------------------------------------------------------------------------
// What every paid switch of one client costs over 30 days, line by line, and the total (tracking_cost_summary; onboarding_status's monthly
// costs read the same function, so the two can never disagree).
//
// No price is written here. Every line is the function the screen of its own switch uses, for this client's settings and keywords:
//   Google rankings, Google Maps rank, More businesses rank, Map grid, Keyword volumes, Report screenshots   trackingMonthlyCost (SERP Tracker → Tracking setup)
//   Business Profile tracking                       trackingCost (src/lib/gbp/tracking.ts)
//   AI visibility (Core, daily starred, discovery, sentiment)   aiCost, the AI Visibility settings' total
//   AI for each keyword                             keywordCost
//   Business Profile extras (review race, posts)    the server's own monthly price for each switch that is ON (passed in: it lives in the server's store)
//   All shops nearby                                areaCostPerMonth
//   Competitor backlink pulls                       monthlyPullCost (DataForSEO only is dollars; Ahrefs, Semrush and Mangools are units and stay units)
//
// A switch that is off has no line: nothing is spent on it. Dollars only add to the total; units never become dollars.
//
// Pure: the server, the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { autoDepthExtra } from "./adaptiveDepth.ts";
import { trackingMonthlyCost, type TrackingKeyword, type TrackingSetup } from "./trackingCost.ts";
import { trackingCost as gbpCost, readCap, normalizeTracking as gbpTracking } from "../gbp/tracking.ts";
import { aiCost, monthlySpend, type MeasuredPrices } from "../ai/cost.ts";
import { keywordCost, keywordPlatformsOf } from "../ai/keywords.ts";
import { platformOf, type PlatformId } from "../ai/platforms.ts";
import { DEFAULT_TRACKING as AI_DEFAULT, type AiPrompt } from "../ai/types.ts";
import { areaCostPerMonth, normalizeArea } from "../area/area.ts";
import { monthlyPullCost, competitorsOf, type CompetitorPullSchedule } from "../market/pullSchedule.ts";

export type SwitchKey = "google" | "maps" | "finder" | "grid" | "volumes" | "shots" | "gbp" | "gbpReviewRace" | "gbpPosts" | "ai" | "aiKeywords" | "area" | "competitorPulls";

export interface SwitchLine {
  key: SwitchKey;
  label: string;
  /** Dollars over 30 days (0 for a switch that is off, or for a pull billed in units). */
  usd: number;
  /** Only for a competitor pull billed in another API's units (never dollars). */
  units?: { amount: number; unit: string };
  /** One plain line on what is switched on and how. */
  detail: string;
}

export interface SwitchCosts {
  lines: SwitchLine[];
  /** The dollars of every line, 4 decimals: what the client's paid switches cost over 30 days. */
  totalUsd: number;
  /** The total of the lines as the screens show them (each rounded to the cent first), so adding the lines on a screen gives this number. */
  totalShown: number;
}

export interface SwitchInputs {
  project: TrackingSetup & {
    gbpTracking?: Parameters<typeof gbpTracking>[0];
    aiTracking?: Record<string, unknown> | null;
    aiPrompts?: readonly AiPrompt[] | null;
    areaShops?: Parameters<typeof normalizeArea>[0];
    competitorPulls?: Partial<CompetitorPullSchedule> | null;
    competitorDomains?: readonly string[] | null;
    id?: string;
  };
  /** The client's keyword rows (any state: retired ones never count). */
  keywords: readonly (TrackingKeyword & { projectId?: string; competitors?: { domain: string }[] })[];
  /** The two Business Profile extras switches, as the server prices them (read from /api/gbpx/switches). Absent = not read. */
  gbpExtras?: Partial<Record<"reviews" | "posts", { on?: boolean; monthlyUsd?: number; costWords?: string }>> | null;
  /** The AI prices measured from real runs, when the caller has them (the onboarding profile does); absent = the list prices. */
  measured?: MeasuredPrices;
  /** The keywords whose computer checks also ask for the Google AI Overview (aiBoxKeywords, lib/rank/aiBox.ts): priced into Google rankings. Absent = no extra. */
  aiBox?: ReadonlySet<string> | null;
}

const cents = (n: number) => +Number(n).toFixed(2);
const dollars = (n: number) => +Number(n).toFixed(4);

export function switchCosts({ project: p, keywords, gbpExtras, measured, aiBox }: SwitchInputs): SwitchCosts {
  const active = keywords.filter((k) => !k.status || k.status === "active");
  const lines: SwitchLine[] = [];
  const add = (l: SwitchLine) => {
    if (l.usd > 0 || l.units) lines.push(l);
  };

  const t = trackingMonthlyCost(p, active, { aiBox });
  // Each keyword is priced at its own depth (monthlyCost reads it); what the automatic depths add is said, so it is never a surprise.
  const autoExtra = autoDepthExtra(p, active);
  add({ key: "google", label: "Google rankings", usd: t.lines.google, detail: `SERP checks on each keyword's schedule, every device it is set to${autoExtra.keywords && autoExtra.usd > 0 ? `; auto depth adds $${autoExtra.usd.toFixed(2)} a month` : ""}` });
  add({ key: "maps", label: "Google Maps rank", usd: t.lines.maps, detail: "a Google Maps check of each tracked keyword" });
  add({ key: "finder", label: "More businesses rank", usd: t.lines.finder, detail: "the Local Finder list behind the 3-pack" });
  add({ key: "grid", label: "Map grid", usd: t.lines.grid, detail: "scheduled map grid scans" });
  add({ key: "volumes", label: "Keyword volumes", usd: t.lines.volumes, detail: "monthly search volume per city" });
  add({ key: "shots", label: "Report screenshots", usd: t.lines.shots, detail: "the monthly set of Google results pictures" });

  if (p.gbpTracking?.on) {
    const g = gbpCost(readCap(p.gbpTracking), gbpTracking(p.gbpTracking));
    add({ key: "gbp", label: "Business Profile tracking", usd: g.usd, detail: `${g.businesses} businesses: profiles daily${p.gbpTracking.reviews === false ? "" : ", reviews weekly"}${p.gbpTracking.posts === false ? "" : ", posts weekly"}` });
  }
  for (const f of ["reviews", "posts"] as const) {
    const s = gbpExtras?.[f];
    if (s?.on) add({ key: f === "reviews" ? "gbpReviewRace" : "gbpPosts", label: f === "reviews" ? "Business Profile review race" : "Business Profile posts and photos", usd: Number(s.monthlyUsd) || 0, detail: s.costWords ?? "monthly read" });
  }

  // Claude and Perplexity are never asked until a pilot has measured their price (server/aiScheduler.mjs usable / usableKeywords): an
  // unmeasured one costs nothing, so it is left out here exactly as the scheduler leaves it out of the runs.
  const runs = (id: PlatformId) => !platformOf(id)?.needsPilot || measured?.[id] != null;
  const set = { ...AI_DEFAULT, ...(p.aiTracking ?? {}) } as typeof AI_DEFAULT;
  const tracking = { ...set, platforms: set.platforms.filter(runs), keywordPlatforms: keywordPlatformsOf(set).filter(runs) } as typeof AI_DEFAULT;
  const prompts = (p.aiPrompts ?? []).filter((x) => x?.active !== false);
  const ai = aiCost(tracking, prompts, measured);
  const aiUsd = monthlySpend(tracking, ai);
  if (aiUsd > 0) {
    const parts = [tracking.on ? `${prompts.length} prompts, ${tracking.cadence}` : null, ai.dailyUsd ? "starred daily runs" : null, ai.mentionsUsd ? "monthly discovery" : null, ai.sentimentUsd ? "sentiment" : null].filter(Boolean);
    add({ key: "ai", label: "AI visibility", usd: aiUsd, detail: parts.join(", ") });
  }
  if (p.aiTracking?.keywords) add({ key: "aiKeywords", label: "AI for each keyword", usd: keywordCost(tracking, active, measured).monthlyUsd, detail: `${active.length} tracked keywords asked as typed` });

  const area = normalizeArea(p.areaShops);
  if (area.on) add({ key: "area", label: "All shops nearby", usd: areaCostPerMonth(), detail: "a monthly pull of every shop within the radius (the most it can cost)" });

  const pulls = p.competitorPulls;
  if (pulls?.cadence === "monthly") {
    const sched = { cadence: "monthly", source: pulls.source ?? "dataforseo", limit: pulls.limit ?? 1000, perDomain: !!pulls.perDomain } as CompetitorPullSchedule;
    const comps = competitorsOf({ id: p.id ?? "", competitorDomains: p.competitorDomains }, keywords.map((k) => ({ projectId: p.id ?? "", status: k.status, competitors: k.competitors })));
    const m = monthlyPullCost(sched, comps.length);
    if (m.dataforseoUsd) add({ key: "competitorPulls", label: "Competitor backlink pulls", usd: m.dataforseoUsd, detail: `${comps.length} competitor${comps.length === 1 ? "" : "s"}, ${m.label}` });
    else {
      const units = m.ahrefsUnits ?? m.semrushUnits ?? m.mangoolsRows ?? 0;
      if (units) add({ key: "competitorPulls", label: "Competitor backlink pulls", usd: 0, units: { amount: units, unit: m.ahrefsUnits ? "Ahrefs units" : m.semrushUnits ? "Semrush units" : "Mangools backlink rows" }, detail: `${comps.length} competitor${comps.length === 1 ? "" : "s"}, ${m.label}` });
    }
  }

  const totalUsd = dollars(lines.reduce((n, l) => n + l.usd, 0));
  return { lines: lines.map((l) => ({ ...l, usd: dollars(l.usd) })), totalUsd, totalShown: cents(lines.reduce((n, l) => n + cents(l.usd), 0)) };
}
