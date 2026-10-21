// ---------------------------------------------------------------------------
// "Since we started" (docs/DATA-PLAN.md §6): a client's baseline against today, on one page, in the monthly report's style.
//
// Clicks and impressions, keywords on page 1 and in the top 3, the map grid (the first scan beside the newest), AI Visibility (the first round
// against now, with a few lines of what the AIs said then and now), reviews and rating, links built, work done. Every number names its source and
// the day it really comes from. The agency's name is never in it unless the caller passes `preparedBy`; "disavow" never is; and every number is
// read from the two snapshots (src/lib/report/snapshot.ts): nothing is worked out from anything that was not stored.
//
// Pure: the server builds the two snapshots and the work list and passes them in; the app and the MCP show what is stored.
// ---------------------------------------------------------------------------

import { sourceName } from "../grid/import.ts";
import { esc, REPORT_CSS, monthLabel } from "./monthly.ts";
import { LOCAL_CSS } from "./local.ts";
import { buildWorkGroups, SIDE_LABEL, type GroupWork, type WorkGroup } from "./workGroups.ts";
import { changeRatio } from "../ga4/numbers.ts";
import { matchedRanks, sameScanGrid, type Snapshot, type SnapGridScan } from "./snapshot.ts";

const fmt = (n: number) => n.toLocaleString("en-US");
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct1 = (frac: number | null) => (frac == null ? null : Math.round(frac * 100));
const pctChange = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
const sgn = (n: number | null, suffix = "%") => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}${suffix}`);
const tone = (n: number | null, invert = false) => (n === null || n === 0 ? "" : (n > 0) !== invert ? "good" : "bad");
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const span = (a: string, b?: string) => (b && b !== a ? `${longDay(a)} to ${longDay(b)}` : longDay(a));

/** One figure at the start and now. */
export interface Pair {
  base: number | null;
  now: number | null;
}
export interface SinceFigures {
  clicks: Pair;
  impressions: Pair;
  ctr: Pair;
  position: Pair;
  tracked: Pair;
  /** Page 1, top 3 and the map pack's top 3 count only the keywords checked both times (snapshot.ts matchedRanks): keywords added later aren't a rise. */
  googlePage1: Pair;
  googleTop3: Pair;
  mapTop3: Pair;
  /** How many keywords Google's figures compare (checked at the start and now). */
  rankCompared?: number;
  /** Average share of grid spots in the top 3, over the keywords scanned both times (0–100). */
  gridTop3: Pair & { keywords: number };
  /** Share of AI answers naming the client (0–100). */
  aiNamed: Pair & { baseOf: number; nowOf: number; baseHits: number; nowHits: number };
  reviews: Pair;
  rating: Pair;
  referringDomains: Pair;
  planLive: Pair;
  workDone: Pair;
  /** Site issues recorded, fixed and open as of each snapshot's day. A snapshot written before issues were kept has none: null, never zero. */
  issuesFound?: Pair;
  issuesFixed?: Pair;
  issuesOpen?: Pair;
  /** Visits and leads from Google (Google Analytics), present only when either snapshot has them. A side Analytics does not cover stays null: never zero. */
  ga4Visits?: Pair;
  ga4Leads?: Pair;
  ga4LeadRate?: Pair;
  ga4Stayed?: Pair;
}

type IssueTotals = NonNullable<Snapshot["issues"]>["totals"];
/** An issue figure from a snapshot: unknown (null) for one written before issues were kept, zero for one that had none. */
const issueFigure = (s: Snapshot, f: (t: IssueTotals) => number): number | null => (s.issues === undefined ? null : s.issues ? f(s.issues.totals) : 0);

const pick = <T>(base: Snapshot, now: Snapshot, f: (s: Snapshot) => T | null | undefined): [T | null, T | null] => [f(base) ?? null, f(now) ?? null];

/** The figures both snapshots hold, side by side. A figure one of them lacks stays null: it is never filled in. */
export function sinceFigures(base: Snapshot, now: Snapshot): SinceFigures {
  const pair = (f: (s: Snapshot) => number | null | undefined): Pair => {
    const [b, n] = pick(base, now, f);
    return { base: b, now: n };
  };
  const bg = base.mapGrid?.scans ?? [];
  const ng = new Map((now.mapGrid?.scans ?? []).map((s) => [s.keyword, s]));
  // Only scans laid out alike are set against each other: a BrightLocal 9×9 is never read against a RankLens 7×7.
  const paired = bg.filter((s) => ng.has(s.keyword) && s.shareTop3 != null && ng.get(s.keyword)!.shareTop3 != null && sameScanGrid(s, ng.get(s.keyword)!));
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const bAi = base.ai?.named;
  const nAi = now.ai?.named;
  const ranks = matchedRanks(base.rankings, now.rankings);
  return {
    clicks: pair((s) => s.search?.clicks),
    impressions: pair((s) => s.search?.impressions),
    ctr: pair((s) => s.search?.ctr),
    position: pair((s) => s.search?.position),
    tracked: pair((s) => s.rankings?.tracked),
    googlePage1: ranks?.compared ? { base: ranks.base.page1, now: ranks.now.page1 } : { base: null, now: null },
    googleTop3: ranks?.compared ? { base: ranks.base.top3, now: ranks.now.top3 } : { base: null, now: null },
    mapTop3: ranks?.mapCompared ? { base: ranks.mapTop3.base, now: ranks.mapTop3.now } : { base: null, now: null },
    rankCompared: ranks?.compared ?? 0,
    gridTop3: { base: avg(paired.map((s) => s.shareTop3 as number)), now: avg(paired.map((s) => ng.get(s.keyword)!.shareTop3 as number)), keywords: paired.length },
    aiNamed: {
      base: bAi?.of ? Math.round((bAi.hits / bAi.of) * 100) : null,
      now: nAi?.of ? Math.round((nAi.hits / nAi.of) * 100) : null,
      baseOf: bAi?.of ?? 0,
      nowOf: nAi?.of ?? 0,
      baseHits: bAi?.hits ?? 0,
      nowHits: nAi?.hits ?? 0,
    },
    reviews: pair((s) => s.gbp?.reviews),
    rating: pair((s) => s.gbp?.rating),
    referringDomains: pair((s) => s.links?.referringDomains),
    planLive: pair((s) => s.links?.planLive),
    workDone: pair((s) => s.work?.doneToDate),
    issuesFound: { base: issueFigure(base, (t) => t.found), now: issueFigure(now, (t) => t.found) },
    issuesFixed: { base: issueFigure(base, (t) => t.fixed), now: issueFigure(now, (t) => t.fixed) },
    issuesOpen: { base: issueFigure(base, (t) => t.open), now: issueFigure(now, (t) => t.open) },
    ...(base.ga4 || now.ga4
      ? {
          ga4Visits: pair((s) => s.ga4?.google.visits),
          ga4Stayed: pair((s) => s.ga4?.google.stayed),
          // Leads are only a number when the snapshot counted lead events: without any, it is "not counted", not 0.
          ga4Leads: pair((s) => (s.ga4?.leadEvents.length ? s.ga4.google.leads : null)),
          ga4LeadRate: pair((s) => (s.ga4?.leadEvents.length ? s.ga4.google.leadRate : null)),
        }
      : {}),
  };
}

/** The opening lines: only what both snapshots can back. Nothing is said about a figure that is missing on either side. */
export function sinceHeadline(f: SinceFigures, name: string): string[] {
  const out: string[] = [];
  const both = (p: Pair) => p.base != null && p.now != null;
  if (both(f.clicks)) {
    const c = pctChange(f.clicks.now!, f.clicks.base!);
    out.push(`Clicks from Google: ${fmt(f.clicks.base!)} in the 28 days before we started, ${fmt(f.clicks.now!)} in the latest 28 days${c !== null ? ` (${sgn(c)})` : ""}.`);
  }
  if (f.ga4Visits && both(f.ga4Visits)) {
    const c = pct1(changeRatio(f.ga4Visits.base!, f.ga4Visits.now!));
    out.push(`Visits from Google: ${fmt(f.ga4Visits.base!)} in the 28 days before we started, ${fmt(f.ga4Visits.now!)} in the latest 28 days${c !== null ? ` (${sgn(c)})` : ""}.`);
  }
  if (f.ga4Leads && both(f.ga4Leads)) out.push(`Leads from Google: ${fmt(f.ga4Leads.base!)} at the start, ${fmt(f.ga4Leads.now!)} now.`);
  if (both(f.googlePage1) && f.rankCompared) out.push(`Keywords on page 1 of Google: ${f.googlePage1.base} of ${f.rankCompared} at the start, ${f.googlePage1.now} of the same ${f.rankCompared} now.`);
  if (both(f.googleTop3) && (f.googleTop3.now! > f.googleTop3.base! || f.googleTop3.now! > 0)) out.push(`Keywords in Google's top 3: ${f.googleTop3.base} at the start, ${f.googleTop3.now} now.`);
  if (f.gridTop3.base != null && f.gridTop3.now != null) out.push(`On the map, the shop is in the top 3 at ${f.gridTop3.base}% of the spots scanned around it at the start, ${f.gridTop3.now}% now (${f.gridTop3.keywords} keyword${f.gridTop3.keywords === 1 ? "" : "s"}).`);
  if (f.aiNamed.baseOf && f.aiNamed.nowOf) out.push(`AI answers naming ${name}: ${f.aiNamed.baseHits} of ${f.aiNamed.baseOf} in the first round, ${f.aiNamed.nowHits} of ${f.aiNamed.nowOf} now.`);
  if (both(f.reviews)) out.push(`Google reviews: ${f.reviews.base} at the start, ${f.reviews.now} now${both(f.rating) ? `; rating ${f.rating.base} then, ${f.rating.now} now` : ""}.`);
  if (f.workDone.now != null && f.workDone.base != null && f.workDone.now > f.workDone.base) out.push(`${f.workDone.now - f.workDone.base} piece${f.workDone.now - f.workDone.base === 1 ? "" : "s"} of work finished since the start.`);
  const found = f.issuesFound;
  const fixed = f.issuesFixed;
  if (found && fixed && found.now != null && found.base != null && fixed.now != null && fixed.base != null && found.now > 0) {
    out.push(`Site issues: ${found.now - found.base} found and ${fixed.now - fixed.base} fixed since the start${f.issuesOpen?.now != null ? `, ${f.issuesOpen.now} still open` : ""}.`);
  }
  return out.slice(0, 7);
}

