// FIX 17, stage 1: the build-time "do the numbers agree?" gate for a monthly client report.
//
// Kalraj, 2026-11-13: "throughout the report the story must be the same; we can't say X in one section and Y in another, it makes us look bad."
// Every draft is checked when it is built (and again whenever it is drawn again or approved) by comparing what the finished page PRINTS with what the report DATA
// says. The result is a plain list of findings, { where, what }, stored with the draft. The Reports screen shows it as "Numbers disagree: <where>", and Approve
// (the app, Slack's button, anything that calls approveMonthly) is refused while the list is not empty.
//
// The checks are a port of the two reference checkers Kalraj uses outside the app, so the gate finds at least what they find:
//   consistency_check.py  (printed text): impossible points change on a card, map top 3 counts, core services against results by service, AI headline against
//                         the AI card, clicks across sections, wins against the tables, "most of the drop" on a tiny drop.
//   report_check.py       (printed text): wording that must never reach a client (old press wording, internal notes, the old services table, raw AI lists,
//                         "Page on your site", a drop with no cause, an exact day, an em dash).
// and the ones FIX 17 section D adds: leads, visibility, page 1 share, map grid %, AI count and %, listing "X of Y", each service's rank in the core services
// table / results by service / wins, and any AI line in a report whose package has no AI (the headline included, hand-written or not).
//
// It works on the finished page's printed text (printedLines: one line per block, so a table cell is a line, the shape consistency_check.py reads) and, where the
// report data holds the same fact, on the data too. Pure: no reads, no clock. A check that cannot run is itself a finding (fail closed), never a crash.
import { sameShop, notACompetitor } from "./rivalNames.ts";
import { aiInReportOf } from "../packages/model.ts";
import { hasAiTrace } from "./aiOff.ts";
import type { ClientReport } from "./monthly.ts";
import { presentedReport } from "./layoutV2.ts";
import { WORK, promiseCovered, PROMISE, promiseNamed, positionText } from "./numericResults.ts";
import { aiTotalOf } from "./aiSearch.ts";
import { heldSteady } from "./cards.ts";
import { AFTER_SERVICES_ADDED, internalWording, isFinishedWork, NEXT_STEP_AFTER, SERVICES_ADDED, STILL_MISSING_SERVICES, plainStep, repeatsFinishedWork, sameTask, taskOf, thirdPerson } from "./clientCopy.ts";

/** Bumped when the checks change: a stored result of an older version is worked out again (the build keeps no stale "no findings"). */
export const CONSISTENCY_VERSION = 7;

export interface ConsistencyFinding {
  /** The section(s) that disagree, in the words the page uses ("Your core services and Results by service and city"). */
  where: string;
  /** What disagrees, as a plain sentence ("Your core services says Window Tinting map #1; Results by service and city says #6"). */
  what: string;
  /** Set by a check for something the owner should SEE but that must not stop Approve (a line the owner wrote, a title that is already published). Kept out of `findings`; see `Consistency.notes`. */
  note?: true;
}
/** What is stored with a draft: deterministic (no clock), so an unchanged draft is never written again. */
export interface Consistency {
  version: number;
  /** What disagrees. Approve stays off while there is any. */
  findings: ConsistencyFinding[];
  /** Things worth a look that do NOT block Approve (the release calls the shop something else; an owner's priority repeats this month's work). Absent when there are none. */
  notes?: ConsistencyFinding[];
}

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e as "amp"]);

/** The block tags that end a line: a table cell, a list item, a tile's label and number are each their own line (the shape consistency_check.py reads). */
const BLOCK = /<\/?(?:address|article|aside|blockquote|body|br|caption|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;

/**
 * The page as plain text, one line per block. The title is the first line; scripts, styles, comments and icons are dropped; entities are decoded (the platform
 * card names are written with numeric entities on purpose). A win card ("#1", its title and its sentence) is ONE line, so "Top shop on the Google map Window
 * Tinting: #1 on the Google map." can be read as one claim.
 */
export function printedLines(html: string): string[] {
  let t = String(html ?? "");
  const title = /<title>([\s\S]*?)<\/title>/i.exec(t)?.[1];
  t = t
    .replace(/<head\b[\s\S]*?<\/head>/i, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, "")
    // a map grid is a picture: its label is the line, its squares are not text (a reader of the text saw "3 3 3 2 4 5 11" as stray numbers)
    .replace(/<div class="g" role="img" aria-label="([^"]*)"[^>]*>(?:<div class="r\d">[^<]*<\/div>)*<\/div>/g, "\n$1\n")
    .replace(/<div class="win"[^>]*>[\s\S]*?<\/p><\/div>/g, (m) => `\n${m.replace(/<[^>]+>/g, " ")}\n`)
    // an EMPTY table cell is a line of its own ("–"): otherwise the cells after it slide one place left and a reader of the text takes a rating for a count (FIX 18 R12)
    .replace(/<td\b[^>]*>(?:\s|&nbsp;)*<\/td>/gi, "<td>–</td>")
    .replace(BLOCK, "\n")
    .replace(/<[^>]+>/g, " ");
  const lines = `${title ? `${title}\n` : ""}${t}`.split("\n").map((l) => decode(l).replace(/[\s ]+/g, " ").trim());
  return lines.filter(Boolean);
}

/** The plain text a person would print: the lines joined. */
export const printedText = (html: string): string => printedLines(html).join("\n");

const MONTH_LIST = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const NOTE_START = "A Note Before You Read This Report";
const CARD_NAMES = ["Google search", "SERP top 3 map", "Map grids", "AI answers"];
const SEC = {
  core: "Your core services",
  results: "Results by service and city",
  rankings: "Where you show up on Google",
  cards: "Where you show up",
  glance: "This month at a glance",
  search: "What Google sent you",
  analytics: "Visits and leads",
  honest: "The honest part",
  wins: "Wins",
  map: "The map",
  listing: "Your Google listing",
  ai: "AI search",
  headline: "The headline",
} as const;

const sectionRange = (L: string[], start: RegExp, stops: RegExp[]): string[] => {
  const i = L.findIndex((l) => start.test(l));
  if (i < 0) return [];
  let j = L.length;
  for (let k = i + 1; k < L.length; k++) if (stops.some((s) => s.test(L[k]))) { j = k; break; }
  return L.slice(i, j);
};
/** The name of the numbered section a line sits in ("9 · Google results" gives "Google results"). */
const sectionOf = (L: string[], index: number): string => {
  for (let k = index; k >= 0; k--) {
    const m = /^\d+ · (.+)$/.exec(L[k]);
    if (m) return m[1];
    if (/^Part \d ·/.test(L[k])) break;
  }
  return "The top of the report";
};
const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const toNum = (s: string) => Number(String(s).replace(/,/g, ""));
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const pct = (n: number, of: number) => Math.round((n / of) * 100);

/** A number that should be the same wherever the report says it. */
interface Reading { at: string; value: number; shown?: string }
const readingsDiffer = (rs: Reading[], tolerance = 0) => {
  if (rs.length < 2) return false;
  const v = rs.map((r) => r.value);
  return Math.max(...v) - Math.min(...v) > tolerance;
};
const disagree = (label: string, rs: Reading[], tolerance = 0): ConsistencyFinding | null => {
  if (!readingsDiffer(rs, tolerance)) return null;
  const at = [...new Set(rs.map((r) => r.at))];
  // places that agree are said together: "A, B and C say 31; D says 99"
  const groups = new Map<string, string[]>();
  for (const r of rs) groups.set(r.shown ?? fmt(r.value), [...(groups.get(r.shown ?? fmt(r.value)) ?? []), r.at]);
  return { where: at.join(" and "), what: `${label}: ${[...groups].map(([v, places]) => `${listed(places)} ${places.length > 1 ? "say" : "says"} ${v}`).join("; ")}.` };
};
const listed = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The value on the line after each of these labels, when it is a plain number (a tile: label, then its number). */
const tileNumbers = (L: string[], labels: string[], at: string): Reading[] => {
  const out: Reading[] = [];
  L.forEach((l, k) => {
    if (labels.includes(l) && k + 1 < L.length && /^[\d,]+$/.test(L[k + 1])) out.push({ at, value: toNum(L[k + 1]) });
  });
  return out;
};
/** The first line after a label, as a number with a unit stripped ("47 /100" gives 47). */
const tileLead = (L: string[], label: string, re: RegExp): RegExpExecArray | null => {
  const k = L.indexOf(label);
  return k >= 0 && k + 1 < L.length ? re.exec(L[k + 1]) : null;
};

type Ctx = { L: string[]; T: string; head: string[]; /** the headline as stored (an AI sentence the page takes out is still a finding) */ rawHead: string[]; r?: ClientReport; /** the report as the page presents it (package, selection, phone view, card-based score) */ pres?: ClientReport; aiOn: boolean };

