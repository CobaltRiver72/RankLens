// ---------------------------------------------------------------------------
// "Your search visibility" in the monthly client report (docs/REPORTS-PLAN.md): for each market (a service in an area) how much of it the shop holds, the
// five places a customer finds a shop as a row each, what changed since last month, and who leads each place.
//
// Built from the stored snapshots (src/lib/market/share.ts) of the report's month and the month before: nothing is read or spent here. A place that was not
// measured is LEFT OUT of the client copy (the Market page shows it); a market with no share is left out too. A client reads shop-owner words: no jargon,
// no em dashes, and a figure we do not have is never a zero. The text passes the same plain-words rules as every other part of the report.
// ---------------------------------------------------------------------------

import { businessLabel } from "../market/businessLabel.ts";
import { SHARE_PLACES, viewOf, type MarketView, type PlaceView, type ShareMove, type ShareSnapshot, type SharePlace } from "../market/share.ts";
import { esc } from "./brand/parts.ts";
import { plainText as P } from "./brand/plain.ts";
import type { BrandSpec } from "./brand/brands.ts";
import { SHARE_PLACE_WORD, buildCharts, chartPalette, renderBars, renderDonut, type MarketCharts } from "./marketCharts.ts";

export { SHARE_PLACE_WORD };

/** The two places that are AI: left out of a report for a package that shows no AI data. */
export const AI_PLACES = ["ai", "aiOverview"] as const;

/** How many markets get a block of their own; the rest are counted. */
export const MAX_MARKET_BLOCKS = 6;

export interface MarketShareRow {
  place: SharePlace;
  supportingQuery?:string; checkedAt?:string|null;
  word: string;
  /** Where the shop stands: "#4", "top 3 at 22% of points", "named in 2 of 9 answers". */
  now: string;
  /** Last month's reading, when there is one. */
  was: string | null;
  move: ShareMove;
  /** Who leads this place ("You", a business and why, or null when no one stands out). */
  leader: { you: boolean; name?: string; why?: string } | null;
}
export interface MarketShareBlock {
  id: string;
  title: string;
  /** 0..100. */
  share: number;
  was: number | null;
  move: ShareMove;
  rows: MarketShareRow[];
}
export interface MarketSharePart {
  month: string;
  /** The month the changes are against; null: this is the first month. */
  against: string | null;
  /** The month still running: the numbers are "so far". */
  sofar: boolean;
  overall: { share: number; was: number | null; move: ShareMove; markets: number };
  /** The sentence on top of the section. */
  line: string;
  markets: MarketShareBlock[];
  /** Markets that have a share but are not drawn (past MAX_MARKET_BLOCKS). */
  more: number;
  /** The numbers behind the donut and the "Where you show up" bars (src/lib/report/marketCharts.ts). Absent in a report stored before the pictures. */
  charts?: MarketCharts;
  /** Built from a snapshot with the AI places taken out (a client whose report shows no AI data): the score was computed without AI. */
  aiFree?: boolean;
  /** FIX 17 stage 7: what the overall score is made of, in one plain line ("The average of Google page 1 (36%), map top 3 (61%) …"). */
  scoreLine?: string;
  /** AI is off for this client but this part was built before that rule: its score still has AI in it, so the page does not show the score until the report is rebuilt. */
  scorePending?: boolean;
}

const WORD_MOVE: Record<"up" | "down", string> = { up: "up", down: "down" };

/** "You hold about 24% of the PPF in Naples market, up from 18%." One market names it; several say "Across your 3 markets". */
export function overallLine(o: MarketSharePart["overall"], title: string | null): string {
  const base = o.markets > 1 || !title ? `Across your ${o.markets} markets your search visibility is about ${o.share} out of 100` : `Your search visibility for ${title} is about ${o.share} out of 100`;
  if (o.was == null) return `${base}. This is the first month we have measured it, so there is nothing to compare with yet.`;
  if (o.move === "up" || o.move === "down") return `${base}, ${WORD_MOVE[o.move]} from ${o.was} out of 100 last month.`;
  return `${base}, about the same as last month (${o.was} out of 100).`;
}

/** The overall comparison can use a smaller matching set than the current service/channel readings. */
export function marketShareScope(p: MarketSharePart): string {
  const total=p.markets.length+p.more,n=p.overall.markets;
  const title=n===1?p.markets.find(m=>p.overall.was===null||m.was!==null)?.title:undefined;
  const scope=p.overall.was===null
    ? `The overall score covers ${n} measured service and city market${n===1?'':'s'}${title?`: ${title}`:''}. No comparable earlier overall score is available.`
    : `The overall score compares ${n} of ${total} measured service and city markets${title?`: ${title}`:''}. Only markets with matching search, source and weighting definitions enter that comparison.`;
  return `${scope} Service scores and channel bars use the available readings for each service or channel.`;
}

const rowOf = (p: PlaceView): MarketShareRow => ({
  place: p.place as SharePlace, supportingQuery:p.supportingQuery, checkedAt:p.checkedAt,
  word: SHARE_PLACE_WORD[p.place as SharePlace],
  now: p.label,
  was: p.before?.label ?? null,
  move: p.move,
  leader: p.youLead ? { you: true } : p.leader && businessLabel(p.leader.name) ? { you: false, name: p.leader.name, why: p.leader.why } : null,
});

const blockOf = (m: MarketView): MarketShareBlock => ({
  id: m.id,
  title: m.title,
  share: m.share as number,
  was: m.shareBefore,
  move: m.move,
  rows: m.places.filter((p) => (SHARE_PLACES as readonly string[]).includes(p.place) && (p.measured || p.label.includes("Too few readings") || p.label.includes("too few readings"))).map(rowOf),
});

