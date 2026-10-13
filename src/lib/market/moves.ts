// ---------------------------------------------------------------------------
// Next moves (docs/MARKET-PLAN.md, rule 7; docs/MARKET-FIXES.md §5): honest, ranked by gain per cost.
//
//   - cost is the real one: the cost the switch shows (cost helpers), a vendor's price, or the web team's hours at its hourly rate when one is
//     entered (`webTeamHourlyUsd`); with no rate a fix is "unpriced: web team hours" with an hours estimate, never "$0". The score is gain per
//     dollar, or per hour when unpriced;
//   - gain is labelled an ESTIMATE until what_works has at least 5 measured changes of that kind (MIN_MEASURED); then it is RankLens's own
//     evidence. A finding's estimate is weighed by the markets it touches (a target page or a page linking to one, money markets over
//     supporting), its severity and how many pages it is on: a service page ≫ category pages;
//   - near-duplicates are one move (the missing "/" links, the links to redirects and the wrong scheme are "fix internal links");
//     low-value fixes are one bundle, "small fixes (N)";
//   - a move only counts the markets it can help: a map or grid cell that is "hard to win" is left out;
//   - NEVER a disavow.
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { MIN_MEASURED } from "../work/playbookTable.ts";
import type { Cause, CoverageRow, Market, Move, Place } from "./types.ts";
import { PLACE_LABEL } from "./types.ts";

/** One row of what_works (src/lib/work/playbookTable.ts), as much as a move reads. */
export interface PlaybookRowIn {
  label: string;
  kinds: readonly string[];
  measured: number;
  gains: number;
}

export interface MoveInputs {
  markets: readonly Market[];
  coverage: readonly CoverageRow[];
  causes: readonly Cause[];
  playbook: readonly PlaybookRowIn[];
  /** What one citation / placement costs, from the vendors' prices: the median priced vendor, or null when none is priced. */
  citationUnitUsd: number | null;
  /** How many citations a move proposes. */
  citationBatch?: number;
  /** The web team's hourly rate in USD (the cost settings), or null: then a fix is priced in hours. */
  webTeamHourlyUsd?: number | null;
  /** Open issue ids that already have a work item (their move is "in the plan", not a new one). */
  plannedIssueIds?: ReadonlySet<string>;
}

/** Without evidence: the expected lift in markets won, per market helped. Deliberately modest; it is an estimate and says so. */
const ESTIMATE_PER_MARKET: Record<string, number> = { technical: 0.15, "internal-links": 0.15, content: 0.15, cannibalisation: 0.2, links: 0.12, citations: 0.1, gbp: 0.12, coverage: 0.05, other: 0.1 };
const KIND_OF_PLAYBOOK: Record<string, readonly string[]> = {
  technical: ["technical", "redirect"],
  "internal-links": ["internal-links"],
  content: ["content", "title", "meta", "page-patch"],
  cannibalisation: ["content", "page-patch"],
  links: ["link-live", "links"],
  citations: ["link-live", "links"],
  gbp: ["gbp", "gbp_category"],
};
const EFFORT: Record<string, Move["effort"]> = { technical: "medium", "internal-links": "medium", content: "high", cannibalisation: "medium", links: "high", citations: "medium", gbp: "low", coverage: "low", other: "medium" };
/** The web team's hours for a fix of the kind, before the pages it is on. */
const BASE_HOURS: Record<string, number> = { technical: 2, "internal-links": 3, content: 5, cannibalisation: 4, other: 2 };
const SEVERITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 } as const;
/** A site-wide fix (no market's page) worth less than this goes into "small fixes". */
export const SMALL_GAIN = 0.15;
/** A move that reads like a disavow is never shown (the owner's rule). */
export const NEVER = /disavow/i;
/** Findings that are one job: how internal links are written. */
const INTERNAL_LINKS = /internal link|link to your own site|points? to a redirect|redirect|hardcoded|wrong scheme|missing "\/"|orphan|linked only from/i;

