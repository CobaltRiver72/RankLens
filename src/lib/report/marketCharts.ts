// ---------------------------------------------------------------------------
// The two pictures inside "Your search visibility" (docs/REPORTS-PLAN.md): a donut of the client's overall share, and "Where you show up", one bar per place.
//
// Pure inline SVG: no library, no script, no remote file, so it prints to PDF and survives an email client. Colours are the brand's (the accent is the
// agency's own red or the custom agency's colour), written as hex so nothing depends on a stylesheet. Every picture has a title, a description and a plain
// sentence beside it. A place nobody measured is never drawn as a zero: it is left out and named once in small print.
//
// The numbers come from the stored share snapshots (src/lib/market/share.ts) and are made here from the same market views the table uses.
// ---------------------------------------------------------------------------

import { businessLabel } from "../market/businessLabel.ts";
import { SHARE_PLACES, type MarketView, type SharePlace } from "../market/share.ts";
import { esc } from "./brand/parts.ts";
import type { BrandSpec } from "./brand/brands.ts";

export const SHARE_PLACE_WORD: Record<SharePlace, string> = {
  organic: "Google results",
  mapPack: "Google map",
  grid: "Map grid",
  ai: "AI answers",
  aiOverview: "Google's AI box",
};

/** One place, as the client's average over the markets where it was measured (0..100). */
export interface PlaceBar {
  place: SharePlace;
  word: string;
  value: number;
  /** Last month's average over the markets read in both months; null when there is no last month. */
  was: number | null;
  /** In how many markets it was measured. */
  markets: number;
}
export interface LeaderCount {
  name: string;
  /** In how many of the measured places (over all markets) this business is the one ahead of the client. */
  leads: number;
}
export interface MarketCharts {
  /** Measured places only, in the usual order. */
  bars: PlaceBar[];
  overall: { value: number; was: number | null };
  /** Places no market measured, in words: said once in small print, never drawn. */
  notMeasured: { place: SharePlace; word: string }[];
  strongest: SharePlace | null;
  weakest: SharePlace | null;
  /** The businesses named most often as ahead of the client (at most 3). */
  leaders: LeaderCount[];
  /** Measured places (over all markets) where the client is not the one leading: what the leaders' slices are a part of. */
  behind: number;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

/** The charts' numbers from the markets that have a share (the same markets the table draws). Null when there is nothing to draw. */
export function buildCharts(markets: readonly MarketView[], overall: { share: number | null; before: number | null }, skip: readonly SharePlace[] = []): MarketCharts | null {
  if (overall.share == null || !markets.length) return null;
  const bars: PlaceBar[] = [];
  const notMeasured: MarketCharts["notMeasured"] = [];
  for (const place of SHARE_PLACES) {
    // A place the client's report leaves out altogether (AI, for a package without AI) is neither drawn nor named as not measured.
    if (skip.includes(place)) continue;
    const cells = markets.map((m) => m.places.find((p) => p.place === place)).filter((p): p is NonNullable<typeof p> => !!p && p.measured && p.value != null);
    if (!cells.length) {
      notMeasured.push({ place, word: SHARE_PLACE_WORD[place] });
      continue;
    }
    const before = cells.map((c) => c.before?.value).filter((v): v is number => v != null);
    bars.push({ place, word: SHARE_PLACE_WORD[place], value: pct(mean(cells.map((c) => c.value as number)) * 100), was: before.length===cells.length ? pct(mean(before) * 100) : null, markets: cells.length });
  }
  if (!bars.length) return null;
  // Strongest and weakest need two places that differ: one place, or all alike, has neither.
  const top = bars.reduce((a, b) => (b.value > a.value ? b : a));
  const low = bars.reduce((a, b) => (b.value < a.value ? b : a));
  const spread = bars.length >= 2 && top.value > low.value;
  // Who is ahead, over every measured place of every market.
  const counts = new Map<string, number>();
  let behind = 0;
  for (const m of markets)
    for (const p of m.places) {
      if (!(SHARE_PLACES as readonly string[]).includes(p.place) || !p.measured || p.value == null || p.youLead) continue;
      behind++;
      const name = businessLabel(p.leader?.name);
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  const leaders = [...counts].map(([name, leads]) => ({ name, leads })).sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name)).slice(0, 3);
  return { bars, overall: { value: pct(overall.share), was: overall.before == null ? null : pct(overall.before) }, notMeasured, strongest: spread ? top.place : null, weakest: spread ? low.place : null, leaders, behind };
}

