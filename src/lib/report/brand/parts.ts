// ---------------------------------------------------------------------------
// The small pieces every branded report page is made of: escaping, stat boxes, the bold-claim bullet, the honest part and a chart.
// Hand-written HTML and inline SVG only (the kit: a chart library needs a network fetch and timing that headless Chrome prints half
// finished, and SVG has no failure mode). Pure.
// ---------------------------------------------------------------------------

import { ALGORITHM_PARAGRAPH, SHARED_DOING, TO_CONFIRM, plainText } from "./plain.ts";

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** A stat box: the figure first (Orbitron), the plain label under it, an optional change line. Missing numbers read TO CONFIRM. */
export function kpi(label: string, value: string, change = "", cls = ""): string {
  const tc = value === TO_CONFIRM ? " tc" : "";
  return `<div class="kpi"><div class="kv${tc}">${esc(value)}</div><div class="kl">${esc(label)}</div>${change ? `<div class="kc ${cls}">${esc(change)}</div>` : ""}</div>`;
}
/** The "start against now" stat box: the figure now, with what it was under it. */
export function kpiThen(label: string, now: string, then: string, change = "", cls = ""): string {
  const tc = now === TO_CONFIRM ? " tc" : "";
  return `<div class="kpi"><div class="kv${tc}">${esc(now)}</div><div class="kl">${esc(label)}</div>${then ? `<div class="then">${esc(then)}</div>` : ""}${change ? `<div class="kc ${cls}">${esc(change)}</div>` : ""}</div>`;
}

/** A table cell that is a figure: TO CONFIRM (red, capitals) when the number is not there. */
export const cell = (v: string | number | null | undefined, cls = "n") => (v == null || v === "" ? `<td class="${cls} tc">${TO_CONFIRM}</td>` : `<td class="${cls}">${esc(v)}</td>`);

/** One bullet of "the short version": a bold claim, then the plain detail in grey. A line is split at its first colon when that leaves a short claim. */
export function bullet(text: string): string {
  const t = plainText(text);
  const dot = /^(.{12,160}?[.!?])\s+(\S.*)$/.exec(t);
  if (dot) return `<li><b>${esc(dot[1])}</b> <span>${esc(dot[2])}</span></li>`;
  const i = t.indexOf(": ");
  if (i > 8 && i <= 90) return `<li><b>${esc(t.slice(0, i))}.</b> <span>${esc(t.slice(i + 2))}</span></li>`;
  return `<li><b>${esc(t)}</b></li>`;
}

/** The stat row along the bottom of the short version: up to four, only the ones with a real number behind them. */
export function statRow(stats: { value: string; label: string; id?: string }[]): string {
  const s = stats.slice(0, 4);
  return s.length >= 1 ? `<div class="stats">${s.map((x) => `<div data-report-key="${esc(x.id ?? x.label)}" data-copy-kind="stat" class="stat"><div class="n${x.value === TO_CONFIRM ? " tc" : ""}">${esc(x.value)}</div><div class="t">${esc(x.label)}</div></div>`).join("")}</div>` : "";
}

/** A panel: the soft grey block with a red edge (a recovery story, a note, a reason). */
export const panel = (title: string, html: string) => `<div class="panel"><h4>${esc(title)}</h4>${html}</div>`;

/**
 * The honest part (kit slide 4): a dark band with the thing that looks bad or flat in one bold sentence, a chart making the gap visible beside
 * why and what it means, then the standing paragraph about Google's updates. Every decline is paired with what is being done about it, on the same page.
 */
