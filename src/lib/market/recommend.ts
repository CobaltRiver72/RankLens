// ---------------------------------------------------------------------------
// Recommended competitors per service (docs/PROMPT-COMP-RECOMMEND.md). An SEO picks the businesses that KEEP showing up across a service's
// important keywords, wherever a customer looks: Google's results, the 3-pack, Google Maps, the map grid and the AI answers. Not "the top 5
// of one keyword". There may be 3, there may be 10. RankLens holds all of it, so it recommends, with the reasons; the owner chooses.
//
//   recurrence   per place, the share of the service's tracked keywords where the business appears, each keyword counted by its weight
//                (main ★ x3, money x2, high priority x1.5, else 1, times a damped log of its searches when known)
//   places       Google results 1.0 · 3-pack 1.0 · Google Maps 0.8 · map grid 0.8 · AI 0.6 (`PLACE_WEIGHT`); a place that is not measured for
//                the service is left out of the average, never counted as zero
//   score        weighted recurrence across places, + a smaller bonus for where it ranks ABOVE the client, + a little for consistency
//                (it holds its place across the last checks, not one lucky day)
//   left out     the client itself, directories and social sites; national brands with a local page are MARKED, not dropped
//   the cut      no fixed N: the biggest gap in the scores, at least 3 and at most 12 per service; the next few are "also seen"
//   reasons      in plain words on every row
//   chosen       already-chosen competitors are marked; one that no longer recurs is "seldom seen now", one in no stored check "dropped off"
//
// Pure and read-only: nothing is chosen here and nothing is paid for. The server (server/marketRecommend.mjs) gathers the stored checks, the
// app, the MCP's recommend_competitors and LinkMap read the result.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";
import { domainOf, isDirectory, type RankedItem } from "../rank/competitors.ts";
import { allMetrics, type ScanPoint } from "../grid/metrics.ts";
import { keywordServiceOf, serviceOrder, type ServiceLite } from "../rank/keywordService.ts";
import { rosterKey } from "../rank/types.ts";
import { classifyResult } from "../serp/pageType.ts";
import type { RunRow } from "../ai/metrics.ts";
import { brandMatch, brandOf } from "./competitorsView.ts";
import { DEFAULT_SERVICE_RULES, canonicalService } from "./markets.ts";

// --- the constants (easy to change) ----------------------------------------------------------------------------------------------

export const REC_PLACES = ["google", "pack", "maps", "grid", "ai"] as const;
export type RecPlace = (typeof REC_PLACES)[number];

export const REC_PLACE_LABEL: Record<RecPlace, string> = { google: "Google", pack: "3-pack", maps: "Maps", grid: "Grid", ai: "AI" };

/** How much each place counts. */
export const PLACE_WEIGHT: Record<RecPlace, number> = { google: 1.0, pack: 1.0, maps: 0.8, grid: 0.8, ai: 0.6 };

/** How much a keyword counts (the biggest that applies, not a product). */
export const KEYWORD_WEIGHT = { main: 3, money: 2, high: 1.5, other: 1 } as const;
/** Search volume, when known, multiplies a keyword's weight by 1 + log10(1 + volume) / VOLUME_DAMP (1,000 searches: x2; 100,000: x2.67). */
export const VOLUME_DAMP = 3;

/** In the top N of Google's results / of Google Maps / of the 3-pack. */
export const GOOGLE_TOP = 10;
export const MAPS_TOP = 10;
export const PACK_TOP = 3;
/** On the grid: in the top 3 at no fewer than this share of a scan's points (percent). */
export const GRID_TOP = 3;
export const GRID_MIN_SHARE = 20;
/** An imported BrightLocal scan keeps no per-point business lists, only the tool's competitor table: a business counts when its printed average map rank is at or under this. */
export const IMPORTED_GRID_MAX_AVG = 5;

/** The bonus for ranking above the client on the service's keywords, and for holding the place across the last checks (each 0..1 of that). */
export const AHEAD_BONUS = 0.15;
export const CONSISTENCY_BONUS = 0.05;
/** How many of a keyword's newest checks the consistency reads. */
export const CONSISTENCY_CHECKS = 7;
/** The best raw score there is: the scores shown are raw / SCORE_MAX x 100. */
export const SCORE_MAX = 1 + AHEAD_BONUS + CONSISTENCY_BONUS;