/** "Strongest: Google map. Most room to grow: AI answers." Empty when there is no strongest and weakest. */
export function strengthWords(c: MarketCharts): string {
  if (!c.strongest || !c.weakest) return "";
  const w = (p: SharePlace) => SHARE_PLACE_WORD[p];
  return `Strongest: ${w(c.strongest)}. Most room to grow: ${w(c.weakest)}.`;
}

export interface Slice {
  label: string;
  /** Percent of the whole circle (the slices add up to 100). */
  value: number;
  kind: "you" | "competitor" | "rest";
  /** For a competitor: the places it leads. */
  leads?: number;
}

/**
 * The donut's slices: the client's share, then each named business that leads somewhere (sized by how many of the places we check it leads, out of the places
 * where the client does not lead, spread over the part that is not the client's), then everyone else. They always add up to 100.
 */
export function donutSlices(share: number, leaders: readonly LeaderCount[], behind: number): Slice[] {
  const you = pct(share);
  const rest = 100 - you;
  const out: Slice[] = [{ label: "You", value: you, kind: "you" }];
  let used = 0;
  if (behind > 0 && rest > 0)
    for (const l of leaders.slice(0, 3)) {
      const v = Math.min(rest - used, (rest * l.leads) / behind);
      if (v <= 0) continue;
      out.push({ label: l.name, value: v, kind: "competitor", leads: l.leads });
      used += v;
    }
  if (rest - used > 0.0001) out.push({ label: "Everyone else", value: rest - used, kind: "rest" });
  return out.filter((s) => s.value > 0);
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** A ring segment from `from` to `to` (percent of the circle, clockwise from the top) as an SVG path; null when it is a whole circle. */
export function arcPath(cx: number, cy: number, r: number, from: number, to: number): string | null {
  const span = to - from;
  if (span <= 0) return "";
  if (span >= 99.99) return null;
  const at = (p: number) => {
    const a = (p / 100) * Math.PI * 2 - Math.PI / 2;
    return `${r2(cx + r * Math.cos(a))} ${r2(cy + r * Math.sin(a))}`;
  };
  return `M ${at(from)} A ${r} ${r} 0 ${span > 50 ? 1 : 0} 1 ${at(to)}`;
}

export interface Palette {
  accent: string;
  ink: string;
  grey: string;
  track: string;
  shades: string[];
}
/** The report's own colours: the agency's red (or the custom agency's accent), ink, and greys. */
export function chartPalette(brand?: BrandSpec | null): Palette {
  return { accent: brand?.kind === "agency" ? brand.accent : "#ED1E24", ink: brand?.kind === "agency" ? "#1b1f2a" : "#1B1E22", grey: "#9A9A9A", track: "#E9EAEC", shades: ["#5C6168", "#9A9A9A", "#C4C6CA"] };
}

const FONT = 'font-family="Arial,Helvetica,sans-serif"';

/** The donut, its legend and its sentence. */
export function renderDonut(c: MarketCharts, shareValue: number, pal: Palette, clientName = "you"): string {
  void clientName;
  const slices = donutSlices(shareValue, c.leaders, c.behind).map(s=>({...s,label:s.label.replace(/^cid:\d+$/, "Shop name not recorded")}));
  const cx = 100;
  const cy = 100;
  const r = 70;
  const w = 26;
  const colour = (s: Slice, i: number) => (s.kind === "you" ? pal.accent : s.kind === "rest" ? pal.track : pal.shades[Math.min(i - 1, pal.shades.length - 1)]);
  let at = 0;
  const rings = slices
    .map((s, i) => {
      const from = at;
      at += s.value;
      const d = arcPath(cx, cy, r, from, at);
      return d === null ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colour(s, i)}" stroke-width="${w}"/>` : d ? `<path d="${d}" fill="none" stroke="${colour(s, i)}" stroke-width="${w}"/>` : "";
    })
    .join("");
  const named = slices.filter((s) => s.kind === "competitor");

  const sentence = `Your search visibility is about ${pct(shareValue)} out of 100.${named.length ? ` Of the ${c.behind} places we check where you are not first, ${named.map((s) => `${s.label} is first in ${s.leads}`).join(", ")}.` : ""} Everyone else holds the rest.`;

  const title = "Your search visibility";
  const legend = slices
    .map((s, i) => `<li style="margin:0 0 1.2mm;list-style:none"><span style="display:inline-block;width:3mm;height:3mm;margin-right:2mm;vertical-align:-.4mm;background:${colour(s, i)}"></span>${s.kind === "you" ? `<strong>You: about ${pct(shareValue)}%</strong>` : s.kind === "competitor" ? `${esc(s.label)} <span class="sub">(first in ${s.leads} places)</span>` : "Everyone else"}</li>`)
    .join("");
  return `<figure class="chart share-donut" style="margin:0;display:flex;flex-wrap:wrap;gap:6mm;align-items:center;break-inside:avoid"><svg viewBox="0 0 200 200" width="200" height="200" style="width:46mm;max-width:100%;height:auto;flex:none" role="img" aria-labelledby="share-donut-t share-donut-d"><title id="share-donut-t">${esc(title)}</title><desc id="share-donut-d">${esc(sentence)}</desc><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${pal.track}" stroke-width="${w}"/>${rings}<text x="${cx}" y="${cy + 6}" text-anchor="middle" font-size="38" font-weight="700" ${FONT} fill="${pal.ink}">${pct(shareValue)}%</text><text x="${cx}" y="${cy + 26}" text-anchor="middle" font-size="11" ${FONT} fill="${pal.grey}">search visibility</text></svg><figcaption style="flex:1 1 52mm;min-width:44mm"><div class="chart-title">${esc(title)}</div><ul style="margin:0;padding:0">${legend}</ul><p class="sub">${esc(sentence)}${named.length ? " The slices of other businesses show how often each one is ahead of you, shown as a visual comparison of search visibility, not sales." : ""}</p></figcaption></figure>`;
}