const cap = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100) / 100;
const halfHours = (h: number) => Math.max(0.5, Math.round(h * 2) / 2);

/** The gain of a kind of move over `n` markets: evidence once what_works has enough measured changes, else an estimate (`estimate` overrides the default). */
export function gainOf(kind: string, n: number, playbook: readonly PlaybookRowIn[], estimate?: number): Move["gain"] {
  const kinds = KIND_OF_PLAYBOOK[kind] ?? [];
  const rows = playbook.filter((r) => r.kinds.some((k) => kinds.includes(k)));
  const measured = rows.reduce((a, r) => a + r.measured, 0);
  const gains = rows.reduce((a, r) => a + r.gains, 0);
  if (measured >= MIN_MEASURED) {
    const rate = gains / measured;
    return { value: cap(rate * 0.3 * Math.max(n, 0.5)), basis: "evidence", note: `RankLens's own evidence: ${gains} of ${measured} measured changes of this kind were followed by a gain beyond the untouched keywords` };
  }
  return { value: cap(estimate ?? (ESTIMATE_PER_MARKET[kind] ?? ESTIMATE_PER_MARKET.other) * n), basis: "estimate", note: measured ? `an estimate: only ${measured} measured change${measured === 1 ? "" : "s"} of this kind (5 are needed)` : "an estimate: no measured changes of this kind yet" };
}

/** Hours a move takes when nothing priced or estimated it, by its effort. */
const EFFORT_HOURS: Record<Move["effort"], number> = { low: 2, medium: 6, high: 20 };
/** Dollars are turned into hours at the web team's rate, or this nominal one, so a $ cost and an hours estimate rank on one scale. */
const NOMINAL_RATE_USD = 50;
/**
 * Gain per hour-equivalent. A cost in dollars counts as hours at the team's rate (or the nominal one); an unpriced move with no
 * estimate counts its effort's hours, so "unpriced" never means "free" and never jumps the queue.
 */
const score = (gain: number, costUsd: number | null, hours: number | null, effort: Move["effort"], rate?: number | null) => {
  const known = costUsd != null || hours != null;
  const eq = known ? (costUsd != null ? costUsd / (rate && rate > 0 ? rate : NOMINAL_RATE_USD) : 0) + (hours ?? 0) : EFFORT_HOURS[effort];
  return Math.round((gain / Math.max(eq, 0.5)) * 1000) / 1000;
};

/** The cost fields of a piece of web-team work: dollars at the rate, else the hours. */
function teamCost(hours: number, rate: number | null | undefined): Pick<Move, "costUsd" | "costNote" | "hours"> {
  if (rate != null && rate > 0) return { costUsd: Math.round(hours * rate * 100) / 100, costNote: `${hours} h of the web team at $${rate}/h`, hours };
  return { costUsd: null, costNote: `unpriced: web team hours (about ${hours} h)`, hours };
}

const kindOfFix = (c: Cause): string => (INTERNAL_LINKS.test(c.title) ? "internal-links" : /content|missing|thin|duplicate/i.test(c.title) ? "content" : "technical");

