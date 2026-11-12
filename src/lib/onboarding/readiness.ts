// ---------------------------------------------------------------------------
// "Tracking ready" (docs/ONBOARDING-PLAN.md Part 1): the 14 things that must be in place for a client BEFORE any PR, link or site work,
// so the result of that work can be measured. Each is read from what RankLens stores (never ticked by hand), and "switched on" is not
// enough where the plan says so: a first stored result is the "before" every report measures against.
//
// This file is the rule. `Facts` is plain data the server gathers from its stores (server/onboardingStatus.mjs); `computeReadiness` turns
// it into the items. Pure: the server, the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { NO_RESULTS_RETRY_DAYS, shortDay } from "../grid/noResults.ts";

export type ItemKey =
  | "gsc"
  | "start"
  | "pin"
  | "services"
  | "rankings"
  | "maps"
  | "cities"
  | "competitors"
  | "grid"
  | "gbp"
  | "ai"
  | "aiKeywords"
  | "demand"
  | "ga4";

export type ItemStatus = "done" | "missing" | "waiting_first_data" | "not_needed";

/** Where "Set it up" goes: a screen (ViewKey in src/store/appState.tsx) and, where it has one, its tab. */
export interface SetupTarget {
  view: string;
  tab?: string;
}

export interface ReadinessItem {
  key: ItemKey;
  /** 1 to 14, the plan's numbering. */
  n: number;
  label: string;
  status: ItemStatus;
  /** One plain sentence: what is there, or what is missing. */
  detail: string;
  /** False for Google Analytics: recommended, not required (Kalraj, 2026-10-22). */
  required: boolean;
  /** What the switch costs a month as it is set now (USD), when it has a price and is on. */
  monthlyCost?: number;
  setup: SetupTarget;
}

/** One ACTIVE tracked keyword (a filed one, status "retired", is not tracked and is not in this list). */
export interface KeywordFact {
  query: string;
  tier?: string;
  pageUrl?: string;
  tags?: string[];
  /** The map-pack businesses chosen for it. */
  mapCompetitors: number;
  /** Its own schedule says "off". */
  scheduleOff?: boolean;
  /** A good Google check is stored for it. */
  checked: boolean;
  /** A good Maps check is stored for it (missing on facts made before 2026-11-02: read as unknown, not as missing). */
  mapsChecked?: boolean;
  /** A volume was ASKED for it: a row is stored, with a number or with "no data at Google" (that answer is final, asking again gives the same). */
  hasVolume: boolean;
  /** The stored volume has a number (missing on facts made before 2026-11-02: read as the same as `hasVolume`). */
  hasVolumeNumber?: boolean;
  /** The newest good Google check came back with NO organic results (ms of that check): a known, final answer, kept; asking again buys the same nothing. */
  noGoogleResults?: number;
}

export interface Facts {
  gsc: { property: boolean; tracked: boolean; firstDay: string | null };
  /** The start day (yyyy-mm-dd) or "". `baseline`: the frozen "before" for that day is stored. */
  start: { day: string; baseline: boolean };
  pin: { confirmed: boolean; suggested: boolean };
  services: { name: string; url?: string; core?: boolean; mainKeyword?: string }[];
  /** Every active tracked keyword. */
  keywords: KeywordFact[];
  rank: { on: boolean };
  maps: { on: boolean; results: number };
  /** Location pages the site has, and the city keywords (any state) on them. */
  cities: { locationPages: number; filed: number; tracked: number; trackedChecked: number; qualified: number };
  /** Website competitors chosen (the client's list, plus any chosen on a keyword). */
  competitorDomains: number;
  grid: {
    scheduled: number;
    scans: number;
    /**
     * Each scheduled keyword and whether it has a good scan stored (missing on older facts: any one scan anywhere reads as done, as before).
     * `noResults`: its newest scan says Google Maps lists no businesses for it (ms of that scan): an answer, not a wait (src/lib/grid/noResults.ts).
     */
    scheduledKeywords?: { keyword: string; scanned: boolean; noResults?: number }[];
  };
  /** `ownRead`: the client's OWN profile is among the reads (missing: unknown, as before; false = only other businesses' profiles, e.g. competitors', were read). */
  gbp: { on: boolean; reads: number; ownRead?: boolean; /** The client's own profile was read and DataForSEO had no data for it (ms of that read, and why): final, not asked again for 30 days. */ ownNoData?: { at: number; reason: string } };
  ai: { prompts: number; on: boolean; answers: number };
  aiKeywords: { on: boolean; answers: number };
  volumes: { on: boolean };
  ga4: boolean;
  /** Monthly cost of each switch as set (USD), for the items that have one. */
  costs?: Partial<Record<ItemKey, number>>;
}

