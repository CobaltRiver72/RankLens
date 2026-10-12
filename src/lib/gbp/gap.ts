// ---------------------------------------------------------------------------
// The business profile gap (docs/COMP-GAP-PLAN.md, Part G): for ONE main keyword, the client's Google Business Profile against the
// map competitors the owner chose for it (5 is what the plan reads). Per area, what the competitors have, how many of them, and
// whether the client does: main category, extra categories, services, attributes, review topics, reviews (count, rating, pace,
// reply rate), photos, posts and opening hours.
//
// Every line is EVIDENCE, never a decision: it names the businesses and the day each was read. Jev decides what to change and the
// owner changes the profile; RankLens never writes to a profile. A number the data doesn't have is null, never made up. Services
// are only as known as DataForSEO's profile snapshot makes them (docs/LINKMAP-API-CONTRACT.md §14.2).
//
// Pure: no I/O. Built from the same rows as the Business profiles table (compare.ts).
// ---------------------------------------------------------------------------

import type { GbpRow } from "./compare.ts";

/** One business in a gap: who, and which day its numbers are from. */
export interface GapBusiness {
  cid: string | null;
  name: string;
  domain: string | null;
  /** The day its profile numbers were read (yyyy-mm-dd): a daily profile snapshot, else the map check. */
  readOn: string | null;
  source: "profile" | "maps";
}

/** A thing some competitors list, with who and whether the client does. */
export interface GapItem {
  label: string;
  /** How many of the competitors with this data list it. */
  count: number;
  of: number;
  clientHas: boolean | null;
  businesses: GapBusiness[];
}

export type MetricId = "reviews" | "rating" | "reviews30" | "replyRate" | "photos" | "posts30" | "hoursPerWeek";

export interface GapMetric {
  id: MetricId;
  label: string;
  you: number | null;
  median: number | null;
  /** The client is clearly below the competitors' median (null when it can't be said). */
  behind: boolean | null;
  per: { business: GapBusiness; value: number | null }[];
}

/** One plain line of the gap: what, and the evidence behind it. */
export interface GapLine {
  id: string;
  area: "main-category" | "category" | "service" | "attribute" | "topic" | "reviews" | "photos" | "posts" | "hours";
  text: string;
  /** Which businesses, read on which day. */
  evidence: string[];
  /** The client already has it (false: it lacks it), null when the client's side isn't known. */
  clientHas: boolean | null;
}

export interface BusinessGap {
  keyword: string;
  /** The day the newest of these numbers was read. */
  asOf: string | null;
  you: (GapBusiness & { primaryCategory: string | null; categories: string[]; services: string[] | null; attributes: string[] | null }) | null;
  competitors: GapBusiness[];
  /** Chosen competitors with no numbers yet (not read, not in the map checks). */
  notRead: { cid: string; name: string }[];
  mainCategory: { items: GapItem[]; youUse: string | null; of: number };
  extraCategories: GapItem[];
  /** `known: false` when no profile snapshot of any of them lists services. */
  services: { known: boolean; items: GapItem[] };
  /** The attributes the competitors have; `clientKnown` false when the client's profile hasn't been read. */
  attributes: { clientKnown: boolean; items: GapItem[] };
  topics: { topic: string; businesses: number; mentions: number; yourMentions: number | null }[];
  metrics: GapMetric[];
  lines: GapLine[];
}

const dayOf = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const lc = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round1 = (n: number) => Math.round(n * 10) / 10;

/** A business as it appears in a gap. */
export function gapBusiness(r: GbpRow): GapBusiness {
  return { cid: r.cid, name: r.name, domain: r.domain, readOn: r.source === "profile" ? (r.asOf ?? null) : dayOf(r.checkedAt), source: r.source };
}

const evidenceOf = (bs: readonly GapBusiness[], n = 5) => bs.slice(0, n).map((b) => `${b.name}${b.readOn ? `, read ${b.readOn}` : ""}`).concat(bs.length > n ? [`+${bs.length - n} more`] : []);