/** The cut: at least / at most this many recommended per service, then this many "also seen". Below the floor a business is not listed at all. */
export const MIN_RECOMMENDED = 3;
export const MAX_RECOMMENDED = 12;
export const ALSO_SEEN = 5;
export const SCORE_FLOOR = 0.05;
/** A break in the scores is "clear" when it is at least this share of the best score; else the cut falls where scores drop under NO_BREAK_SHARE of the best. */
export const CLEAR_GAP = 0.12;
export const NO_BREAK_SHARE = 0.6;

/** National brands and franchises: marked, not dropped (the client may still want them). pageType.ts knows the domains; these are the names and the ones it lacks. */
const NATIONAL_NAMES = /\b(tint ?world|ceramic ?pro|sun ?stoppers?|xpel|llumar|3m|suntek|huper ?optik|madico|solar ?gard|ziebart|maaco|caliber|jiffy ?lube|meineke|midas|pep ?boys|firestone|discount tire|mr\.? ?car ?wash|window tinting nation|gtechniq|armor ?all|meguiar'?s|chemical guys)\b/i;
const NATIONAL_DOMAINS = ["sunstoppers.com", "ceramicpro.com", "tintworld.com"];

// --- the shapes ------------------------------------------------------------------------------------------------------------------------

export interface RecKeyword {
  query: string;
  location?: string;
  tier?: "money" | "supporting";
  priority?: "low" | "medium" | "high";
  tags?: string[];
  /** Monthly searches when known (optional: a keyword without one counts by its importance alone). */
  volume?: number | null;
  /** The competitors already chosen for it (organic domains, map-pack cids). */
  competitors?: readonly { domain: string }[];
  mapCompetitors?: readonly { cid: string; domain?: string | null }[];
}

/** One stored good check: a SERP check (organic + local_pack items) or a Google Maps check (maps items). Several per keyword are welcome: the newest answers, the rest say how steady it is. */
export interface RecCheck {
  keyword: string;
  checkedAt: number;
  items: readonly RankedItem[];
}

export interface RecScan {
  keyword: string;
  startedAt: number;
  points: readonly ScanPoint[];
  businesses: Readonly<Record<string, { title: string; domain: string | null }>>;
  /** "brightlocal" for a scan imported from BrightLocal; "manual" | "schedule" | "claude" (or absent) for one RankLens ran. */
  source?: string | null;
  /** An imported scan's competitor table (name and the average map rank the tool printed). Its points hold only the client's rank. */
  competitors?: readonly { name: string; averageRank: number | null; domain?: string | null }[];
}

const OWN_SOURCES = ["manual", "schedule", "claude", "ranklens"];
const isImported = (g: { source?: string | null }) => !!g.source && !OWN_SOURCES.includes(String(g.source).toLowerCase());

export interface RecPrompt {
  id: string;
  text: string;
  keyword?: string | null;
  active?: boolean;
}

export interface RecommendInputs {
  client: { domain: string | null; names: readonly string[]; cid?: string | null };
  /** The client's services (Services tab): name, listed keywords, main keyword, synonyms. */
  services: readonly ServiceLite[];
  keywords: readonly RecKeyword[];
  organic: readonly RecCheck[];
  maps: readonly RecCheck[];
  /** The newest scan of each keyword. */
  grid: readonly RecScan[];
  aiPrompts?: readonly RecPrompt[];
  /** The prompt answers (the newest settled cycle, brand checks left out). */
  aiRuns?: readonly RunRow[];
  /** The keyword typed into the assistants, and Google's AI Overview on it. */
  aiKeywordRuns?: readonly (RunRow & { keyword: string })[];
  /** The client's competitor list (chosen for the client as a whole). */
  chosen?: readonly string[];
}

export interface PlaceCount {
  /** Keywords (or AI answers) where it appears, of those measured. */
  seen: number;
  of: number;
  /** Grid only: at least one of the counted scans was imported (BrightLocal). */
  imported?: boolean;
}

export interface Recommendation {
  entityId: string;
  name: string;
  /** Its website, and its Google listing id, when it has them: what Choose acts on. */
  domain: string | null;
  cid: string | null;
  domains: string[];
  /** 0..100. */
  score: number;
  places: Record<RecPlace, PlaceCount | null>;
  /** Of the service's main ★ keywords: in Google's top 10 on `seen` of `of`. */
  main: PlaceCount | null;
  /** Keywords where it ranks above the client (Google or Maps), of the keywords it appears on. */
  ahead: PlaceCount;
  /** The keywords (as the roster keys them) where it appears in Google, the 3-pack, Maps or the grid: Choose adds it to these. */
  keywords: string[];
  /** A national brand or franchise with a local page: marked, not dropped. */
  national: boolean;
  chosen: boolean;
  /** Chosen, and no longer recurring: under the cut. */
  seldom: boolean;
  /** Chosen, and in no stored check of this service at all. */
  gone: boolean;
  reasons: string;
}

export interface ServiceRecommendation {
  /** The client's service name; null = all services. */
  service: string | null;
  label: string;
  keywords: number;
  /** The main ★ keywords. */
  main: string[];
  /** Which places had a reading for this service, and how many keywords (answers, for AI) it read. */
  measured: Record<RecPlace, number>;
  recommended: Recommendation[];
  alsoSeen: Recommendation[];
  /** Chosen ones that are not recommended now (seldom seen, or in no check). */
  chosenNotRecurring: Recommendation[];
  /** The score of the last recommended business (0 when none). */
  cutScore: number;
  notes: string[];
}

export interface RecommendResult {
  services: ServiceRecommendation[];
}

// --- small helpers ---------------------------------------------------------------------------------------------------------------------

const letters = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const nd = (d: string | null | undefined) => normalizeDomain(d ?? undefined) ?? null;
const sameOrSub = (d: string, x: string) => d === x || d.endsWith(`.${x}`);

/** What one keyword counts for: its importance times a damped log of its searches (when known). */
export function keywordWeight(k: { main: boolean; tier?: string; priority?: string; volume?: number | null }): number {
  const base = k.main ? KEYWORD_WEIGHT.main : k.tier === "money" ? KEYWORD_WEIGHT.money : k.priority === "high" ? KEYWORD_WEIGHT.high : KEYWORD_WEIGHT.other;
  const v = k.volume != null && k.volume > 0 ? 1 + Math.log10(1 + k.volume) / VOLUME_DAMP : 1;
  return base * v;
}

/** Directories and social sites, forums, news and stores (never a competitor), by domain or by name. */
export function isNotABusiness(domains: readonly string[], name: string): boolean {
  if (domains.length) return domains.some((d) => isDirectory(d) || !["service", "national"].includes(classifyResult({ domain: d })));
  const l = letters(name);
  return l.length >= 3 && isDirectory(`${l}.com`);
}

export function isNationalBrand(domains: readonly string[], name: string): boolean {
  return domains.some((d) => NATIONAL_DOMAINS.some((x) => sameOrSub(d, x)) || classifyResult({ domain: d }) === "national") || NATIONAL_NAMES.test(name);
}

/** The service of a free text (an AI prompt): the question words dropped, a known service found anywhere in what is left. */
export function serviceOfText(text: string, services: readonly ServiceLite[]): string | null {
  const drop = new Set(DEFAULT_SERVICE_RULES.questionWords);
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w && !drop.has(w));
  const label = canonicalService(words.join(" "), DEFAULT_SERVICE_RULES, { contain: true });
  const hit = services.find((s) => canonicalService(s.name, DEFAULT_SERVICE_RULES, { contain: true }) === label || (s.synonyms ?? []).some((x) => canonicalService(x, DEFAULT_SERVICE_RULES, { contain: true }) === label));
  if (hit) return hit.name;
  return DEFAULT_SERVICE_RULES.synonyms.some((x) => x.label === label) ? label : null;
}

