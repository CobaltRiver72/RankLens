// ---------------------------------------------------------------------------
// Next moves (docs/MARKET-PLAN.md, rule 7): honest, ranked by gain / cost.
//
//   - cost is the real one: the cost the switch shows (cost helpers), a vendor's price (CloudPush pages are cents, Legiit orders dollars) or, when
//     nothing prices it, null with a note in kind ("the web team's hours"); never "$0";
//   - gain is labelled an ESTIMATE until what_works has at least 5 measured changes of that kind (MIN_MEASURED); then it is RankLens's own
//     evidence, from how often such a change was followed by a gain beyond the untouched keywords;
//   - causes come from LinkMap's blockers, cannibalisation, the AI sources the client isn't on, the backlink gap and the GBP gap;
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
  /** What one citation / placement costs, from the vendors' prices: the cheapest priced vendor, or null when none is priced. */
  citationUnitUsd: number | null;
  /** How many citations a move proposes. */
  citationBatch?: number;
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

/** The gain of a kind of move over `n` markets: evidence once what_works has enough measured changes, else an estimate. */
export function gainOf(kind: string, n: number, playbook: readonly PlaybookRowIn[]): Move["gain"] {
  const kinds = KIND_OF_PLAYBOOK[kind] ?? [];
  const rows = playbook.filter((r) => r.kinds.some((k) => kinds.includes(k)));
  const measured = rows.reduce((a, r) => a + r.measured, 0);
  const gains = rows.reduce((a, r) => a + r.gains, 0);
  const cap = (x: number) => Math.round(Math.min(1, x) * 100) / 100;
  if (measured >= MIN_MEASURED) {
    const rate = gains / measured;
    return { value: cap(rate * 0.3 * n), basis: "evidence", note: `RankLens's own evidence: ${gains} of ${measured} measured changes of this kind were followed by a gain beyond the untouched keywords` };
  }
  return { value: cap((ESTIMATE_PER_MARKET[kind] ?? ESTIMATE_PER_MARKET.other) * n), basis: "estimate", note: measured ? `an estimate: only ${measured} measured change${measured === 1 ? "" : "s"} of this kind (5 are needed)` : "an estimate: no measured changes of this kind yet" };
}

/** A move is never a disavow (the owner's rule): anything that reads like one is dropped. */
export const NEVER = /disavow/i;

const score = (gain: number, costUsd: number | null) => Math.round((gain / Math.max(costUsd ?? 0, 1)) * 1000) / 1000;

/** The moves, ranked by gain / cost, best first. */
export function buildMoves(i: MoveInputs): Move[] {
  const out: Move[] = [];
  const winnable = (ids: readonly string[], places: readonly Place[]) =>
    ids.filter((id) => {
      const m = i.markets.find((x) => x.id === id);
      return !!m && places.some((p) => m.cells[p].state !== "hardToWin");
    });

  // 1. A fix for each cause that has one.
  for (const c of i.causes) {
    if (c.source === "coverage") continue;
    const places: Place[] = c.place === "all" ? ["organic"] : [c.place];
    const markets = winnable(c.markets, places);
    if (!markets.length) continue;
    const planned = !!c.issueId && !!i.plannedIssueIds?.has(c.issueId);
    if (planned) continue; // already in the work plan: not a new move
    let kind = "other";
    let action: Move["action"] = { kind: "workItem", target: c.issueId ?? null };
    let costUsd: number | null = null;
    let costNote: string | null = "the web team's hours";
    let title = `Fix: ${c.title}`;
    if (c.source === "linkmap" || c.source === "issue") {
      kind = /internal|link/i.test(c.title) ? "internal-links" : /content|missing|thin/i.test(c.title) ? "content" : "technical";
      action = c.issueId ? { kind: "fixIssue", target: c.issueId } : action;
    } else if (c.source === "cannibalisation") {
      kind = "cannibalisation";
      title = `Fix: ${c.title}`;
    } else if (c.source === "aiSources") {
      kind = "citations";
      title = "Get listed on the directories and lists AI cites";
      action = { kind: "queueCitations", target: null };
      const n = i.citationBatch ?? 5;
      costUsd = i.citationUnitUsd != null ? Math.round(i.citationUnitUsd * n * 100) / 100 : null;
      costNote = costUsd == null ? "citation orders: a vendor's price once one is picked" : `${n} citations at ${i.citationUnitUsd != null ? `$${i.citationUnitUsd.toFixed(2)}` : ""} each`;
    } else if (c.source === "backlinkGap") {
      kind = "links";
      title = "Close the backlink gap";
      action = { kind: "workItem", target: null };
      costNote = "link orders: a vendor's price once one is picked";
    } else if (c.source === "gbpGap") {
      kind = "gbp";
      title = "Close the Google Business Profile gap";
      action = { kind: "answerReviews", target: null };
      costNote = "the owner's time";
    } else if (c.source === "grid") {
      kind = "gbp";
      title = "Win more of the map: profile, reviews and the service-area pages";
      action = { kind: "workItem", target: null };
      costNote = "the owner's and the web team's time";
    }
    const gain = gainOf(kind, markets.length, i.playbook);
    out.push({ id: `move-${c.id}`, title, why: c.evidence || c.title, markets, places, effort: EFFORT[kind] ?? "medium", costUsd, costNote: costUsd == null ? costNote : costNote, gain, score: score(gain.value, costUsd), action, evidence: [`${c.source}: ${c.evidence}`.slice(0, 300)] });
  }

  // 2. Switch on a place that is not measured: a coverage gain, never labelled a ranking gain.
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
      gain: { ...gain, basis: "estimate", note: "coverage, not a ranking gain" },
      score: score(gain.value, row.costPerMonthUsd),
      action: { kind: "switchOn", target: row.switch.kind },
      evidence: [`coverage: ${PLACE_LABEL[row.place]} off`],
    });
  }

  return out
    .filter((m) => !NEVER.test(`${m.title} ${m.why}`))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 12);
}
