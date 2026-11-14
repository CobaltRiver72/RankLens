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
import { aiInReportOf } from "../packages/model.ts";
import { hasAiTrace } from "./aiOff.ts";
import type { ClientReport } from "./monthly.ts";

/** Bumped when the checks change: a stored result of an older version is worked out again (the build keeps no stale "no findings"). */
export const CONSISTENCY_VERSION = 1;

export interface ConsistencyFinding {
  /** The section(s) that disagree, in the words the page uses ("Your core services and Results by service and city"). */
  where: string;
  /** What disagrees, as a plain sentence ("Your core services says Window Tinting map #1; Results by service and city says #6"). */
  what: string;
}
/** What is stored with a draft: deterministic (no clock), so an unchanged draft is never written again. */
export interface Consistency {
  version: number;
  findings: ConsistencyFinding[];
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
    .replace(/<div class="win"[^>]*>[\s\S]*?<\/p><\/div>/g, (m) => `\n${m.replace(/<[^>]+>/g, " ")}\n`)
    .replace(BLOCK, "\n")
    .replace(/<[^>]+>/g, " ");
  const lines = `${title ? `${title}\n` : ""}${t}`.split("\n").map((l) => decode(l).replace(/[\s ]+/g, " ").trim());
  return lines.filter(Boolean);
}

/** The plain text a person would print: the lines joined. */
export const printedText = (html: string): string => printedLines(html).join("\n");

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

type Ctx = { L: string[]; T: string; head: string[]; r?: ClientReport; aiOn: boolean };