/** "Where you show up": one bar per place, an Overall bar, last month as a faint tick. */
export function renderBars(c: MarketCharts, pal: Palette): string {
  const rows = [...c.bars.map((b) => ({ label: b.word, value: b.value, was: b.was, overall: false })), { label: "Overall", value: c.overall.value, was: c.overall.was, overall: true }];
  const W = 420;
  const x0 = 124;
  const track = 244;
  const rowH = 30;
  const H = rows.length * rowH + 8;
  const x = (v: number) => r2(x0 + (track * v) / 100);
  const anyWas = rows.some((r) => r.was != null);
  const body = rows
    .map((r, i) => {
      const y = 4 + i * rowH;
      const bar = r.overall ? pal.ink : pal.accent;
      const was = r.was == null ? "" : `<line x1="${x(r.was)}" x2="${x(r.was)}" y1="${y + 1}" y2="${y + 21}" stroke="${pal.grey}" stroke-width="2.5" opacity=".7"/>`;
      return `<text x="${x0 - 8}" y="${y + 15}" text-anchor="end" font-size="12" ${r.overall ? 'font-weight="700"' : ""} ${FONT} fill="${pal.ink}">${esc(r.label)}</text><rect x="${x0}" y="${y + 3}" width="${track}" height="16" rx="2" fill="${pal.track}"/>${r.value > 0 ? `<rect x="${x0}" y="${y + 3}" width="${r2((track * r.value) / 100)}" height="16" rx="2" fill="${bar}"/>` : ""}${was}<text x="${x0 + track + 8}" y="${y + 16}" font-size="12" font-weight="700" ${FONT} fill="${pal.ink}">${r.value}%</text>`;
    })
    .join("");
  const said = c.bars.map((b) => `${b.word} ${b.value}%${b.was != null ? ` (last month ${b.was}%)` : ""}`).join(", ");
  const desc = `Your average in each place a customer finds a shop, out of 100: ${said}. Overall ${c.overall.value}%${c.overall.was != null ? ` (last month ${c.overall.was}%)` : ""}.`;
  const title = "Where you show up";
  const words = strengthWords(c);
  return `<figure class="chart share-bars" style="margin:4mm 0 0;break-inside:avoid"><div class="chart-title">${esc(title)}</div><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="width:100%;max-width:150mm;height:auto" role="img" aria-labelledby="share-bars-t share-bars-d"><title id="share-bars-t">${esc(title)}</title><desc id="share-bars-d">${esc(desc)}</desc>${body}</svg><figcaption>${words ? `<p><strong>${esc(words)}</strong></p>` : ""}<p class="sub">${esc(desc)}${anyWas ? " The grey tick on a bar marks last month." : ""}</p>${c.notMeasured.length ? `<p class="sub" style="font-size:.85em">Not shown: ${esc(c.notMeasured.map((n) => n.word).join(", "))}. We have no reading for ${c.notMeasured.length === 1 ? "it" : "them"} yet, so ${c.notMeasured.length === 1 ? "it is" : "they are"} left out instead of shown as zero.</p>` : ""}</figcaption></figure>`;
}
