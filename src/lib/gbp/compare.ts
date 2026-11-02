// ---------------------------------------------------------------------------
// The Business profiles comparison (phase L1): the client's Google Business Profile next to its main competitors',
// and a plain "what to fix" list, each item with the evidence behind it.
//
// FREE part: built from the map checks already stored (categories, rating, reviews, photos, claimed, hours). PAID part,
// when the client's "GBP tracking" is on: daily profile snapshots, reviews (velocity, replies) and posts overlay the free
// numbers and add columns. Nothing here is invented: a number the data doesn't have is null and shows as "—".
//
// Who is compared: the client; the main competitors (the ones in BOTH the organic top 10 and the map top 10); and the
// map pack's top few by how many keywords they place on. At most 10 rows.
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

import type { GbpMapItem, GbpPaid, MapsCheckLike, WorkHours } from "./types.ts";

export interface GbpIdentity {
  /** The client's own website domain. */
  domain?: string | null;
  /** The client's business names (the Google Business name, the project name). */
  names?: readonly string[];
  /** The client's Google listing id, when known (the confirmed shop pin carries it, else the saved listing link: lib/client/listingId.ts). */
  cid?: string | null;
  /** The confirmed shop pin: with no listing id, of several listings on the client's website the nearest is the client's. */
  lat?: number | null;
  lng?: number | null;
}

export interface GbpBusiness {
  /** cid when known, else the domain, else the name. */
  key: string;
  cid: string | null;
  name: string;
  domain: string | null;
  address?: string;
  isYou: boolean;
  /** Another listing of the client's own business (a second branch on the same website): never "you", never a competitor. */
  ownOther?: boolean;
  primaryCategory?: string;
  categories: string[];
  rating?: number;
  reviews?: number;
  photos?: number;
  claimed?: boolean;
  hoursPerWeek?: number;
  openDays?: number;
  distribution?: Record<string, number>;
  lat?: number;
  lng?: number;
  /** Keywords on which it is in the map top 10, and its best position. */
  mapKeywords: number;
  bestMaps: number | null;
  /** The newest map check these numbers come from (ms). */
  checkedAt: number;
}

export interface GbpRow extends GbpBusiness {
  /** Where the profile numbers come from: the latest map check, or a daily profile snapshot. */
  source: "maps" | "profile";
  /** The day of the snapshot (yyyy-mm-dd) when source is "profile". */
  asOf?: string;
  // Paid, when tracking is on and has read this business:
  reviews30?: number;
  reviews90?: number;
  replyRate?: number | null;
  medianReplyHours?: number | null;
  unanswered?: number;
  reviewsStored?: number;
  posts30?: number;
  lastPostAt?: number | null;
  topics?: { topic: string; count: number }[];
  /** From the daily profile snapshot (the gap reads them): the services listed, and the attributes the profile has / says it lacks. */
  services?: string[];
  attributes?: string[];
  unavailableAttributes?: string[];
  /** The days the weekly reviews and posts were last read (yyyy-mm-dd). */
  reviewsDay?: string;
  postsDay?: string;
}

export type ColumnKey = "categories" | "rating" | "reviews" | "photos" | "hours" | "claimed" | "reviews30" | "replyRate" | "posts30";

export interface GbpTable {
  rows: GbpRow[];
  you: GbpRow | null;
  competitors: GbpRow[];
  /** Columns where the client trails most of the competitors: tinted. */
  trails: Partial<Record<ColumnKey, boolean>>;
  /** The newest map check read (ms), null when there is none. */
  checkedAt: number | null;
  /** Any paid number is present. */
  hasPaid: boolean;
}

const letters = (s: string | undefined | null) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const host = (d: string | null | undefined) => String(d ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "") || null;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Hours open per week and the number of days open, from the stored timetable. */
export function hoursSummary(wh: WorkHours | null | undefined): { hoursPerWeek: number; openDays: number } | null {
  if (!wh) return null;
  let minutes = 0;
  let days = 0;
  let any = false;
  for (const v of Object.values(wh)) {
    if (!Array.isArray(v)) continue;
    any = true;
    const day = v.reduce((n, [o, c]) => n + Math.max(0, c - o), 0);
    if (day > 0) days++;
    minutes += day;
  }
  return any ? { hoursPerWeek: Math.round((minutes / 60) * 10) / 10, openDays: days } : null;
}