export const ITEM_LABEL: Record<ItemKey, string> = {
  gsc: "Search Console",
  start: "Start date and baseline",
  pin: "Shop pin",
  services: "Services and Core",
  rankings: "Google rankings",
  maps: "Google Maps",
  cities: "City keywords",
  competitors: "Competitors",
  grid: "Map grid",
  gbp: "Business Profile",
  ai: "AI visibility",
  aiKeywords: "AI per keyword",
  demand: "Demand",
  ga4: "Google Analytics",
};

export const ITEM_KEYS: readonly ItemKey[] = ["gsc", "start", "pin", "services", "rankings", "maps", "cities", "competitors", "grid", "gbp", "ai", "aiKeywords", "demand", "ga4"];

/** Where each item is set up: the screen and tab. */
export const ITEM_SETUP: Record<ItemKey, SetupTarget> = {
  gsc: { view: "imports", tab: "gsc" },
  start: { view: "client", tab: "business" },
  pin: { view: "client", tab: "location" },
  services: { view: "client", tab: "services" },
  rankings: { view: "ranktracker", tab: "setup" },
  maps: { view: "ranktracker", tab: "setup" },
  cities: { view: "client", tab: "areas" },
  competitors: { view: "competitors", tab: "competitors" },
  grid: { view: "local", tab: "grid" },
  gbp: { view: "local", tab: "profile" },
  ai: { view: "ai", tab: "prompts" },
  aiKeywords: { view: "ai", tab: "keywords" },
  demand: { view: "ranktracker", tab: "setup" },
  ga4: { view: "imports", tab: "gsc" },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[], max = 3) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);
const keyOf = (q: string) => q.trim().replace(/\s+/g, " ").toLowerCase();

type Verdict = { status: ItemStatus; detail: string };

function gsc(f: Facts): Verdict {
  if (!f.gsc.property) return { status: "missing", detail: "Search Console is not connected. Only Kalraj connects it (Imports)." };
  if (!f.gsc.tracked) return { status: "missing", detail: "The Search Console property is set but its history is not being stored. Switch it on in Imports." };
  if (!f.gsc.firstDay) return { status: "waiting_first_data", detail: "Connected; no days are stored yet. The first download is running." };
  return { status: "done", detail: `Connected; history stored from ${f.gsc.firstDay}.` };
}

function start(f: Facts): Verdict {
  if (!f.start.day) return { status: "missing", detail: "No start date. Set the day the SEO work began (Client → Business)." };
  if (!f.start.baseline) return { status: "waiting_first_data", detail: `Start date ${f.start.day} is set; its baseline (the frozen "before" picture) is not written yet.` };
  return { status: "done", detail: `Started ${f.start.day}; the baseline is written.` };
}

function pin(f: Facts): Verdict {
  if (f.pin.confirmed) return { status: "done", detail: "The shop pin is confirmed." };
  if (f.pin.suggested) return { status: "missing", detail: "A pin was found from the shop's Google listing but is not confirmed yet (Client → Location)." };
  return { status: "missing", detail: "No shop pin. Find it from the Google listing and confirm it (Client → Location)." };
}

/** The main keywords of the Core services (lower-cased). */
const coreMains = (f: Facts) => f.services.filter((s) => s.core && s.mainKeyword).map((s) => keyOf(s.mainKeyword as string));