/** Rows of a table section as service → [Google cell, map cell] (the line after the name is Google, the one after that the map; the reference checker's rule). */
function serviceRows(S: string[]): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  // The table's columns are read from its header: a column with nothing to show is left out of the page (a service with no map reading has no "Google map"), and the
  // cell after the Google rank is then NOT a map rank ("22 of 57 answers" is the AI column). "" means the table has no such column.
  const KNOWN = new Set(["Service", "Google", "Google map", "AI answers", "Who leads on Google", "Based on"]);
  const h = S.indexOf("Service");
  const hdr: string[] = [];
  for (let i = h; h >= 0 && i < S.length && KNOWN.has(S[i]); i++) hdr.push(S[i]);
  const hasGoogle = h < 0 || hdr.includes("Google"), hasMap = h < 0 || hdr.includes("Google map");
  S.forEach((l, k) => {
    if (k + 1 >= S.length || !/^(#\d+|Not)/.test(S[k + 1]) || /^(#|Not|Service|Google|AI)/.test(l)) return;
    const a = S[k + 1], b = S[k + 2] ?? "";
    out.set(l, [hasGoogle ? a : "", hasMap ? (hasGoogle ? (/^(#\d+|Not)/.test(b) ? b : "") : a) : ""]);
  });
  return out;
}
const cleanCell = (s: string) => s.replace(/^Not in the top/, "Not in top");

// ----------------------------------------------------------------------------------------------------------------------------------------------------
// The checks. Each returns findings; none reads anything but the context.
// ----------------------------------------------------------------------------------------------------------------------------------------------------

/** A card's points change that cannot be: last month's value would be below 0 or above 100 (Precision: "24% ... up 50 points"). */
function impossibleChange({ L }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  L.forEach((l, k) => {
    const m = /^(up|down) ([\d.]+) points?$/.exec(l);
    if (!m) return;
    let now: number | null = null;
    for (let j = k - 1; j > Math.max(k - 5, 0); j--) if (/^[\d.]+%$/.test(L[j])) { now = parseFloat(L[j]); break; }
    if (now == null) return;
    const prev = m[1] === "up" ? now - parseFloat(m[2]) : now + parseFloat(m[2]);
    if (prev >= 0 && prev <= 100) return;
    let card = "A card";
    for (let j = k - 1; j >= Math.max(k - 8, 0); j--) if (CARD_NAMES.includes(L[j])) { card = `The ${L[j]} card`; break; }
    out.push({ where: SEC.cards, what: `${card} shows ${fmt(now)}% and "${l}", so last month would have been ${fmt(prev)}%, which is not possible. The change is measured on different searches than the number beside it.` });
  });
  return out;
}

/**
 * ONE definition of "top 3 on the Google map" (mapDefinition.ts): N of M searches with a map reading. The headline, the line under the Google results table and the honest
 * part's "Top 3 on the Google map: N, from S" say the same N, and the Where you show up card is N/M. (A headline in the old wording, "N searches reached the top 3 on the
 * Google map", counts something else and is read against the honest part as before.)
 */
function mapTop3({ L, T, head }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const stand = /(\d+) of (?:your|the) (\d+) searches(?: with a Google map reading)? (?:is|are) in the top 3 on the Google map/;
  const hs = head.map((l) => stand.exec(l)).find(Boolean), cap = L.map((l) => stand.exec(l)).find(Boolean);
  const hl = /(\d+) search(?:es)? reached the top 3 on the Google map/.exec(T); // (the reference checker's "searches?" misses the singular "1 search reached"; this reads both)
  const ho = /Top 3 on the Google map: (\d+), from (\d+)/.exec(T);
  const rs: Reading[] = [];
  if (hs) rs.push({ at: SEC.headline, value: Number(hs[1]) });
  if (cap) rs.push({ at: "The line under the Google results table", value: Number(cap[1]) });
  if (hl) rs.push({ at: SEC.headline, value: Number(hl[1]) });
  if (ho) rs.push({ at: SEC.honest, value: Number(ho[1]) });
  const f = disagree("Searches in the top 3 on the Google map", rs);
  if (f) {
    const table = sectionRange(L, /^\d+ · Google results/, [/^\d+ · /]).filter((l) => /^(Top 3 on the map|Top shop on the map)/.test(l)).length;
    out.push({ ...f, what: `${f.what} The Google results table shows ${table} search${table === 1 ? "" : "es"} in the top 3.` });
  }
  const card = cardPercent(L, "SERP top 3 map"), pair = hs ?? cap;
  if (card != null && pair && Number(pair[2]) > 0 && Math.abs(pct(Number(pair[1]), Number(pair[2])) - card) > 1) {
    out.push({ where: `${SEC.cards} and ${hs ? SEC.headline : "The line under the Google results table"}`, what: `Searches in the top 3 on the Google map: the Google map box card says ${card}%; ${pair[1]} of ${pair[2]} is ${pct(Number(pair[1]), Number(pair[2]))}%.` });
  }
  return out;
}

/**
 * The map section: strongest and weakest are the highest and lowest grid (a 0% grid counts; all equal: neither), "Before and after use matching grids" is printed only when an
 * "After" grid is, and a search that is the top shop in the Google results table but the weakest grid says why (one spot against the whole area).
 */
function mapSection({ L }: Ctx): ConsistencyFinding[] {
  const S = sectionRange(L, /^\d+ · The map/, [/^\d+ · /, /^Part 2/]);
  if (!S.length) return [];
  const out: ConsistencyFinding[] = [];
  const TAG = /^(?:Main search|Strongest|Weakest)(?: (?:Main search|Strongest|Weakest))*$/, SCAN = /^(?:Before|Starting point|First scan|After|Later preview[^·]*) · /;
  const cards: { share: number; tags: string; keyword: string; at: number }[] = [];
  S.forEach((l, i) => {
    // a card: [tags] keyword, then its scan lines ("Starting point · 28 Oct", "Top 3: 55% …"); the CURRENT scan's percent is the card's
    // (the alt line of a grid picture, "Map grid for X on September 2026", is not a card title: a Before + After card prints one before its After line)
    if (SCAN.test(l) || /^Top 3:/.test(l) || TAG.test(l) || /^Map grid for /.test(l) || !SCAN.test(S[i + 1] ?? "")) return;
    const tags = TAG.test(S[i - 1] ?? "") ? S[i - 1] : "";
    let share: number | null = null;
    for (let k = i + 1; k < Math.min(S.length, i + 10) && share == null; k++) {
      // (the share is on the scan line itself when the scan has no spot count: "Starting point · October 2026 · Top 3: 27%")
      if (/^(?:Starting point|First scan|After) · /.test(S[k])) { const m = /^Top 3: (\d+)%/.exec(S[k + 1] ?? "") ?? /· Top 3: (\d+)%/.exec(S[k]); if (m) share = Number(m[1]); }
    }
    if (share != null) cards.push({ share, tags, keyword: l, at: i });
  });
  if (cards.length > 1) {
    const hi = Math.max(...cards.map((c) => c.share)), lo = Math.min(...cards.map((c) => c.share));
    for (const c of cards) {
      const strong = /Strongest/.test(c.tags), weak = /Weakest/.test(c.tags);
      const sameShare = cards.filter((x) => x.share === c.share).length;
      if (strong && (hi === lo || c.share !== hi)) out.push({ where: SEC.map, what: `"Strongest" is on a grid at ${c.share}%, and the highest grid is ${hi}%.` });
      if (strong && c.share < 25) out.push({ where: SEC.map, what: `"Strongest" is on a grid at ${c.share}%. A grid under 25% is not strong.` });
      if (weak && (hi === lo || c.share !== lo)) out.push({ where: SEC.map, what: `"Weakest" is on a grid at ${c.share}%, and the lowest grid is ${lo}%.` });
      // FIX 19 item 1: a tie at the top or the bottom is labelled on no grid
      if (strong && sameShare > 1) out.push({ where: SEC.map, what: `"Strongest" is on a grid at ${c.share}%, but ${sameShare} grids are at ${c.share}%. A tie has no Strongest: take the label off.` });
      if (weak && sameShare > 1) out.push({ where: SEC.map, what: `"Weakest" is on a grid at ${c.share}%, but ${sameShare} grids are at ${c.share}%. A tie has no Weakest: take the label off.` });
    }
    // one of each, only when ALONE at that share: the lowest grid is marked Weakest, the highest Strongest when it is a real level
    const nHi = cards.filter((c) => c.share === hi).length, nLo = cards.filter((c) => c.share === lo).length;
    if (hi > lo && nLo === 1 && !cards.some((c) => /Weakest/.test(c.tags))) out.push({ where: SEC.map, what: `The weakest grid (${lo}%) is not marked "Weakest".` });
    if (hi > lo && hi >= 25 && nHi === 1 && !cards.some((c) => /Strongest/.test(c.tags))) out.push({ where: SEC.map, what: `The strongest grid (${hi}%) is not marked "Strongest".` });
  }
  if (S.some((l) => /Before and after use matching grids/.test(l)) && !S.some((l) => /^After · /.test(l))) out.push({ where: SEC.map, what: `The map says "Before and after use matching grids" but no grid is an "After": there is only a starting point.` });
  // a search that is top 3 on the map in the Google results table (the shop's own spot) beside a grid under 70% says why (one spot against the whole area)
  const table = sectionRange(L, /^\d+ · Google results/, [/^\d+ · /]);
  // a map note may only cite a reading the page shows: the search it names is a row of the Google results table (FIX 18 R2, batch 7)
  const inGoogleTable = (kw: string) => table.some((l) => l.toLowerCase() === kw.toLowerCase() || l.toLowerCase().startsWith(`${kw.toLowerCase()} (`));
  cards.forEach((c, n) => {
    const end = Math.min(S.length, n + 1 < cards.length ? cards[n + 1].at : c.at + 16);
    const note = S.slice(c.at, end).find((l) => /this search is (?:the top shop on the map|#\d on the map)/.test(l));
    if (note && c.keyword && !inGoogleTable(c.keyword)) {
      out.push({ where: `${SEC.map} and ${SEC.rankings}`, what: `The map note for "${c.keyword}" says "${note.replace(/ That is the map.*$/, "")}" but this search is not a row of the Google results table: add the search to that table or remove the note.` });
    }
  });
  for (const c of cards) {
    if (!c.keyword || c.share >= 70) continue;
    const at = table.findIndex((l) => l.toLowerCase() === c.keyword.toLowerCase() || l.toLowerCase().startsWith(`${c.keyword.toLowerCase()} (`));
    const note = at >= 0 ? table[at + 3] : "";
    if ((note === "Top shop on the map" || note === "Top 3 on the map") && !S.slice(c.at, c.at + 14).some((l) => /the map as seen from your shop's own spot/.test(l))) {
      out.push({ where: `${SEC.map} and ${SEC.rankings}`, what: `"${c.keyword}" is ${note === "Top shop on the map" ? "the top shop" : "in the top 3"} on the map in the Google results table and its grid is ${c.share}%, and the page does not say why: one spot against the whole area.` });
    }
  }
  return out;
}

/** Each grid's own percent is the count of its drawn spots: "Top 3: 55% (22 of 40 spots)" is K of N, and K of N is the percent. */
function gridCounts({ r }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  for (const p of r?.local?.grid?.pictures ?? []) {
    for (const [label, s] of [["now", p.now], ["before", p.before]] as const) {
      if (!s || s.shareTop3 == null || !s.spots) continue;
      const k = s.cells.flat().filter((n) => n != null && n <= 3).length;
      if (Math.abs(pct(k, s.spots) - s.shareTop3) > 1) out.push({ where: SEC.map, what: `The ${label === "now" ? "" : "earlier "}grid for "${p.keyword}" says ${s.shareTop3}% in the top 3, but its squares show ${k} of ${s.spots} spots (${pct(k, s.spots)}%).` });
    }
  }
  return out;
}

/** The rows of results by service that are this service ("Window Tinting" matches "Window tinting in Alpharetta"). */
const homeRows = (rows: Map<string, [string, string]>, service: string): string[] => {
  const s = service.toLowerCase();
  return [...rows.keys()].filter((k) => k.toLowerCase().startsWith(s.replace(/s$/, "") + " in ") || k.toLowerCase().startsWith(s + " in "));
};

/**
 * Core services against results by service, for the same service (Google and map each). One rank per service per city: the core row is the home city's, so it must be
 * the number one of that service's city rows shows. Told from the first row when none matches.
 */
function serviceRanks({ L }: Ctx): ConsistencyFinding[] {
  const core = serviceRows(sectionRange(L, /^\d+ · Your services/, [/^Part 2/, /^\d+ · /]).map(cleanCell));
  const res = serviceRows(sectionRange(L, /^\d+ · Search results/, [/^\d+ · /]).map(cleanCell));
  const out: ConsistencyFinding[] = [];
  for (const [svc, [g, m]] of core) {
    const keys = homeRows(res, svc);
    if (!keys.length) continue;
    if (g && keys.every((k) => res.get(k)![0]) && !keys.some((k) => res.get(k)![0] === g)) out.push({ where: `${SEC.core} and ${SEC.results}`, what: `${SEC.core} says ${svc} on Google ${g}; ${SEC.results} says "${keys[0]}" ${res.get(keys[0])![0]}.` });
    if (m && keys.every((k) => res.get(k)![1]) && !keys.some((k) => res.get(k)![1] === m)) out.push({ where: `${SEC.core} and ${SEC.results}`, what: `${SEC.core} says ${svc} map ${m}; ${SEC.results} says "${keys[0]}" map ${res.get(keys[0])![1]}.` });
  }
  return out;
}

/**
 * A win must say what the tables say: "#N on the Google map" or "#N on Google" for a service in a city is the number both tables show for it. A win names its city
 * ("Window tinting in Alpharetta (search “…”, checked 28 Oct): #1 on the Google map."): then it is read against that city's row.
 */
function winsVsTables({ L }: Ctx): ConsistencyFinding[] {
  const core = serviceRows(sectionRange(L, /^\d+ · Your services/, [/^Part 2/, /^\d+ · /]).map(cleanCell));
  const res = serviceRows(sectionRange(L, /^\d+ · Search results/, [/^\d+ · /]).map(cleanCell));
  const out: ConsistencyFinding[] = [];
  const wins = sectionRange(L, /^\d+ · Wins/, [/^\d+ · /, /^Part 2/]);
  // a win in the owner's own words ("Search Eclipse Auto Spa in Waco, and your website is #1 on Google.") is read against the Google results table's row for that search
  const tableAt = sectionRange(L, /^\d+ · Google results/, [/^\d+ · /, /^Part 2/]);
  const hdrAt = tableAt.indexOf("Note");
  const searchRows: { q: string; google: string; map: string }[] = [];
  for (let i = hdrAt + 1; hdrAt >= 0 && i + 3 < tableAt.length; i += 4) searchRows.push({ q: tableAt[i].toLowerCase().replace(/\s*\(.*\)$/, ""), google: tableAt[i + 1], map: tableAt[i + 2] });
  for (const l of wins) {
    const own = /#(\d+) on (the Google map|Google)\b/.exec(l);
    if (own && !/^\S+ (?:Top shop on the Google map|Top 3 on the Google map|First page of Google) /.test(l)) {
      // A win that quotes its search (“mobile ppf near me”) is read against that row only; otherwise the longest search named, as whole words: "ppf near me" inside
      // "mobile ppf near me" and "window tint" inside "central valley window tinting" are other searches (SoFlo, Tint Pros Fresno, Nov 2026 false findings).
      const low = l.toLowerCase();
      const quoted = /[“"]([^”"]+)[”"]/.exec(low)?.[1]?.trim();
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const named = searchRows.filter((x) => x.q.length >= 6 && (quoted ? x.q === quoted : new RegExp(`(^|[^a-z0-9])${esc(x.q)}([^a-z0-9]|$)`).test(low)));
      const hit = named.filter((x) => !named.some((y) => y !== x && y.q.length > x.q.length && y.q.includes(x.q)));
      const onMap = own[2] === "the Google map";
      for (const x of hit) {
        const shown = onMap ? x.map : x.google;
        if (/^#\d+/.test(shown) && shown !== `#${own[1]}`) out.push({ where: `${SEC.wins} and ${SEC.rankings}`, what: `A win says "#${own[1]} ${onMap ? "on the Google map" : "on Google"}" for "${x.q}"; the Google results table says ${shown}. Change the win to ${shown}, or take it out.` });
      }
    }
    const m = /^\S+ (?:Top shop on the Google map|Top 3 on the Google map|First page of Google) (.+?): #(\d+) on (the Google map|Google)\.?$/.exec(l);
    if (!m) continue;
    const shown = m[1].trim(), name = shown.replace(/ \(search .*\)$/, "").toLowerCase(), want = `#${m[2]}`, onMap = m[3] === "the Google map";
    const col = onMap ? 1 : 0, place = onMap ? "on the Google map" : "on Google";
    for (const [src, D] of [[SEC.core, core], [SEC.results, res]] as const) {
      const service = name.split(" in ")[0];
      // a win that names its city is read against that city's row; a win with no city against any city row of the service
      const keys = [...D.keys()].filter((k) => (src === SEC.results && / in /.test(name) ? k.toLowerCase() === name : k.toLowerCase().startsWith(service) || service.startsWith(k.toLowerCase().split(" in ")[0])));
      if (!keys.length || keys.some((k) => D.get(k)![col] === want) || keys.every((k) => !D.get(k)![col])) continue;
      out.push({ where: `${SEC.wins} and ${src}`, what: `${SEC.wins} says ${shown.replace(/ \(search .*\)$/, "")} is ${want} ${place}; ${src} says "${keys[0]}" ${onMap ? "map " : ""}${D.get(keys[0])![col]}.` });
    }
  }
  return out;
}

/** The page rows of "Pages that brought the leads" never add up to more than the total they are part of (Next Level: 21 leads on pages, 20 in total). */
function leadPages({ L }: Ctx): ConsistencyFinding[] {
  const S = sectionRange(L, /^\d+ · Visits and leads/, [/^\d+ · /, /^Part 2/]);
  const at = S.indexOf("Pages that brought the leads");
  if (at < 0) return [];
  const leadsTotal = tileNumbers(S, ["Leads"], SEC.analytics)[0]?.value, visitsTotal = tileNumbers(S, ["Visits from Google"], SEC.analytics)[0]?.value;
  let i = at + 1;
  if (S[i] === "Page" && S[i + 1] === "Visits" && S[i + 2] === "Leads") i += 3;
  let leads = 0, visits = 0, anyVisits = false;
  for (; i + 2 < S.length && /^[\d,]+$|^–$/.test(S[i + 1]) && /^[\d,]+$/.test(S[i + 2]); i += 3) {
    leads += toNum(S[i + 2]);
    if (S[i + 1] !== "–") { visits += toNum(S[i + 1]); anyVisits = true; }
  }
  const out: ConsistencyFinding[] = [];
  if (leadsTotal != null && leads > leadsTotal) out.push({ where: SEC.analytics, what: `Pages that brought the leads add up to ${leads}; the total is ${leadsTotal}.` });
  if (visitsTotal != null && anyVisits && visits > visitsTotal) out.push({ where: SEC.analytics, what: `The visits listed by page add up to ${fmt(visits)}; the visits from Google total is ${fmt(visitsTotal)}.` });
  return out;
}

/** Clicks: the At a glance tile, the Google search section's tile, the headline, the honest part and the saved Search Console total are one number. */
function clicks({ L, head, T, r }: Ctx): ConsistencyFinding[] {
  const rs: Reading[] = [
    ...tileNumbers(L, ["People who clicked from Google"], SEC.glance),
    ...tileNumbers(L, ["Clicks from Google", "Clicks"], SEC.search),
  ];
  const hc = head.map((l) => /([\d,]+) people clicked through/.exec(l)).find(Boolean);
  if (hc) rs.push({ at: SEC.headline, value: toNum(hc[1]) });
  const drop = /Clicks from Google fell from (\d+) to (\d+)/.exec(T) ?? /Clicks (?:themselves )?went from (\d+) to (\d+)/.exec(T);
  if (drop) rs.push({ at: SEC.honest, value: Number(drop[2]) });
  const total = r?.search?.totals?.clicks;
  if (typeof total === "number" && rs.length) rs.push({ at: "The saved Search Console total", value: total });
  const f = disagree("Clicks from Google", rs);
  return f ? [f] : [];
}

/** Leads: the At a glance tile, the Visits and leads tile, the headline and the saved Analytics total. */
function leads({ L, head, r }: Ctx): ConsistencyFinding[] {
  const rs: Reading[] = [
    ...tileNumbers(L, ["Leads from Google visits"], SEC.glance),
    ...tileNumbers(L, ["Leads"], SEC.analytics),
  ];
  const hl = head.map((l) => /([\d,]+) leads? from Google in /.exec(l)).find(Boolean);
  if (hl) rs.push({ at: SEC.headline, value: toNum(hl[1]) });
  const total = r?.analytics?.leads?.now;
  if (typeof total === "number" && rs.length) rs.push({ at: "The saved Analytics total", value: total });
  const f = disagree("Leads from Google", rs);
  return f ? [f] : [];
}

/** Search visibility (out of 100): the tile, the headline line and the saved score. A score or last month's score outside 0 to 100 cannot be. */
function visibility({ L, head, r, pres }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const rs: Reading[] = [];
  const tile = tileLead(L, "Search visibility", /^(\d+(?:\.\d+)?) ?\/ ?100$/);
  if (tile) rs.push({ at: SEC.glance, value: Number(tile[1]) });
  for (const l of head) {
    const m = /^(?:Across your \d+ markets your search visibility|Your search visibility(?: for .+?)?) is about (\d+(?:\.\d+)?) out of 100/.exec(l);
    if (m) rs.push({ at: SEC.headline, value: Number(m[1]) });
  }
  const o = (pres ?? r)?.marketShare?.overall;
  if (o && typeof o.share === "number" && !(pres ?? r)?.marketShare?.scorePending && rs.length) rs.push({ at: "The saved visibility score", value: o.share });
  const f = disagree("Search visibility", rs);
  if (f) out.push(f);
  if (o && ((typeof o.share === "number" && (o.share < 0 || o.share > 100)) || (typeof o.was === "number" && (o.was < 0 || o.was > 100)))) {
    out.push({ where: SEC.glance, what: `Search visibility is ${o.share} now and ${o.was} before, and a score is always between 0 and 100.` });
  }
  return out;
}

/**
 * The search visibility score fits the cards it sits beside (FIX 17 stage 7: Alta Mere, DecoTinting and Orlando read 1/100 beside 40% to 80% cards). It is the average of the cards
 * that have a number, so it cannot be near 0 while the page 1, map or grid cards are high, and it cannot be far from their average.
 */
function scoreFitsCards({ L }: Ctx): ConsistencyFinding[] {
  const tile = tileLead(L, "Search visibility", /^(\d+(?:\.\d+)?) ?\/ ?100$/);
  if (!tile) return [];
  const score = Number(tile[1]);
  const cards = ["Google search", "SERP top 3 map", "Map grids", "AI answers"].map((n) => cardPercent(L, n)).filter((x): x is number => x != null);
  if (!cards.length) return [];
  const avg = Math.round(cards.reduce((a, b) => a + b, 0) / cards.length), hi = Math.max(...cards);
  if (score <= 10 && hi >= 40) return [{ where: `${SEC.glance} and ${SEC.cards}`, what: `Search visibility reads ${score} out of 100 while a card beside it reads ${hi}%. The score is the average of those cards (${avg}).` }];
  if (Math.abs(score - avg) > 15) return [{ where: `${SEC.glance} and ${SEC.cards}`, what: `Search visibility reads ${score} out of 100, but the average of the cards it sums up is ${avg} (${cards.map((c) => `${c}%`).join(", ")}).` }];
  return [];
}

/** Page 1 share: the tile and the headline say one count (the card's % is printed from the phone view's own readings, so it is not recomputed here). */
function page1({ L, head, r, pres }: Ctx): ConsistencyFinding[] {
  const rs: Reading[] = [...tileNumbers(L, ["Searches on page 1"], SEC.glance)];
  const hp = head.map((l) => /(\d+) of (?:the |your )?(\d+) searches (?:we track )?are (?:now )?on page 1/.exec(l)).find(Boolean);
  if (hp) rs.push({ at: SEC.headline, value: Number(hp[1]) });
  const f = disagree("Searches on page 1 of Google", rs);
  const out: ConsistencyFinding[] = f ? [f] : [];
  // FIX 19 item 4: the Google search card names its base ("of your 69 tracked searches on page 1" / "of the 39 searches with a Google reading, on page 1"), and a "tracked" base is the tracked total the Google results table gives
  const bare = L.findIndex((l) => l === "of your searches on page 1");
  if (bare >= 0) out.push({ where: SEC.cards, what: `The Google search card says "of your searches on page 1" without saying how many searches. Say "of your N tracked searches on page 1" (N is the tracked total) or "of the N searches with a Google reading, on page 1".` });
  // FIX 19b: a "Page 1 on Google: N, from M" count that is not the card's count (searches page 1 now, over every search with a Google reading) says which searches it counts
  const p1 = (pres ?? r)?.rankings?.summary?.googlePage1Now;
  if (typeof p1 === "number") for (const l of L) { const m = /^Page 1 on Google: ([\d,]+), from/.exec(l); if (m && toNum(m[1]) !== p1) out.push({ where: SEC.honest, what: `"${l.slice(0, 60)}" counts page 1 as ${m[1]}, and the Google search card counts ${p1}. Say which searches ${m[1]} is over (for example "Page 1 on Google (of the N searches checked both months): ${m[1]}, from …") or use ${p1}.` }); }
  const cardBase = /^of your (\d+) tracked searches on page 1$/.exec(L.find((l) => /^of your \d+ tracked searches on page 1$/.test(l)) ?? "");
  const tableBase = /This table lists \d+ of the (\d+) searches we track/.exec(L.join("\n"));
  if (cardBase && tableBase && cardBase[1] !== tableBase[1]) out.push({ where: SEC.cards, what: `The Google search card says "of your ${cardBase[1]} tracked searches on page 1", and the Google results table says ${tableBase[1]} searches are tracked. One base, one number.` });
  return out;
}

/** The big percent on a platform card, by the card's name. */
function cardPercent(L: string[], name: string): number | null {
  const k = L.indexOf(name);
  if (k < 0) return null;
  for (let j = k + 1; j <= Math.min(k + 4, L.length - 1); j++) if (/^[\d.]+%$/.test(L[j])) return parseFloat(L[j]);
  return null;
}

/** Map grid %: the headline's percent and the Map grids card are one percent (same grids, same scans). */
function mapGrid({ L, head }: Ctx): ConsistencyFinding[] {
  const rs: Reading[] = [];
  const card = cardPercent(L, "Map grids");
  if (card != null) rs.push({ at: "The Map grids card", value: card, shown: `${card}%` });
  const hg = head.map((l) => /top 3 at (\d+)% of the spots scanned/.exec(l)).find(Boolean);
  if (hg) rs.push({ at: SEC.headline, value: Number(hg[1]), shown: `${hg[1]}%` });
  const f = disagree("Share of the map grid in the top 3", rs, 1);
  return f ? [f] : [];
}

/** AI: the headline, the AI tile, the saved answers and the card are one count and one percent. */
function ai({ L, head, r, aiOn }: Ctx): ConsistencyFinding[] {
  if (!aiOn) return [];
  const out: ConsistencyFinding[] = [];
  const pairs: { at: string; hits: number; of: number }[] = [];
  const ha = head.map((l) => /in (\d+) of (\d+) answers this month/.exec(l)).find(Boolean);
  if (ha) pairs.push({ at: SEC.headline, hits: Number(ha[1]), of: Number(ha[2]) });
  const tile = tileLead(L, "AI answers that named you", /^([\d,]+) of ([\d,]+)$/);
  if (tile) pairs.push({ at: SEC.glance, hits: toNum(tile[1]), of: toNum(tile[2]) });
  const total = aiTotalOf(r?.ai?.platforms);
  if (total && pairs.length) pairs.push({ at: "The saved AI answers", hits: total.hits, of: total.of });
  // the AI table's own rows add up to the same total
  const T0 = sectionRange(L, /^\d+ · AI search/, [/^\d+ · /, /^Part 2/]);
  const hdr = T0.indexOf("Cited your site");
  if (hdr >= 0) {
    let h = 0, o = 0, n = 0;
    for (let i = hdr + 1; i + 2 < T0.length; i += 3) {
      const m = /^([\d,]+) of ([\d,]+) answers$/.exec(T0[i + 1] ?? ""), c = /^([\d,]+) of ([\d,]+) answers$/.exec(T0[i + 2] ?? "");
      if (!m || !c) break;
      h += toNum(m[1]); o += toNum(m[2]); n++;
    }
    if (n) pairs.push({ at: SEC.ai, hits: h, of: o });
  }
  const differ = pairs.length > 1 && pairs.some((p) => p.hits !== pairs[0].hits || p.of !== pairs[0].of);
  if (differ) out.push({ where: [...new Set(pairs.map((p) => p.at))].join(" and "), what: `AI answers that named you: ${pairs.map((p) => `${p.at} says ${p.hits} of ${p.of}`).join("; ")}.` });
  const card = cardPercent(L, "AI answers");
  if (card != null) for (const p of pairs) if (p.of > 0 && Math.abs((100 * p.hits) / p.of - card) > 1.5) {
    out.push({ where: `${p.at} and ${SEC.cards}`, what: `AI answers: ${p.at} says ${p.hits} of ${p.of} (${pct(p.hits, p.of)}%); the AI card says ${card}%.` });
    break;
  }
  return out;
}

/** Google listing "X of Y": the headline, the listing table's score and the saved checklist. */
function listing({ L, head, r }: Ctx): ConsistencyFinding[] {
  const pairs: { at: string; x: number; y: number }[] = [];
  const hl = head.map((l) => /Business Profile has (\d+) of the (\d+) things/.exec(l)).find(Boolean);
  if (hl) pairs.push({ at: SEC.headline, x: Number(hl[1]), y: Number(hl[2]) });
  for (const l of sectionRange(L, /^\d+ · Google Business Profile/, [/^\d+ · /, /^Part 2/])) {
    const m = /^(\d+) ?\/ ?(\d+)$/.exec(l);
    if (m) pairs.push({ at: SEC.listing, x: Number(m[1]), y: Number(m[2]) });
    const sentence = /^You have (\d+) of the (\d+) things the top shops have/.exec(l);
    if (sentence) pairs.push({ at: SEC.listing, x: Number(sentence[1]), y: Number(sentence[2]) });
  }
  const c = r?.gbp?.checklist;
  if (c && pairs.length) pairs.push({ at: "The saved listing checklist", x: c.done, y: c.total });
  const uniq = pairs.filter((p, i) => pairs.findIndex((q) => q.at === p.at && q.x === p.x && q.y === p.y) === i);
  pairs.splice(0, pairs.length, ...uniq);
  if (pairs.length < 2 || pairs.every((p) => p.x === pairs[0].x && p.y === pairs[0].y)) return [];
  return [{ where: [...new Set(pairs.map((p) => p.at))].join(" and "), what: `Things the top shops have that you have too: ${pairs.map((p) => `${p.at} says ${p.x} of ${p.y}`).join("; ")}.` }];
}

/**
 * The Google listing section (FIX 17 stage 6): a rival is listed once, under a name with no stray number ("American Car Craft 3"), and is not a same-name business that is not the
 * shop; an idea is listed once; the "only add categories" caution is there only when an idea is a category; the checklist says what its score is (it is not left to read as
 * the last row's number).
 */
function listingSection({ L, r }: Ctx): ConsistencyFinding[] {
  const S = sectionRange(L, /^\d+ · Google Business Profile/, [/^\d+ · /, /^Part 2/]);
  if (!S.length) return [];
  const out: ConsistencyFinding[] = [];
  const key = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const clientKey = key(r?.client?.name ?? "");
  const names: string[] = [];
  S.forEach((l, i) => { if (/^\d(?:\.\d)?$/.test(S[i + 1] ?? "") && /^\d{1,3}(?:,\d{3})*$/.test(S[i + 2] ?? "") && !/^\d/.test(l) && !/^(?:Business|Rating|Reviews)/.test(l)) names.push(l); });
  names.forEach((n, i) => {
    if (/\s\d{1,2}$/.test(n)) out.push({ where: SEC.listing, what: `"${n}" has a stray number on its name.` });
    if (i > 0 && clientKey && key(n) === clientKey) out.push({ where: SEC.listing, what: `"${n}" is listed as a rival but has the shop's own name. It is a different business or the shop itself.` });
    else if (i > 0 && r?.client?.name && notACompetitor(n, r.client.name, (r.setup?.services ?? []).map((v) => v.name))) out.push({ where: SEC.listing, what: `"${n}" is listed as a competitor but it shares the shop's own name or is a different trade (a body shop, a tire or towing business). Leave it out of the competitor rows.` });
  });
  const seenName = new Set<string>();
  for (const n of names) { const k = key(n); if (seenName.has(k)) out.push({ where: SEC.listing, what: `"${n}" is listed twice.` }); seenName.add(k); }
  const at = S.indexOf("Ideas from the top shops");
  if (at >= 0) {
    const ideas: string[] = [];
    for (let i = at + 1; i < S.length && /: \d+ (?:of \d+ )?shops?\.$/.test(S[i]); i++) ideas.push(S[i]);
    if (!ideas.length) out.push({ where: SEC.listing, what: `"Ideas from the top shops" has no idea under it.` });
    const seen = new Set<string>();
    for (const x of ideas) { const k = key(x.replace(/: \d+ (?:of \d+ )?shops?\.$/, "")); if (seen.has(k)) out.push({ where: SEC.listing, what: `The idea "${x}" is listed twice.` }); seen.add(k); }
    const caution = S.some((l) => /^Only add categories that match work your shop does\.$/.test(l));
    if (caution && !ideas.some((x) => /categor/i.test(x))) out.push({ where: SEC.listing, what: `The page says "Only add categories that match work your shop does" but no idea is a category.` });
  }
  if (S.some((l) => /^Things the top shops have that you have too\.$/.test(l))) out.push({ where: SEC.listing, what: `"Things the top shops have that you have too." stands alone, with nothing to say what it counts.` });
  return out;
}

/** "Other shops AI tools mention": a shop is one row (Miracle's "Atomic Auto Spa" twice). */
function aiRivalRows({ L, aiOn }: Ctx): ConsistencyFinding[] {
  if (!aiOn) return [];
  const S = sectionRange(L, /^\d+ · AI search/, [/^\d+ · /, /^Part 2/]);
  const at = S.indexOf("Other shops AI tools mention");
  if (at < 0) return [];
  const out: ConsistencyFinding[] = [];
  const seen = new Set<string>();
  for (let i = at + 1; i < S.length; i++) {
    if (!/^[\d,]+ (?:of [\d,]+ )?answers$/.test(S[i + 1] ?? "") || /^(?:Shop|Named in)$/.test(S[i])) continue;
    const dup = [...seen].find((n) => sameShop(n, S[i]));
    if (dup) out.push({ where: SEC.ai, what: dup === S[i] ? `"${S[i]}" is listed twice in the AI table.` : `"${dup}" and "${S[i]}" are the same shop, listed twice in the AI table with their own counts.` });
    seen.add(S[i]);
  }
  return out;
}

/** "Most of the drop" for a drop of a click or two (Precision 137 to 136): below a real threshold the number held steady. */
function tinyDrop({ T }: Ctx): ConsistencyFinding[] {
  const m = /Clicks from Google fell from (\d+) to (\d+)\. Most of the drop/.exec(T);
  if (!m) return [];
  const a = Number(m[1]), b = Number(m[2]), lost = a - b;
  if (lost <= 3 || (lost < 10 && lost / a < 0.05)) return [{ where: SEC.honest, what: `The honest part says "Most of the drop" for a fall of ${lost} click${lost === 1 ? "" : "s"} (${a} to ${b}). Under 5% and under 10 clicks the number held steady.` }];
  return [];
}

/** A promise ("In November we are strengthening your home page.") as a priority line in the imperative ("Strengthen your home page."); for the finding's example only. */
const asPriority = (x: string): string => {
  const t = x.replace(/^(?:In [A-Z][a-z]+,? )?we (?:are |will |keep )?(?:also )?/i, "").replace(/ so (?:they|it|Google)\b.*$/i, ".");
  const m = /^(\w+?)(?:ing)\b(.*)$/.exec(t);
  const base = m ? ({ improv: "improve", strengthen: "strengthen", refresh: "refresh", check: "check", link: "link", build: "build", add: "add", updat: "update", writ: "write", mak: "make", publish: "publish", review: "review" } as Record<string, string>)[m[1].toLowerCase()] : undefined;
  return (base ? `${base}${m![2]}` : t).replace(/^./, (c) => c.toUpperCase());
};

/**
 * The honest part (FIX 17 stage 4): a Why names a cause or says the cause is not known yet (never only the figures again); a count that held steady is not a dip; a 1-point
 * move is not a dip; the parts never add up to more than the total; an average place is "worse" or "better", never "down N places"; what we do promises no work that Next
 * priorities does not name; "fewer people came" is not said while visits are up.
 */
function honestPart({ L, head, r }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const S = sectionRange(L, /^\d+ · The honest part/, [/^\d+ · /, /^Part 2/]);
  if (S.length > 2 && !S.some((l) => /^No confirmed drop/.test(l))) {
    const rowAt = S.findIndex((l) => /^(?:Why |What we do )/.test(l));
    const line = rowAt >= 0 ? S[rowAt] : "";
    const split = /^(?:Why (.*?))?(?:(?:^| )What we do (.*))?$/.exec(line);
    const why = split?.[1] ?? "", doing = split?.[2] ?? "";
    if (!line || !why.trim()) out.push({ where: SEC.honest, what: "A drop is listed with no Why. A Why names where the drop was, or says what was checked and what comes next." });
    else if (!/\bWe checked /i.test(why)) {
      const restate = [/^Clicks from Google fell from/, /^Your site was shown .*(?:up|down) from/, /^Your average place on Google moved from/, /held steady\.?$/, /^Clicks themselves went from/, /^Leads from Google visits fell from/, /^The share of times your site was shown/, /^Visits from Google fell from/];
      const sentences = why.split(/(?<=[.!?])\s+/).filter(Boolean);
      if (sentences.every((x) => restate.some((re) => re.test(x)))) out.push({ where: SEC.honest, what: `The Why only repeats the numbers: "${clip(why)}". It should name where the drop was, or say what was checked and what comes next.` });
    }
    // parts never add up to more than the total
    const total = /Clicks from Google fell from ([\d,]+) to ([\d,]+)/.exec(why);
    if (total && !/Together those two lost|more than the [\d,]+ the whole site lost/.test(why)) {
      const drop = toNum(total[1]) - toNum(total[2]);
      const parts = [...why.matchAll(/Searches for your [a-z' ]+ fell from ([\d,]+) to ([\d,]+) clicks/g)].map((m) => toNum(m[1]) - toNum(m[2]));
      const sum = parts.reduce((n, x) => n + x, 0);
      if (parts.length && sum > drop) out.push({ where: SEC.honest, what: `The parts add up to more than the whole: the searches listed fell by ${sum} clicks, and clicks fell by ${drop} in all.` });
    }
    // FIX 18 R4: facts inside the Why must be right: a "fell" that rose, "fewer clicks" in a month clicks rose, a "Together" that is not the sum of its parts
    for (const m of why.matchAll(/\b(fell|dropped|went down|rose|grew|went up) from ([\d,.]+) to ([\d,.]+)/g)) {
      const a0 = toNum(m[2]), b0 = toNum(m[3]), down = /fell|dropped|went down/.test(m[1]);
      if ((down && b0 > a0) || (!down && b0 < a0)) out.push({ where: SEC.honest, what: `The Why says "${m[0]}", and the numbers go the other way.` });
    }
    const cl = r?.search?.vsPrevious?.clicks;
    if (cl != null && cl >= 0 && /\bfewer clicks from Google search\b/i.test(why)) out.push({ where: `${SEC.honest} and ${SEC.search}`, what: `The Why says "fewer clicks from Google search", and clicks rose ${fmt(cl)}%.` });
    const tg = /Together those two lost ([\d,]+) clicks/.exec(why);
    if (tg) {
      const parts = [...why.matchAll(/Searches for your [a-z' ]+ (?:fell|rose) from ([\d,]+) to ([\d,]+) clicks/g)].map((m) => toNum(m[1]) - toNum(m[2]));
      if (parts.length && parts.reduce((n, x) => n + x, 0) !== toNum(tg[1])) out.push({ where: SEC.honest, what: `"Together those two lost ${tg[1]} clicks" is not the sum of the parts just said (${parts.reduce((n, x) => n + x, 0)}).` });
    }
    // what we do promises no work that Next priorities does not name
    const next = sectionRange(L, /^\d+ · Next$/, [/^\d+ · /, /^Part 2/]).filter((l) => !/^\d+ · /.test(l));
    // "What we do: We will check the next results." is filler: it names no step
    if (/(?:^|\s)We will check the next results\.?$/.test(doing.trim())) out.push({ where: SEC.honest, what: `The "What we do" line has the filler "We will check the next results." Name the next step from Next priorities, or leave the filler out.` });
    // a stray promise line in the section (the leads "Next month, we will review …") is a promise too
    for (const l of S) if (/^(?:Next month, )?we will\b/i.test(l) && l !== line && WORK.test(l) && !promiseCovered(l, next)) out.push({ where: `${SEC.honest} and Next priorities`, what: `The honest part promises "${clip(l)}" but Next priorities does not name that work.` });
    // "What we do" is a promise of work, whoever wrote it (a hand-written drop card too): each sentence of work must be named in Next priorities. The owner's words are not rewritten here:
    // the finding names the line and the two ways to fix it.
    const sentences = doing.split(/(?<=[.!?])\s+/).filter(Boolean);
    for (const x of [...why.split(/(?<=[.!?])\s+/), ...sentences]) if (/^[a-z]/.test(x) && x.split(/\s+/).length >= 3) out.push({ where: SEC.honest, what: `"${clip(x)}" starts with a lowercase letter. Capitalise the sentence.` });
    sentences.forEach((x, k) => {
      if (!PROMISE.test(x) || /^This is in Next priorities:/.test(x) || x.trim() === "We will check the next results.") return;
      if (!promiseNamed(x, next, [...sentences.filter((_, j) => j !== k), ...(why ? [why] : [])])) {
        out.push({ where: `${SEC.honest} and Next priorities`, what: `What we do promises "${clip(x)}" but Next priorities does not name that work. Add a Next priority for it (for example "${clip(asPriority(x), 90)}"), or take the sentence out of this What went down card.` });
      }
    });
  }
  // a count that held steady, a point or less
  const clicks = r?.search, drop = clicks?.previous ? clicks.previous.clicks - clicks.totals.clicks : 0;
  if (S.some((l) => /^Clicks from Google: /.test(l)) && clicks?.previous && drop > 0 && heldSteady(clicks.previous.clicks, clicks.totals.clicks)) {
    out.push({ where: SEC.honest, what: `Clicks from Google is listed as a dip, but ${fmt(clicks.previous.clicks)} to ${fmt(clicks.totals.clicks)} held steady (under 5%, or two or fewer).` });
  }
  for (const l of S) {
    const m = /^(.+?): ([\d.,]+)%, from ([\d.,]+)%$/.exec(l);
    if (m && Math.abs(toNum(m[2]) - toNum(m[3])) <= 3) out.push({ where: SEC.honest, what: `"${l}" is listed as a dip, but three points or less is not one.` });
  }
  // an average place is better or worse, never "down N places"
  L.forEach((l, k) => { if (/\b(?:down|up) [\d.]+ places\b/i.test(l)) out.push({ where: sectionOf(L, k), what: `"${clip(l)}" reads a worse average place as "down" (and a better one as "up"). Say worse or better.` }); });
  // visits up while the page says fewer people came (and the reverse)
  const visits = r?.analytics?.visits.changePct;
  if (visits != null && visits !== 0) {
    // ("Leads from Google visits fell" is about leads, not about how many people came)
    const fewer = /\bfewer (?:people|visitors|visits)\b|(?<!leads from google )\bvisits (?:fell|dropped|went down)\b|\bless traffic\b/i, more = /\bmore (?:people|visitors|visits) (?:came|visited)\b|\bvisits (?:rose|grew|went up)\b/i;
    const lines: [string, string][] = [...head.map((l) => [SEC.headline, l] as [string, string]), ...S.map((l) => [SEC.honest, l] as [string, string])];
    for (const [where, l] of lines) {
      // said once, in the Why: fewer clicks from Google search, and visits from Google up in Analytics, counted differently
      if (visits > 0 && fewer.test(l) && !S.some((x) => /Visits from Google rose [\d.,]+% in Google Analytics/.test(x))) out.push({ where: `${where} and ${SEC.analytics}`, what: `"${clip(l)}" says fewer people came, and Visits from Google is up ${fmt(visits)}%.` });
      if (visits < 0 && more.test(l)) out.push({ where: `${where} and ${SEC.analytics}`, what: `"${clip(l)}" says more people came, and Visits from Google is down ${fmt(Math.abs(visits))}%.` });
    }
  }
  // clicks and visits moving apart by a lot: the page says so
  const cp = r?.search?.vsPrevious?.clicks;
  if (cp != null && visits != null && Math.abs(visits) >= 20 && Math.abs(cp) >= 2 && cp > 0 !== visits > 0 && L.some((l) => /^Visits from Google$/.test(l)) && !L.some((l) => /The two tools count in different ways, so they do not always move together|The two tools do not always move together/.test(l))) {
    out.push({ where: `${SEC.search} and ${SEC.analytics}`, what: `Clicks ${cp > 0 ? "rose" : "fell"} ${fmt(Math.abs(cp))}% while visits ${visits > 0 ? "rose" : "fell"} ${fmt(Math.abs(visits))}%, and the page does not say why they differ.` });
  }
  return out;
}

/**
 * Next priorities against the work list (FIX 17 stage 5): a priority says what is NEW and still to do. None is written as finished work, none has internal wording (the agency, a
 * /blog/<slug>/ path, "301", "Person schema"), none talks about the shop in the third person, and none says what this month's work list already says. The work list has no
 * internal wording either. The owner's own edited lines are read the same way: the page does not rewrite them, so a finding here is the owner's to fix.
 */
function priorityCopy({ L, r }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const next = sectionRange(L, /^\d+ · Next$/, [/^\d+ · /, /^Part 2/]).slice(1);
  const workLines = sectionRange(L, /^\d+ · Our work$/, [/^\d+ · /, /^Part 2/]).slice(1).map((l) => l.replace(/\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)(?: to [A-Z][a-z]+)?(?: \d{4})?$/, "").trim()).filter((l) => l.length > 12 && !/^(?:Progress We Made For You)$/.test(l));
  const skip = (l: string) => /^\d+$/.test(l) || /^(?:In [A-Z][a-z]+ \d{4}|Our next (?:\d+ )?priorities|Saved work plan\.|No new work is planned)/.test(l);
  const name = r?.client?.name;
  const seen = new Set<string>();
  // the same step in two cards (batch 9): each sentence of a card is compared with the sentences of the cards before it
  const earlier: { s: string; card: number }[] = [];
  let card = 0;
  for (const line of next) {
    if (/^\d+$/.test(line)) card = Number(line);
    if (skip(line)) continue;
    for (const s of line.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean)) {
      const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const dup = earlier.find((e) => e.card !== card && (flat(e.s) === flat(s) || (Math.min(flat(e.s).length, flat(s).length) >= 30 && (flat(e.s).includes(flat(s)) || flat(s).includes(flat(e.s))))));
      if (dup && !seen.has(`twice|${s}`)) { seen.add(`twice|${s}`); out.push({ where: `Next priorities`, what: `"${clip(s)}" is the same step as "${clip(dup.s)}" in priority ${dup.card}. Say each step once.` }); }
      earlier.push({ s, card });
      if (/^[a-z]/.test(s) && !/^(?:iPhone|iOS|eBay|e\.g\.)\b/.test(s)) { const k = `lower|${s}`; if (!seen.has(k)) { seen.add(k); out.push({ where: `Next priorities`, what: `"${clip(s)}" starts with a lowercase letter. Capitalise the sentence.` }); } }
      const say = (what: string) => { const k = `${what}|${s}`; if (!seen.has(k)) { seen.add(k); out.push({ where: `Next priorities`, what: `"${clip(s)}" ${what}` }); } };
      const internal = internalWording(s);
      if (internal) say(`has ${internal}, which never reaches a client.`);
      else if (thirdPerson(s, name)) say("talks about the shop in the third person; a report says \"you\" and \"your shop\".");
      else if (isFinishedWork(s)) say("is written as finished work. A priority says what is still to do; finished work belongs in the work list.");
      else if (plainStep(s).replace(/[.!?]$/, "") !== s.replace(/[.!?]$/, "") && /^(?:prepare|review|choose|check|compare|benchmark|weekly updates:|add suitable)\b|\bschema\b|\bhidden (?:business|website|service|address)|\bSEO blogs?\b|\bblog addresses\b|\bmissing-page\b|\b(?:website|site) access\b/i.test(s)) say(`is not in plain owner words. Change it to, for example, "${clip(plainStep(s), 160)}".`);
      else if (s.replace(/[.!?]$/, "") === STILL_MISSING_SERVICES.replace(/[.!?]$/, "") && workLines.some((w) => SERVICES_ADDED.test(w) && /\bgoogle (?:business )?(?:profile|listing)\b/i.test(w))) say(`says services are still missing from your Google listing, and this month's finished work says services were added ("${clip(workLines.find((w) => SERVICES_ADDED.test(w))!, 70)}"). Next must name a new step (for example "${AFTER_SERVICES_ADDED.replace(/\.$/, "")}") or say which services are still missing.`);
      else if (repeatsFinishedWork(s, workLines)) { const done = repeatsFinishedWork(s, workLines)!, task = taskOf(s); say(`is the same planning step as this month's finished work ("${clip(done, 70)}"). Next must name the NEW step${task && NEXT_STEP_AFTER[task] ? ` (for example "${NEXT_STEP_AFTER[task].replace(/\.$/, "")}")` : ""}.`); }
      else { const d = workLines.find((w) => sameTask(s, w)); if (d) { const k = `dup|${s}`; if (!seen.has(k)) { seen.add(k); out.push({ where: `Next priorities`, note: true, what: `"${clip(s)}" repeats what this month's work list already says ("${clip(d, 70)}"). A priority says what is new; the line is the owner's, so it is kept as written.` }); } } }
    }
  }
  for (const w of workLines) if (/^[a-z]/.test(w) && w.split(/\s+/).length >= 4) out.push({ where: "Progress We Made For You", what: `"${clip(w)}" starts with a lowercase letter. Capitalise the sentence.` });
  for (const w of workLines) { const internal = internalWording(w); if (internal) out.push({ where: "Progress We Made For You", what: `"${clip(w)}" has ${internal}, which never reaches a client.` }); }
  return out;
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
/** The shop as a release title writes it: the words before the verb ("Fick’s Auto Detailing Explains Ceramic Coating…" → "Fick’s Auto Detailing"); the whole title when there is no such verb. */
const shopInTitle = (title: string, _first: string): string => {
  const m = /^(.{3,60}?)\s+(?:Explains|Offers|Announces|Launches|Introduces|Opens|Brings|Provides|Expands|Unveils|Adds|Helps|Delivers|Shares|Highlights|Celebrates|Releases|Presents|Now|Is|Wins|Earns|Gives|Debuts|Reveals|Teaches|Showcases)\b/.exec(title);
  return clip(m ? m[1] : title, 80);
};
const normName = (s: string) => s.toLowerCase().replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(?:llc|inc|co|the|and)\b/g, " ").replace(/\s+/g, " ").trim();
/**
 * FIX 17 stage 6, the rest of the page: one start month everywhere; a card never says "Not measured" while the page shows first results or a baseline; the press section prints no
 * placeholder title, no outlet twice and the shop's name as the report spells it; no stale press wording; no label with nothing after it; no reference to a section that is not there;
 * every card name is in Words used.
 */
function pageIntegrity({ L, r }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  // one start month
  const starts = new Set<string>();
  for (const l of L) for (const m of l.matchAll(new RegExp(`(${MONTHS}) (\\d{4}) is your starting month`, "g"))) starts.add(`${m[1]} ${m[2]}`);
  if (starts.size > 1) out.push({ where: "The top of the report", what: `The report names more than one starting month: ${[...starts].join(" and ")}.` });
  const start = starts.size === 1 ? [...starts][0] : null;
  if (start) L.forEach((l) => {
    const t = new RegExp(`^Tracking started ((?:${MONTHS}) \\d{4})`).exec(l);
    if (t && t[1] !== start) out.push({ where: "At a glance", what: `"${clip(l)}" but the report's starting month is ${start}.` });
    const p = new RegExp(`^Starting point · ((?:${MONTHS}) \\d{4})$`).exec(l);
    if (p && p[1] !== start) out.push({ where: SEC.map, what: `A grid is labelled "Starting point" for ${p[1]}, but the report's starting month is ${start}.` });
  });
  // "Not measured" beside first results or a baseline
  const baseline = L.find((l) => /^(?:First look \(|Your \w+ baseline\b|Your first tracked results)/.test(l));
  if (baseline && L.some((l) => /^Not measured this month$/.test(l))) out.push({ where: SEC.cards, what: `A card says "Not measured this month" while the page shows first results or a baseline ("${clip(baseline, 60)}").` });
  // the press section
  const press = sectionRange(L, /^\d+ · Press release and links/, [/^\d+ · /, /^Part 2/]);
  if (press.length) {
    if (press.some((l) => /^Press release$/.test(l))) out.push({ where: "Press release and links", what: `The press section's title is the placeholder "Press release", not the release's own title.` });
    const seen = new Set<string>();
    const pub = new RegExp(` Published (?:${MONTHS}) \\d{4}`, "g");
    for (const l of press) {
      if (!pub.test(l)) { pub.lastIndex = 0; continue; }
      pub.lastIndex = 0;
      // one line may hold many outlets ("AP News Published November 2026 StreetInsider Published November 2026 …")
      for (const o of l.split(pub).map((x) => x.replace(/^Indexing:.*?\.\s*/, "").trim()).filter(Boolean)) {
        const k = o.toLowerCase().replace(/[^a-z0-9]+/g, "");
        if (k && seen.has(k)) out.push({ where: "Press release and links", what: `"${o}" is listed twice.` });
        seen.add(k);
      }
    }
    const nm = normName(r?.client?.name ?? "");
    const first = nm.split(" ")[0];
    if (nm && first && first.length >= 3) for (const l of press) {
      if (/^Your |Published|^Website$|^Points to|^Link words|^Dated evidence/.test(l) || l.length < 25) continue;
      const h = normName(l);
      if (h.includes(first) && !h.includes(nm)) out.push({ where: "Press release and links", note: true, what: `The release calls the shop "${shopInTitle(l, first)}". The report calls it "${r?.client?.name}". The release is published and its title cannot change.` });
    }
  }
  // empty labels and references to sections that are not there
  L.forEach((l, k) => { if (/^[A-Z][A-Za-z' ]{2,30}:$/.test(l)) out.push({ where: sectionOf(L, k), what: `"${l}" is a label with nothing after it.` }); });
  const has = (re: RegExp) => L.some((l) => re.test(l));
  const REFS: [RegExp, RegExp, string][] = [[/\bmap section (?:below|above)\b/i, /^\d+ · The map$/, "map"], [/\bpress section (?:below|above)\b/i, /^\d+ · Press release and links$/, "press"], [/\bAI section (?:below|above)\b/i, /^\d+ · AI search$/, "AI"], [/\blisting section (?:below|above)\b/i, /^\d+ · Google Business Profile$/, "listing"]];
  L.forEach((l, k) => {
    for (const [say, target, what] of REFS) if (say.test(l) && !has(target)) out.push({ where: sectionOf(L, k), what: `"${clip(l, 90)}" points to the ${what} section, and the report has none.` });
    if (/\b\w+ baseline near the top\b/i.test(l) && !L.slice(0, Math.max(k, 1)).some((x) => /^Your \w+ baseline\b/.test(x))) out.push({ where: sectionOf(L, k), what: `"${clip(l, 90)}" points to a baseline near the top, and there is none.` });
  });
  // every card name is a word the report explains
  const gloss = L.findIndex((l) => /^Words used in this report$/.test(l));
  if (L.includes("SERP top 3 map") && gloss >= 0 && !L.slice(gloss).some((l) => /^SERP top 3 map: /.test(l))) out.push({ where: "Words used", what: `The card "SERP top 3 map" is not explained in Words used.` });
  return out;
}

/** An AI line in a report whose package has no AI: the headline too, hand-written or not. The opening note (general news about ChatGPT) and the shop's own name are not read. */
function aiInNoAiReport({ L, rawHead, r, aiOn }: Ctx): ConsistencyFinding[] {
  if (aiOn) return [];
  const out: ConsistencyFinding[] = [];
  const name = r?.client?.name;
  const trace = (s: string) => hasAiTrace(name ? s.split(name).join(" ") : s);
  const noteAt = L.indexOf(NOTE_START);
  let noteEnd = -1;
  if (noteAt >= 0) noteEnd = L.findIndex((l, k) => k > noteAt && /^(?:Part 1 ·|\d+ · )/.test(l));
  L.forEach((l, k) => {
    if (noteAt >= 0 && k >= noteAt && (noteEnd < 0 || k < noteEnd)) return;
    if (trace(l)) out.push({ where: sectionOf(L, k), what: `This report's package has no AI, but this line mentions AI: "${clip(l)}"` });
  });
  for (const l of rawHead) if (trace(l)) out.push({ where: SEC.headline, what: `This report's package has no AI, but the headline mentions AI: "${clip(l)}"` });
  return out;
}

/** Wording that must never reach a client (report_check.py): read on the printed page (an owner's edited headline is printed, so it is read there). Same patterns, same case rules. */
const WORDING: [string, RegExp][] = [
  ["Press wording from before the press rule", /press release is drafted|Publication is planned|planned for November|Planned outlets|Indexing will be checked|sent out on November/],
  ["Internal notes in the client's copy", /Agency team|unassigned|Proposed:|Proposed timing|Date to be agreed|To confirm|Confirmation pending|\(planned|owner confirmed|not connected/],
  ["The old services table", /Your services in Google's own search data/],
  ["Raw AI lists", /AI answers for your main searches|Too few AI answers/],
  ["The words \"Page on your site\"", /Page on your site/],
  ["A drop with no cause", /do not know the reason|reason needs checking/],
  ["An exact day", /(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d\d/],
  ["An em dash", /—/],
  ["Press wording that went stale", /went out today|are publishing it now|We will check where it appears|will show it in your \w+ report/],
];
function wording({ L }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const seen = new Set<string>();
  const hit = (where: string, label: string, line: string, re: RegExp) => {
    const m = re.exec(line);
    if (!m) return;
    const key = `${where}|${label}|${m[0]}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ where, what: `${label}: "${clip(line)}"` });
  };
  L.forEach((l, k) => { for (const [label, re] of WORDING) hit(sectionOf(L, k), label, l, re); });
  return out;
}

/**
 * FIX 18: the text-level checks of `story_check.py` (SEO-Main PM), each one a finding that stops Approve. The same patterns, read on the same text the export writes (the
 * owner's headline lines first, then the printed page), so the script and the gate agree on a folder of exported drafts.
 */
export function storyText(L: readonly string[], rawHead: readonly string[]): string {
  return `${rawHead.length ? `Headline (the owner's lines; the page prints them only when edited)\n${rawHead.join("\n")}\n\n` : ""}${L.join("\n")}\n`;
}
export function storyFindings(L: readonly string[], rawHead: readonly string[]): ConsistencyFinding[] {
  const T = storyText(L, rawHead), out: ConsistencyFinding[] = [];
  const LL = L as string[];
  const at = (re: RegExp) => { const i = L.findIndex((l) => re.test(l)); return i < 0 ? "The report" : sectionOf(LL, i); };
  // (1) one total per sentence: two different unqualified totals for "your searches" in one line. A set that is named ("with a Google map reading", "we track") is a different set.
  for (const line of [...rawHead, ...L]) {
    const totals = [...line.matchAll(/\bof (?:your|the) (\d+) searches\b(?! with\b| we track\b)/g)].map((m) => m[1]);
    if (new Set(totals).size > 1) out.push({ where: sectionOf(LL, Math.max(0, L.indexOf(line))), what: `One sentence gives two totals for "your searches": ${[...new Set(totals)].join(" and ")}. Say one total, or name the two sets.` });
  }
  // (2) a map note that points at "the Google results table" for a search the table does not list (read from the table's own rows)
  const table = sectionRange(LL, /^\d+ · Google results/, [/^\d+ · /, /^Part 2/]).map((l) => l.toLowerCase());
  L.forEach((l, k) => {
    if (!l.includes("In the Google results table this search is")) return;
    let kw: string | null = null;
    for (let j = k - 1; j > Math.max(k - 8, 0); j--) if (/^[a-z0-9 '&-]{6,}$/.test(L[j])) { kw = L[j]; break; }
    if (kw && !table.some((row) => row === kw || row.startsWith(`${kw} (`))) out.push({ where: SEC.map, what: `A map note says "In the Google results table this search is …" for "${kw}", which is not a row of that table.` });
  });
  // (3) wording that never reaches a client
  const PATTERNS: [RegExp, string][] = [
    [/Choose fitting new types/, "uses schema jargon (\"Choose fitting new types\")"],
    [/\bSEO blog\b/, "says \"SEO blog\", which is jargon to a shop owner"],
    [/hidden business and service information/, "uses schema jargon (\"hidden business and service information\")"],
    [/Your press release appeared on\n(Press release)\n/, "prints the placeholder \"Press release\" as the release title"],
    [/<slug>|Person schema|agency email|(?<![\d,.])301(?![\d,.%]| (?:clicks?|visits?|leads?|searches|answers|times|people|views))/, "has internal wording (a redirect code, a placeholder, schema or the agency)"],
  ];
  for (const [re, what] of PATTERNS) {
    const m = re.exec(T);
    if (!m) continue;
    // say exactly which line, in which section, and what to change it to (the line may be the owner's own words: it is never rewritten here)
    const hit = m[0].split("\n")[0];
    const li = L.findIndex((l) => l.includes(hit));
    const sentence = li < 0 ? "" : (L[li].split(/(?<=[.!?])\s+/).find((x) => x.includes(hit)) ?? L[li]);
    const suggestion = sentence ? plainStep(sentence) : "";
    out.push({ where: li < 0 ? "The report" : sectionOf(LL, li), what: `The report ${what}.${sentence ? ` The line is "${clip(sentence, 160)}".${suggestion && suggestion !== sentence ? ` Change it to, for example, "${clip(suggestion, 160)}".` : " Reword it in plain words or take the sentence out."}` : ""}` });
  }
  // "local TV news sites" is true only for two or more TV stations: count the stations the press section lists
  if (/local TV news sites/.test(T)) {
    const press = sectionRange(LL, /^\d+ · Press release and links/, [/^\d+ · /, /^Part 2/]).join(" ");
    const outlets = press.split(/\s+Published [A-Z][a-z]+ \d{4}(?: Indexing:[^.]*\.)?\s*/).map((x) => x.trim()).filter(Boolean);
    const stations = new Set(outlets.filter((n) => /^[KW][A-Z]{2,3}(?:\b|\d)/.test(n) || /\b(?:ABC|CBS|NBC|FOX|CW)\b/.test(n)));
    if (stations.size < 2) out.push({ where: at(/local TV news sites/), what: `The report says "local TV news sites" and the press section lists ${stations.size} TV station${stations.size === 1 ? "" : "s"}. Name the station, or say nothing about TV.` });
  }
  // "First results are shown above" needs first results above it (a first-look block or a baseline heading)
  const fr = L.findIndex((l) => /First results are shown above/.test(l));
  if (fr >= 0 && !L.slice(0, fr).some((l) => /^First look\b|^Your \w+ baseline\b|^Starting point$|^Your first tracked results were checked /.test(l) || /^Starting point · /.test(l))) out.push({ where: at(/First results are shown above/), what: `The report says "First results are shown above" and there are none above it.` });
  // FIX 19 item 3: each card that says "First results are shown above" has its OWN kind of result above it: ranks for Google search and the map box, AI answers for AI answers, and a
  // map grid for Map grids (a first look never holds a grid: those cards say the grids start in the next report).
  for (const [name, need, has] of [
    ["Map grids", /^Map grid for /, "a map grid"],
    ["AI answers", /^AI answers that named your shop$/, "the AI answers"],
    ["Google search", /^Google map$/, "the tracked ranks"],
    ["SERP top 3 map", /^Google map$/, "the tracked ranks"],
  ] as const) {
    const k = L.findIndex((l, i) => l === name && /^First results are shown above$/.test(L[i + 1] === "Google Maps" || L[i + 1] === "Google map box" ? (L[i + 2] ?? "") : (L[i + 1] ?? "")));
    if (k >= 0 && !L.slice(0, k).some((l) => need.test(l))) out.push({ where: at(/First results are shown above/), what: `The "${name}" card says "First results are shown above", and ${has} is not above it. Say that ${name === "Map grids" ? "map grids start in the next report" : name === "AI answers" ? "AI answers start in the next report" : "it was not measured this month"}.` });
  }
  // FIX 19 item 6: "The two tools count differently" compares Search Console with Analytics (clicks against visits). Right after a sentence about what dipped in Search Console
  // (times shown, average place, click rate) both numbers are Search Console and the sentence is wrong.
  {
    const bad = L.find((l) => /dipped \(clicks did not\)\.? The two tools count differently/.test(l));
    if (bad) out.push({ where: at(/The two tools count differently/), what: `The honest part says "The two tools count differently" right after times shown, average place or click rate dipped (clicks did not). Those are all Search Console, so there are not two tools. Take the sentence out.` });
  }
  // the first look says the first results were checked AFTER the report month: the same page must print NO result of the report month (rank rows, service ranks, map grids,
  // a baseline, a win, a card) (FIX 18 option B, Kalraj 14 Nov)
  const late = L.map((l) => /^Your first tracked results were checked ([A-Z][a-z]+) (\d{4})/.exec(l)).find(Boolean);
  const monthName = (/^(?:.*? · )?(?:the )?([A-Z][a-z]+) \d{4} SEO report/.exec(L[0] ?? "") ?? [])[1];
  if (late && monthName && late[1] !== monthName) {
    const abbr = monthName.slice(0, 3);
    const printed: string[] = [];
    if (L.some((l) => /^\d+ · Google results$/.test(l))) printed.push("a Google results table");
    if (L.some((l) => /^\d+ · The map$/.test(l))) printed.push("a map section");
    if (L.some((l) => /^\d+ · Search results$/.test(l))) printed.push("Results by service and city");
    if (L.some((l) => new RegExp(`checked \\d{1,2} ${abbr}\\b`).test(l))) printed.push(`a rank "checked … ${abbr}"`);
    if (L.some((l) => new RegExp(`^Your ${monthName} baseline\\b`).test(l))) printed.push(`"Your ${monthName} baseline"`);
    if (L.some((l) => /^Map grid for /.test(l))) printed.push("a map grid");
    if (L.some((l) => /^(?:Top shop on the Google map|Top 3 on the Google map|First page of Google) /.test(l))) printed.push("a rank win");
    if (printed.length) out.push({ where: at(/^Your first tracked results were checked /), what: `The page says the first tracked results were checked in ${late[1]} ${late[2]}, so ${monthName}'s own checks count as setup, and it still prints ${printed.join(", ")}. A client under that rule prints no ${monthName} result.${L.some((l) => new RegExp(`^Your ${monthName} baseline\\b`).test(l)) ? ` The heading "Your ${monthName} baseline" is a result's label: change it to "First look (checked ${late[1]} ${late[2]})".` : ""}` });
  }
  if (late) {
    // FIX 19 item 3: a client whose first results came after the report month has no "<report month> is your starting month" anywhere on the page, and an AI work line is not dated before the AI checks began
    const start = L.map((l, i) => ({ l, i })).find(({ l }) => new RegExp(`^(?:${MONTHS}) \\d{4} is your starting month\\b`).test(l));
    if (start && monthName && new RegExp(`^${monthName} \\d{4} is your starting month`).test(start.l)) out.push({ where: "The top of the report", what: `The page says "${start.l.slice(0, 60)}", and the first tracked results were checked in ${late[1]} ${late[2]}. Take the starting-month note out: the cover says "Tracking since ${late[1]} ${late[2]}".` });
    const aiFirst = L.findIndex((l) => /^AI answers that named your shop$/.test(l));
    const inWork = sectionRange(LL, /^\d+ · Our work/, [/^\d+ · /]);
    const mi = (m: string) => MONTH_LIST.indexOf(m);
    if (aiFirst >= 0) for (const l of inWork) {
      const d = /^(.*?) ((?:January|February|March|April|May|June|July|August|September|October|November|December)(?: to (?:January|February|March|April|May|June|July|August|September|October|November|December))? \d{4})$/.exec(l);
      if (d && /\bAI\b|ChatGPT|Gemini/.test(d[1]) && !/^Your first tracked/.test(d[1]) && mi(d[2].split(" ").slice(-2)[0]) < mi(late[1]) && late[2] === d[2].slice(-4)) out.push({ where: "Progress We Made For You", what: `The work line "${d[1].slice(0, 70)}" is dated ${d[2]}, and the first AI answers were checked in ${late[1]} ${late[2]}. Date it by when the AI work happened, so it does not read as ${d[2].split(" ").slice(-2)[0]} AI results.` });
    }
  }
  // the cover's start line agrees with the page: it names no starting month that the first look or "first month we measured it this way" contradicts
  {
    const cover = L.slice(0, 20).join("\n");
    const named = new RegExp(`(${MONTHS}) (\\d{4}) is your starting month`).exec(cover);
    const trackedSince = new RegExp(`Tracking since (${MONTHS}) (\\d{4})`).exec(cover);
    const reportMonth = (/^(?:.*? · )?(?:the )?([A-Z][a-z]+) (\d{4}) SEO report/.exec(L[0] ?? "") ?? []);
    if (named && late && `${named[1]} ${named[2]}` !== `${late[1]} ${late[2]}`) out.push({ where: "The top of the report", what: `The cover says "${named[1]} ${named[2]} is your starting month", and the first tracked results were checked in ${late[1]} ${late[2]}. Say "Working with us since … · Tracking since ${late[1]} ${late[2]}".` });
    if (trackedSince && late && `${trackedSince[1]} ${trackedSince[2]}` !== `${late[1]} ${late[2]}`) out.push({ where: "The top of the report", what: `The cover says tracking began ${trackedSince[1]} ${trackedSince[2]}, and the first tracked results were checked in ${late[1]} ${late[2]}.` });
    if (named && reportMonth[1] && /This is the first month we have measured it this way/.test(T) && `${named[1]} ${named[2]}` !== `${reportMonth[1]} ${reportMonth[2]}`) out.push({ where: "The top of the report", what: `The cover says "${named[1]} ${named[2]} is your starting month", and the visibility line says this is the first month it was measured (${reportMonth[1]} ${reportMonth[2]}). Say "Working with us since ${named[1]} ${named[2]} · Tracking since ${reportMonth[1]} ${reportMonth[2]}".` });
  }
  // (4) one Weakest and one Strongest
  if ((T.match(/^Weakest$/gm) ?? []).length > 1) out.push({ where: SEC.map, what: 'Two map grids are labelled "Weakest". Label one.' });
  if ((T.match(/^Strongest$/gm) ?? []).length > 1) out.push({ where: SEC.map, what: 'Two map grids are labelled "Strongest". Label one.' });
  // (5) a next priority is the same TASK, at the same stage, as finished work (by what the line is about, not by its words)
  const next = sectionRange(LL, /^\d+ · Next$/, [/^\d+ · /, /^Part 2/]).slice(1);
  const done = sectionRange(LL, /^\d+ · Our work$/, [/^\d+ · /, /^Part 2/]).slice(1).filter((l) => l.length > 12);
  const seen = new Set<string>();
  for (const line of next) for (const sentence of line.split(/(?<=[.!?])\s+/)) {
    const d = repeatsFinishedWork(sentence, done);
    if (d && !seen.has(sentence)) { seen.add(sentence); const fix = NEXT_STEP_AFTER[taskOf(sentence) ?? ""]; out.push({ where: "Next priorities", what: `"${clip(sentence, 90)}" is the same task, at the same stage, as the finished work "${clip(d, 70)}". A priority says what is new.${fix ? ` Reword it as the step that follows, for example "${fix}"` : " Reword it as the step that follows, or take it out."}` }); }
  }
  // (6) a part cannot be bigger than the whole; the evidence is checked in `listing` below with the numbers
  const a = /Leads from those visits\n(\d+)/.exec(T), g = /Leads from Google visits\n(\d+)/.exec(T);
  if (a && g && Number(a[1]) > Number(g[1])) out.push({ where: SEC.listing, what: `The listing's leads (${a[1]}) are more than all the leads from Google (${g[1]}). A part cannot be bigger than the whole: say they are not a part, or fix the numbers.` });
  if (/No earlier reading/.test(T) && /\n0% before/.test(T)) out.push({ where: at(/^No earlier reading$/), what: `"No earlier reading" sits next to "0% before". Say one thing about the earlier month.` });
  return out;
}

/** FIX 18 R13: small things a client sees: an address in copy, a search operator, a system page, "0 places better". */
function smallThings({ L }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  L.forEach((l, k) => {
    const w = sectionOf(L, k);
    if (/\(\/[a-z0-9][a-z0-9\/_-]*\)/i.test(l)) out.push({ where: w, what: `"${clip(l, 90)}" shows a web address in the report's own copy. Say it in words.` });
    if (/^\s*(?:site|inurl|intitle|intext|cache|related|link|filetype):\S/i.test(l)) out.push({ where: w, what: `"${clip(l, 90)}" is a search operator, not a search a customer made.` });
    if (/\b(?:Crm|Terms conditions|Privacy policy|Cookie policy|Login|Cart|Checkout) page\b/i.test(l) && l.length < 60) out.push({ where: w, what: `"${clip(l, 90)}" is a page of the site's plumbing, not a page to report on.` });
    if (/^0(?:\.0)? (?:places|points?) (?:better|worse)$|^(?:up|down) 0(?:\.0)? points?$|\b0 places (?:better|worse)\b/.test(l)) out.push({ where: w, what: `"${l}" is a change of nothing. Say "No change".` });
    if (/^[a-z0-9-]+\.(?:com|net|org|tv|news|us|co)$/i.test(l) && /Press release/.test(w)) out.push({ where: w, what: `"${l}" is a web address shown as an outlet's name.` });
    const win = /^(\d[\d,]*) of (\d[\d,]*) .*? answers name your shop .*? named your shop in (\d[\d,]*) of (\d[\d,]*) answers\.?$/.exec(l);
    if (win && (win[1] !== win[3] || win[2] !== win[4])) out.push({ where: w, what: `The AI win says ${win[1]} of ${win[2]} in its title and ${win[3]} of ${win[4]} in its sentence.` });
    if (/(?:^|\s)\d[\d,]* of \d[\d,]* AI tools mention your shop\b/.test(l)) out.push({ where: w, what: `"${clip(l, 90)}" counts answers of one AI tool as "AI tools". Say which tool and that they are answers.` });
    if (/(?:^|[\s.])[A-Z][A-Za-z]+: \d+ (?:[a-z]+ )?per (?:month|week|year)\b|\b(?:Foundation|Clarity|Growth)\s+(?:package|plan|tier)\b/.test(l)) out.push({ where: w, what: `"${clip(l, 120)}" shows the agency's package name or its allowance to the client. Take it out.` });
    if (/^Form sent$/.test(l)) out.push({ where: w, what: `"Form sent" is listed as if it were a page. Say that no page was recorded.` });
  });
  return out;
}

/** FIX 18 R7: the pages of "Google results by page" against the site totals of the same section: a page bigger than the whole is a finding; pages that add up to more than the whole need the line that says they are counted on their own. */
function pageRowsVsTotals({ L }: Ctx): ConsistencyFinding[] {
  const S = sectionRange(L, /^\d+ · Google search/, [/^\d+ · /, /^Part 2/]);
  const at = S.indexOf("Google results by page");
  if (at < 0) return [];
  const n = (re: RegExp) => { const i = S.findIndex((l, k) => re.test(l) && /^[\d,]+$/.test(S[k + 1] ?? "")); return i < 0 ? null : toNum(S[i + 1]); };
  const tClicks = n(/^Clicks$/), tShown = n(/^Times shown$/);
  const heads = ["Page", "Clicks", "Times shown", "Clicked", "Average place"].filter((h) => S.slice(at + 1, at + 7).includes(h));
  const w = heads.length;
  const rows: string[][] = [];
  for (let i = at + 1 + w; i + w <= S.length && /^[\d,]+$/.test(S[i + 1] ?? ""); i += w) rows.push(S.slice(i, i + w));
  const col = (name: string) => heads.indexOf(name);
  const out: ConsistencyFinding[] = [];
  const said = S.some((l) => /counts each page on its own/.test(l));
  const clicks = rows.reduce((a, r) => a + (col("Clicks") >= 0 ? toNum(r[col("Clicks")]) : 0), 0);
  if (tClicks != null && col("Clicks") >= 0 && clicks > tClicks && !said) out.push({ where: SEC.search, what: `The pages add up to ${clicks} clicks and the site total is ${tClicks}, and the page does not say pages are counted on their own.` });
  if (tShown != null && col("Times shown") >= 0) for (const r of rows) if (toNum(r[col("Times shown")]) > tShown) out.push({ where: SEC.search, what: `"${r[0]}" is shown ${r[col("Times shown")]} times, more than the whole site (${tShown}).` });
  return out;
}

/**
 * FIX 19 item 2 (R4): "Searches for your services fell from A to B clicks" is read off the Top searches table: B is the sum of the printed rows the report classes as services
 * (the shop's-name sentence, the rows it classes as the shop's name), and every printed row must carry a class, or the reader counts the unclassed ones as services.
 */
function clickSplit({ L, T, r, pres }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const said = [...T.matchAll(/Searches for your (shop's name|services) (?:fell|rose) from ([\d,]+) to ([\d,]+) clicks/g)];
  if (!said.length) return out;
  const h = L.findIndex((l, k) => l === "Search" && L[k + 1] === "Clicks" && L[k + 2] === "Times shown");
  if (h < 0) { out.push({ where: SEC.honest, what: `The honest part splits clicks into the shop's name and services, but the Top searches table is not on the page to check it against.` }); return out; }
  const rows: { q: string; clicks: number }[] = [];
  for (let k = h + 4; k + 3 < L.length && /^[\d,]+$/.test(L[k + 1]) && /^[\d,]+$/.test(L[k + 2]); k += 4) rows.push({ q: L[k], clicks: toNum(L[k + 1]) });
  const data = (pres ?? r)?.search?.topQueries ?? [];
  const cls = (q: string): "brand" | "service" | null => { const d = data.find((x) => x.query.toLowerCase().trim() === q.toLowerCase().trim()); return !d ? null : d.branded || d.brandClass === "brand" ? "brand" : d.brandClass === "non-brand" ? "service" : null; };
  const unclassed = rows.filter((x) => !cls(x.q));
  if (unclassed.length) out.push({ where: SEC.honest, what: `The honest part splits clicks into the shop's name and services, but ${unclassed.length} search${unclassed.length === 1 ? "" : "es"} in the Top searches table (${unclassed.slice(0, 2).map((x) => `"${x.q}"`).join(", ")}) belong to neither, so the table does not give that split. Take the split out.` });
  else for (const m of said) {
    const kind = m[1] === "services" ? "service" : "brand", got = rows.filter((x) => cls(x.q) === kind).reduce((n, x) => n + x.clicks, 0);
    if (got !== toNum(m[3])) out.push({ where: SEC.honest, what: `"Searches for your ${m[1]}" says ${m[3]} clicks this month; the Top searches table adds up to ${got} for them.` });
  }
  return out;
}

/**
 * FIX 19 item 5: a "Service in City" row of Results by service and city reads the plain "service city" search when that search is tracked and has a reading; the Based on
 * column may name another search only when the exact one is not tracked (808: "Auto detailing in Hilo #3" from "car detailing prices hilo" while "auto detailing hilo" is
 * tracked and Not in top 20).
 */
function exactSearch({ L, r, pres }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const S = sectionRange(L, /^\d+ · Search results/, [/^\d+ · /, /^Part \d/]);
  const kws = (pres ?? r)?.rankings?.keywords ?? [];
  if (!S.length || !kws.length) return out;
  const read = (k: (typeof kws)[number]) => positionText(k.google.end, k.measurements?.google, k.computerRead !== false) !== "Not checked" || positionText(k.map.end, k.measurements?.map, k.mapRead !== false) !== "Not checked";
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  S.forEach((l, k) => {
    const m = /^(.+?) in ([A-Za-z .'-]+)$/.exec(l);
    if (!m || /^(?:Service|Google|Based on|Results by service and city)$/.test(l)) return;
    const based = [S[k + 1], S[k + 2], S[k + 3], S[k + 4]].find((x) => x?.startsWith("“"));
    const used = based ? /^“([^”]+)”/.exec(based)?.[1]?.toLowerCase().replace(/\s+\(.*\)$/, "").trim() : null;
    if (!used) return;
    const re = new RegExp(`^${esc(m[1].toLowerCase())}(?: in)? ${esc(m[2].toLowerCase())}(?: [a-z]{2})?$`);
    const exact = kws.find((x) => re.test(x.keyword.toLowerCase().trim().replace(/\s+/g, " ")) && read(x));
    if (exact && exact.keyword.toLowerCase().trim() !== used) out.push({ where: SEC.results, what: `"${l}" is read from "${used}", but the plain search "${exact.keyword}" is tracked and has a reading. Read the row from "${exact.keyword}".` });
  });
  return out;
}

/**
 * FIX 20 (2026-11-16 re-check of FIX 19): labels and pointers the page must keep true.
 *  1. "shown in the Google details" points to a section the page does not have ("What Google sent you" is the real one).
 *  2. A row "service (City)" reads like the search "service city" when that row is in the same table: the plain service checked from a city says "(checked from City)".
 *  3. A work line "started checking ... <Month Year>" is dated by when checking began: a first look says "Tracking since <Month Year>", so the line cannot be dated earlier.
 *  4. "checked both months" needs readings from two months: a starting-month report has only the month's own readings.
 *  8. "Each tracking check has a date" over a table that shows no dates.
 */
function fix20Text({ L, r }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const has = (re: RegExp) => L.some((l) => re.test(l));
  if (has(/\bshown in the Google details\b/) && !has(/^\d+ · Google details$/)) out.push({ where: SEC.wins, what: `A win says "The change is shown in the Google details", and the report has no such section. Say "The change is shown in ${SEC.search}." or take the sentence out.` });
  const rows = new Set(L.map((l) => l.trim().toLowerCase()));
  for (const l of new Set(L)) {
    const m = /^([a-z][a-z ]+) \(([A-Z][A-Za-z .]+)\)$/.exec(l.trim());
    if (m && rows.has(`${m[1]} ${m[2].toLowerCase()}`)) out.push({ where: SEC.rankings, what: `"${l}" reads like the search "${m[1]} ${m[2].toLowerCase()}", which is also a row here. Label the plain service "${m[1]} (checked from ${m[2]})", or take one of the two rows out.` });
  }
  const tracked = L.map((l) => new RegExp(`\\bTracking since ((?:${MONTHS}) \\d{4})`).exec(l)?.[1]).find(Boolean);
  const start = tracked ? L.find((l) => /started checking where you show up/.test(l) && !l.includes(tracked)) : undefined;
  const dated = start ? new RegExp(`((?:${MONTHS}) \\d{4})(?: to [A-Za-z]+(?: \\d{4})?)?$`).exec(start)?.[1] : undefined;
  if (start && dated && dated !== tracked) out.push({ where: "Progress We Made For You", what: `"${clip(start, 90)}" is dated ${dated}, and the cover says "Tracking since ${tracked}". Say only "Saved your starting point." for ${dated}, or date the checking ${tracked}.` });
  const startNote = L.find((l) => new RegExp(`^(?:${MONTHS}) \\d{4} is your starting month`).test(l));
  const both = L.find((l) => /\bchecked both months\b/.test(l));
  if (both && startNote && r && startNote.startsWith(r.monthLabel)) out.push({ where: SEC.honest, what: `"${clip(both, 80)}" says the searches were checked in two months, and the page says "${clip(startNote, 50)}": every reading is from the starting month. Say "read at both times", or take the from-number out.` });
  // 5. the honest part quotes a Next priority: the words must be on the page in Next priorities
  const nextText = sectionRange(L, /^\d+ · Next$/, [/^\d+ · /, /^Part \d/]).join(" ");
  for (const l of L) { const q = /This is in Next priorities: (.+?[.!?])(?:\s|$)/.exec(l)?.[1]; if (q && nextText && !nextText.includes(q)) out.push({ where: SEC.honest, what: `"What we do" quotes the Next priority "${clip(q, 90)}", and Next priorities does not say it in those words. Quote the priority as Next priorities prints it.` }); }
  const rk = sectionRange(L, /^\d+ · Google results/, [/^\d+ · /, /^Part \d/]);
  const dateLine = rk.find((l) => /\bEach (?:tracking )?check has a date\b/.test(l));
  if (dateLine && !rk.some((l) => /^(?:Date|Checked|Checked on|Day)$/.test(l))) out.push({ where: SEC.rankings, what: `"${clip(dateLine.slice(dateLine.indexOf("Each"), dateLine.indexOf("Each") + 60))}" is printed above a table with no dates. Take that sentence out of the rank table's intro (Report words → Where you show up on Google), or add the check dates.` });
  return out;
}

/**
 * FIX 21 (data check of maps, ranks and AI):
 *  - the grid legend says "not in top N", never "not yet" (a checked spot that found nothing is not a spot nobody checked);
 *  - every grid the client has for the month is drawn unless the report's own choices narrow them (the old 4-grid cap skewed the grid %, Strongest/Weakest and visibility);
 *  - a grid imported from another tool says so on the page.
 */
function fix21Text({ L, r, pres }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  if (L.some((l) => /^Colors:.*\bnot yet\b/.test(l))) out.push({ where: SEC.map, what: `The map legend says "not yet" for a grey spot. A spot where the shop was not found reads "not in top 20" (or 100 for a deeper scan).` });
  const grid = (pres ?? r)?.local?.grid;
  // (only a report built with FIX 21's rules says so: it carries the client's zone; one built before drew at most 4 grids and is rebuilt, not blocked)
  if (grid && (pres ?? r)?.local?.zone) {
    const drawn = new Set((grid.pictures ?? []).map((p) => p.keyword.trim().toLowerCase()));
    const sel = r?.custom?.selection?.mapGrid;
    const missing = (grid.rows ?? []).filter((x) => !drawn.has(x.keyword.trim().toLowerCase()) && (!grid.month || x.scannedOn.slice(0, 7) === grid.month));
    if (missing.length && drawn.size && !sel?.include?.length && !sel?.exclude?.length && !sel?.limit) out.push({ where: SEC.map, what: `${missing.length} grid${missing.length === 1 ? "" : "s"} scanned this month ${missing.length === 1 ? "is" : "are"} not drawn (${missing.slice(0, 3).map((x) => x.keyword).join(", ")}). The grid %, Strongest/Weakest and visibility must be worked out over every grid shown: draw them, or choose which grids to show in the report's map grid choices.` });
    for (const p of grid.pictures ?? []) if (p.now.source && !L.some((l) => l.includes(`${p.now.size}×${p.now.size}`) && /BrightLocal|imported|import/i.test(l)) && /^brightlocal$/i.test(p.now.source)) { out.push({ where: SEC.map, what: `The grid for "${p.keyword}" is an import from BrightLocal and the page does not say so. Label it "BrightLocal · ${p.now.size}×${p.now.size}".` }); break; }
  }
  return out;
}

const CHECKS: [string, (c: Ctx) => ConsistencyFinding[]][] = [
  ["impossible change", impossibleChange],
  ["map top 3", mapTop3],
  ["service ranks", serviceRanks],
  ["wins", winsVsTables],
  ["lead pages", leadPages],
  ["clicks", clicks],
  ["leads", leads],
  ["visibility", visibility],
  ["page 1", page1],
  ["score fits cards", scoreFitsCards],
  ["map grid", mapGrid],
  ["map section", mapSection],
  ["grid counts", gridCounts],
  ["AI", ai],
  ["listing", listing],
  ["tiny drop", tinyDrop],
  ["listing section", listingSection],
  ["page integrity", pageIntegrity],
  ["AI rivals", aiRivalRows],
  ["honest part", honestPart],
  ["priority copy", priorityCopy],
  ["AI in a report without AI", aiInNoAiReport],
  ["wording", wording],
  ["story", ({ L, rawHead }) => storyFindings(L, rawHead)],
  ["small things", smallThings],
  ["page rows vs totals", pageRowsVsTotals],
  ["click split", clickSplit],
  ["exact search", exactSearch],
  ["FIX 20 labels", fix20Text],
  ["FIX 21 maps", fix21Text],
];

/**
 * Every place the finished report disagrees with itself. `html` is the printed page, `report` the data it was drawn from (optional: without it only the printed
 * text is compared). `aiInReport` overrides what the package says (a test, or a caller that knows).
 */
function runChecks(report: ClientReport | null | undefined, html: string, o: { aiInReport?: boolean } = {}): ConsistencyFinding[] {
  const L = printedLines(html);
  // the headline as the page reads it (the phone view re-syncs its numbers; an AI-free package has its AI sentences taken out), not the stored line
  let shownHeadline = report?.headline ?? [];
  let pres: ClientReport | undefined;
  try { if (report) { pres = presentedReport(report); shownHeadline = pres.headline ?? shownHeadline; } } catch { /* the stored lines are read instead */ }
  const head = shownHeadline.map((l) => String(l));
  const aiOn = o.aiInReport ?? !(report?.aiOff === true || report?.marketShare?.aiFree === true || (report ? aiInReportOf(report.clientPackage) === false : false));
  const ctx: Ctx = { L, T: `${L.join("\n")}\n${head.join("\n")}`, head, rawHead: (report?.headline ?? []).map((l) => String(l)), r: report ?? undefined, ...(pres ? { pres } : {}), aiOn };
  const all: ConsistencyFinding[] = [];
  for (const [name, check] of CHECKS) {
    try {
      all.push(...check(ctx));
    } catch (e) {
      all.push({ where: "The consistency check", what: `The ${name} check could not run (${(e as Error)?.message ?? e}), so this report cannot be shown to agree with itself.` });
    }
  }
  const seen = new Set<string>();
  return all.filter((f) => { const k = `${f.where}|${f.what}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const plain = ({ where, what }: ConsistencyFinding): ConsistencyFinding => ({ where, what });
/** What disagrees: these stop Approve. */
export function consistencyFindings(report: ClientReport | null | undefined, html: string, o: { aiInReport?: boolean } = {}): ConsistencyFinding[] {
  return runChecks(report, html, o).filter((f) => !f.note).map(plain);
}
/** What is worth a look but does not stop Approve (FIX 17 stage 8). */
export function consistencyNotes(report: ClientReport | null | undefined, html: string, o: { aiInReport?: boolean } = {}): ConsistencyFinding[] {
  return runChecks(report, html, o).filter((f) => f.note).map(plain);
}
/** The result stored with a draft (the checks run once; `notes` is left out when there are none, so a stored result of a clean draft keeps its shape). */
export function consistencyOf(report: ClientReport | null | undefined, html: string, o: { aiInReport?: boolean } = {}): Consistency {
  const all = runChecks(report, html, o);
  const notes = all.filter((f) => f.note).map(plain);
  return { version: CONSISTENCY_VERSION, findings: all.filter((f) => !f.note).map(plain), ...(notes.length ? { notes } : {}) };
}

/** "Numbers disagree: <where>" for the Reports screen, the approval refusal and Slack: the distinct places, in order. */
export const disagreementWhere = (findings: readonly ConsistencyFinding[]): string => [...new Set(findings.map((f) => f.where))].join("; ");