const isYou = (b: { cid?: string | null; domain?: string | null; name: string }, id: GbpIdentity) => {
  const own = host(id.domain);
  if (id.cid && b.cid) {
    if (id.cid === b.cid) return true;
    // Both listing ids known and different: another listing, even with the same website. A sister branch of the same business
    // used to count as the client, which put its rank and reviews on the client's row.
    return false;
  }
  if (own && b.domain && (b.domain === own || b.domain.endsWith(`.${own}`))) return true;
  // A listing with no website is the client's only when its name IS the client's (a competitor's name merely inside it is not).
  if (!b.domain && (id.names ?? []).some((n) => letters(n).length >= 6 && letters(n) === letters(b.name))) return true;
  return false;
};

/**
 * Is this listing the client's own business at all, any branch: its own listing, or another one on the client's website. What to leave out of
 * competitors (Eclipse's Elkhart branch was offered as a rival of its Sturgis shop). Which branch IS the client is isOwnListing / collectBusinesses.
 */
export function isOwnFamily(it: { cid?: string | null; domain?: string | null; url?: string | null; title?: string | null }, id: GbpIdentity): boolean {
  if (isOwnListing(it, id)) return true;
  const own = host(id.domain);
  const d = host(it.domain ?? it.url);
  return !!own && !!d && (d === own || d.endsWith(`.${own}`));
}

/** Is this Maps result the client's own listing: by cid, website, or exact name (a longer name that merely contains the client's is not). */
export function isOwnListing(it: { cid?: string | null; domain?: string | null; url?: string | null; title?: string | null }, id: GbpIdentity): boolean {
  const domain = host(it.domain ?? it.url);
  return isYou({ cid: it.cid ?? null, domain, name: it.title ?? "" }, id);
}

/**
 * Every business in the newest map check of each keyword (top 20 read, "in the top 10" counted), with the numbers from its
 * newest appearance. `you` is marked by cid, website, or exact name.
 */
export function collectBusinesses(checks: readonly MapsCheckLike[], id: GbpIdentity = {}, top = 20): GbpBusiness[] {
  const newest = new Map<string, MapsCheckLike>();
  for (const c of checks) {
    const cur = newest.get(c.keyword);
    if (!cur || c.checkedAt > cur.checkedAt) newest.set(c.keyword, c);
  }
  const ordered = [...newest.values()].sort((a, b) => b.checkedAt - a.checkedAt);
  const by = new Map<string, GbpBusiness>();
  for (const c of ordered) {
    for (const it of c.items as readonly GbpMapItem[]) {
      if (it.type !== "maps" || it.rankGroup == null || it.rankGroup > top) continue;
      const domain = host(it.domain ?? it.url);
      const name = it.title ?? domain ?? "";
      if (!name && !it.cid) continue;
      const key = it.cid ? `cid:${it.cid}` : domain ? `d:${domain}` : `n:${letters(name)}`;
      let b = by.get(key);
      if (!b) {
        const h = hoursSummary(it.workHours);
        b = {
          key,
          cid: it.cid ?? null,
          name,
          domain,
          ...(it.address ? { address: it.address } : {}),
          isYou: false,
          ...(it.category ? { primaryCategory: it.category } : {}),
          categories: [...(it.additionalCategories ?? [])],
          ...(it.ratingValue != null ? { rating: it.ratingValue } : {}),
          ...(it.ratingVotes != null ? { reviews: it.ratingVotes } : {}),
          ...(it.totalPhotos != null ? { photos: it.totalPhotos } : {}),
          ...(it.isClaimed != null ? { claimed: it.isClaimed } : {}),
          ...(h ? { hoursPerWeek: h.hoursPerWeek, openDays: h.openDays } : {}),
          ...(it.ratingDistribution ? { distribution: it.ratingDistribution } : {}),
          ...(it.lat != null && it.lng != null ? { lat: it.lat, lng: it.lng } : {}),
          mapKeywords: 0,
          bestMaps: null,
          checkedAt: c.checkedAt,
        };
        b.isYou = isYou(b, id);
        by.set(key, b);
      }
      if (it.rankGroup <= 10) {
        b.mapKeywords++;
        b.bestMaps = b.bestMaps == null ? it.rankGroup : Math.min(b.bestMaps, it.rankGroup);
      }
    }
  }
  // One "you" only. Several listings matched (the client's website on two branches, no listing id known): the one nearest the confirmed pin is
  // the client; the others are its own other branches, kept out of "you" AND out of the competitors.
  const all = [...by.values()];
  const yous = all.filter((b) => b.isYou);
  if (yous.length > 1) {
    const pin = id.lat != null && id.lng != null ? { lat: id.lat, lng: id.lng } : null;
    const dist = (b: GbpBusiness) => (pin && b.lat != null && b.lng != null ? (b.lat - pin.lat) ** 2 + (b.lng - pin.lng) ** 2 : Number.POSITIVE_INFINITY);
    const keep = pin ? [...yous].sort((a, b) => dist(a) - dist(b))[0] : yous[0];
    for (const b of yous) if (b !== keep) Object.assign(b, { isYou: false, ownOther: true });
  }
  // The listing id is known: another listing on the client's website is a branch of the client, not a rival.
  for (const b of all) if (!b.isYou && !b.ownOther && isOwnFamily({ cid: b.cid, domain: b.domain, title: b.name }, id)) b.ownOther = true;
  return all;
}