function services(f: Facts): Verdict {
  const withPage = f.services.filter((s) => s.url);
  if (!f.services.length) return { status: "missing", detail: "No services filed. Add each service and its page (Client → Services)." };
  if (!withPage.length) return { status: "missing", detail: `${plural(f.services.length, "service")} filed, none with a page.` };
  const core = f.services.filter((s) => s.core);
  if (!core.length) return { status: "missing", detail: "No Core service picked. Kalraj picks the 2 or 3 the client most wants to win." };
  const noMain = core.filter((s) => !s.mainKeyword).map((s) => s.name);
  if (noMain.length) return { status: "missing", detail: `No main keyword for ${list(noMain)}.` };
  return { status: "done", detail: `${plural(f.services.length, "service")} filed; ${plural(core.length, "Core service")}, each with a main keyword.` };
}

function rankings(f: Facts): Verdict {
  const kws = f.keywords;
  if (!kws.length) return { status: "missing", detail: "No keywords are tracked. Switch tracking on for the service keywords (Client → Services → Track)." };
  const tracked = new Set(kws.map((k) => keyOf(k.query)));
  const untrackedMains = f.services.filter((s) => s.core && s.mainKeyword && !tracked.has(keyOf(s.mainKeyword))).map((s) => s.mainKeyword as string);
  if (untrackedMains.length) return { status: "missing", detail: `The main keyword is not tracked: ${list(untrackedMains)}.` };
  if (!f.rank.on) return { status: "missing", detail: `${plural(kws.length, "keyword")} tracked, but the check schedule is off (SERP Tracker → Tracking setup).` };
  const due = kws.filter((k) => !k.scheduleOff);
  const waiting = due.filter((k) => !k.checked);
  if (waiting.length) return { status: "waiting_first_data", detail: `${due.length - waiting.length} of ${due.length} tracked keywords have a first Google check stored; ${list(waiting.map((k) => k.query))} still waiting.` };
  const empty = kws.filter((k) => k.noGoogleResults != null);
  const note = empty.length ? ` No Google results for ${list(empty.map((k) => `"${k.query}"`))} (checked ${shortDay(Math.max(...empty.map((k) => k.noGoogleResults as number)))}): a known answer, kept; do not check it again.` : "";
  return { status: "done", detail: `${plural(due.length, "tracked keyword")}, each with a stored Google check.${note}` };
}

function maps(f: Facts): Verdict {
  if (!f.maps.on) return { status: "missing", detail: "Google Maps checks are off (SERP Tracker → Tracking setup)." };
  if (!f.maps.results) return { status: "waiting_first_data", detail: "Maps checks are on; no Maps result is stored yet." };
  // Every tracked keyword, like the Google checks: "18 keywords with a result" read as done while 9 new ones had none (407, 2026-11-02).
  const due = f.keywords.filter((k) => !k.scheduleOff && k.mapsChecked !== undefined);
  const waiting = due.filter((k) => !k.mapsChecked);
  if (waiting.length) return { status: "waiting_first_data", detail: `${due.length - waiting.length} of ${due.length} tracked keywords have a Maps result stored; ${list(waiting.map((k) => k.query))} still waiting.` };
  return { status: "done", detail: due.length ? `Maps checks are on; all ${plural(due.length, "tracked keyword")} have a stored Maps result.` : `Maps checks are on; ${plural(f.maps.results, "keyword")} with a stored Maps result.` };
}

function cities(f: Facts): Verdict {
  const c = f.cities;
  if (!c.locationPages) return { status: "not_needed", detail: "The site has no location pages, so there are no city keywords to set up." };
  if (!c.filed) return { status: "missing", detail: `${plural(c.locationPages, "location page")}, no city keywords filed on them (Client → Service areas).` };
  if (!c.tracked) return { status: "missing", detail: `${plural(c.filed, "city keyword")} filed, none tracked yet: run the live top-50 check and track the ones that pass.` };
  if (!c.qualified) return { status: "missing", detail: "No live top-50 check is stored for the city keywords. Run it before tracking them." };
  if (c.trackedChecked < c.tracked) return { status: "waiting_first_data", detail: `${c.trackedChecked} of ${c.tracked} tracked city keywords have a first check stored.` };
  return { status: "done", detail: `${plural(c.filed, "city keyword")} filed and live-checked; ${c.tracked} tracked.` };
}