/** The moves, ranked by gain / cost, best first. */
export function buildMoves(i: MoveInputs): Move[] {
  const out: Move[] = [];
  // A cause that reads like a disavow never becomes a move (nor drags a bundle down with it).
  const causes = i.causes.filter((c) => !NEVER.test(`${c.title} ${c.evidence}`));
  const marketOf = new Map(i.markets.map((m) => [m.id, m]));
  const winnable = (ids: readonly string[], places: readonly Place[]) =>
    ids.filter((id) => {
      const m = marketOf.get(id);
      return !!m && places.some((p) => m.cells[p].state !== "hardToWin");
    });
  /** Money markets count in full, supporting ones for half. */
  const weight = (ids: readonly string[]) => ids.reduce((n, id) => n + (marketOf.get(id)?.tier === "money" ? 1 : 0.5), 0);

  // 1. Fixes found on the site (LinkMap's findings and the register's issues): weighed, merged and bundled.
  type Fix = { cause: Cause; kind: string; markets: string[]; gain: Move["gain"]; hours: number };
  const fixes: Fix[] = [];
  for (const c of causes) {
    if (c.source !== "linkmap" && c.source !== "issue") continue;
    if (c.issueId && i.plannedIssueIds?.has(c.issueId)) continue; // already in the work plan: not a new move
    const markets = winnable(c.markets, ["organic"]);
    const kind = kindOfFix(c);
    const sev = SEVERITY_WEIGHT[c.severity ?? "medium"];
    const pages = c.pages?.total ?? 1;
    const onTargets = c.pages?.onTargets ?? 0;
    const estimate = 0.03 * sev + 0.1 * weight(markets) + 0.04 * Math.min(onTargets, 5) + 0.002 * Math.min(pages, 50);
    fixes.push({ cause: c, kind, markets, gain: gainOf(kind, weight(markets), i.playbook, estimate), hours: halfHours((BASE_HOURS[kind] ?? 2) + Math.min(pages, 80) * 0.05) });
  }
  const fixMove = (id: string, title: string, why: string, group: Fix[], extra: Partial<Move> = {}): Move => {
    const markets = [...new Set(group.flatMap((f) => f.markets))];
    // One job: the biggest part, plus a quarter of each further one (the same pages are opened once), never the plain sum.
    const parts = group.map((f) => f.hours).sort((a, b) => b - a);
    const hours = halfHours(parts[0] + parts.slice(1).reduce((n, h) => n + h * 0.25, 0));
    const kind = group[0].kind;
    // One job: the best part's gain, a little more for each further finding (the markets are counted once).
    const estimate = Math.max(...group.map((f) => f.gain.value)) + 0.02 * (group.length - 1);
    const gain = group.every((f) => f.gain.basis === "evidence") ? { ...group[0].gain, value: cap(Math.max(...group.map((f) => f.gain.value))) } : { ...gainOf(kind, weight(markets), i.playbook, estimate), value: cap(estimate) };
    const cost = teamCost(hours, i.webTeamHourlyUsd);
    return { id, title, why, markets, places: ["organic"], effort: EFFORT[kind] ?? "medium", ...cost, gain, score: score(gain.value, cost.costUsd, cost.hours, EFFORT[kind] ?? "medium", i.webTeamHourlyUsd), action: { kind: "fixIssue", target: group[0].cause.issueId ?? null }, evidence: group.map((f) => `${f.cause.source}: ${f.cause.title}`.slice(0, 200)).slice(0, 8), ...extra };
  };

  const internal = fixes.filter((f) => f.kind === "internal-links");
  const rest = fixes.filter((f) => f.kind !== "internal-links");
  if (internal.length) {
    out.push(fixMove("move-fix-internal-links", internal.length === 1 ? `Fix: ${internal[0].cause.title}` : `Fix internal links (${internal.length} findings)`, `how the site links to itself: ${internal.map((f) => f.cause.title).join("; ")}`.slice(0, 300), internal));
  }
  const small = rest.filter((f) => f.gain.value < SMALL_GAIN && !f.markets.length);
  for (const f of rest.filter((x) => !small.includes(x))) out.push(fixMove(`move-${f.cause.id}`, `Fix: ${f.cause.title}`, f.cause.evidence || f.cause.title, [f]));
  if (small.length === 1) out.push(fixMove(`move-${small[0].cause.id}`, `Fix: ${small[0].cause.title}`, small[0].cause.evidence || small[0].cause.title, small));
  else if (small.length > 1) out.push(fixMove("move-small-fixes", `Small fixes (${small.length})`, `low-value fixes that touch no market's page: ${small.map((f) => f.cause.title).join("; ")}`.slice(0, 300), small, { group: "small", items: small.map((f) => f.cause.title) }));

  // 2. The other causes: cannibalisation, AI sources, the backlink and profile gaps, the grid.
  for (const c of causes) {
    if (c.source === "linkmap" || c.source === "issue" || c.source === "coverage") continue;
    const places: Place[] = c.place === "all" ? ["organic"] : [c.place];
    const markets = winnable(c.markets, places);
    if (!markets.length) continue; // a hard-to-win cell is left out of Next moves
    if (c.issueId && i.plannedIssueIds?.has(c.issueId)) continue;
    let kind = "other";
    let action: Move["action"] = { kind: "workItem", target: c.issueId ?? null };
    let cost: Pick<Move, "costUsd" | "costNote" | "hours"> = teamCost(BASE_HOURS.other, i.webTeamHourlyUsd);
    let title = `Fix: ${c.title}`;
    if (c.source === "cannibalisation") {
      kind = "cannibalisation";
      cost = teamCost(BASE_HOURS.cannibalisation, i.webTeamHourlyUsd);
    } else if (c.source === "aiSources") {
      kind = "citations";
      title = "Get listed on the directories and lists AI cites";
      action = { kind: "queueCitations", target: null };
      // Directory and installer listings are mostly free: the cost is time (about half an hour each), never a paid link's price.
      const n = i.citationBatch ?? 5;
      cost = { costUsd: null, costNote: `mostly free listings: about ${n / 2} h for ${n} (an installer locator needs the brand account)`, hours: n / 2 };
    } else if (c.source === "backlinkGap") {
      kind = "links";
      title = "Close the backlink gap";
      cost = { costUsd: null, costNote: "unpriced: link orders cost a vendor's price once one is picked", hours: null };
    } else if (c.source === "gbpGap") {
      kind = "gbp";
      title = "Close the Google Business Profile gap";
      action = { kind: "answerReviews", target: null };
      cost = { costUsd: null, costNote: "the owner's time", hours: null };
    } else if (c.source === "grid") {
      kind = "gbp";
      title = "Win more of the map: profile, reviews and the service-area pages";
      cost = { costUsd: null, costNote: "the owner's and the web team's time", hours: null };
    }
    const gain = gainOf(kind, weight(markets), i.playbook);
    out.push({ id: `move-${c.id}`, title, why: c.evidence || c.title, markets, places, effort: EFFORT[kind] ?? "medium", ...cost, gain, score: score(gain.value, cost.costUsd, cost.hours, EFFORT[kind] ?? "medium", i.webTeamHourlyUsd), action, evidence: [`${c.source}: ${c.evidence}`.slice(0, 300)] });
  }

  // 3. Switch on a place that is not measured: a coverage gain, never labelled a ranking gain.
  for (const row of i.coverage) {
    if (row.state !== "off" || !row.switch || row.place === "aiOverview") continue;
    const markets = i.markets.map((m) => m.id);
    const gain = gainOf("coverage", Math.min(markets.length, 6), i.playbook);
    out.push({
      id: `move-switch-${row.place}`,
      title: `Switch on: ${row.switch.label}`,
      why: `${PLACE_LABEL[row.place]} is not measured, so the page cannot tell where the client stands${row.place === "demand" ? "; every market weighs the same" : ""}`,
      markets,
      places: row.place === "demand" ? [] : [row.place],
      effort: "low",
      costUsd: row.costPerMonthUsd,
      costNote: row.costPerMonthUsd == null ? "the switch shows its cost" : null,
      hours: null,
      gain: { ...gain, basis: "estimate", note: "coverage, not a ranking gain" },
      score: score(gain.value, row.costPerMonthUsd, null, "low", i.webTeamHourlyUsd),
      action: { kind: "switchOn", target: row.switch.kind },
      evidence: [`coverage: ${PLACE_LABEL[row.place]} off`],
    });
  }

  return out
    .filter((m) => !NEVER.test(`${m.title} ${m.why}`))
    // Switching a place on is shown after the ranked moves: it unlocks measuring, it is not a ranking move (the coverage strip
    // carries the same switches at the top of the page).
    .sort((a, b) => Number(a.action.kind === "switchOn") - Number(b.action.kind === "switchOn") || b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 14);
}