/** The client's own cid, found in the map checks (what the shop pin and the paid snapshots are keyed on). */
export function ownCid(checks: readonly MapsCheckLike[], id: GbpIdentity): string | null {
  return collectBusinesses(checks, id).find((b) => b.isYou)?.cid ?? id.cid ?? null;
}

/** A map-pack business the owner chose for a keyword (lib/rank/mapCompetitors.ts), as far as selecting needs it. */
export interface ChosenBusiness {
  cid: string;
  name: string;
  domain?: string | null;
}

/** A business known only from the owner's choice (it is not in the newest map checks, or has no numbers there): readable by its cid. */
const chosenStub = (c: ChosenBusiness): GbpBusiness => ({ key: `cid:${c.cid}`, cid: c.cid, name: c.name, domain: host(c.domain), isYou: false, categories: [], mapKeywords: 0, bestMaps: null, checkedAt: 0 });

/**
 * Who is compared or read: the client; then the map competitors the owner chose for the main keywords (`chosen`, in the order
 * given, each once); then the main competitors (in both lists: `bothKeys` holds their cids and domains); then the map pack's top
 * few by keywords placed. At most `max` rows. With nothing chosen it is the old selection, unchanged. `chosenOnly` stops after the chosen
 * ones: an explicit list, no fill-ins.
 */
export function selectBusinesses(
  all: readonly GbpBusiness[],
  bothKeys: ReadonlySet<string> = new Set(),
  { extra = 5, max = 10, chosen = [], chosenOnly = false }: { extra?: number; max?: number; chosen?: readonly ChosenBusiness[]; chosenOnly?: boolean } = {},
): GbpBusiness[] {
  const you = all.find((b) => b.isYou) ?? null;
  const rest = all.filter((b) => !b.isYou && !b.ownOther);
  const order = (a: GbpBusiness, b: GbpBusiness) => b.mapKeywords - a.mapKeywords || (a.bestMaps ?? 99) - (b.bestMaps ?? 99) || a.name.localeCompare(b.name);
  const picked: GbpBusiness[] = [];
  const has = (b: GbpBusiness) => picked.some((p) => p.key === b.key || (!!p.cid && p.cid === b.cid));
  for (const c of chosen) {
    if (!c?.cid || (you?.cid && you.cid === c.cid)) continue;
    const b = rest.find((x) => x.cid === c.cid) ?? chosenStub(c);
    if (!has(b)) picked.push(b);
  }
  // An explicit list: the client and the businesses the owner chose, in the order chosen, nothing filled in.
  if (chosenOnly) return [...(you ? [you] : []), ...picked].slice(0, max);
  const inBoth = rest.filter((b) => (b.cid && bothKeys.has(b.cid)) || (b.domain && bothKeys.has(b.domain)));
  for (const b of [...inBoth].sort(order)) if (!has(b)) picked.push(b);
  const base = picked.length;
  for (const b of [...rest].sort(order)) {
    if (picked.length >= base + extra) break;
    if (!has(b) && b.mapKeywords > 0) picked.push(b);
  }
  return [...(you ? [you] : []), ...picked].slice(0, max);
}