function competitors(f: Facts): Verdict {
  if (!f.competitorDomains) return { status: "missing", detail: "No website competitors chosen (Competitors)." };
  const mains = coreMains(f);
  const byKey = new Map(f.keywords.map((k) => [keyOf(k.query), k]));
  if (mains.length) {
    const without = f.services.filter((s) => s.core && s.mainKeyword && !(byKey.get(keyOf(s.mainKeyword))?.mapCompetitors ?? 0)).map((s) => s.mainKeyword as string);
    if (without.length) return { status: "missing", detail: `Website competitors chosen (${f.competitorDomains}); no map competitors on ${list(without)}.` };
    return { status: "done", detail: `${plural(f.competitorDomains, "website competitor")}; map competitors set on ${plural(mains.length, "main keyword")}.` };
  }
  if (!f.keywords.some((k) => k.mapCompetitors > 0)) return { status: "missing", detail: `Website competitors chosen (${f.competitorDomains}); no map competitors on any keyword.` };
  return { status: "done", detail: `${plural(f.competitorDomains, "website competitor")} and map competitors chosen.` };
}

function grid(f: Facts): Verdict {
  if (!f.grid.scheduled) return { status: "missing", detail: "No keyword is scheduled on the map grid (Map grid)." };
  const sk = f.grid.scheduledKeywords;
  // Google Maps listing nothing for a keyword is an ANSWER (it is stored, dated, and not scanned again for 90 days): it counts as answered. When EVERY
  // scheduled keyword is like that, nothing will ever arrive by waiting: a person has to pick a keyword that shows on Maps.
  const empty = sk?.filter((k) => !k.scanned && k.noResults != null) ?? [];
  const emptyWords = (xs: typeof empty) => list(xs.map((k) => `"${k.keyword}"`));
  const emptyDay = empty.length ? shortDay(Math.max(...empty.map((k) => k.noResults as number))) : "";
  if (sk?.length && empty.length === sk.length) return { status: "missing", detail: `Pick a grid keyword that shows on Maps: Google Maps lists no businesses for ${emptyWords(empty)} (checked ${emptyDay}), so there is nothing to scan. It is not scanned again for ${NO_RESULTS_RETRY_DAYS} days.` };
  if (!f.grid.scans && !empty.length) return { status: "waiting_first_data", detail: `${plural(f.grid.scheduled, "keyword")} scheduled; no scan is stored yet.` };
  // EVERY scheduled keyword needs its own first scan: "done" on any one scan anywhere left a client with 6 of 8 scheduled keywords scanned reading
  // as set up, and the "before" picture of the other two was never taken.
  if (sk?.length) {
    const waiting = sk.filter((k) => !k.scanned && k.noResults == null);
    if (waiting.length) return { status: "waiting_first_data", detail: `${sk.length - waiting.length - empty.length} of ${sk.length} scheduled keywords have a scan${empty.length ? ` (${empty.length} with no Maps results)` : ""}; ${list(waiting.map((k) => k.keyword))} still waiting.` };
  }
  const note = empty.length ? ` No Maps results for ${emptyWords(empty)} (checked ${emptyDay}); not scanned again for ${NO_RESULTS_RETRY_DAYS} days.` : "";
  return { status: "done", detail: `${plural(f.grid.scheduled, "keyword")} scheduled; ${plural(f.grid.scans, "scan")} stored.${note}` };
}

function gbp(f: Facts): Verdict {
  if (!f.gbp.on) return { status: "missing", detail: "Business Profile tracking is off (Map grid → Business Profile)." };
  // DataForSEO had no profile data for the client's own listing: a known, dated answer (not asked again for 30 days), not a wait.
  if (!f.gbp.reads && f.gbp.ownNoData) return { status: "done", detail: `Tracking is on; no Business Profile data for the client's own listing (read ${shortDay(f.gbp.ownNoData.at)}: ${f.gbp.ownNoData.reason}). A known answer, not asked again for 30 days.` };
  if (!f.gbp.reads) return { status: "waiting_first_data", detail: "Business Profile tracking is on; the first read (profile, reviews, posts) is not stored yet." };
  // A competitor's profile read first is not the client's "before": the client's OWN profile has to be among the reads (unknown = as before).
  if (f.gbp.ownRead === false) return { status: "waiting_first_data", detail: `Tracking is on; ${plural(f.gbp.reads, "profile")} read (competitors), but not the client's own yet.` };
  return { status: "done", detail: `Tracking is on; ${plural(f.gbp.reads, "profile")} read and stored.` };
}