/**
 * The cut: how many of the scores (best first, all at or over the floor) are recommended. The biggest gap between neighbours, between MIN and
 * MAX; with no clear break, those within NO_BREAK_SHARE of the best, kept to the same limits.
 */
export function cutAt(scores: readonly number[], o: { min?: number; max?: number } = {}): number {
  const min = o.min ?? MIN_RECOMMENDED;
  const max = o.max ?? MAX_RECOMMENDED;
  const n = scores.length;
  if (n <= min) return n;
  const top = scores[0];
  let best = -1;
  let bestGap = -1;
  for (let i = min; i <= Math.min(max, n); i++) {
    const gap = scores[i - 1] - (i < n ? scores[i] : SCORE_FLOOR);
    if (gap >= bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  if (bestGap >= CLEAR_GAP * top) return best;
  const near = scores.filter((s) => s >= NO_BREAK_SHARE * top).length;
  return Math.max(min, Math.min(max, near));
}

// --- one business across every place ---------------------------------------------------------------------------------------------------

interface Ent {
  id: string;
  name: string;
  domains: Set<string>;
  cids: Set<string>;
}

class Registry {
  readonly all = new Map<string, Ent>();
  byDomain = new Map<string, Ent>();
  byCid = new Map<string, Ent>();
  byName = new Map<string, Ent>();
  isOwn: (r: Ref) => boolean;
  constructor(isOwn: (r: Ref) => boolean) {
    this.isOwn = isOwn;
  }

  /** The business behind a result, made when it is new; null for the client itself. */
  resolve(ref: Ref): Ent | null {
    if (this.isOwn(ref)) return null;
    const d = nd(ref.domain);
    const cid = ref.cid ? String(ref.cid) : null;
    const name = (ref.name ?? "").trim();
    const nameKey = letters(name);
    let e: Ent | undefined;
    if (d) e = this.byDomain.get(d) ?? [...this.byDomain.entries()].find(([x]) => d.endsWith(`.${x}`))?.[1];
    if (!e && cid) e = this.byCid.get(cid);
    // A listing with no website: a confident brand match to a known domain, else its own name.
    if (!e && !d && name) e = [...this.byDomain.entries()].find(([x]) => brandMatch(name, x))?.[1] ?? (nameKey.length >= 4 ? this.byName.get(nameKey) : undefined);
    if (!e) {
      const id = d ?? (cid ? `cid:${cid}` : `name:${nameKey || this.all.size}`);
      e = { id, name: name || d || id, domains: new Set(), cids: new Set() };
      this.all.set(e.id, e);
    }
    if (d && !e.domains.has(d)) {
      e.domains.add(d);
      this.byDomain.set(d, e);
    }
    if (cid && !e.cids.has(cid)) {
      e.cids.add(cid);
      this.byCid.set(cid, e);
    }
    if (nameKey.length >= 4 && !this.byName.has(nameKey)) this.byName.set(nameKey, e);
    // A listing's own name beats a bare domain.
    if (name && (e.name === e.id || e.name === [...e.domains][0] || !e.name)) e.name = name;
    return e;
  }
}

/** A scored business, before its raw score is dropped. */
type Scored = Recommendation & { raw: number };

interface Ref {
  domain?: string | null;
  cid?: string | null;
  name?: string | null;
}

/** One keyword's readings, per place: who is there (entity → best position or share). */
interface KwRead {
  query: string;
  key: string;
  service: string;
  main: boolean;
  weight: number;
  google?: Map<string, number>;
  pack?: Map<string, number>;
  maps?: Map<string, number>;
  grid?: Map<string, number>;
  gridImported: boolean;
  ownGoogle: number | null;
  ownMaps: number | null;
  /** Presence across the newest checks, for the consistency: entity → checks it was in, and how many checks there were. */
  steady: { google: { n: number; in: Map<string, number> }; maps: { n: number; in: Map<string, number> } };
}

const newestFirst = (cs: readonly RecCheck[]) => [...cs].sort((a, b) => b.checkedAt - a.checkedAt);

/** Every business across every place, per service. */
export function recommendCompetitors(i: RecommendInputs): RecommendResult {
  const ownDomain = nd(i.client.domain);
  const ownCid = i.client.cid ? String(i.client.cid) : null;
  const ownNames = i.client.names.map(letters).filter((n) => n.length >= 6);
  const isOwn = (r: Ref) => {
    const d = nd(r.domain);
    if (ownDomain && d && sameOrSub(d, ownDomain)) return true;
    if (ownCid && r.cid && String(r.cid) === ownCid) return true;
    const n = letters(r.name ?? "");
    if (!d && n.length >= 6 && (ownNames.includes(n) || (ownDomain && brandMatch(r.name ?? "", ownDomain)))) return true;
    return false;
  };
  const reg = new Registry(isOwn);

  // Chosen competitors are known first, so a chosen one that ranks nowhere is still listed (as dropped off).
  const chosenAll = new Set((i.chosen ?? []).map(nd).filter((d): d is string => !!d));
  for (const d of chosenAll) reg.resolve({ domain: d });

  // 1. The organic checks first (their domains are what a listing with no website is matched to), then 2. the maps checks, then 3. the grid.
  const reads = new Map<string, KwRead>();
  // A keyword that names the client ("nvs customs - window tinting wilmington") is a brand check: it says nothing about who competes, so it is left out (as AI's brand prompts are).
  const ownBrand = ownDomain ? brandOf(ownDomain) : "";
  const isBrandKeyword = (q: string) => {
    const l = letters(q);
    return (ownBrand.length >= 6 && l.includes(ownBrand)) || ownNames.some((n) => l.includes(n));
  };
  for (const k of i.keywords) {
    if (isBrandKeyword(k.query)) continue;
    const svc = keywordServiceOf({ query: k.query, location: k.location, tags: k.tags ? [...k.tags] : undefined }, i.services);
    const key = rosterKey(k.query);
    reads.set(key, {
      query: k.query,
      key,
      service: svc.service,
      main: svc.main,
      weight: keywordWeight({ main: svc.main, tier: k.tier, priority: k.priority, volume: k.volume }),
      gridImported: false,
      ownGoogle: null,
      ownMaps: null,
      steady: { google: { n: 0, in: new Map() }, maps: { n: 0, in: new Map() } },
    });
  }
  const byKw = (cs: readonly RecCheck[]) => {
    const m = new Map<string, RecCheck[]>();
    for (const c of cs) {
      const k = rosterKey(c.keyword);
      if (reads.has(k)) m.set(k, [...(m.get(k) ?? []), c]);
    }
    return m;
  };
  const organicBy = byKw(i.organic);
  const mapsBy = byKw(i.maps);
  // Every website seen anywhere is known before any listing is matched to one, whichever keyword the listing turns up on first.
  for (const c of [...i.organic, ...i.maps]) {
    if (!reads.has(rosterKey(c.keyword))) continue;
    for (const it of c.items) if (it.rankGroup != null && it.rankGroup <= MAPS_TOP && ["organic", "maps", "local_pack"].includes(it.type) && domainOf(it)) reg.resolve({ domain: domainOf(it), cid: it.cid ?? null });
  }

  /** The Google top 10 and the 3-pack of a SERP check. */
  const readSerp = (items: readonly RankedItem[]) => {
    const google = new Map<string, number>();
    const pack = new Map<string, number>();
    let ownGoogle: number | null = null;
    let hasPack = false;
    for (const it of items) {
      if (it.rankGroup == null) continue;
      if (it.type === "organic" && it.rankGroup <= GOOGLE_TOP) {
        const d = domainOf(it) ?? null;
        const e = d ? reg.resolve({ domain: d }) : null;
        if (!e) {
          if (d && ownDomain && sameOrSub(d, ownDomain)) ownGoogle = Math.min(ownGoogle ?? 99, it.rankGroup);
          continue;
        }
        google.set(e.id, Math.min(google.get(e.id) ?? 99, it.rankGroup));
      } else if (it.type === "local_pack") {
        hasPack = true;
        if (it.rankGroup > PACK_TOP) continue;
        const e = reg.resolve({ domain: domainOf(it) ?? null, cid: it.cid ?? null, name: it.title ?? null });
        if (e) pack.set(e.id, Math.min(pack.get(e.id) ?? 99, it.rankGroup));
      }
    }
    return { google, pack, ownGoogle, hasPack };
  };
  const readMaps = (items: readonly RankedItem[]) => {
    const maps = new Map<string, number>();
    let ownMaps: number | null = null;
    for (const it of items) {
      if (it.type !== "maps" || it.rankGroup == null || it.rankGroup > MAPS_TOP) continue;
      const ref = { domain: domainOf(it) ?? null, cid: it.cid ?? null, name: it.title ?? null };
      const e = reg.resolve(ref);
      if (!e) {
        if (isOwn(ref)) ownMaps = Math.min(ownMaps ?? 99, it.rankGroup);
        continue;
      }
      maps.set(e.id, Math.min(maps.get(e.id) ?? 99, it.rankGroup));
    }
    return { maps, ownMaps };
  };

  for (const [key, cs] of organicBy) {
    const r = reads.get(key) as KwRead;
    const recent = newestFirst(cs).slice(0, CONSISTENCY_CHECKS);
    recent.forEach((c, n) => {
      const s = readSerp(c.items);
      if (n === 0) {
        r.google = s.google;
        if (s.hasPack) r.pack = s.pack;
        r.ownGoogle = s.ownGoogle;
      }
      r.steady.google.n++;
      for (const id of s.google.keys()) r.steady.google.in.set(id, (r.steady.google.in.get(id) ?? 0) + 1);
    });
  }
  for (const [key, cs] of mapsBy) {
    const r = reads.get(key) as KwRead;
    const recent = newestFirst(cs).slice(0, CONSISTENCY_CHECKS);
    recent.forEach((c, n) => {
      const s = readMaps(c.items);
      if (n === 0) {
        r.maps = s.maps;
        r.ownMaps = s.ownMaps;
      }
      r.steady.maps.n++;
      for (const id of s.maps.keys()) r.steady.maps.in.set(id, (r.steady.maps.in.get(id) ?? 0) + 1);
    });
  }
  // The map grid: the newest scan of each keyword; in the top 3 at no fewer than GRID_MIN_SHARE of its points. An imported BrightLocal scan counts too, from
  // the tool's competitor table (a printed average rank of IMPORTED_GRID_MAX_AVG or better), and is labelled.
  const newestScan = (imported: boolean) => {
    const m = new Map<string, RecScan>();
    for (const g of i.grid) {
      const k = rosterKey(g.keyword);
      const cur = m.get(k);
      if (reads.has(k) && isImported(g) === imported && (!cur || g.startedAt > cur.startedAt)) m.set(k, g);
    }
    return m;
  };
  const ownScans = newestScan(false);
  const importedScans = newestScan(true);
  for (const key of new Set([...ownScans.keys(), ...importedScans.keys()])) {
    const r = reads.get(key) as KwRead;
    const grid = new Map<string, number>();
    let measured = false;
    const own = ownScans.get(key);
    if (own && own.points.some((p) => !p.suspect)) {
      measured = true;
      for (const b of allMetrics(own.points)) {
        const biz = own.businesses[b.key];
        if (!biz || b.shareTop3 == null) continue;
        const e = reg.resolve({ domain: biz.domain, cid: b.key, name: biz.title });
        if (e && b.shareTop3 >= GRID_MIN_SHARE) grid.set(e.id, Math.max(grid.get(e.id) ?? 0, b.shareTop3));
      }
    }
    const imp = importedScans.get(key);
    if (imp?.competitors?.length) {
      measured = true;
      for (const c of imp.competitors) {
        if (c.averageRank == null || c.averageRank > IMPORTED_GRID_MAX_AVG) continue;
        const e = reg.resolve({ domain: c.domain ?? null, name: c.name });
        if (e) {
          grid.set(e.id, Math.max(grid.get(e.id) ?? 0, GRID_MIN_SHARE));
          r.gridImported = true;
        }
      }
    }
    if (measured) r.grid = grid;
  }

  // 4. AI: who each answer named, by the service its prompt (or keyword) is about.
  interface Answer {
    service: string | null;
    named: Set<string>;
  }
  const answers: Answer[] = [];
  const promptService = new Map<string, string | null>();
  for (const p of i.aiPrompts ?? []) {
    if (p.active === false) continue;
    promptService.set(p.id, p.keyword && reads.has(rosterKey(p.keyword)) ? (reads.get(rosterKey(p.keyword)) as KwRead).service : serviceOfText(p.text, i.services));
  }
  const addAnswer = (r: RunRow, service: string | null) => {
    const named = new Set<string>();
    for (const n of r.named ?? []) {
      if (n.who === "client") continue;
      const e = reg.resolve({ domain: n.who && n.who !== "client" ? n.who : null, name: n.name });
      if (e) named.add(e.id);
    }
    answers.push({ service, named });
  };
  for (const r of i.aiRuns ?? []) if (promptService.has(r.promptId)) addAnswer(r, promptService.get(r.promptId) ?? null);
  for (const r of i.aiKeywordRuns ?? []) {
    const k = reads.get(rosterKey(r.keyword));
    if (k) addAnswer(r, k.service);
  }

  // The chosen competitors, as entities, per service (through the keywords they were chosen for) and for the client as a whole.
  const chosenIds = (ks: readonly RecKeyword[]): Set<string> => {
    const out = new Set<string>();
    for (const k of ks) {
      for (const c of k.competitors ?? []) {
        const e = reg.resolve({ domain: c.domain });
        if (e) out.add(e.id);
      }
      for (const m of k.mapCompetitors ?? []) {
        const e = reg.resolve({ cid: m.cid, domain: m.domain ?? null });
        if (e) out.add(e.id);
      }
    }
    return out;
  };
  const kwOf = new Map(i.keywords.map((k) => [rosterKey(k.query), k]));
  const clientChosen = new Set([...chosenAll].map((d) => reg.resolve({ domain: d })?.id).filter((x): x is string => !!x));

  // --- scoring, per scope ---
  const order = serviceOrder(i.services);
  const serviceNames = [...new Set([...reads.values()].map((r) => r.service))].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const scopes: (string | null)[] = [null, ...serviceNames];
  const out: ServiceRecommendation[] = scopes.map((svc) => {
    const ks = [...reads.values()].filter((r) => svc == null || r.service === svc);
    const ans = answers.filter((a) => svc == null || a.service === svc);
    const scopeKeywords = ks.map((r) => kwOf.get(r.key)).filter((k): k is RecKeyword => !!k);
    const chosen = chosenIds(scopeKeywords);
    if (svc == null) for (const id of clientChosen) chosen.add(id);
    return scoreScope(svc, ks, ans, reg, chosen);
  });
  return { services: out };
}

function scoreScope(svc: string | null, ks: readonly KwRead[], answers: readonly { named: Set<string> }[], reg: Registry, chosen: ReadonlySet<string>): ServiceRecommendation {
  const label = svc ?? "All services";
  const noun = svc ? `${svc} keywords` : "tracked keywords";
  const measuredKw = (p: RecPlace): KwRead[] => ks.filter((r) => (p === "google" ? r.google : p === "pack" ? r.pack : p === "maps" ? r.maps : p === "grid" ? r.grid : undefined));
  const mapOf = (r: KwRead, p: RecPlace) => (p === "google" ? r.google : p === "pack" ? r.pack : p === "maps" ? r.maps : p === "grid" ? r.grid : undefined);
  const measured = { google: measuredKw("google").length, pack: measuredKw("pack").length, maps: measuredKw("maps").length, grid: measuredKw("grid").length, ai: answers.length } as Record<RecPlace, number>;
  const placesOn = REC_PLACES.filter((p) => measured[p] > 0);
  const wTotal = ks.reduce((n, r) => n + r.weight, 0);
  const mainKw = ks.filter((r) => r.main);

  const rows: Scored[] = [];
  for (const e of reg.all.values()) {
    const places = {} as Record<RecPlace, PlaceCount | null>;
    let weighted = 0;
    let weights = 0;
    const seenKeywords = new Set<string>();
    for (const p of placesOn) {
      if (p === "ai") {
        const named = answers.filter((a) => a.named.has(e.id)).length;
        places.ai = { seen: named, of: answers.length };
        weighted += PLACE_WEIGHT.ai * (named / answers.length);
        weights += PLACE_WEIGHT.ai;
        continue;
      }
      const ms = measuredKw(p);
      const w = ms.reduce((n, r) => n + r.weight, 0);
      const here = ms.filter((r) => mapOf(r, p)?.has(e.id));
      places[p] = { seen: here.length, of: ms.length, ...(p === "grid" ? { imported: here.some((r) => r.gridImported) } : {}) };
      for (const r of here) seenKeywords.add(r.key);
      weighted += PLACE_WEIGHT[p] * (here.reduce((n, r) => n + r.weight, 0) / w);
      weights += PLACE_WEIGHT[p];
    }
    for (const p of REC_PLACES) places[p] ??= null;
    const inChosen = chosen.has(e.id);
    const present = REC_PLACES.some((p) => (places[p]?.seen ?? 0) > 0);
    if (!present && !inChosen) continue;

    // Where it ranks above the client (on Google or Maps), by keyword weight.
    let aheadW = 0;
    const aheadKw: KwRead[] = [];
    const onKw = ks.filter((r) => seenKeywords.has(r.key));
    for (const r of onKw) {
      const g = r.google?.get(e.id);
      const m = r.maps?.get(e.id);
      const above = (g != null && (r.ownGoogle == null || g < r.ownGoogle)) || (m != null && (r.ownMaps == null || m < r.ownMaps));
      if (above) {
        aheadW += r.weight;
        aheadKw.push(r);
      }
    }
    // Consistency: where it is in the newest check, the share of the last checks it was in too (only where there are at least two).
    const steady: number[] = [];
    for (const r of ks) {
      if (r.google?.has(e.id) && r.steady.google.n >= 2) steady.push((r.steady.google.in.get(e.id) ?? 0) / r.steady.google.n);
      if (r.maps?.has(e.id) && r.steady.maps.n >= 2) steady.push((r.steady.maps.in.get(e.id) ?? 0) / r.steady.maps.n);
    }
    const consistency = steady.length ? steady.reduce((a, b) => a + b, 0) / steady.length : 0;

    const raw = (weights ? weighted / weights : 0) + (wTotal ? AHEAD_BONUS * (aheadW / wTotal) : 0) + CONSISTENCY_BONUS * (present ? consistency : 0);
    const domains = [...e.domains];
    const mainSeen = mainKw.filter((r) => r.google?.has(e.id)).length;
    rows.push({
      raw: present ? raw : 0,
      entityId: e.id,
      name: e.name,
      domain: domains[0] ?? null,
      cid: [...e.cids][0] ?? null,
      domains,
      score: present ? Math.round((raw / SCORE_MAX) * 100) : 0,
      places,
      main: mainKw.filter((r) => r.google).length ? { seen: mainSeen, of: mainKw.filter((r) => r.google).length } : null,
      ahead: { seen: aheadKw.length, of: onKw.length },
      keywords: onKw.map((r) => r.key),
      national: isNationalBrand(domains, e.name),
      chosen: inChosen,
      seldom: false,
      gone: inChosen && !present,
      reasons: "",
    });
  }

  // Directories and social sites never compete; a chosen one stays (as itself) in the chosen list.
  const real = rows.filter((r) => r.chosen || !isNotABusiness(r.domains, r.name));
  const sorted = real.sort((a, b) => b.raw - a.raw || a.name.localeCompare(b.name));
  const candidates = sorted.filter((r) => r.raw >= SCORE_FLOOR && !isNotABusiness(r.domains, r.name));
  const cut = cutAt(candidates.map((r) => r.raw));
  const recommended = candidates.slice(0, cut);
  const cutScore = recommended.length ? recommended[recommended.length - 1].score : 0;
  const inRec = new Set(recommended.map((r) => r.entityId));
  const alsoSeen = candidates.filter((r) => !inRec.has(r.entityId) && !r.chosen).slice(0, ALSO_SEEN);
  const chosenNotRecurring = sorted.filter((r) => r.chosen && !inRec.has(r.entityId)).map((r) => ({ ...r, seldom: !r.gone }));

  const notes: string[] = [];
  const unmeasured = REC_PLACES.filter((p) => measured[p] === 0).map((p) => REC_PLACE_LABEL[p]);
  if (unmeasured.length) notes.push(`Not measured for ${label === "All services" ? "this client" : label}: ${unmeasured.join(", ")}. They are left out of the scores, not counted as zero.`);
  if (!ks.some((r) => r.main)) notes.push("No main ★ keyword is set for this service, so no keyword counts triple.");
  if (ks.some((r) => r.gridImported)) notes.push("Some map grids are imported BrightLocal scans.");

  const finish = ({ raw: _raw, ...r }: Scored): Recommendation => ({ ...r, reasons: reasonsOf(r, noun) });
  return {
    service: svc,
    label,
    keywords: ks.length,
    main: mainKw.map((r) => r.query),
    measured,
    recommended: recommended.map(finish),
    alsoSeen: alsoSeen.map(finish),
    chosenNotRecurring: chosenNotRecurring.map(finish),
    cutScore,
    notes,
  };
}

// --- the reasons, in plain words ---------------------------------------------------------------------------------------------------------

/** "In Google's top 10 for 7 of 9 Window tinting keywords (★ 3 of 3), in the 3-pack on 5, ahead of you on 4, named by AI in 3 of 16 answers". */
export function reasonsOf(r: Pick<Recommendation, "places" | "main" | "ahead" | "gone">, noun: string): string {
  if (r.gone) return "In none of the stored checks for this service now.";
  const parts: string[] = [];
  const g = r.places.google;
  if (g && g.seen > 0) parts.push(`in Google's top 10 for ${g.seen} of ${g.of} ${noun}${r.main && r.main.of > 0 ? ` (★ ${r.main.seen} of ${r.main.of})` : ""}`);
  const k = r.places.pack;
  if (k && k.seen > 0) parts.push(`in the 3-pack on ${k.seen}${g && k.of !== g.of ? ` of ${k.of}` : ""}`);
  const m = r.places.maps;
  if (m && m.seen > 0) parts.push(`in Google Maps' top 10 on ${m.seen}${g && m.of !== g.of ? ` of ${m.of}` : ""}`);
  const d = r.places.grid;
  if (d && d.seen > 0) parts.push(`top 3 on ${d.seen} of ${d.of} map grids${d.imported ? " (imported BrightLocal scan)" : ""}`);
  if (r.ahead.seen > 0) parts.push(`ahead of you on ${r.ahead.seen}`);
  const a = r.places.ai;
  if (a && a.seen > 0) parts.push(`named by AI in ${a.seen} of ${a.of} answer${a.of === 1 ? "" : "s"}`);
  if (!parts.length) return "Seen in too few places to say.";
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A short status for a chosen competitor. */
export function chosenNote(r: Pick<Recommendation, "chosen" | "seldom" | "gone">): string | null {
  if (!r.chosen) return null;
  if (r.gone) return "Chosen, but not in any stored check now";
  if (r.seldom) return "Chosen, but seldom seen now";
  return "Already chosen";
}

/** The recommendation of one service (or all services when `service` is null / omitted), or undefined when the client has no such service. */
export function pickService(result: RecommendResult, service?: string | null): ServiceRecommendation | undefined {
  if (!service) return result.services.find((s) => s.service == null);
  const want = service.trim().toLowerCase();
  return result.services.find((s) => s.service != null && s.service.toLowerCase() === want);
}