/** A business's row: its map-check numbers, with the paid profile, reviews and posts laid over when tracking has read it. */
export function withPaid(b: GbpBusiness, paid: GbpPaid | undefined): GbpRow {
  const row: GbpRow = { ...b, source: "maps" };
  if (!paid) return row;
  const p = paid.profile;
  if (p) {
    row.source = "profile";
    if (paid.profileDay) row.asOf = paid.profileDay;
    if (p.category) row.primaryCategory = p.category;
    if (p.additionalCategories) row.categories = [...p.additionalCategories];
    if (p.rating != null) row.rating = p.rating;
    if (p.reviews != null) row.reviews = p.reviews;
    if (p.totalPhotos != null) row.photos = p.totalPhotos;
    if (p.isClaimed != null) row.claimed = p.isClaimed;
    const h = hoursSummary(p.workHours);
    if (h) {
      row.hoursPerWeek = h.hoursPerWeek;
      row.openDays = h.openDays;
    }
    if (p.topics?.length) row.topics = p.topics;
    if (p.services?.length) row.services = [...p.services];
    if (p.attributes?.available?.length) row.attributes = [...p.attributes.available];
    if (p.attributes?.unavailable?.length) row.unavailableAttributes = [...p.attributes.unavailable];
  }
  const r = paid.reviews;
  if (r && r.stored > 0) {
    row.reviewsStored = r.stored;
    row.reviews30 = r.last30;
    row.reviews90 = r.last90;
    row.replyRate = r.replyRate;
    row.medianReplyHours = r.medianReplyHours;
    row.unanswered = r.unanswered;
    if (paid.reviewsDay) row.reviewsDay = paid.reviewsDay;
  }
  if (paid.posts) {
    if (paid.postsDay) row.postsDay = paid.postsDay;
    row.posts30 = paid.posts.last30;
    row.lastPostAt = paid.posts.newestAt;
  }
  return row;
}

const COLS: { key: ColumnKey; value: (r: GbpRow) => number | null }[] = [
  { key: "categories", value: (r) => (r.primaryCategory || r.categories.length ? r.categories.length + (r.primaryCategory ? 1 : 0) : null) },
  { key: "rating", value: (r) => r.rating ?? null },
  { key: "reviews", value: (r) => r.reviews ?? null },
  { key: "photos", value: (r) => r.photos ?? null },
  { key: "hours", value: (r) => r.hoursPerWeek ?? null },
  { key: "claimed", value: (r) => (r.claimed == null ? null : r.claimed ? 1 : 0) },
  { key: "reviews30", value: (r) => r.reviews30 ?? null },
  { key: "replyRate", value: (r) => r.replyRate ?? null },
  { key: "posts30", value: (r) => r.posts30 ?? null },
];

/** Columns where the client has a value and MORE THAN HALF of the competitors (at least two with a value) have a higher one. */
export function trailing(you: GbpRow | null, competitors: readonly GbpRow[]): Partial<Record<ColumnKey, boolean>> {
  const out: Partial<Record<ColumnKey, boolean>> = {};
  if (!you) return out;
  for (const c of COLS) {
    const mine = c.value(you);
    const theirs = competitors.map(c.value).filter((v): v is number => v != null);
    if (mine == null || theirs.length < 2) {
      // Not claimed is a trail even against one claimed competitor; everything else needs two to say "most".
      if (c.key === "claimed" && mine === 0 && theirs.some((v) => v === 1)) out.claimed = true;
      continue;
    }
    if (theirs.filter((v) => v > mine).length > theirs.length / 2) out[c.key] = true;
  }
  return out;
}