/** Count how many of `rows` list each thing (case-insensitive, listed once per business); the client's own list marks `clientHas`. */
function tally(rows: readonly GbpRow[], pick: (r: GbpRow) => readonly string[] | undefined, mine: readonly string[] | null | undefined, of: number): GapItem[] {
  const by = new Map<string, GapItem>();
  const own = mine ? new Set(mine.map(lc)) : null;
  for (const r of rows) {
    for (const label of new Set((pick(r) ?? []).filter(Boolean))) {
      const k = lc(label);
      const e = by.get(k) ?? { label, count: 0, of, clientHas: own ? own.has(k) : null, businesses: [] };
      if (!e.businesses.some((b) => b.cid === r.cid && b.name === r.name)) {
        e.count++;
        e.businesses.push(gapBusiness(r));
      }
      by.set(k, e);
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

const num = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v);

function metric(id: MetricId, label: string, you: GbpRow | null, rows: readonly GbpRow[], value: (r: GbpRow) => number | null | undefined, { minMedian = 0, ratio = 0.6, gap = null as number | null } = {}): GapMetric {
  const per = rows.map((r) => ({ business: gapBusiness(r), value: num(value(r)) }));
  const med = median(per.map((p) => p.value).filter((v): v is number => v != null));
  const mine = you ? num(value(you)) : null;
  let behind: boolean | null = null;
  if (mine != null && med != null && per.filter((p) => p.value != null).length >= 2) behind = gap != null ? mine < med - gap : med >= minMedian && mine < med * ratio;
  return { id, label, you: mine, median: med == null ? null : round1(med), behind, per };
}

/**
 * The gap for one keyword. `you` is the client's row (null when its listing isn't known), `competitors` the rows of the map
 * competitors chosen for the keyword (in the order chosen), `notRead` the chosen ones with no row at all.
 */
export function buildGap(o: { keyword: string; you: GbpRow | null; competitors: readonly GbpRow[]; notRead?: readonly { cid: string; name: string }[]; now?: number }): BusinessGap {
  const { you, competitors: rows } = o;
  const n = rows.length;
  const days = [you, ...rows].map((r) => (r ? gapBusiness(r).readOn : null)).filter((d): d is string => !!d).sort();
  const mineCats = you ? [you.primaryCategory, ...you.categories].filter((c): c is string => !!c) : null;
  const lines: GapLine[] = [];

  // Main category: what the competitors use, counted.
  const mains = tally(rows, (r) => (r.primaryCategory ? [r.primaryCategory] : []), you?.primaryCategory ? [you.primaryCategory] : null, n);
  const withMain = rows.filter((r) => r.primaryCategory).length;
  const youUse = you?.primaryCategory ?? null;
  if (mains.length) {
    const top = mains[0];
    lines.push({
      id: `main:${lc(top.label)}`,
      area: "main-category",
      text: `${top.count} of ${withMain} use "${top.label}" as the main category${youUse ? (lc(youUse) === lc(top.label) ? "; so do you." : `; yours is "${youUse}".`) : "; your main category isn't known."}`,
      evidence: evidenceOf(top.businesses),
      clientHas: youUse ? lc(youUse) === lc(top.label) : null,
    });
  }

  // Extra categories: each with how many list it and whether the client does (as any of its categories).
  const extras = tally(rows, (r) => r.categories, mineCats, n);
  for (const e of extras.filter((x) => x.clientHas === false || x.clientHas === null).slice(0, 6)) {
    lines.push({ id: `category:${lc(e.label)}`, area: "category", text: `${e.count} of ${n} list "${e.label}" as an extra category${e.clientHas === false ? "; you don't." : "."}`, evidence: evidenceOf(e.businesses), clientHas: e.clientHas });
  }

  // Services: only when a profile snapshot listed them.
  const sv = rows.filter((r) => r.services?.length);
  const services = { known: sv.length > 0, items: tally(sv, (r) => r.services, you?.services ?? null, sv.length) };
  for (const s of services.items.filter((x) => x.clientHas !== true).slice(0, 6)) {
    lines.push({ id: `service:${lc(s.label)}`, area: "service", text: `${s.count} of ${sv.length} list the service "${s.label}"${s.clientHas === false ? "; you don't." : "."}`, evidence: evidenceOf(s.businesses), clientHas: s.clientHas });
  }

  // Attributes: the available ones the client lacks.
  const clientAttrKnown = !!you && you.source === "profile";
  const av = rows.filter((r) => r.attributes?.length);
  const attrItems = tally(av, (r) => r.attributes, clientAttrKnown ? (you?.attributes ?? []) : null, av.length);
  const attributes = { clientKnown: clientAttrKnown, items: attrItems };
  for (const a of attrItems.filter((x) => x.clientHas === false).slice(0, 6)) {
    lines.push({ id: `attribute:${lc(a.label)}`, area: "attribute", text: `${a.count} of ${av.length} have the attribute "${a.label}"; you don't.`, evidence: evidenceOf(a.businesses), clientHas: false });
  }

  // Review topics (Google's own place_topics): the topics customers raise for them.
  const tb = new Map<string, { topic: string; businesses: number; mentions: number }>();
  for (const r of rows) for (const t of r.topics ?? []) {
    const e = tb.get(lc(t.topic)) ?? { topic: t.topic, businesses: 0, mentions: 0 };
    e.businesses++;
    e.mentions += t.count;
    tb.set(lc(t.topic), e);
  }
  const mineTopics = new Map((you?.topics ?? []).map((t) => [lc(t.topic), t.count]));
  const topics = [...tb.values()]
    .sort((a, b) => b.businesses - a.businesses || b.mentions - a.mentions || a.topic.localeCompare(b.topic))
    .slice(0, 12)
    .map((t) => ({ ...t, yourMentions: you?.topics ? (mineTopics.get(lc(t.topic)) ?? 0) : null }));
  for (const t of topics.filter((x) => x.businesses >= Math.max(2, Math.ceil(n / 2)) && x.yourMentions === 0).slice(0, 3)) {
    lines.push({ id: `topic:${lc(t.topic)}`, area: "topic", text: `Customers of ${t.businesses} of ${n} competitors mention "${t.topic}"; none of yours do.`, evidence: evidenceOf(rows.filter((r) => r.topics?.some((x) => lc(x.topic) === lc(t.topic))).map(gapBusiness)), clientHas: false });
  }

  // Numbers: reviews, rating, pace, reply rate, photos, posts, hours.
  const metrics: GapMetric[] = [
    metric("reviews", "Reviews", you, rows, (r) => r.reviews),
    metric("rating", "Rating", you, rows, (r) => r.rating, { gap: 0.2 }),
    metric("reviews30", "Reviews, last 30 days", you, rows, (r) => r.reviews30, { minMedian: 2 }),
    metric("replyRate", "Reply rate", you, rows, (r) => r.replyRate, { gap: 0.2 }),
    metric("photos", "Photos", you, rows, (r) => r.photos, { minMedian: 10, ratio: 0.5 }),
    metric("posts30", "Posts, last 30 days", you, rows, (r) => r.posts30, { minMedian: 2, ratio: 0.5 }),
    metric("hoursPerWeek", "Hours a week", you, rows, (r) => r.hoursPerWeek, { ratio: 0.7 }),
  ];
  const M = Object.fromEntries(metrics.map((m) => [m.id, m])) as Record<MetricId, GapMetric>;
  const per = (m: GapMetric, fmt: (v: number) => string) => m.per.filter((p) => p.value != null).slice(0, 5).map((p) => `${p.business.name}: ${fmt(p.value as number)}${p.business.readOn ? `, read ${p.business.readOn}` : ""}`);
  if (M.reviews.behind) lines.push({ id: "reviews:count", area: "reviews", text: `Competitors have about ${Math.round(M.reviews.median!)} reviews (median); you have ${M.reviews.you}.`, evidence: per(M.reviews, (v) => String(v)), clientHas: false });
  if (M.rating.behind) lines.push({ id: "reviews:rating", area: "reviews", text: `Their median rating is ${M.rating.median!.toFixed(1)}; yours is ${M.rating.you!.toFixed(1)}.`, evidence: per(M.rating, (v) => v.toFixed(1)), clientHas: false });
  if (M.reviews30.behind) lines.push({ id: "reviews:pace", area: "reviews", text: `They get about ${Math.round(M.reviews30.median!)} reviews a month (median); you get ${M.reviews30.you}.`, evidence: per(M.reviews30, (v) => String(v)), clientHas: false });
  if (M.replyRate.behind) lines.push({ id: "reviews:reply", area: "reviews", text: `They reply to ${Math.round(M.replyRate.median! * 100)}% of reviews (median); you reply to ${Math.round(M.replyRate.you! * 100)}%.`, evidence: per(M.replyRate, (v) => `${Math.round(v * 100)}%`), clientHas: false });
  if (M.photos.behind) lines.push({ id: "photos", area: "photos", text: `They show about ${Math.round(M.photos.median!)} photos (median); you show ${M.photos.you}.`, evidence: per(M.photos, (v) => String(v)), clientHas: false });
  if (M.posts30.behind) lines.push({ id: "posts", area: "posts", text: `They post about ${Math.round(M.posts30.median!)} times a month (median); you posted ${M.posts30.you} in the last 30 days.`, evidence: per(M.posts30, (v) => `${v} in 30 days`), clientHas: false });
  if (M.hoursPerWeek.behind) lines.push({ id: "hours", area: "hours", text: `They list about ${Math.round(M.hoursPerWeek.median!)} hours a week (median); you list ${M.hoursPerWeek.you}.`, evidence: per(M.hoursPerWeek, (v) => `${v} h`), clientHas: false });
  else if (you && you.hoursPerWeek == null && M.hoursPerWeek.median != null) lines.push({ id: "hours:missing", area: "hours", text: `Your listing has no opening hours; ${M.hoursPerWeek.per.filter((p) => p.value != null).length} of ${n} competitors list theirs.`, evidence: per(M.hoursPerWeek, (v) => `${v} h`), clientHas: false });

  return {
    keyword: o.keyword,
    asOf: days.length ? days[days.length - 1] : null,
    you: you ? { ...gapBusiness(you), primaryCategory: you.primaryCategory ?? null, categories: you.categories, services: you.services ?? null, attributes: you.attributes ?? null } : null,
    competitors: rows.map(gapBusiness),
    notRead: [...(o.notRead ?? [])],
    mainCategory: { items: mains, youUse, of: withMain },
    extraCategories: extras,
    services,
    attributes,
    topics,
    metrics,
    lines,
  };
}

/** FNV-1a, base 36: a short stable fingerprint of a text. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * A fingerprint of what the gap SAYS (the businesses, their categories, services, attributes and numbers; not the days they were
 * read on), so it changes when something worth deciding on changed: a new competitor, a category added, a rating moved. A profile
 * re-read that found nothing new keeps it, so the same gap is never sent to Jev twice. The pace and counts are bucketed so a review
 * more or less doesn't count as a change.
 */
export function gapFingerprint(g: BusinessGap): string {
  const bucket = (v: number | null, step: number) => (v == null ? null : Math.round(v / step) * step);
  const biz = (b: GapBusiness) => b.cid ?? b.name;
  const metricKey = g.metrics.map((m) => [m.id, bucket(m.you, m.id === "rating" || m.id === "replyRate" ? 0.2 : m.id === "reviews" || m.id === "photos" ? 10 : 2), ...m.per.map((p) => [biz(p.business), bucket(p.value, m.id === "rating" || m.id === "replyRate" ? 0.2 : m.id === "reviews" || m.id === "photos" ? 10 : 2)])]);
  return fnv(
    JSON.stringify([
      g.keyword.toLowerCase(),
      g.you && [g.you.cid, g.you.primaryCategory, [...g.you.categories].sort(), [...(g.you.services ?? [])].sort(), [...(g.you.attributes ?? [])].sort()],
      g.competitors.map(biz).sort(),
      g.mainCategory.items.map((i) => [i.label, i.count]),
      g.extraCategories.map((i) => [i.label, i.count]),
      g.services.items.map((i) => [i.label, i.count]),
      g.attributes.items.map((i) => [i.label, i.count]),
      metricKey,
    ]),
  );
}

/** What a business contributes to the payload sent to Jev (contract §14.3). */
export interface JobBusiness {
  name: string;
  cid: string | null;
  readOn: string | null;
  mainCategory: string | null;
  extraCategories: string[];
  services: string[] | null;
  attributes: string[] | null;
  reviews: number | null;
  rating: number | null;
  reviewsLast30: number | null;
  postsLast30: number | null;
  photos: number | null;
  hoursPerWeek: number | null;
}

const jobBusiness = (r: GbpRow): JobBusiness => ({
  name: r.name,
  cid: r.cid,
  readOn: gapBusiness(r).readOn,
  mainCategory: r.primaryCategory ?? null,
  extraCategories: r.categories,
  services: r.services?.length ? r.services : null,
  attributes: r.attributes?.length ? r.attributes : null,
  reviews: r.reviews ?? null,
  rating: r.rating ?? null,
  reviewsLast30: r.reviews30 ?? null,
  postsLast30: r.posts30 ?? null,
  photos: r.photos ?? null,
  hoursPerWeek: r.hoursPerWeek ?? null,
});

/**
 * The `gbp_decide` job's payload (§14.3): the client's categories, services and attributes; each competitor's categories, services,
 * attributes, reviews, rating, pace, photos, posts and hours; the client's pages per service; the read day of each. Numbers and
 * names only: nothing here is a decision.
 */
export function gapJobPayload(g: BusinessGap, you: GbpRow | null, rows: readonly GbpRow[], servicePages: readonly { name: string; url: string }[] = []) {
  return {
    schemaVersion: 1 as const,
    keyword: g.keyword,
    asOf: g.asOf,
    client: you ? jobBusiness(you) : null,
    competitors: rows.map(jobBusiness),
    servicePages: servicePages.slice(0, 60),
    label: "evidence-not-a-decision" as const,
  };
}
