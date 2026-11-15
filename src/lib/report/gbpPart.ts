// ---------------------------------------------------------------------------
// "Your Google Business Profile" in the monthly client report: the client's profile against the top 3 on Google Maps, from reads RankLens already holds
// (the review race, posts and photos, the profile checklist and its ticks, the fake-listing finder, the Business Profile visits from Analytics, and the
// profile's daily history). Nothing here is bought or worked out from anything that was not stored: a part with nothing behind it is null, never zero, and the
// report leaves it out.
//
// Pure: the server reads the stored bodies (mcp/tools/clientReport.mjs `gbpFor`) and passes them in; this keeps the few numbers a client reads and draws them.
// ---------------------------------------------------------------------------

import { listingVisitLabels } from './clientAnalyticsWords.ts';
import { esc, kpi } from "./brand/parts.ts";
import { TO_CONFIRM, plainText as P } from "./brand/plain.ts";
import { suppressNewReviews } from "./reviewQuality.ts";

/**
 * Google's attribute codes ("has_wheelchair_accessible_entrance") are never printed. A code becomes plain words with a capital first letter ("Wheelchair accessible
 * entrance"): the has_/is_/offers_ lead-in goes, the underscores become spaces. A word that already reads as words is left alone.
 */
export function plainAttributeWords(line: string): string {
  const words = (code: string) => code.replace(/^(?:has|is|offers|accepts|serves|requires|allows)_/i, "").replace(/_+/g, " ").trim();
  const out = line.replace(/\b[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+\b/g, (code) => words(code));
  return out === line ? line : out.replace(/^[a-z]/, (c) => c.toUpperCase());
}

// --- FIX 18 R12: what is an "idea from the top shops" ---
const CAT_WORD = /^(?:Main|Extra) category:\s*(.+)$/i;
const NOISE = new Set(["service", "services", "shop", "store", "company", "center", "centre", "studio", "installer", "contractor", "and", "the", "auto", "automotive", "car", "vehicle"]);
const stem = (w: string) => w.replace(/(?:ing|es|s)$/, (m) => (w.length - m.length >= 3 ? "" : m));
const toks = (t: string) => (t.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !NOISE.has(w)).map(stem);
/** A suggested category the shop already offers as a core service ("Window tinting service" for a Window Tinting shop) is not an idea. */
export function isOwnServiceIdea(line: string, serviceNames: readonly string[]): boolean {
  const cat = CAT_WORD.exec(line)?.[1];
  if (!cat) return false;
  const c = toks(cat);
  if (!c.length) return false;
  return serviceNames.some((n) => { const s = toks(n); return s.length > 0 && (s.every((w) => c.includes(w)) || c.every((w) => s.includes(w))); });
}
/** A category from another trade (a home-window shop for a tint shop): never suggested. */
const TRADE = new Set(["detailing", "detail", "wash", "washing", "polish", "polishing", "coating", "ceramic", "tint", "tinting", "window", "film", "wrap", "wraps", "vinyl", "paint", "protection", "ppf", "spa", "clean", "cleaning", "interior", "exterior", "correction", "restoration", "car", "boat", "marine", "rv", "motorcycle", "truck", "headlight", "stereo", "audio", "sound", "dent", "dents", "repair", "windshield", "glass"]);
const TRADE_STEM = new Set([...TRADE].map(stem));
/**
 * A category from another trade is never suggested (a home-window shop, an auto body shop or an auto glass shop for a detailing, PPF and tint shop). Kept only when a word of it is a word of
 * the shop's own services, or of the work an auto-appearance shop does at all (detailing, coating, tint, film, wrap, paint protection …) and, for the repair-like words (glass,
 * windshield, repair, dent, audio), only when the shop's own services use that word.
 */
export const isOffTradeCategory = (line: string, serviceNames: readonly string[] = []): boolean => {
  const cat = CAT_WORD.exec(line)?.[1];
  if (!cat) return false;
  if (/\b(?:window treatment|curtain|blind|shade|furniture|home improvement|real estate|contractor)\b/i.test(cat)) return true;
  const own = new Set(serviceNames.flatMap((n) => toks(n)));
  if (own.has(stem("windshield")) || own.has(stem("glass"))) { own.add(stem("windshield")); own.add(stem("glass")); }
  const SPECIFIC = new Set(["glass", "windshield", "repair", "dent", "dents", "stereo", "audio", "sound", "headlight", "marine", "boat", "rv", "motorcycle", "truck", "restoration"].map(stem));
  const words = (cat.toLowerCase().match(/[a-z]{2,}/g) ?? []).map(stem);
  const body = /\b(?:body|collision|paintless|bodyshop|auto parts|tires?|oil change|mechanic|transmission|towing|brake)\b/i.test(cat);
  if (body) return !words.some((w) => own.has(w));
  if (words.some((w) => SPECIFIC.has(w) && !own.has(w))) return true; // glass, repair, boat, truck, audio … only for a shop whose own services use that word
  return !words.some((w) => own.has(w) || (TRADE_STEM.has(w) && !SPECIFIC.has(w)));
};
/** A detail Google lists on a profile (not a category or a service): "Wheelchair accessible entrance". */
export const isAttributeIdea = (line: string): boolean => !CAT_WORD.test(line) && /\b(?:wheelchair|accessible|wi-?fi|restroom|parking|appointment|online (?:booking|estimates?)|payment|accepts|credit cards?|nfc|lgbtq|women|veteran|black-owned|gender|welcoming|on-?site|curbside|delivery|pickup|waiting room|seating|entrance|elevator)\b/i.test(line);

export interface GbpBusinessRow {
  name: string;
  isYou: boolean;
  /** New reviews in the report month. Null: the stored reviews don't reach back that far, so it can't be said. */
  newReviews: number | null;
  /** The newest rating read. */
  rating: number | null;
  /** Reviews on Google in all. */
  totalReviews: number | null;
  /** The owner's replies: answered of all stored reviews. Null: no reviews stored. */
  replies: { answered: number; of: number } | null;
  /** Google posts in the report month, and in the last 30 days. Null: this business's posts were never read, so "none" would be a guess. */
  posts: { month: number; last30: number } | null;
  /** Photos added over the span between two readings of the profile (days). Null: fewer than two readings. */
  photosAdded: { count: number; days: number; from?: string | null; to?: string | null } | null;
  postsReadOn?: string | null;
}

export interface GbpPerformancePart {
  version: string;
  month: string;
  state: string;
  reason?: string | null;
  period: {start:string;end:string};
  timeZone?: string | null;
  source?: string;
  fetchedAt?: number;
  exportedAt?: number | null;
  sourceFile?: string | null;
  account?: string;
  location?: string;
  metrics: Record<string,{value:number|null;state:string;days:number;expectedDays:number;firstDay?:string|null;lastDay?:string|null}>;
  discovery: {query:string;value:number|null;threshold:number|null}[];
  discoveryState?: string;
  discoveryError?: {code:string;message:string} | null;
  caveat?: string;
  refresh?: {state:string;at:number;error?:{code:string;message:string}|null}|null;
}
export interface GbpAttributionStatus {
  state: "measured" | "disconnected" | "not-checked-in-period" | "unread";
  reason: string;
  period?: {start:string;end:string};
  timeZone?: string | null;
  leadEvents?: string[];
  linkToUse?: string | null;
}
export interface GbpReportPart {
  month: string;
  /** The client and the businesses at the top of its Maps results on its main searches. */
  businesses: GbpBusinessRow[];
  /** Things the top shops have on their profile: done (the client has it, or the owner ticked it) of the lines checked, and the lines still open. */
  checklist: { done: number; total: number; open: { line: string; topShops: string | null }[] } | null;
  /** Visits and leads that came from the profile's website link (Analytics), the month and the month before. */
  visits: { visits: number; before: number | null; leads: number | null; leadsBefore: number | null } | null;
  visitsStatus?: GbpAttributionStatus;
  performance?: GbpPerformancePart | null;
  /** Listings in the client's Maps results that look fake. `checked`: how many businesses were looked at. Listings the owner marked fine are left out. */
  spam: { checked: number; listings: { name: string; signs: string[]; places: string | null }[] } | null;
  /** Rating and review count at the end of each month the profile's daily history covers (oldest first). */
  history: { month: string; rating: number | null; reviews: number | null }[] | null;
}

// --- the stored bodies, as the server answers them (only what is read) ---------------------------------------------------------------
interface RaceRowIn {
  name: string;
  isYou?: boolean;
  total?: number | null;
  rating?: number | null;
  coverage?: { from: number | null; reachesStart?: boolean };
  months?: { month: string; count: number }[];
  reply?: { answered: number; unanswered: number };
  stored?: number;
}
interface PostsRowIn {
  name: string;
  postsRead?: boolean;
  months?: { month: string; count: number }[];
  last30?: number;
  postsReadOn?: string | null;
  photos?: { added: number | null; days: number | null; from?: number | null; readAt?: number | null };
}
export interface GbpBodies {
  race?: { hasMaps?: boolean; you?: RaceRowIn | null; rivalRows?: RaceRowIn[] } | null;
  posts?: { you?: PostsRowIn | null; rivalRows?: PostsRowIn[] } | null;
  checklist?: { youKnown?: boolean; summary?: { open: number; done: number; total: number }; items?: { label: string; state: string; status: string; count: number | null; of: number }[] } | null;
  attribution?: GbpAttributionStatus;
  performance?: GbpPerformancePart | null;
  profile?: { timeZone?: string | null; range?: {start:string;end:string}; connected?: boolean; taggedVisitsSeen?: boolean; leadEvents?: string[]; totals?: { sessions: number; leads: number }; previous?: { totals?: { sessions: number; leads: number }; startsLater?: string | null } } | null;
  spam?: { checked?: number; findings?: { name: string; level?: string; flags?: { text: string }[]; positionsText?: string | null; notSpam?: unknown }[] } | null;
  history?: { day: string; profile?: { rating?: number | null; reviews?: number | null } }[] | null;
}

const monthStartMs = (m: string) => Date.parse(`${m}-01T00:00:00Z`);

export function buildGbpPart(b: GbpBodies, month: string): GbpReportPart | null {
  const race = b.race?.hasMaps === false ? null : b.race;
  const raceRows = race ? [...(race.you ? [{ ...race.you, isYou: true }] : []), ...(race.rivalRows ?? []).map((r) => ({ ...r, isYou: false }))] : [];
  const postsRows = b.posts ? [...(b.posts.you ? [b.posts.you] : []), ...(b.posts.rivalRows ?? [])] : [];
  const byName = new Map<string, PostsRowIn>(postsRows.map((r) => [r.name, r]));
  const businesses: GbpBusinessRow[] = raceRows
    .filter((r) => r.name)
    .map((r) => {
      const cell = r.months?.find((m) => m.month === month);
      // The month's count is only a count when the stored reviews reach back to the month's start.
      const covered = !!cell && (r.coverage?.reachesStart || (r.coverage?.from != null && r.coverage.from <= monthStartMs(month)));
      const answered = r.reply?.answered ?? 0;
      const all = answered + (r.reply?.unanswered ?? 0);
      const p = byName.get(r.name);
      const pc = p?.postsRead ? p.months?.find((m) => m.month === month) : undefined;
      return {
        name: r.name,
        isYou: !!r.isYou,
        newReviews: !suppressNewReviews(month) && covered && cell ? cell.count : null,
        rating: r.rating ?? null,
        totalReviews: r.total ?? null,
        replies: all > 0 ? { answered, of: all } : null,
        posts: p?.postsRead && pc ? { month: pc.count, last30: p.last30 ?? 0 } : null,
        photosAdded: p?.photos?.added != null && p.photos.days != null ? { count: p.photos.added, days: p.photos.days, from:p.photos.from ? new Date(p.photos.from).toISOString().slice(0,10):null, to:p.photos.readAt ? new Date(p.photos.readAt).toISOString().slice(0,10):null } : null,
        postsReadOn:p?.postsReadOn ?? null,
      };
    });
  const hasYou = businesses.some((x) => x.isYou);
  const cl = b.checklist && b.checklist.youKnown !== false && b.checklist.summary && b.checklist.summary.total > 0 ? b.checklist : null;
  const checklist = cl
    ? {
        done: cl.summary!.done,
        total: cl.summary!.total,
        open: (cl.items ?? [])
          .filter((i) => i.state === "open")
          .slice(0, 5)
          .map((i) => ({ line: plainAttributeWords(P(i.label)), topShops: i.count != null && i.of ? `${i.count} of ${i.of}` : null })),
      }
    : null;
  const pr = b.profile;
  const visits =
    pr?.connected && pr.taggedVisitsSeen && pr.totals
      ? { visits: pr.totals.sessions, before: pr.previous && !pr.previous.startsLater ? (pr.previous.totals?.sessions ?? null) : null, leads: (pr.leadEvents ?? []).length ? pr.totals.leads : null, leadsBefore: (pr.leadEvents ?? []).length && pr.previous && !pr.previous.startsLater ? (pr.previous.totals?.leads ?? null) : null }
      : null;
  const sp = b.spam;
  const spam = sp && (sp.checked ?? 0) > 0 ? { checked: sp.checked ?? 0, listings: (sp.findings ?? []).filter((f) => !f.notSpam).slice(0, 5).map((f) => ({ name: f.name, signs: (f.flags ?? []).slice(0, 2).map((x) => x.text), places: f.positionsText ?? null })) } : null;
  // Rating and review count at the end of each month: the newest daily snapshot of the month, for the months up to the report's.
  const byMonth = new Map<string, { day: string; rating: number | null; reviews: number | null }>();
  for (const s of b.history ?? []) {
    const m = s.day.slice(0, 7);
    if (m > month) continue;
    const cur = byMonth.get(m);
    if (!cur || s.day > cur.day) byMonth.set(m, { day: s.day, rating: s.profile?.rating ?? null, reviews: s.profile?.reviews ?? null });
  }
  const history = [...byMonth.entries()].sort((a, c) => a[0].localeCompare(c[0])).slice(-6).map(([m, v]) => ({ month: m, rating: v.rating, reviews: v.reviews }));
  const visitsStatus: GbpAttributionStatus = visits
    ? {state:"measured",reason:"Website sessions and recorded lead events attributed to the tagged profile link; these are not native Google profile actions.",period:pr?.range,timeZone:pr?.timeZone,leadEvents:pr?.leadEvents,linkToUse:b.attribution?.linkToUse}
    : b.attribution ?? {state:pr?.connected ? "not-checked-in-period" : "disconnected",reason:pr?.connected ? "No tagged profile sessions were observed. This does not prove there was no profile traffic." : "Google Analytics profile-link attribution is not connected or has no stored coverage for this period."};
  const part: GbpReportPart = { month, businesses: hasYou ? businesses : [], checklist, visits, visitsStatus, ...(b.performance ? {performance:b.performance}:{}), spam, history: history.length >= 2 ? history : null };
  return part.businesses.length || part.checklist || part.visits || part.spam || part.history || b.attribution || b.performance ? part : null;
}

// --- the page ----------------------------------------------------------------------------------------------------------------------------------

const fmt = (n: number) => n.toLocaleString("en-US");
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const monthShort = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** A cell: the client's own missing figure is TO CONFIRM; a rival's that Google or the reads did not give is "Not available". */
function cell(you: boolean, text: string | null, cls = "n"): string {
  if (text != null) return `<td class="${cls}">${esc(text)}</td>`;
  return you ? `<td class="${cls} tc">${TO_CONFIRM}</td>` : `<td class="${cls} was">Not available</td>`;
}

/** The headline lines this part gives the report's opening (weight like the others in monthly.ts). */
export function gbpHeadline(g: GbpReportPart): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  const you = suppressNewReviews(g.month) ? undefined : g.businesses.find((x) => x.isYou);
  const rivals = g.businesses.filter((x) => !x.isYou && x.newReviews != null);
  if (you?.newReviews != null && rivals.length) {
    const top = [...rivals].sort((a, c) => (c.newReviews as number) - (a.newReviews as number))[0];
    out.push({ s: 72, t: `You got ${you.newReviews} new Google review${you.newReviews === 1 ? "" : "s"} in ${monthName(g.month)}; ${top.name}, the busiest of the top ${g.businesses.filter((x) => !x.isYou).length}, got ${top.newReviews}.` });
  } else if (you?.newReviews != null) out.push({ s: 56, t: `You got ${you.newReviews} new Google review${you.newReviews === 1 ? "" : "s"} in ${monthName(g.month)}.` });
  if (g.checklist) out.push({ s: 52, t: `Your Business Profile has ${g.checklist.done} of the ${g.checklist.total} things the top shops have.` });
  if (g.visits && g.visits.visits > 0) out.push({ s: 49, t: `${fmt(g.visits.visits)} visit${g.visits.visits === 1 ? "" : "s"} to your website came from your Business Profile${g.visits.leads ? `, with ${fmt(g.visits.leads)} recorded lead events` : ""}.` });
  return out;
}