function ai(f: Facts): Verdict {
  if (!f.ai.prompts) return { status: "missing", detail: "No AI prompts set (AI visibility → Prompts)." };
  if (!f.ai.on) return { status: "missing", detail: `${plural(f.ai.prompts, "prompt")} set, but AI tracking is off.` };
  if (!f.ai.answers) return { status: "waiting_first_data", detail: "AI tracking is on; the first cycle of answers is not stored yet." };
  return { status: "done", detail: `${plural(f.ai.prompts, "prompt")}, tracking on, ${plural(f.ai.answers, "answer")} stored.` };
}

function aiKeywords(f: Facts): Verdict {
  if (!f.aiKeywords.on) return { status: "missing", detail: "AI for each keyword is off (AI visibility → Keywords)." };
  if (!f.aiKeywords.answers) return { status: "waiting_first_data", detail: "AI for each keyword is on; the first read is not stored yet." };
  return { status: "done", detail: `On; ${plural(f.aiKeywords.answers, "keyword answer")} stored.` };
}

function demand(f: Facts): Verdict {
  const kws = f.keywords;
  // "Asked" is what counts: Google answering "no data" for a keyword (nobody searches it enough to show) is a final answer, and the screens (Market's
  // coverage) say so. Waiting for a number that will never come would hold the client "not ready" forever.
  const have = kws.filter((k) => k.hasVolume);
  if (!kws.length) return { status: "missing", detail: "No tracked keywords to read volumes for." };
  if (!f.volumes.on && !have.length) return { status: "missing", detail: "Keyword volumes are off (SERP Tracker → Tracking setup)." };
  const withNumber = kws.filter((k) => (k.hasVolumeNumber ?? k.hasVolume) && k.hasVolume).length;
  const noData = have.length - withNumber;
  if (have.length < kws.length) return { status: "waiting_first_data", detail: `${have.length} of ${kws.length} tracked keywords asked${have.length ? ` (${withNumber} with a number${noData ? `, ${noData} no search volume` : ""})` : ""}; ${list(kws.filter((k) => !k.hasVolume).map((k) => k.query))} still to ask.` };
  return { status: "done", detail: noData ? `All ${kws.length} tracked keywords asked: ${withNumber} with a number, ${noData} no search volume (Google has no number for ${noData === 1 ? "it" : "them"}: a final answer, do not ask again).` : `Volumes stored for all ${kws.length} tracked keywords.` };
}

function ga4(f: Facts): Verdict {
  return f.ga4 ? { status: "done", detail: "Google Analytics is connected." } : { status: "missing", detail: "Google Analytics is not connected. Recommended, not required; only Kalraj connects it (Imports)." };
}

const RULES: Record<ItemKey, (f: Facts) => Verdict> = { gsc, start, pin, services, rankings, maps, cities, competitors, grid, gbp, ai, aiKeywords, demand, ga4 };

export interface Readiness {
  items: ReadinessItem[];
  /** Every required item is done (or not needed). Google Analytics never blocks. */
  ready: boolean;
  /** The required items not done, with what is missing. */
  missing: ReadinessItem[];
  /** Items done or not needed, out of 14. */
  doneCount: number;
  total: number;
}

export function computeReadiness(f: Facts): Readiness {
  const items: ReadinessItem[] = ITEM_KEYS.map((key, i) => {
    const v = RULES[key](f);
    const cost = f.costs?.[key];
    return { key, n: i + 1, label: ITEM_LABEL[key], status: v.status, detail: v.detail, required: key !== "ga4", ...(cost != null && cost > 0 ? { monthlyCost: cost } : {}), setup: ITEM_SETUP[key] };
  });
  const satisfied = (it: ReadinessItem) => it.status === "done" || it.status === "not_needed";
  const missing = items.filter((it) => it.required && !satisfied(it));
  return { items, ready: missing.length === 0, missing, doneCount: items.filter(satisfied).length, total: items.length };
}

/** "Search Console, Map grid and 2 more" for a banner or a refusal. */
export function missingLabels(missing: readonly { label: string }[], max = 4): string {
  const names = missing.map((m) => m.label);
  return names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
