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

import { SP_BRAND, type BrandSpec } from "./brand/brands.ts";
import { sourceName } from "../grid/import.ts";
import { esc } from "./monthly.ts";
import { COVER_EYEBROW, renderBrandDoc, type BrandSection } from "./brand/skin.ts";
import { bullet, honestBlock, indexedBars, kpiThen, statRow } from "./brand/parts.ts";
import { TO_CONFIRM, plainText as P } from "./brand/plain.ts";
import { buildWorkGroups, type GroupWork, type WorkGroup } from "./workGroups.ts";
import { changeRatio } from "../ga4/numbers.ts";
import { matchedRanks, sameScanGrid, type Snapshot, type SnapGridScan } from "./snapshot.ts";

const fmt = (n: number) => n.toLocaleString("en-US");
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct1 = (frac: number | null) => (frac == null ? null : Math.round(frac * 100));
const pctChange = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
const sgn = (n: number | null, suffix = "%") => (n === null ? "" : `${n > 0 ? "+" : ""}${n}${suffix}`);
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
  if (o.baseline.ai?.platforms.some((p) => p.apiAnswer) || o.now.ai?.platforms.some((p) => p.apiAnswer)) notes.push("Some of our AI checks read the answer straight from the AI provider, so they can differ a little from what a person sees in the app.");
  if (o.baseline.ai) notes.push("AI answers change from one check to the next, so each AI number says how many answers it is made of.");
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