/**
 * The report part from the month's snapshot and the one before. Null when the month has no snapshot, it is "unavailable", or no market has a share: the report
 * then has no section (never an empty one).
 */
export function buildMarketShare(now: ShareSnapshot | null | undefined, before: ShareSnapshot | null | undefined, o: { aiFree?: boolean } = {}): MarketSharePart | null {
  if (!now || now.kind === "unavailable") return null;
  const v = viewOf(now, before ?? null);
  const have = v.markets.filter((m) => m.share != null);
  if (!have.length || v.overall.share == null) return null;
  const blocks = have.slice(0, MAX_MARKET_BLOCKS).map(blockOf);
  const overall = { share: v.overall.share, was: v.overall.before, move: v.overall.move, markets: v.overall.markets };
  // One market named: its title; several: "Across your N markets".
  const compared=overall.was==null?have:have.filter(m=>m.shareBefore!=null);
  const line = overallLine(overall, compared.length === 1 ? compared[0].title : null);
  const charts = buildCharts(have, { share: v.overall.share, before: v.overall.before }, o.aiFree ? AI_PLACES : []);
  return { month: now.month, against: v.against?.month ?? null, sofar: now.kind === "sofar", overall, line, markets: blocks, more: Math.max(0, have.length - blocks.length), ...(charts ? { charts } : {}), ...(o.aiFree ? { aiFree: true } : {}) };
}

/** The headline lines this part gives the report's opening. */
export function marketShareHeadline(p: MarketSharePart | null | undefined): { s: number; t: string }[] {
  return p ? [{ s: p.overall.move === "down" ? 56 : 52, t: p.line }] : [];
}

/** What went the wrong way (the honest part). */
export function marketShareDeclines(p: MarketSharePart | null | undefined): string[] {
  if (!p) return [];
  return p.markets.filter((m) => m.move === "down" && m.was != null).map((m) => `Your search visibility for ${m.title} is about ${m.share} out of 100, down from ${m.was}.`);
}

const MOVE_TEXT: Record<ShareMove, string> = { up: "↑ Up", down: "↓ Down", same: "No change", first: "First month" };
const MOVE_CLASS: Record<ShareMove, string> = { up: "good", down: "bad", same: "was", first: "was" };

const table = (head: string, rows: string) => `<div class="table-wrap visibility-table"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

function leaderHtml(l: MarketShareRow["leader"]): string {
  if (!l) return '<span class="was">No one stands out</span>';
  if (l.you) return "<strong>You</strong>";
  return `${esc(l.name?.replace(/^cid:\d+$/, "Shop name not recorded"))} <span class="sub">${esc(P(l.why ?? ""))}</span>`;
}

/** Which pictures a client's preferences ask for (both by default). */
export interface ShareChartChoice {
  donut?: boolean;
  bars?: boolean;
}

/** The donut and the bars, in the brand's colours; either left out when the client's preferences say so or there is nothing to draw. */
export function renderShareCharts(p: MarketSharePart, brand?: BrandSpec | null, choice: ShareChartChoice = {}): string {
  const c = p.charts;
  if (!c) return "";
  const pal = chartPalette(brand);
  const donut = choice.donut !== false ? renderDonut(c, p.overall.share, pal) : "";
  const bars = choice.bars !== false ? renderBars(c, pal) : "";
  return donut || bars ? `<div class="share-charts">${donut}${bars}</div>` : "";
}

/** The section: the overall line, the two pictures, then one short block per market. */
export function renderMarketShareHtml(p: MarketSharePart, brand?: BrandSpec | null, choice: ShareChartChoice = {}): string {
  const blocks = p.markets
    .map((m) => {
      const change = m.move === "up" || m.move === "down" ? `, ${WORD_MOVE[m.move]} from ${m.was}%` : m.move === "same" ? `, no change from last month` : "";
      const rows = m.rows
        .map((r) => `<tr><td>${esc(r.word)}</td><td class="${r.now.length > 60 ? "reading" : "now n"}">${esc(P(r.now))}</td><td class="n ${MOVE_CLASS[r.move]}">${esc(MOVE_TEXT[r.move])}${r.was && (r.move === "up" || r.move === "down") ? ` <span class="sub">(was ${esc(P(r.was))})</span>` : ""}</td><td>${leaderHtml(r.leader)}</td></tr>`)
        .join("");
      return `<h3>${esc(m.title)}: about ${m.share}%${esc(change)}</h3>${table('<th style="width:18%">Where</th><th class="n" style="width:34%">Where you stand</th><th class="n" style="width:20%">Against last month</th><th style="width:28%">Who leads</th>', rows)}`;
    })
    .join("");
  const more = p.more ? `<p class="sub">And ${p.more} more market${p.more === 1 ? "" : "s"}, which RankLens tracks the same way.</p>` : "";
  const note = p.sofar ? "These are the numbers so far this month." : "";
  return `<section><h2>Your search visibility</h2><p class="sub">${esc(P(p.line))} Search visibility is your average showing on Google, the Google map${p.aiFree ? " and" : ","} the map grid${p.aiFree ? "" : " and AI answers"} across the searches we track, out of 100. Only places with enough readings count; markets are weighted by search demand when it is known. It is not a share of market sales. ${esc(note)}</p><p class="small">${esc(marketShareScope(p))}</p>${renderShareCharts(p, brand, choice)}${blocks}${more}</section>`;
}