export function buildGbpTable(o: {
  checks: readonly MapsCheckLike[];
  identity: GbpIdentity;
  /** Cids and domains of the businesses in BOTH lists (the main competitors). */
  bothKeys?: ReadonlySet<string>;
  /** Paid data by cid, when GBP tracking has read them. */
  paid?: Readonly<Record<string, GbpPaid>>;
  /** The map competitors chosen for the main keywords: they come first after the client. */
  chosen?: readonly ChosenBusiness[];
}): GbpTable {
  const all = collectBusinesses(o.checks, o.identity);
  const rows = selectBusinesses(all, o.bothKeys, { chosen: o.chosen }).map((b) => withPaid(b, b.cid ? o.paid?.[b.cid] : undefined));
  const you = rows.find((r) => r.isYou) ?? null;
  const competitors = rows.filter((r) => !r.isYou);
  return {
    rows,
    you,
    competitors,
    trails: trailing(you, competitors),
    checkedAt: o.checks.length ? Math.max(...o.checks.map((c) => c.checkedAt)) : null,
    hasPaid: rows.some((r) => r.source === "profile" || r.reviews30 != null || r.posts30 != null),
  };
}

// --- what to fix ----------------------------------------------------------------------------------------------

export interface FixItem {
  id: string;
  severity: "high" | "normal";
  text: string;
  /** The facts behind it, plain. */
  evidence: string[];
  /** "maps check" (free) or "tracking" (paid). */
  source: "maps check" | "tracking";
}

const names = (rs: readonly GbpRow[], n = 3) => rs.slice(0, n).map((r) => r.name).join(", ") + (rs.length > n ? `, +${rs.length - n}` : "");
const norm = (c: string) => c.toLowerCase().trim();
const DAY = 86_400_000;