export interface SinceReport {
  version: 1;
  client: { id: string; name: string; domain?: string };
  /** The start date the baseline was written for. */
  startedOn: string;
  baselineId: number;
  /** The "now" this report compares with (yyyy-mm-dd). */
  asOf: string;
  preparedBy?: string;
  headline: string[];
  figures: SinceFigures;
  baseline: Snapshot;
  now: Snapshot;
  workGroups: WorkGroup[];
  /** What the numbers cannot say, in plain words. */
  notes: string[];
}

/** Finished work since the start, as the client reads it (the same grouping and lines as the monthly report). */
export function sinceWork(items: readonly (GroupWork & { status: string; kind: string; title: string })[], startedOn: string, asOf: string): WorkGroup[] {
  const done = items.filter((w) => w.status === "done" && w.doneOn && w.doneOn >= startedOn && w.doneOn <= asOf && w.kind !== "disavow" && !/disavow/i.test(w.title));
  return buildWorkGroups(done);
}

export function buildSinceReport(o: {
  client: { id: string; name: string; domain?: string };
  startedOn: string;
  baselineId: number;
  baseline: Snapshot;
  now: Snapshot;
  work: readonly (GroupWork & { status: string; kind: string; title: string })[];
  preparedBy?: string;
}): SinceReport {
  const figures = sinceFigures(o.baseline, o.now);
  const notes: string[] = [];
  for (const [label, s] of [["The starting point", o.baseline], ["Today's figures", o.now]] as const) {
    for (const g of s.gaps) notes.push(`${label}: ${g}`);
    for (const part of [s.rankings, s.mapGrid, s.gbp, s.search]) if (part?.note) notes.push(`${label}: ${part.note}`);
  }
  if (o.baseline.ai?.platforms.some((p) => p.apiAnswer) || o.now.ai?.platforms.some((p) => p.apiAnswer)) notes.push("Claude and Perplexity answers come from the providers' APIs: they may differ from what the apps show a person.");
  if (o.baseline.ai) notes.push("AI answers change from one run to the next, so each AI number says how many answers it is made of.");
  if (o.baseline.takenAt - Date.parse(`${o.startedOn}T00:00:00Z`) > 3 * 86_400_000) notes.push(`The starting point was written on ${longDay(new Date(o.baseline.takenAt).toISOString().slice(0, 10))} from what was stored for ${longDay(o.startedOn)}; each figure says which day it really comes from.`);
  return {
    version: 1,
    client: o.client,
    startedOn: o.startedOn,
    baselineId: o.baselineId,
    asOf: o.now.asOf,
    ...(o.preparedBy ? { preparedBy: o.preparedBy } : {}),
    headline: sinceHeadline(figures, o.client.name),
    figures,
    baseline: o.baseline,
    now: o.now,
    workGroups: sinceWork(o.work, o.startedOn, o.now.asOf),
    notes,
  };
}