/** Rows of a table section as service → [Google cell, map cell] (the line after the name is Google, the one after that the map; the reference checker's rule). */
function serviceRows(S: string[]): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  S.forEach((l, k) => {
    if (k + 2 < S.length && /^(#\d+|Not)/.test(S[k + 1]) && !/^(#|Not|Service|Google|AI)/.test(l)) out.set(l, [S[k + 1], S[k + 2]]);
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

/** Map top 3 counts: the headline, the honest part and the Google results table must say one number (one definition of "top 3 on the map"). */
function mapTop3({ L, T }: Ctx): ConsistencyFinding[] {
  // (the reference checker's "searches?" misses the singular "1 search reached"; this reads both)
  const hl = /(\d+) search(?:es)? reached the top 3 on the Google map/.exec(T);
  const ho = /Top 3 on the Google map: (\d+), from (\d+)/.exec(T);
  const rs: Reading[] = [];
  if (hl) rs.push({ at: SEC.headline, value: Number(hl[1]) });
  if (ho) rs.push({ at: SEC.honest, value: Number(ho[1]) });
  const f = disagree("Searches in the top 3 on the Google map", rs);
  if (!f) return [];
  const table = sectionRange(L, /^\d+ · Google results/, [/^\d+ · /]).filter((l) => /^(Top 3 on the map|Top shop on the map)/.test(l)).length;
  return [{ ...f, what: `${f.what} The Google results table shows ${table} search${table === 1 ? "" : "es"} in the top 3.` }];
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
    if (!keys.some((k) => res.get(k)![0] === g)) out.push({ where: `${SEC.core} and ${SEC.results}`, what: `${SEC.core} says ${svc} on Google ${g}; ${SEC.results} says "${keys[0]}" ${res.get(keys[0])![0]}.` });
    if (!keys.some((k) => res.get(k)![1] === m)) out.push({ where: `${SEC.core} and ${SEC.results}`, what: `${SEC.core} says ${svc} map ${m}; ${SEC.results} says "${keys[0]}" map ${res.get(keys[0])![1]}.` });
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
  for (const l of wins) {
    const m = /^\S+ (?:Top shop on the Google map|Top 3 on the Google map|First page of Google) (.+?): #(\d+) on (the Google map|Google)\.?$/.exec(l);
    if (!m) continue;
    const shown = m[1].trim(), name = shown.replace(/ \(search .*\)$/, "").toLowerCase(), want = `#${m[2]}`, onMap = m[3] === "the Google map";
    const col = onMap ? 1 : 0, place = onMap ? "on the Google map" : "on Google";
    for (const [src, D] of [[SEC.core, core], [SEC.results, res]] as const) {
      const service = name.split(" in ")[0];
      // a win that names its city is read against that city's row; a win with no city against any city row of the service
      const keys = [...D.keys()].filter((k) => (src === SEC.results && / in /.test(name) ? k.toLowerCase() === name : k.toLowerCase().startsWith(service) || service.startsWith(k.toLowerCase().split(" in ")[0])));
      if (!keys.length || keys.some((k) => D.get(k)![col] === want)) continue;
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
function visibility({ L, head, r }: Ctx): ConsistencyFinding[] {
  const out: ConsistencyFinding[] = [];
  const rs: Reading[] = [];
  const tile = tileLead(L, "Search visibility", /^(\d+(?:\.\d+)?) ?\/ ?100$/);
  if (tile) rs.push({ at: SEC.glance, value: Number(tile[1]) });
  for (const l of head) {
    const m = /^(?:Across your \d+ markets your search visibility|Your search visibility for .+?) is about (\d+(?:\.\d+)?) out of 100/.exec(l);
    if (m) rs.push({ at: SEC.headline, value: Number(m[1]) });
  }
  const o = r?.marketShare?.overall;
  if (o && typeof o.share === "number" && !r?.marketShare?.scorePending && rs.length) rs.push({ at: "The saved visibility score", value: o.share });
  const f = disagree("Search visibility", rs);
  if (f) out.push(f);
  if (o && ((typeof o.share === "number" && (o.share < 0 || o.share > 100)) || (typeof o.was === "number" && (o.was < 0 || o.was > 100)))) {
    out.push({ where: SEC.glance, what: `Search visibility is ${o.share} now and ${o.was} before, and a score is always between 0 and 100.` });
  }
  return out;
}

/** Page 1 share: the tile and the headline say one count (the card's % is printed from the phone view's own readings, so it is not recomputed here). */
function page1({ L, head }: Ctx): ConsistencyFinding[] {
  const rs: Reading[] = [...tileNumbers(L, ["Searches on page 1"], SEC.glance)];
  const hp = head.map((l) => /(\d+) of (?:the |your )?(\d+) searches (?:we track )?are (?:now )?on page 1/.exec(l)).find(Boolean);
  if (hp) rs.push({ at: SEC.headline, value: Number(hp[1]) });
  const f = disagree("Searches on page 1 of Google", rs);
  return f ? [f] : [];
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
  const ps = r?.ai?.platforms;
  if (ps?.some((p) => p.named.of > 0) && pairs.length) pairs.push({ at: "The saved AI answers", hits: ps.reduce((n, p) => n + p.named.hits, 0), of: ps.reduce((n, p) => n + p.named.of, 0) });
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
  }
  const c = r?.gbp?.checklist;
  if (c && pairs.length) pairs.push({ at: "The saved listing checklist", x: c.done, y: c.total });
  if (pairs.length < 2 || pairs.every((p) => p.x === pairs[0].x && p.y === pairs[0].y)) return [];
  return [{ where: [...new Set(pairs.map((p) => p.at))].join(" and "), what: `Things the top shops have that you have too: ${pairs.map((p) => `${p.at} says ${p.x} of ${p.y}`).join("; ")}.` }];
}

/** "Most of the drop" for a drop of a click or two (Precision 137 to 136): below a real threshold the number held steady. */
function tinyDrop({ T }: Ctx): ConsistencyFinding[] {
  const m = /Clicks from Google fell from (\d+) to (\d+)\. Most of the drop/.exec(T);
  if (!m) return [];
  const a = Number(m[1]), b = Number(m[2]), lost = a - b;
  if (lost <= 3 || (lost < 10 && lost / a < 0.05)) return [{ where: SEC.honest, what: `The honest part says "Most of the drop" for a fall of ${lost} click${lost === 1 ? "" : "s"} (${a} to ${b}). Under 5% and under 10 clicks the number held steady.` }];
  return [];
}

/** An AI line in a report whose package has no AI: the headline too, hand-written or not. The opening note (general news about ChatGPT) and the shop's own name are not read. */
function aiInNoAiReport({ L, head, r, aiOn }: Ctx): ConsistencyFinding[] {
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
  for (const l of head) if (trace(l)) out.push({ where: SEC.headline, what: `This report's package has no AI, but the headline mentions AI: "${clip(l)}"` });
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
  ["map grid", mapGrid],
  ["AI", ai],
  ["listing", listing],
  ["tiny drop", tinyDrop],
  ["AI in a report without AI", aiInNoAiReport],
  ["wording", wording],
];

/**
 * Every place the finished report disagrees with itself. `html` is the printed page, `report` the data it was drawn from (optional: without it only the printed
 * text is compared). `aiInReport` overrides what the package says (a test, or a caller that knows).
 */
export function consistencyFindings(report: ClientReport | null | undefined, html: string, o: { aiInReport?: boolean } = {}): ConsistencyFinding[] {
  const L = printedLines(html);
  const head = (report?.headline ?? []).map((l) => String(l));
  const aiOn = o.aiInReport ?? !(report?.aiOff === true || report?.marketShare?.aiFree === true || (report ? aiInReportOf(report.clientPackage) === false : false));
  const ctx: Ctx = { L, T: `${L.join("\n")}\n${head.join("\n")}`, head, r: report ?? undefined, aiOn };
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

/** The result stored with a draft. */
export const consistencyOf = (report: ClientReport | null | undefined, html: string, o: { aiInReport?: boolean } = {}): Consistency => ({ version: CONSISTENCY_VERSION, findings: consistencyFindings(report, html, o) });

/** "Numbers disagree: <where>" for the Reports screen, the approval refusal and Slack: the distinct places, in order. */
export const disagreementWhere = (findings: readonly ConsistencyFinding[]): string => [...new Set(findings.map((f) => f.where))].join("; ");