const cellClass = (r: number | null) => (r == null ? "r5" : r <= 3 ? "r1" : r <= 6 ? "r2" : r <= 10 ? "r3" : "r4");
function miniGrid(s: SnapGridScan): string {
  return `<table class="mini" aria-label="Map grid for ${esc(s.keyword)} on ${esc(s.day)}"><tbody>${s.cells.map((row) => `<tr>${row.map((r) => `<td class="${cellClass(r)}">${r ?? "\u2013"}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** The start-against-now chart's rows: only figures both snapshots hold, the starting point set to 100. */
function startRows(f: SinceFigures): { label: string; before: number; now: number }[] {
  const row = (label: string, p: Pair | undefined) => (p && p.base != null && p.now != null && p.base > 0 ? [{ label, before: 100, now: Math.round((p.now / p.base) * 100) }] : []);
  return [...row("Times you appeared", f.impressions), ...row("People who clicked", f.clicks), ...row("Leads", f.ga4Leads)];
}

/** What went backwards since the start, from figures both snapshots hold. */
function sinceDeclines(r: SinceReport): string[] {
  const f = r.figures;
  const name = r.client.name;
  const out: string[] = [];
  const both = (p: Pair | undefined): p is Pair & { base: number; now: number } => !!p && p.base != null && p.now != null;
  if (both(f.clicks) && f.clicks.now < f.clicks.base) out.push(`Clicks from Google are down ${Math.abs(pctChange(f.clicks.now, f.clicks.base) ?? 0)}% on the 28 days before we started.`);
  if (both(f.ga4Visits) && f.ga4Visits.now < f.ga4Visits.base) out.push(`Visits from Google are down on the 28 days before we started (${fmt(f.ga4Visits.base)} then, ${fmt(f.ga4Visits.now)} now).`);
  if (both(f.googlePage1) && f.googlePage1.now < f.googlePage1.base) out.push(`Fewer searches are on page 1 of Google than at the start (${f.googlePage1.base} then, ${f.googlePage1.now} now).`);
  if (both(f.gridTop3) && f.gridTop3.now < f.gridTop3.base) out.push(`The shop shows in the top 3 on the map at fewer spots than at the start (${f.gridTop3.base}% then, ${f.gridTop3.now}% now).`);
  if (f.aiNamed.baseOf && f.aiNamed.nowOf && f.aiNamed.now != null && f.aiNamed.base != null && f.aiNamed.now < f.aiNamed.base) out.push(`The AI tools name ${name} in fewer answers than in the first round (${f.aiNamed.base}% then, ${f.aiNamed.now}% now).`);
  const nowBy = new Map((r.now.rankings?.keywords ?? []).map((k) => [`${k.keyword}|${k.location ?? ""}`, k]));
  const lower = (r.baseline.rankings?.keywords ?? []).filter((k) => {
    const n = nowBy.get(`${k.keyword}|${k.location ?? ""}`);
    return k.google.pos != null && n?.google.pos != null && n.google.pos > k.google.pos;
  });
  if (lower.length) out.push(`${lower.length} search${lower.length === 1 ? " is" : "es are"} lower on Google than at the start: ${lower.slice(0, 5).map((k) => k.keyword).join(", ")}${lower.length > 5 ? " and more" : ""}.`);
  if (both(f.reviews) && f.reviews.now < f.reviews.base) out.push(`${name} has fewer Google reviews than at the start (${f.reviews.base} then, ${f.reviews.now} now).`);
  return out;
}

export function renderSinceHtml(r: SinceReport, brand: BrandSpec = SP_BRAND): string {
  const b = r.baseline;
  const n = r.now;
  const sec: BrandSection[] = [];
  const add = (group: string, html: string) => void (html && sec.push({ group, html }));
  const pos = (v: number | null) => (v == null ? "Not showing" : `Position ${v}`);
  const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

  // --- where you rank now ---
  if (b.search && n.search) {
    const pct = (a: number, c: number) => pctChange(a, c);
    const ch = (a: number, c: number) => {
      const v = pct(a, c);
      return v === null ? "" : `${sgn(v)} since the start`;
    };
    add("rank", `<section><h2>What Google sent you</h2><p class="src">Source: ${esc(P(b.search.source))}. The 28 days before we started (${esc(span(b.search.period.start, b.search.period.end))}) against the latest 28 settled days (${esc(span(n.search.period.start, n.search.period.end))}).</p>
<div class="cmp">${kpiThen("Clicks from Google", fmt(n.search.clicks), `was ${fmt(b.search.clicks)}`, ch(n.search.clicks, b.search.clicks), tone(pct(n.search.clicks, b.search.clicks)))}${kpiThen("Times you appeared in Google", fmt(n.search.impressions), `was ${fmt(b.search.impressions)}`, ch(n.search.impressions, b.search.impressions), tone(pct(n.search.impressions, b.search.impressions)))}${kpiThen("Share of appearances that got a click", `${r1(n.search.ctr * 100)}%`, `was ${r1(b.search.ctr * 100)}%`)}${kpiThen("Average place on Google", n.search.position == null ? TO_CONFIRM : String(n.search.position), b.search.position == null ? "" : `was ${b.search.position}`, n.search.position != null && b.search.position != null && n.search.position !== b.search.position ? `${n.search.position < b.search.position ? "up" : "down"} ${r1(Math.abs(b.search.position - n.search.position))} places` : "", n.search.position != null && b.search.position != null ? tone(b.search.position - n.search.position) : "")}</div></section>`);
  }
  if (n.ga4) {
    const g = n.ga4;
    const bg = b.ga4;
    const rate = (x: number) => `${r1(x * 100)}%`;
    const why = bg ? "" : P(b.gaps.find((x) => /Analytics/.test(x)) ?? "Your website visits data has no numbers for the starting point.");
    const change = (now: number, then: number | undefined) => (then == null ? null : pct1(changeRatio(then, now)));
    const cmp = (label: string, now: string, then: string | null, chg: number | null) => kpiThen(label, now, then ?? "", chg === null ? "" : `${sgn(chg)} since the start`, tone(chg));
    const counted = g.leadEvents.length > 0 && (!bg || bg.leadEvents.length > 0);
    add("rank", `<section><h2>Visits and leads from Google</h2><p class="src">Source: ${esc(P(g.source))}. ${bg ? `The 28 days before we started (${esc(span(bg.period.start, bg.period.end))}) against the latest 28 settled days (${esc(span(g.period.start, g.period.end))}).` : `The latest 28 settled days (${esc(span(g.period.start, g.period.end))}).`} Visits are people who came from a Google search; a lead is a phone call, a form or a booking made during a visit.</p>
<div class="cmp">${cmp("Visits from Google", fmt(g.google.visits), bg ? `was ${fmt(bg.google.visits)}` : null, change(g.google.visits, bg?.google.visits))}${cmp("Stayed and looked around", rate(g.google.stayed), bg ? `was ${rate(bg.google.stayed)}` : null, null)}${g.leadEvents.length ? cmp("Leads", fmt(g.google.leads), bg && bg.leadEvents.length ? `was ${fmt(bg.google.leads)}` : null, counted ? change(g.google.leads, bg?.google.leads) : null) : ""}${g.leadEvents.length ? cmp("Leads per visit", rate(g.google.leadRate), bg && bg.leadEvents.length ? `was ${rate(bg.google.leadRate)}` : null, null) : ""}</div>${bg ? "" : `<p class="sub">At the starting point: ${TO_CONFIRM}. ${esc(why)}</p>`}${g.approxDays ? `<p class="sub">Some days in the period are approximate (Google did not give every detail), so read these numbers as close, not exact.</p>` : ""}</section>`);
  }
  if (b.rankings && n.rankings) {
    const nk = new Map(n.rankings.keywords.map((k) => [`${k.keyword}|${k.location ?? ""}`, k]));
    const rows = b.rankings.keywords.map((k) => ({ k, now: nk.get(`${k.keyword}|${k.location ?? ""}`) ?? null }));
    const m = matchedRanks(b.rankings, n.rankings);
    add("rank", `<section><h2>Before and now, search by search</h2><p class="src">Source: ${esc(P(b.rankings.source))}. At the start: ${esc(span(b.rankings.day, b.rankings.dayTo))}. Now: ${esc(span(n.rankings.day, n.rankings.dayTo))}. Position 1 is the top.</p>
${m && m.compared ? `<div class="cmp">${kpiThen("Searches on page 1 of Google", `${m.now.page1} of ${m.compared}`, `was ${m.base.page1} of ${m.compared}`)}${kpiThen("In Google's top 3", String(m.now.top3), `was ${m.base.top3}`)}${m.mapCompared ? kpiThen("In the top 3 on the Google map", String(m.mapTop3.now), `was ${m.mapTop3.base}`) : ""}</div><p class="src">These counts are the searches checked both at the start and now.</p>` : ""}
${table('<th>Search</th><th class="n">Google at the start</th><th class="n">Google now</th><th class="n">Map at the start</th><th class="n">Map now</th>', rows.map(({ k, now }) => `<tr><td>${esc(k.keyword)}</td><td class="was n">${esc(pos(k.google.pos))}</td><td class="now n">${esc(now ? pos(now.google.pos) : "Not checked")}</td><td class="was n">${esc(pos(k.map.pos))}</td><td class="now n">${esc(now ? pos(now.map.pos) : "Not checked")}</td></tr>`).join(""))}</section>`);
  }
  if (b.mapGrid && n.mapGrid) {
    const nm = new Map(n.mapGrid.scans.map((s) => [s.keyword, s]));
    const pairs = b.mapGrid.scans.filter((s) => nm.has(s.keyword)).slice(0, 6);
    const share = (x: SnapGridScan) => `${x.shareTop3 == null ? TO_CONFIRM : `${x.shareTop3}% of spots in the top 3`}. Found at ${x.foundAt == null ? TO_CONFIRM : `${x.foundAt}%`}.`;
    if (pairs.length)
      add("rank", `<section><h2>Visibility on the map</h2><p class="src">Source: ${esc(P(b.mapGrid.source))}. Each number is the shop's place in Google Maps from one spot: dark green is the top 3, light green 4 to 6, orange 7 to 10, yellow 11 or lower, grey not found. First scan: ${esc(span(b.mapGrid.day, b.mapGrid.dayTo))}. Newest: ${esc(span(n.mapGrid.day, n.mapGrid.dayTo))}.</p>${pairs
        .map((s) => {
          const c = nm.get(s.keyword)!;
          return `<h3>${esc(s.keyword)}</h3><div class="gridpair"><div><h4>First scan, ${esc(longDay(s.day))}${s.source ? ` (${esc(sourceName(s.source))}, ${s.size}\u00d7${s.size}, ${s.spacingMiles} mi)` : ""}</h4>${miniGrid(s)}<div class="sub">${esc(share(s))}</div></div><div><h4>Newest scan, ${esc(longDay(c.day))}${c.source ? ` (${esc(sourceName(c.source))}, ${c.size}\u00d7${c.size}, ${c.spacingMiles} mi)` : ""}</h4>${miniGrid(c)}<div class="sub">${esc(share(c))}</div></div></div>`;
        })
        .join("")}</section>`);
  }

  // --- the honest part ---
  const declines = sinceDeclines(r);
  const hasData = !!(b.search || b.rankings || b.mapGrid || b.gbp || b.ai || b.links || r.workGroups.length);
  const rows = startRows(r.figures);
  const notes = [...r.notes, `Figures come from Google's search data, ${n.ga4 ? "your website visits data, " : ""}our ranking checks, Google Maps scans and our work records, where this site has them. A number we do not have says ${TO_CONFIRM}.`];
  add("honest", honestBlock({ band: declines[0] ?? (hasData ? "Nothing we can compare with the starting point went backwards." : null), bandIsDecline: declines.length > 0, chart: rows.length >= 2 ? indexedBars(rows, "The starting point set to 100", ["At the start", "Now"]) : "", pairs: declines.slice(1).map((what) => ({ what })), notes }));

  // --- what was done, on the site ---
  const total = r.workGroups.reduce((c, g) => c + g.items.length, 0);
  const side = (k: WorkGroup["side"]) =>
    r.workGroups
      .filter((g) => g.side === k)
      .map((g) => `<h4>${esc(P(g.label))} (${g.items.length})</h4><ul class="work">${g.items.slice(0, 25).map((w) => `<li><span class="d">${esc(longDay(w.doneOn))}</span> <strong>${esc(P(w.line))}</strong>${w.proven ? ` <span class="tag">Confirmed</span>` : ""}</li>`).join("")}</ul>${g.items.length > 25 ? `<p class="sub">And ${g.items.length - 25} more.</p>` : ""}`)
      .join("");
  const siteWork = side("site");
  if (siteWork) add("onpage", `<section><h2>The on-page work</h2><p class="src">Source: our work records. What was done on your website between ${esc(longDay(r.startedOn))} and ${esc(longDay(r.asOf))}. "Confirmed" means we saw it done, not just that it was ticked off.</p>${siteWork}</section>`);
  if (n.issues && n.issues.totals.found > 0) {
    const bi = b.issues;
    const baseFound = bi === undefined ? null : (bi?.totals.found ?? 0);
    const baseFixed = bi === undefined ? null : (bi?.totals.fixed ?? 0);
    const was = new Map((bi?.byCategory ?? []).map((c) => [c.category, c]));
    const dFound = baseFound == null ? null : n.issues.totals.found - baseFound;
    const dFixed = baseFixed == null ? null : n.issues.totals.fixed - baseFixed;
    add("onpage", `<section><h2>Site issues</h2><p class="src">Source: ${esc(P(n.issues.source))}. Counted to ${esc(longDay(n.issues.day))}${baseFound == null ? "; the starting point was written before issues were kept, so the counts are to date, not since the start" : `; "since the start" is against ${esc(longDay(b.issues?.day ?? b.asOf))}`}.</p>
<div class="cmp">${kpiThen("Found", String(dFound ?? n.issues.totals.found), dFound == null ? "to date" : "since the start")}${kpiThen("Fixed", String(dFixed ?? n.issues.totals.fixed), dFixed == null ? "to date" : "since the start")}${kpiThen("Still open", String(n.issues.totals.open), n.issues.totals.openHighOrCritical ? `${n.issues.totals.openHighOrCritical} high priority` : "")}</div>
${table('<th>Kind of problem</th><th class="n">Found</th><th class="n">Fixed</th>', n.issues.byCategory.map((c) => `<tr><td>${esc(P(c.label))}</td><td class="n">${baseFound == null ? c.found : c.found - (was.get(c.category)?.found ?? 0)}</td><td class="n">${baseFound == null ? c.fixed : c.fixed - (was.get(c.category)?.fixed ?? 0)}</td></tr>`).join(""))}</section>`);
  }

  // --- what was done, off the site ---
  const offWork = side("off");
  const otherWork = side("other");
  if (offWork || otherWork) add("offpage", `<section><h2>The off-page work</h2><p class="src">Source: our work records. Links, articles, listings and press: what was done away from your website between ${esc(longDay(r.startedOn))} and ${esc(longDay(r.asOf))}.</p>${offWork}${otherWork ? `<h3>Other work</h3>${otherWork}` : ""}</section>`);
  if (b.links && n.links) {
    const rd = b.links.referringDomains != null && n.links.referringDomains != null ? n.links.referringDomains - b.links.referringDomains : null;
    add("offpage", `<section><h2>Links to your website</h2><p class="src">Source: ${esc(P(n.links.source))}. Websites linking to the site are counted by the day each was first seen; spam is left out. Links we placed count from the day they went live.</p><div class="cmp">${n.links.referringDomains != null ? kpiThen("Websites linking to the site", fmt(n.links.referringDomains), b.links.referringDomains == null ? "" : `was ${fmt(b.links.referringDomains)}`, rd == null ? "" : `${rd > 0 ? "+" : ""}${rd} since the start`, tone(rd)) : ""}${kpiThen("Links placed and live", String(n.links.planLive), `was ${b.links.planLive}`)}${kpiThen("Links checked and confirmed", String(n.links.planVerified), `was ${b.links.planVerified}`)}</div>${n.links.undated ? `<p class="sub">${fmt(n.links.undated)} more linking websites have no first-seen date, so they are in neither count.</p>` : ""}</section>`);
  }
  if (b.ai && n.ai) {
    const rate = (x: { hits: number; of: number }) => `${x.hits} of ${x.of}`;
    const nowBy = new Map(n.ai.platforms.map((p) => [p.platform, p]));
    const same = new Map(n.ai.answers.map((a) => [`${a.promptId}|${a.platform}`, a]));
    const shown = b.ai.answers.slice(0, 4);
    add("ai", `<section><h2>Showing up in AI search</h2><p class="src">Source: ${esc(P(b.ai.source))}. First round: ${esc(longDay(b.ai.day))} (${b.ai.runs} answers read). Latest round: ${esc(longDay(n.ai.day))} (${n.ai.runs} answers read).</p>
${table(`<th>Where</th><th class="n">${esc(r.client.name)} named in, first round</th><th class="n">Named in, now</th>`, b.ai.platforms.map((p) => `<tr><td>${esc(p.label)}${p.apiAnswer ? ` <span class="sub">(read straight from the provider)</span>` : ""}</td><td class="was n">${esc(rate(p.named))}</td>${nowBy.get(p.platform) ? `<td class="now n">${esc(rate(nowBy.get(p.platform)!.named))}</td>` : `<td class="n tc">${TO_CONFIRM}</td>`}</tr>`).join(""))}${shown.length ? `<h3>What the AI tools said</h3>${shown.map((a) => { const now = same.get(`${a.promptId}|${a.platform}`); return `<div class="twocol"><div class="said"><div class="sub">${esc(a.label)} · first round · \u201c${esc(a.prompt)}\u201d${a.named ? "" : " · did not name the shop"}</div>${esc(a.excerpt)}</div><div class="said"><div class="sub">${esc(a.label)} · latest round</div>${now ? esc(now.excerpt) : '<span class="sub">The same question was not asked in the latest round.</span>'}</div></div>`; }).join("")}` : ""}</section>`);
  }
  if (b.gbp && n.gbp) {
    const dr = b.gbp.reviews != null && n.gbp.reviews != null ? n.gbp.reviews - b.gbp.reviews : null;
    add("gbp", `<section><h2>Your Google Business Profile</h2><p class="src">Source: ${esc(P(b.gbp.source))}. At the start: ${esc(longDay(b.gbp.day))}. Now: ${esc(longDay(n.gbp.day))}.</p><div class="cmp">${kpiThen("Google reviews", n.gbp.reviews == null ? TO_CONFIRM : fmt(n.gbp.reviews), b.gbp.reviews == null ? "" : `was ${fmt(b.gbp.reviews)}`, dr == null ? "" : `${dr > 0 ? "+" : ""}${dr} since the start`, tone(dr))}${kpiThen("Rating", n.gbp.rating == null ? TO_CONFIRM : String(n.gbp.rating), b.gbp.rating == null ? "" : `was ${b.gbp.rating}`)}</div></section>`);
  }

  // --- the short version ---
  const stat = (label: string, p: Pair | undefined, f: (v: number) => string = fmt) => (p && p.now != null ? [{ value: f(p.now), label }] : []);
  const stats = [...stat("clicks from Google in the latest 28 days", r.figures.clicks), ...(r.figures.googlePage1.now != null && r.figures.rankCompared ? [{ value: `${r.figures.googlePage1.now} of ${r.figures.rankCompared}`, label: "tracked searches on page 1 of Google" }] : []), ...stat("leads from Google in the latest 28 days", r.figures.ga4Leads), ...stat("Google reviews", r.figures.reviews), ...stat("pieces of work finished since the start", r.figures.workDone)];
  const heads = r.headline;
  const subBits = [`${esc(longDay(r.startedOn))} to ${esc(longDay(r.asOf))}`, r.client.domain ? esc(r.client.domain) : "", r.preparedBy ? `prepared by ${esc(r.preparedBy)}` : ""].filter(Boolean);
  void total;
  return renderBrandDoc({
    title: `${r.client.name}, since ${longDay(r.startedOn)}`,
    year: Number(r.asOf.slice(0, 4)),
    cover: { eyebrow: COVER_EYEBROW, lines: [r.client.name, "Since we started"], red: "SEO Report", sub: subBits.join(" &nbsp;&middot;&nbsp; ") },
    short: { title: "Where you started and where you are now", bullets: heads.map(bullet), empty: "There is not yet enough stored on both sides to compare.", stats: statRow(stats.slice(0, 4)) },
    sections: sec,
    closing: { eyebrow: `{brand} &nbsp;&middot;&nbsp; ${esc(r.client.name)}`, line1: "Where you started.", line2: "Where you are now." },
  }, brand);
}