// --- the page ----------------------------------------------------------------------------------------------------------------------

const SINCE_CSS = `.cmp{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:10px 0}.cmp .kpi .kv{font-size:20px}.then{color:var(--mute);font-size:12.5px}
.src{color:var(--mute);font-size:12px;margin:2px 0 8px}.gridpair{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:8px 0}.gridpair h4{margin:0 0 4px}
.mini{border-collapse:separate;border-spacing:2px;margin:2px 0;font-size:10px;width:auto}.mini td{width:19px;height:19px;padding:0;border:0;text-align:center;vertical-align:middle;border-radius:3px;font-variant-numeric:tabular-nums}
.r1{background:#047857;color:#fff}.r2{background:#65a30d;color:#fff}.r3{background:#d97706;color:#fff}.r4{background:#f59e0b;color:#1b1f2a}.r5{background:#e3e6ec;color:#566070}
.said{border-left:3px solid var(--line);margin:6px 0;padding:2px 10px;font-size:13.5px}.said .sub{margin:0}
.twocol{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media(max-width:560px){.gridpair,.twocol{grid-template-columns:1fr}}`;

const cellClass = (r: number | null) => (r == null ? "r5" : r <= 3 ? "r1" : r <= 6 ? "r2" : r <= 10 ? "r3" : "r4");
function miniGrid(s: SnapGridScan): string {
  return `<table class="mini" aria-label="Map grid for ${esc(s.keyword)} on ${esc(s.day)}"><tbody>${s.cells.map((row) => `<tr>${row.map((r) => `<td class="${cellClass(r)}">${r ?? "–"}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function kpi(label: string, now: string, then: string, change = "", cls = "") {
  return `<div class="kpi"><div class="kl">${esc(label)}</div><div class="kv">${esc(now)}</div><div class="then">${esc(then)}</div>${change ? `<div class="kc ${cls}">${esc(change)}</div>` : ""}</div>`;
}

export function renderSinceHtml(r: SinceReport): string {
  const b = r.baseline;
  const n = r.now;
  const pos = (v: number | null) => (v == null ? "not found" : `#${v}`);
  const sections: string[] = [];
  sections.push(`<div class="short"><p class="eyebrow">Since we started in short</p>${r.headline.length ? `<ul class="headline">${r.headline.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : `<p>There is not yet enough stored on both sides to compare.</p>`}</div>`);

  // --- Search traffic ---
  if (b.search && n.search) {
    const pct = (a: number, c: number) => pctChange(a, c);
    sections.push(`<section><h2>Search traffic</h2><p class="src">Source: ${esc(b.search.source)}. The 28 days before we started (${esc(span(b.search.period.start, b.search.period.end))}) against the latest 28 settled days (${esc(span(n.search.period.start, n.search.period.end))}).</p>
<div class="cmp">${kpi("Clicks", fmt(n.search.clicks), `was ${fmt(b.search.clicks)}`, `${sgn(pct(n.search.clicks, b.search.clicks))} since the start`, tone(pct(n.search.clicks, b.search.clicks)))}${kpi("Impressions", fmt(n.search.impressions), `was ${fmt(b.search.impressions)}`, `${sgn(pct(n.search.impressions, b.search.impressions))} since the start`, tone(pct(n.search.impressions, b.search.impressions)))}${kpi("Click-through rate", `${r1(n.search.ctr * 100)}%`, `was ${r1(b.search.ctr * 100)}%`)}${kpi("Average position", n.search.position == null ? "—" : String(n.search.position), b.search.position == null ? "" : `was ${b.search.position}`, n.search.position != null && b.search.position != null && n.search.position !== b.search.position ? `${n.search.position < b.search.position ? "up" : "down"} ${r1(Math.abs(b.search.position - n.search.position))} places` : "", n.search.position != null && b.search.position != null ? tone(b.search.position - n.search.position) : "")}</div></section>`);
  }

  // --- Visits and leads from Google (Google Analytics) ---
  if (n.ga4) {
    const g = n.ga4;
    const bg = b.ga4;
    const rate = (x: number) => `${r1(x * 100)}%`;
    const why = bg ? "" : (b.gaps.find((x) => /Analytics/.test(x)) ?? "Google Analytics has no numbers for the starting point.");
    const change = (now: number, then: number | undefined) => (then == null ? null : pct1(changeRatio(then, now)));
    const cmp = (label: string, now: string, then: string | null, ch: number | null) => kpi(label, now, then ?? "", ch === null ? "" : `${sgn(ch)} since the start`, tone(ch));
    const counted = g.leadEvents.length > 0 && (!bg || bg.leadEvents.length > 0);
    sections.push(`<section><h2>Visits and leads from Google</h2><p class="src">Source: ${esc(g.source)}. ${bg ? `The 28 days before we started (${esc(span(bg.period.start, bg.period.end))}) against the latest 28 settled days (${esc(span(g.period.start, g.period.end))}).` : `The latest 28 settled days (${esc(span(g.period.start, g.period.end))}).`} Visits are people who came from a Google search; a lead is a phone call, a form or a booking made during a visit.</p>
<div class="cmp">${cmp("Visits from Google", fmt(g.google.visits), bg ? `was ${fmt(bg.google.visits)}` : null, change(g.google.visits, bg?.google.visits))}${cmp("Stayed and looked around", rate(g.google.stayed), bg ? `was ${rate(bg.google.stayed)}` : null, null)}${g.leadEvents.length ? cmp("Leads", fmt(g.google.leads), bg && bg.leadEvents.length ? `was ${fmt(bg.google.leads)}` : null, counted ? change(g.google.leads, bg?.google.leads) : null) : ""}${g.leadEvents.length ? cmp("Leads per visit", rate(g.google.leadRate), bg && bg.leadEvents.length ? `was ${rate(bg.google.leadRate)}` : null, null) : ""}</div>${bg ? "" : `<p class="sub">At the starting point: not available. ${esc(why)}</p>`}${g.approxDays ? `<p class="sub">Some days in the period are approximate (Google did not give every detail), so read these numbers as close, not exact.</p>` : ""}</section>`);
  }

  // --- Keywords ---
  if (b.rankings && n.rankings) {
    const nk = new Map(n.rankings.keywords.map((k) => [`${k.keyword}|${k.location ?? ""}`, k]));
    const rows = b.rankings.keywords.map((k) => ({ k, now: nk.get(`${k.keyword}|${k.location ?? ""}`) ?? null }));
    const move = (a: number | null, c: number | null) => (a == null || c == null ? "" : a === c ? "no change" : `${a > c ? "up" : "down"} ${Math.abs(a - c)}`);
    const mcls = (a: number | null, c: number | null) => (a == null || c == null || a === c ? "" : a > c ? "good" : "bad");
    const m = matchedRanks(b.rankings, n.rankings);
    sections.push(`<section><h2>Keywords on Google</h2><p class="src">Source: ${esc(b.rankings.source)}. At the start: ${esc(span(b.rankings.day, b.rankings.dayTo))}. Now: ${esc(span(n.rankings.day, n.rankings.dayTo))}. #1 is the top.</p>
${m && m.compared ? `<div class="cmp">${kpi("On page 1 of Google", `${m.now.page1} of ${m.compared}`, `was ${m.base.page1} of ${m.compared}`, "", "")}${kpi("In Google's top 3", String(m.now.top3), `was ${m.base.top3}`)}${m.mapCompared ? kpi("In the map pack's top 3", String(m.mapTop3.now), `was ${m.mapTop3.base}`) : ""}</div><p class="src">These counts are the keywords checked both at the start and now.</p>` : ""}
<div class="table-wrap"><table><thead><tr><th>Keyword</th><th>Google, start → now</th><th>Map pack, start → now</th></tr></thead><tbody>${rows
      .map(({ k, now }) => `<tr><td>${esc(k.keyword)}</td><td>${esc(pos(k.google.pos))} → <strong>${esc(now ? pos(now.google.pos) : "not checked")}</strong> ${now && move(k.google.pos, now.google.pos) ? `<span class="${mcls(k.google.pos, now.google.pos)}">${esc(move(k.google.pos, now.google.pos))}</span>` : ""}</td><td>${esc(pos(k.map.pos))} → <strong>${esc(now ? pos(now.map.pos) : "not checked")}</strong> ${now && move(k.map.pos, now.map.pos) ? `<span class="${mcls(k.map.pos, now.map.pos)}">${esc(move(k.map.pos, now.map.pos))}</span>` : ""}</td></tr>`)
      .join("")}</tbody></table></div></section>`);
  }

  // --- Map grid ---
  if (b.mapGrid && n.mapGrid) {
    const nm = new Map(n.mapGrid.scans.map((s) => [s.keyword, s]));
    const pairs = b.mapGrid.scans.filter((s) => nm.has(s.keyword)).slice(0, 6);
    if (pairs.length)
      sections.push(`<section><h2>Visibility on the map</h2><p class="src">Source: ${esc(b.mapGrid.source)}. Each number is the shop's place in Google Maps from one spot: dark green is the top 3, light green 4 to 6, orange 7 to 10, yellow 11 or lower, grey not found. First scan: ${esc(span(b.mapGrid.day, b.mapGrid.dayTo))}. Newest: ${esc(span(n.mapGrid.day, n.mapGrid.dayTo))}.</p>${pairs
        .map((s) => {
          const c = nm.get(s.keyword)!;
          return `<h3>${esc(s.keyword)}</h3><div class="gridpair"><div><h4>First scan, ${esc(longDay(s.day))}${s.source ? ` (${esc(sourceName(s.source))} · ${s.size}×${s.size} · ${s.spacingMiles} mi)` : ""}</h4>${miniGrid(s)}<div class="sub">${s.shareTop3 == null ? "—" : `${s.shareTop3}% of spots in the top 3`} · found at ${s.foundAt == null ? "—" : `${s.foundAt}%`}</div></div><div><h4>Newest scan, ${esc(longDay(c.day))}${c.source ? ` (${esc(sourceName(c.source))} · ${c.size}×${c.size} · ${c.spacingMiles} mi)` : ""}</h4>${miniGrid(c)}<div class="sub">${c.shareTop3 == null ? "—" : `${c.shareTop3}% of spots in the top 3`} · found at ${c.foundAt == null ? "—" : `${c.foundAt}%`}</div></div></div>`;
        })
        .join("")}</section>`);
  }

  // --- AI Visibility ---
  if (b.ai && n.ai) {
    const rate = (x: { hits: number; of: number }) => `${x.hits} of ${x.of}`;
    const nowBy = new Map(n.ai.platforms.map((p) => [p.platform, p]));
    const same = new Map(n.ai.answers.map((a) => [`${a.promptId}|${a.platform}`, a]));
    const shown = b.ai.answers.slice(0, 4);
    sections.push(`<section><h2>AI visibility</h2><p class="src">Source: ${esc(b.ai.source)}. First round: ${esc(longDay(b.ai.day))} (${b.ai.runs} answers read). Latest round: ${esc(longDay(n.ai.day))} (${n.ai.runs} answers read).</p>
<div class="table-wrap"><table><thead><tr><th>Where</th><th class="n">${esc(r.client.name)} named in, first round</th><th class="n">Named in, now</th></tr></thead><tbody>${b.ai.platforms
      .map((p) => `<tr><td>${esc(p.label)}${p.apiAnswer ? ` <span class="sub">(API answer)</span>` : ""}</td><td class="n">${esc(rate(p.named))}</td><td class="n"><strong>${nowBy.get(p.platform) ? esc(rate(nowBy.get(p.platform)!.named)) : "—"}</strong></td></tr>`)
      .join("")}</tbody></table></div>${shown.length ? `<h3>What the AIs said</h3>${shown.map((a) => { const now = same.get(`${a.promptId}|${a.platform}`); return `<div class="twocol"><div class="said"><div class="sub">${esc(a.label)} · first round · “${esc(a.prompt)}”${a.named ? "" : " · did not name the shop"}</div>${esc(a.excerpt)}</div><div class="said"><div class="sub">${esc(a.label)} · latest round</div>${now ? esc(now.excerpt) : '<span class="sub">The same question was not asked in the latest round.</span>'}</div></div>`; }).join("")}` : ""}</section>`);
  }

  // --- Reviews and rating ---
  if (b.gbp && n.gbp) {
    const dr = b.gbp.reviews != null && n.gbp.reviews != null ? n.gbp.reviews - b.gbp.reviews : null;
    sections.push(`<section><h2>Reviews and rating</h2><p class="src">Source: ${esc(b.gbp.source)}. At the start: ${esc(longDay(b.gbp.day))}. Now: ${esc(longDay(n.gbp.day))}.</p><div class="cmp">${kpi("Google reviews", n.gbp.reviews == null ? "—" : fmt(n.gbp.reviews), b.gbp.reviews == null ? "" : `was ${fmt(b.gbp.reviews)}`, dr == null ? "" : `${dr > 0 ? "+" : ""}${dr} since the start`, tone(dr))}${kpi("Rating", n.gbp.rating == null ? "—" : String(n.gbp.rating), b.gbp.rating == null ? "" : `was ${b.gbp.rating}`)}</div></section>`);
  }

  // --- Links ---
  if (b.links && n.links) {
    const rd = b.links.referringDomains != null && n.links.referringDomains != null ? n.links.referringDomains - b.links.referringDomains : null;
    sections.push(`<section><h2>Links built</h2><p class="src">Source: ${esc(n.links.source)}. Websites linking to the site are counted by the day each was first seen; spam is left out. Links placed through the Link Plan count from the day they went live.</p><div class="cmp">${n.links.referringDomains != null ? kpi("Websites linking to the site", fmt(n.links.referringDomains), b.links.referringDomains == null ? "" : `was ${fmt(b.links.referringDomains)}`, rd == null ? "" : `${rd > 0 ? "+" : ""}${rd} since the start`, tone(rd)) : ""}${kpi("Links placed and live", String(n.links.planLive), `was ${b.links.planLive}`)}${kpi("Links checked and verified", String(n.links.planVerified), `was ${b.links.planVerified}`)}</div>${n.links.undated ? `<p class="sub">${fmt(n.links.undated)} more linking websites have no first-seen date, so they are in neither count.</p>` : ""}</section>`);
  }

  // --- Site issues ---
  if (n.issues && n.issues.totals.found > 0) {
    const bi = b.issues;
    const baseFound = bi === undefined ? null : (bi?.totals.found ?? 0);
    const baseFixed = bi === undefined ? null : (bi?.totals.fixed ?? 0);
    const was = new Map((bi?.byCategory ?? []).map((c) => [c.category, c]));
    const dFound = baseFound == null ? null : n.issues.totals.found - baseFound;
    const dFixed = baseFixed == null ? null : n.issues.totals.fixed - baseFixed;
    sections.push(`<section><h2>Site issues</h2><p class="src">Source: ${esc(n.issues.source)}. Counted to ${esc(longDay(n.issues.day))}${baseFound == null ? "; the starting point was written before issues were kept, so the counts are to date, not since the start" : `; "since the start" is against ${esc(longDay(b.issues?.day ?? b.asOf))}`}.</p>
<div class="cmp">${kpi("Found", String(dFound ?? n.issues.totals.found), dFound == null ? "to date" : "since the start")}${kpi("Fixed", String(dFixed ?? n.issues.totals.fixed), dFixed == null ? "to date" : "since the start")}${kpi("Still open", String(n.issues.totals.open), n.issues.totals.openHighOrCritical ? `${n.issues.totals.openHighOrCritical} high priority` : "")}</div>
<div class="table-wrap"><table><thead><tr><th>Kind of problem</th><th class="n">Found</th><th class="n">Fixed</th></tr></thead><tbody>${n.issues.byCategory.map((c) => `<tr><td>${esc(c.label)}</td><td class="n">${baseFound == null ? c.found : c.found - (was.get(c.category)?.found ?? 0)}</td><td class="n">${baseFound == null ? c.fixed : c.fixed - (was.get(c.category)?.fixed ?? 0)}</td></tr>`).join("")}</tbody></table></div></section>`);
  }

  // --- Work ---
  const total = r.workGroups.reduce((c, g) => c + g.items.length, 0);
  if (total) {
    const side = (k: WorkGroup["side"]) => {
      const gs = r.workGroups.filter((g) => g.side === k);
      if (!gs.length) return "";
      return `<div class="side"><h3>${esc(SIDE_LABEL[k].title)}</h3>${SIDE_LABEL[k].sub ? `<p class="sub">${esc(SIDE_LABEL[k].sub)}</p>` : ""}${gs.map((g) => `<h4>${esc(g.label)} (${g.items.length})</h4><ul class="work">${g.items.slice(0, 25).map((w) => `<li><span class="d">${esc(w.doneOn)}</span> <strong>${esc(w.line)}</strong>${w.proven ? ` <span class="tag">seen by RankLens</span>` : ""}</li>`).join("")}</ul>${g.items.length > 25 ? `<p class="sub">…and ${g.items.length - 25} more.</p>` : ""}`).join("")}</div>`;
    };
    sections.push(`<section><h2>Work completed</h2><p class="src">Source: RankLens work records. ${total} item${total === 1 ? "" : "s"} finished between ${esc(longDay(r.startedOn))} and ${esc(longDay(r.asOf))}. “Seen by RankLens” means RankLens saw it done, not just that it was ticked off.</p>${side("site")}${side("off")}${side("other")}</section>`);
  }

  // --- About these numbers ---
  const notes = [...r.notes];
  if (notes.length) sections.push(`<section class="notes"><h2>About these numbers</h2><p class="sub">What they can and cannot tell you.</p><ul>${notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>`);

  const title = `${r.client.name} — since ${longDay(r.startedOn)}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
${REPORT_CSS}${LOCAL_CSS}${SINCE_CSS}
</style></head><body><main><header><h1>${esc(r.client.name)}</h1><div class="sub">Since we started — ${esc(longDay(r.startedOn))} to ${esc(longDay(r.asOf))}${r.client.domain ? ` · ${esc(r.client.domain)}` : ""}${r.preparedBy ? ` · prepared by ${esc(r.preparedBy)}` : ""}</div></header>${sections.join("")}<footer>${esc(r.client.name)} · since ${esc(monthLabel(r.startedOn.slice(0, 7)))}. Figures come from Google Search Console, ${n.ga4 ? "Google Analytics, " : ""}the ranking checks, Google Maps scans and the work records, where this site has them. Where a number is not available, the report says so.</footer></main></body></html>`;
}