/** What went the wrong way, each to be paired with what is being done. */
export function gbpDeclines(g: GbpReportPart): string[] {
  const out: string[] = [];
  const h = g.history;
  if (h && h.length >= 2) {
    const a = h[h.length - 2];
    const c = h[h.length - 1];
    if (a.rating != null && c.rating != null && c.rating < a.rating) out.push(`Your Google rating went from ${a.rating} to ${c.rating} (${monthShort(a.month)} to ${monthShort(c.month)}).`);
    if (a.reviews != null && c.reviews != null && c.reviews < a.reviews) out.push(`You have ${a.reviews - c.reviews} fewer Google reviews than at the end of ${monthShort(a.month)}.`);
  }
  const you = g.businesses.find((x) => x.isYou);
  if (you?.replies && you.replies.of - you.replies.answered > 0 && you.replies.answered / you.replies.of < 0.5) out.push(`${you.replies.of - you.replies.answered} of your ${you.replies.of} Google reviews have no reply from you.`);
  return out;
}

/** The section, or "" when there is nothing in it. */
export function renderGbpHtml(g: GbpReportPart, showFakeListings = false): string {
  const you = g.businesses.find((x) => x.isYou);
  const parts: string[] = [];
  const showNew = !suppressNewReviews(g.month);
  const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  if (g.businesses.length > 1 || you) {
    const name = (b: GbpBusinessRow) => `${esc(b.name)}${b.isYou ? ' <span class="tag">you</span>' : ""}`;
    parts.push(`<h3>Reviews against the top ${Math.max(0, g.businesses.length - 1) || 3} shops</h3><p class="sub">The shops that hold the top of the Google map on your main searches. ${showNew ? `New reviews are those written in ${esc(monthName(g.month))}; ` : ""}Replies are the owner's, out of every review we have stored.</p>${table(
      `<th>Business</th>${showNew ? '<th class="n">New reviews</th>' : ""}<th class="n">Rating</th><th class="n">Reviews in all</th><th class="n">Reviews you replied to</th>`,
      g.businesses.map((b) => `<tr><td>${name(b)}</td>${showNew ? cell(b.isYou, b.newReviews == null ? null : String(b.newReviews)) : ""}${cell(b.isYou, b.rating == null ? null : String(Math.round(b.rating * 10) / 10))}${cell(b.isYou, b.totalReviews == null ? null : fmt(b.totalReviews))}${cell(b.isYou, b.replies ? `${b.replies.answered} of ${b.replies.of}` : null)}</tr>`).join(""),
    )}`);
    if (g.businesses.some((b) => b.posts || b.photosAdded)) {
      parts.push(`<h3>Posts and photos</h3><p class="sub">Google posts are the updates a business puts on its profile. Photos added is the change between two readings of its profile.</p>${table(
        `<th>Business</th><th class="n">Posts in ${esc(monthName(g.month))}</th><th class="n">Posts, last 30 days</th><th class="n">Photos added</th>`,
        g.businesses.map((b) => `<tr><td>${name(b)}</td>${cell(b.isYou, b.posts ? String(b.posts.month) : null)}${cell(b.isYou, b.posts ? String(b.posts.last30) : null)}${cell(b.isYou, b.photosAdded ? `${b.photosAdded.count} in ${b.photosAdded.days} days` : null)}</tr>`).join(""),
      )}`);
    }
  }
  if (g.checklist) {
    const c = g.checklist;
    parts.push(`<h3>How complete your profile is</h3><div class="kpis">${kpi("Things the top shops have that you have too", `${c.done} of ${c.total}`)}</div>${c.open.length ? `<p class="sub">Still to do:</p><ul class="work">${c.open.map((o) => `<li><strong>${esc(o.line)}</strong>${o.topShops ? ` <span class="sub">${esc(o.topShops)} of the top shops have it</span>` : ""}</li>`).join("")}</ul>` : ""}`);
  }
  if (g.visits) {
    const v = g.visits;
    const ch = (b: number | null) => (b == null ? "" : `was ${fmt(b)} the month before`);
    parts.push(`<h3>Visits from your Business Profile</h3><p class="sub">People who clicked the website link on your Google profile and landed on your site.</p><div class="kpis">${kpi(listingVisitLabels.visits, fmt(v.visits), ch(v.before))}${v.leads != null ? kpi(listingVisitLabels.leads, fmt(v.leads), v.leadsBefore == null ? "" : `was ${fmt(v.leadsBefore)} the month before`) : ""}</div>`);
  }
  if (showFakeListings && g.spam) {
    const s = g.spam;
    parts.push(`<h3>Fake listings in your results</h3>${s.listings.length ? `<p class="sub">${s.listings.length} of the ${fmt(s.checked)} businesses in your Google map results look fake or stuffed with search words. They are shown here so they can be reported to Google.</p><ul class="work">${s.listings.map((l) => `<li><strong>${esc(l.name)}</strong>${l.signs.length ? ` <span class="sub">${esc(P(l.signs.join(" ")))}</span>` : ""}${l.places ? `<div class="sub">${esc(P(l.places))}</div>` : ""}</li>`).join("")}</ul>` : `<p class="sub">None of the ${fmt(s.checked)} businesses in your Google map results look fake.</p>`}`);
  }
  if (g.history) {
    parts.push(`<h3>Rating and reviews over time</h3>${table(`<th>End of</th><th class="n">Rating</th><th class="n">Reviews in all</th>`, g.history.map((h) => `<tr><td>${esc(monthShort(h.month))}</td>${cell(true, h.rating == null ? null : String(h.rating))}${cell(true, h.reviews == null ? null : fmt(h.reviews))}</tr>`).join(""))}`);
  }
  return parts.length ? `<section><h2>Your Google Business Profile</h2>${parts.join("")}</section>` : "";
}

/** Saved website URL with tagging instructions only. Never updates a live profile or overwrites existing campaign tags. */
export function profileTaggingInstruction(p:{domain?:string|null;business?:{website?:string;gbpWebsite?:string}}):{url:string|null;state:string;reason:string} {
  const raw=p.business?.gbpWebsite || p.business?.website || p.domain;
  if(!raw)return {url:null,state:"missing-website",reason:"Record the client website URL before preparing a profile-link instruction."};
  try {const u=new URL(/^https?:\/\//i.test(raw)?raw:`https://${raw}`);if(!/^https?:$/.test(u.protocol))throw new Error("scheme");
    const tagged=[...u.searchParams.keys()].some(k=>/^utm_/i.test(k));
    if(tagged)return {url:u.toString(),state:"existing-tags",reason:"Existing campaign tags are preserved. Verify their profile attribution before making any owner-authorized Google edit."};
    u.searchParams.set("utm_source","GBP");u.searchParams.set("utm_medium","organic");return {url:u.toString(),state:"instruction-only",reason:"Use this tagged website link only after the team has permission to edit the profile. This instruction has not changed Google."};
  }catch{return {url:null,state:"invalid-website",reason:"The saved client website URL needs review before a tagging instruction can be prepared."};}
}