/** A plain, ordered list of what the client's profile lacks against its competitors, each with its evidence. */
export function whatToFix(t: GbpTable, now: number = Date.now()): FixItem[] {
  const { you, competitors } = t;
  const out: FixItem[] = [];
  if (!you || competitors.length === 0) return out;
  // The facts compared come from a daily profile snapshot when tracking has read the client, else from the map check.
  const base: FixItem["source"] = you.source === "profile" ? "tracking" : "maps check";

  // 1. Categories competitors list and the client doesn't.
  const mine = new Set([you.primaryCategory, ...you.categories].filter(Boolean).map((c) => norm(c as string)));
  const counts = new Map<string, { label: string; rows: GbpRow[] }>();
  for (const c of competitors) {
    for (const cat of new Set([c.primaryCategory, ...c.categories].filter(Boolean) as string[])) {
      const e = counts.get(norm(cat)) ?? { label: cat, rows: [] };
      e.rows.push(c);
      counts.set(norm(cat), e);
    }
  }
  const need = Math.max(2, Math.ceil(competitors.length / 2));
  const missing = [...counts.entries()].filter(([k, e]) => !mine.has(k) && e.rows.length >= need).sort((a, b) => b[1].rows.length - a[1].rows.length).slice(0, 3);
  for (const [k, e] of missing) {
    out.push({
      id: `category:${k}`,
      severity: e.rows.length > competitors.length / 2 ? "high" : "normal",
      text: `${e.rows.length} of ${competitors.length} competitors list "${e.label}" as a category; you don't.`,
      evidence: [`Listed by ${names(e.rows)}`, `Your categories: ${[you.primaryCategory, ...you.categories].filter(Boolean).join(", ") || "none read"}`],
      source: base,
    });
  }

  // 2. Reviews: total.
  const theirReviews = competitors.map((c) => c.reviews).filter((v): v is number => v != null);
  const medReviews = median(theirReviews);
  if (you.reviews != null && medReviews != null && theirReviews.length >= 2 && you.reviews < medReviews * 0.6) {
    out.push({
      id: "reviews:total",
      severity: you.reviews < medReviews * 0.35 ? "high" : "normal",
      text: `Competitors have about ${Math.round(medReviews)} reviews; you have ${you.reviews}.`,
      evidence: competitors.filter((c) => c.reviews != null).slice(0, 4).map((c) => `${c.name}: ${c.reviews}`),
      source: base,
    });
  }

  // 3. Reviews: pace (paid).
  const pace = median(competitors.map((c) => c.reviews30).filter((v): v is number => v != null));
  if (you.reviews30 != null && pace != null && pace >= 2 && you.reviews30 < pace * 0.6) {
    out.push({
      id: "reviews:pace",
      severity: "high",
      text: `They get about ${Math.round(pace)} reviews a month; you get ${you.reviews30}.`,
      evidence: [`Last 30 days, from the reviews read for each business`, ...competitors.filter((c) => c.reviews30 != null).slice(0, 4).map((c) => `${c.name}: ${c.reviews30}`)],
      source: "tracking",
    });
  }

  // 4. Unanswered reviews (paid).
  if (you.unanswered && you.unanswered > 0) {
    out.push({
      id: "reviews:unanswered",
      severity: you.unanswered >= 5 ? "high" : "normal",
      text: `${you.unanswered} review${you.unanswered === 1 ? " has" : "s have"} no reply: reply to the ${Math.min(5, you.unanswered)} newest first.`,
      evidence: [you.replyRate != null ? `Reply rate ${Math.round(you.replyRate * 100)}%` : "", ...(competitors.some((c) => c.replyRate != null) ? [`Competitors reply to ${Math.round((median(competitors.map((c) => c.replyRate).filter((v): v is number => v != null)) ?? 0) * 100)}% (median)`] : [])].filter(Boolean),
      source: "tracking",
    });
  }

  // 5. Rating.
  const medRating = median(competitors.map((c) => c.rating).filter((v): v is number => v != null));
  if (you.rating != null && medRating != null && you.rating < medRating - 0.2) {
    out.push({ id: "rating", severity: "normal", text: `Your rating is ${you.rating.toFixed(1)}; competitors are around ${medRating.toFixed(1)}.`, evidence: competitors.filter((c) => c.rating != null).slice(0, 4).map((c) => `${c.name}: ${c.rating!.toFixed(1)}`), source: base });
  }

  // 6. Photos.
  const medPhotos = median(competitors.map((c) => c.photos).filter((v): v is number => v != null));
  if (you.photos != null && medPhotos != null && medPhotos >= 10 && you.photos < medPhotos * 0.5) {
    out.push({ id: "photos", severity: "normal", text: `Competitors show about ${Math.round(medPhotos)} photos; you show ${you.photos}.`, evidence: competitors.filter((c) => c.photos != null).slice(0, 4).map((c) => `${c.name}: ${c.photos}`), source: base });
  }

  // 7. Claimed.
  if (you.claimed === false) {
    out.push({ id: "claimed", severity: "high", text: "Your listing isn't claimed.", evidence: [`${competitors.filter((c) => c.claimed).length} of ${competitors.length} competitors are claimed`], source: base });
  }

  // 8. Hours.
  const hourVals = competitors.map((c) => c.hoursPerWeek).filter((v): v is number => v != null);
  if (hourVals.length >= 2) {
    const medH = median(hourVals)!;
    if (you.hoursPerWeek == null) {
      out.push({ id: "hours:missing", severity: "normal", text: "Your listing has no opening hours; most competitors list theirs.", evidence: [`${hourVals.length} of ${competitors.length} competitors list hours`], source: base });
    } else if (you.hoursPerWeek < medH * 0.7) {
      out.push({ id: "hours:short", severity: "normal", text: `You list ${you.hoursPerWeek} hours a week; competitors list about ${Math.round(medH)}.`, evidence: competitors.filter((c) => c.hoursPerWeek != null).slice(0, 4).map((c) => `${c.name}: ${c.hoursPerWeek} h`), source: base });
    }
  }

  // 9. Posts (paid).
  const postPace = median(competitors.map((c) => c.posts30).filter((v): v is number => v != null));
  if (you.posts30 != null && postPace != null && postPace >= 2 && you.posts30 < postPace * 0.5) {
    const ago = you.lastPostAt ? `${Math.round((now - you.lastPostAt) / DAY)} days ago` : "never";
    out.push({ id: "posts", severity: "normal", text: `Competitors post about ${Math.round(postPace)} times a month; your last post was ${ago}.`, evidence: competitors.filter((c) => c.posts30 != null).slice(0, 4).map((c) => `${c.name}: ${c.posts30} in 30 days`), source: "tracking" });
  }

  const rank = { high: 0, normal: 1 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