export function honestBlock(o: { band: string | null; /** What is being done about the band's own sentence, when something specific is on record. */ bandDoing?: string; /** The band is itself one of the declines (so it needs a pairing too). */ bandIsDecline?: boolean; chart?: string; pairs: { what: string; doing?: string }[]; extra?: string; notes: string[] }): string {
  // An item with something specific on record says it; every other one shares the standing line, so no decline is ever shown bare.
  const shared = o.pairs.some((p) => !p.doing) || (!!o.bandIsDecline && !o.bandDoing);
  // One "What we are doing about it": what is on record for the first item, and the standing line for the others, in the same paragraph.
  const doing = [o.bandDoing ? plainText(o.bandDoing) : "", shared ? SHARED_DOING : ""].filter(Boolean).join(" ");
  const pairs = o.pairs.length || doing
    ? `${o.pairs.length ? `<ul class="bars">${o.pairs.map((p) => `<li><b>${esc(plainText(p.what))}</b>${p.doing ? ` <span>${esc(plainText(p.doing))}</span>` : ""}</li>`).join("")}</ul>` : ""}${doing ? `<p><b>What we are doing about it.</b> ${esc(doing)}</p>` : ""}`
    : "";
  const right = `${pairs}<p><b>One more thing worth knowing.</b> ${esc(ALGORITHM_PARAGRAPH)}</p>`;
  const body = o.chart ? `<div class="cols"><div>${o.chart}</div><div>${right}</div></div>` : right;
  const title = !o.band ? "What the numbers can and cannot say" : o.pairs.length || o.bandIsDecline ? "What looks off, and what we are doing about it" : "Nothing looks off this month";
  return `<section class="honest"><h2>${esc(title)}</h2>${o.band ? `<div class="dark"><div class="eyebrow">What the numbers say</div><p><b>${esc(plainText(o.band))}</b></p></div>` : ""}${body}${o.extra ?? ""}${o.notes.length ? `<div class="panel notes"><h4>About these numbers</h4><ul>${o.notes.map((n) => `<li>${esc(plainText(n))}</li>`).join("")}</ul></div>` : ""}</section>`;
}

/**
 * "Last month set to 100": grey for last month, red for this month, the real figure printed on each bar (the honest-part chart of the kit).
 * Only drawn when there are real numbers on both sides; never made from a label.
 */
export function indexedBars(rows: { label: string; before: number; now: number }[], caption = "Last month set to 100", legend: [string, string] = ["Last month", "This month"]): string {
  const usable = rows.filter((r) => r.before > 0 && Number.isFinite(r.now));
  if (!usable.length) return "";
  const idx = (r: { before: number; now: number }) => Math.round((r.now / r.before) * 100);
  const top = Math.max(100, ...usable.map(idx)) * 1.12;
  const W = 300;
  const H = 150;
  const base = 120;
  const slot = W / usable.length;
  const bw = Math.min(46, slot / 2.6);
  const y = (v: number) => base - (v / top) * (base - 14);
  const bars = usable
    .map((r, i) => {
      const cx = slot * i + slot / 2;
      const v = idx(r);
      return `<rect x="${cx - bw - 3}" y="${y(100)}" width="${bw}" height="${base - y(100)}" class="b0"/><text x="${cx - bw / 2 - 3}" y="${y(100) - 4}" text-anchor="middle" font-size="9" font-family="Arial,sans-serif" class="tg">100</text><rect x="${cx + 3}" y="${y(v)}" width="${bw}" height="${base - y(v)}" class="b1"/><text x="${cx + bw / 2 + 3}" y="${y(v) - 4}" text-anchor="middle" font-size="9" font-weight="700" font-family="Arial,sans-serif" class="ti">${v}</text><text x="${cx}" y="${base + 14}" text-anchor="middle" font-size="9" font-family="Arial,sans-serif" class="ti">${esc(r.label)}</text>`;
    })
    .join("");
  const key = `<rect x="${W / 2 - 62}" y="${H - 10}" width="8" height="8" class="b0"/><text x="${W / 2 - 51}" y="${H - 3}" font-size="8.5" font-family="Arial,sans-serif" class="tg">${esc(legend[0])}</text><rect x="${W / 2 + 8}" y="${H - 10}" width="8" height="8" class="b1"/><text x="${W / 2 + 19}" y="${H - 3}" font-size="8.5" font-family="Arial,sans-serif" class="tg">${esc(legend[1])}</text>`;
  return `<figure class="chart"><div class="chart-title">${esc(caption)}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(caption)}: ${usable.map((r) => `${r.label} ${r.before} to ${r.now}`).join(", ")}"><line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="#D9D9D9"/>${bars}${key}</svg></figure>`;
}
