// ---------------------------------------------------------------------------
// Fake and spam listings (Local → Spam listings): businesses that show up in the client's Google Maps results and look wrong. Three
// detectors, each returning its EVIDENCE, never a verdict:
//   - a keyword-stuffed name: a service, city or sales word in the name that is not part of the brand (the business's own website, by its
//     domain and its page title, says what the brand is);
//   - a duplicate listing: the same phone, website or address on two listings;
//   - an address that looks virtual: a mailbox or virtual-office address, a suite shared by several unrelated listings, an apartment or a
//     residential street for a category that needs a shop. A listing with very few photos only SUPPORTS another sign (RankLens cannot see
//     whether a photo shows the outside: the owner opens the listing and looks).
//
// Nothing here reports anything. The owner decides, and reports on Google himself (the listing link and Google's form are in `links`).
// A listing the owner marked "Not spam" stays in the answer, marked, and is never deleted.
//
// Pure: no I/O. The server collects the listings from the stored map checks, the map grid scans and the area businesses.
// ---------------------------------------------------------------------------

export type SpamSource = "maps" | "grid" | "area";

/** One business the client's Maps results show, merged from every place RankLens has seen it. */
export interface Listing {
  /** cid when known, else the domain, else the name. */
  key: string;
  cid: string | null;
  name: string;
  address?: string | null;
  phone?: string | null;
  domain?: string | null;
  category?: string | null;
  photos?: number | null;
  /** The title of its website's home page, when RankLens has fetched it (free). */
  siteTitle?: string | null;
  seenIn: SpamSource[];
  /** Where it ranks on the client's keywords in the newest Maps check of each. */
  positions: { keyword: string; rank: number }[];
  /** Map grid: in the top 3 at `top3` of `points` points of the newest scan of a keyword. */
  grid?: { keyword: string; top3: number; points: number }[];
}

export interface SpamContext {
  /** The client's own listing: never judged, but a duplicate of it is shown. */
  ownCid?: string | null;
  ownDomain?: string | null;
  /** The client's services (names, aliases) and target cities: words that are keywords, not brands. */
  services?: readonly string[];
  cities?: readonly string[];
}

export type SpamKind = "stuffed-name" | "duplicate" | "virtual-address";
export type SpamLevel = "likely" | "possible";

export interface SpamFlag {
  kind: SpamKind;
  /** A stable id of the sign, for tests and for the app's chips. */
  sign: string;
  level: SpamLevel;
  /** One plain sentence. */
  text: string;
  evidence: string[];
  /** The other listings involved (duplicates, a shared suite): their cids and names. */
  partners?: { cid: string | null; name: string }[];
}

export interface SpamFinding {
  listing: Listing;
  level: SpamLevel;
  flags: SpamFlag[];
}

export interface SpamResult {
  findings: SpamFinding[];
  /** Listings checked (the client's own left out). */
  checked: number;
}

// --- words --------------------------------------------------------------------------------------------------------------------

/** Words that name what the business does. They are keywords, not a brand. */
const SERVICE_WORDS = new Set(
  [
    "detail", "detailing", "detailer", "detailers", "tint", "tinting", "tints", "window", "windows", "ceramic", "coating", "coatings", "ppf", "paint", "protection", "film",
    "wrap", "wraps", "wrapping", "vinyl", "car", "cars", "auto", "automotive", "truck", "trucks", "vehicle", "vehicles", "mobile", "wash", "washing", "polish", "polishing",
    "boat", "boats", "marine", "rv", "headlight", "restoration", "repair", "body", "collision", "glass", "windshield", "clear", "bra", "graphene", "interior", "exterior",
    "paintless", "dent", "removal", "upholstery", "steam", "cleaning", "clean", "shine", "spa", "care", "wheel", "wheels",
  ].map((w) => w.toLowerCase()),
);
/** Words every business name has. Neither a brand nor a keyword. */
const FILLER = new Set(["the", "of", "and", "in", "at", "for", "llc", "inc", "co", "corp", "company", "group", "services", "service", "solutions", "shop", "center", "centre", "studio", "specialists", "experts", "pros", "professional", "professionals", "team", "works", "store"]);
/** Sales words: a business named with them is writing an advert, not a name. */
const QUALIFIERS = new Set(["best", "top", "cheap", "cheapest", "affordable", "near", "nearby", "me", "open", "now", "free", "quote", "estimate", "discount", "licensed", "certified", "local", "1", "rated", "quality", "premium", "luxury", "expert", "call"]);
const STATES = new Set(["al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga", "hi", "id", "il", "in", "ia", "ks", "ky", "la", "me", "md", "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok", "or", "pa", "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy", "dc", "florida", "georgia", "texas", "california", "carolina", "ohio", "arizona", "nevada"]);

export const norm = (s: string | null | undefined): string =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9#$]+/g, " ")
    .trim();
const tokensOf = (s: string | null | undefined) => norm(s).split(" ").filter(Boolean);
const letters = (s: string | null | undefined) => norm(s).replace(/[^a-z0-9]/g, "");

/** "tinting" → "tint", "detailers" → "detail": enough to see that a domain mentions the word. */
function stem(w: string): string {
  let s = w;
  for (const suf of ["ers", "ing", "er", "ed", "s"]) {
    if (s.length - suf.length >= 4 && s.endsWith(suf)) {
      s = s.slice(0, -suf.length);
      break;
    }
  }
  return s;
}

export const hostOf = (d: string | null | undefined): string | null => String(d ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "") || null;

/** Sites that are many businesses' website at once: never a "same website" match. */
const SHARED_SITES = /(^|\.)(facebook|instagram|yelp|linktr|linktree|google|business\.site|wixsite|weebly|squarespace|godaddysites|mapquest|yellowpages|bbb|angi|thumbtack|nextdoor|tiktok|youtube|x|twitter)\.(com|ee|site|org|net|me)$|^(linktr\.ee)$/i;

/** The registrable part of a host: `shop.acme.co.uk` → `acme.co.uk` is not attempted; two-label hosts and the usual co.xx are handled. */
export function registrable(host: string | null | undefined): string | null {
  const h = hostOf(host);
  if (!h) return null;
  const parts = h.split(".");
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join(".");
  if (/^(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(last2)) return parts.slice(-3).join(".");
  return last2;
}

/** The brand part of a domain: `naplestintpros.com` → `naplestintpros`. */
const domainLabel = (d: string | null | undefined): string => letters((registrable(d) ?? "").split(".")[0] ?? "");

// --- address and phone ----------------------------------------------------------------------------------------------------------

export const phoneKey = (p: string | null | undefined): string | null => {
  const d = String(p ?? "").replace(/\D/g, "");
  const ten = d.length >= 10 ? d.slice(-10) : "";
  return ten || null;
};

const STREET_TYPES: Record<string, string> = { street: "st", st: "st", avenue: "ave", ave: "ave", boulevard: "blvd", blvd: "blvd", road: "rd", rd: "rd", drive: "dr", dr: "dr", lane: "ln", ln: "ln", court: "ct", ct: "ct", circle: "cir", cir: "cir", highway: "hwy", hwy: "hwy", parkway: "pkwy", pkwy: "pkwy", trail: "trl", trl: "trl", place: "pl", pl: "pl", terrace: "ter", ter: "ter", way: "way", north: "n", south: "s", east: "e", west: "w", n: "n", s: "s", e: "e", w: "w" };

/** The street part and the suite/unit of an address, each normalised, so two spellings of one address match. `suite` is "" when there is none. */
export function addressParts(address: string | null | undefined): { street: string; suite: string; city: string } | null {
  const raw = String(address ?? "").trim();
  if (!raw) return null;
  const segs = raw.split(",").map((s) => s.trim()).filter(Boolean);
  let first = segs[0] ?? "";
  // "123 Main St Suite 4, Naples, FL 34102": the suite is inside the first segment or is its own segment.
  const suiteRe = /\b(?:suite|ste|unit|apt|apartment|bldg|building|room|rm|pmb|#)\s*\.?\s*#?\s*([a-z0-9-]+)/i;
  let suite = "";
  const inFirst = suiteRe.exec(first);
  if (inFirst) {
    suite = inFirst[1].toLowerCase();
    first = first.replace(suiteRe, " ");
  } else if (segs[1]) {
    const own = /^(?:suite|ste|unit|apt|apartment|bldg|building|room|rm|pmb|#)\s*\.?\s*#?\s*([a-z0-9-]+)$/i.exec(segs[1]);
    if (own) suite = own[1].toLowerCase();
  }
  const street = tokensOf(first)
    .map((t) => STREET_TYPES[t] ?? t)
    .join(" ")
    .trim();
  if (!/^\d/.test(street) && !street) return null;
  const cityRaw = segs.length >= 3 ? segs[segs.length - 2] : segs.length === 2 ? segs[1] : "";
  return { street, suite, city: norm(cityRaw).replace(/\b[a-z]{2}\s*\d{5}.*$/, "").trim() };
}

// --- keyword-stuffed names ----------------------------------------------------------------------------------------------------

/** What the owner's own words add to the keyword lists: a client's services and cities are keywords for every name. */
function keywordSets(ctx: SpamContext, listings: readonly Listing[]) {
  const service = new Set(SERVICE_WORDS);
  for (const s of ctx.services ?? []) for (const t of tokensOf(s)) if (t.length >= 3 && !FILLER.has(t)) service.add(t);
  const city = new Set<string>();
  const cityPhrases: string[] = [];
  const add = (c: string | null | undefined) => {
    const n = norm(c);
    if (!n) return;
    cityPhrases.push(n);
    for (const t of n.split(" ")) if (t.length >= 3) city.add(t);
  };
  for (const c of ctx.cities ?? []) add(c);
  for (const l of listings) add(addressParts(l.address)?.city);
  return { service, city, cityPhrases };
}

const hasSeparator = (name: string) => /\s[|\-–—•:/]\s|[|•]/.test(name) || /,\s*(?:[a-z ]+(?:tint|detail|coat|wrap|wash|ppf))/i.test(name);

function nameFlag(l: Listing, ctx: SpamContext, kw: ReturnType<typeof keywordSets>): SpamFlag | null {
  const toks = tokensOf(l.name);
  if (toks.length < 2) return null;
  const domLabel = domainLabel(l.domain);
  const nameLetters = letters(l.name);
  // A name that IS its website's name (domain or page title) is a brand, however much it reads like a search.
  if (domLabel && nameLetters.length >= 6 && (domLabel === nameLetters || domLabel.includes(nameLetters) || nameLetters.includes(domLabel))) return null;
  const titleFirst = String(l.siteTitle ?? "").split(/\s[|\-–—•:]\s|[|•]/)[0] ?? "";
  if (titleFirst && letters(titleFirst).length >= 6 && letters(titleFirst) === nameLetters) return null;

  const isService = (t: string) => kw.service.has(t);
  const isCity = (t: string) => kw.city.has(t) || STATES.has(t);
  const isQual = (t: string) => QUALIFIERS.has(t) || /^#?\d+$/.test(t) || t.startsWith("$");
  const keywords = toks.filter((t) => isService(t) || isCity(t) || isQual(t));
  const brandTokens = toks.filter((t) => !isService(t) && !isCity(t) && !isQual(t) && !FILLER.has(t));
  // "near me" and "open now" are two words that mean one advert.
  const qualifiers = toks.filter((t) => isQual(t) && !/^\d+$/.test(t) || /^#\d+$/.test(t) || t.startsWith("$"));
  const nameQual = qualifiers.length > 0 && (qualifiers.some((t) => ["near", "nearby", "cheap", "cheapest", "affordable", "best", "top", "discount", "free", "1"].includes(t) || /^#?\d/.test(t)) || qualifiers.includes("me"));
  // Words of the name the website does not use: neither in its domain nor in the brand part of its page title.
  const titleToks = new Set(tokensOf(titleFirst).map(stem));
  const inSite = (t: string) => {
    const s = stem(t);
    return (!!domLabel && (domLabel.includes(t) || (s.length >= 4 && domLabel.includes(s)))) || titleToks.has(s);
  };
  const hasSite = !!domLabel || !!l.siteTitle;
  const extras = keywords.filter((t) => (isService(t) || isCity(t)) && hasSite && !inSite(t));

  const evidence: string[] = [];
  let points = 0;
  const sign: string[] = [];
  // The name names a city the address is not in.
  const addrCity = addressParts(l.address)?.city ?? "";
  const nameCities = kw.cityPhrases.filter((p) => p && ` ${norm(l.name)} `.includes(` ${p} `));
  const off = addrCity ? nameCities.filter((p) => !(` ${addrCity} `.includes(` ${p} `) || ` ${p} `.includes(` ${addrCity} `))) : [];
  if (off.length) {
    points += 3;
    sign.push("city-not-at-address");
    evidence.push(`The name says ${off.map((c) => `"${c}"`).join(", ")} but the address is in ${addrCity}.`);
  }
  if (nameQual) {
    points += 2;
    sign.push("sales-words");
    evidence.push(`The name carries sales words (${[...new Set(qualifiers)].join(", ")}).`);
  }
  if (hasSeparator(l.name) && keywords.length >= 2) {
    points += 2;
    sign.push("separator");
    evidence.push("The name is a brand followed by a list of what it sells, the way an advert is written.");
  }
  const allKeywords = keywords.length >= 2 && brandTokens.length === 0;
  if (allKeywords && hasSite) {
    points += 4;
    sign.push("all-keywords-no-brand");
    evidence.push(`Every word of the name is a service, city or sales word, and none of it is the website's name${l.domain ? ` (${l.domain}${titleFirst ? `, "${titleFirst.trim()}"` : ""})` : ""}.`);
  } else if (allKeywords) {
    points += 2;
    sign.push("all-keywords");
    evidence.push("Every word of the name is a service, city or sales word, and there is no website to compare it with.");
  } else if (extras.length >= 3 || (extras.length >= 2 && (off.length || nameQual))) {
    points += extras.length >= 3 ? 3 : 2;
    sign.push("extra-keywords");
    evidence.push(`The name carries ${extras.length} keyword${extras.length === 1 ? "" : "s"} its website does not use: ${extras.map((t) => `"${t}"`).join(", ")}${l.domain ? ` (website ${l.domain}${titleFirst ? `, page title "${titleFirst.trim()}"` : ""})` : ""}.`);
  }
  if (points < 2) return null;
  if (l.siteTitle) evidence.push(`Website title: "${String(l.siteTitle).trim().slice(0, 120)}".`);
  return {
    kind: "stuffed-name",
    sign: sign.join("+"),
    level: points >= 4 ? "likely" : "possible",
    text: points >= 4 ? "The name looks stuffed with keywords that are not the brand." : "The name may be stuffed with keywords.",
    evidence,
  };
}

// --- addresses that look virtual ------------------------------------------------------------------------------------------------

/** Mailbox and virtual-office operators and patterns in an address line. */
const MAILBOX = /\bpmb\b|\bp\.?\s?o\.?\s?box\b|\bmail\s?box\b|\bups store\b|\bpostal annex\b|\bpak\s?mail\b|\bmailbox(es)? etc\b|\bipostal\b|\banytime mailbox\b|\bearth class mail\b/i;
const VIRTUAL_OFFICE = /\bvirtual office\b|\bdavinci\b|\bregus\b|\bopus virtual\b|\balliance virtual\b|\bexecutive suites?\b|\bbusiness center\b|\bco-?working\b|\bwework\b|\bindustrious\b|\bspaces\b.*\bsuite\b/i;
const APARTMENT = /\b(apt|apartment|unit)\s*\.?\s*#?\s*\d+[a-z]?\b/i;
const RESIDENTIAL_STREET = /\b(ln|lane|ct|court|cir|circle|trl|trail|ter|terrace|pl|place|loop|cove)\b\.?(?:,|\s|$)/i;
/** Categories that need a shop to go to. A mobile or service-area business shows no address on Google, so one that does is a shop. */
const STOREFRONT = /(detail|car wash|tint|body shop|auto repair|collision|wrap|paint|auto glass|windshield|car accessories|auto parts|auto spa|ppf|protection film)/i;
const MOBILE = /mobile|service area/i;

function virtualFlags(l: Listing, all: readonly Listing[]): SpamFlag[] {
  const out: SpamFlag[] = [];
  const addr = String(l.address ?? "");
  if (!addr) return out;
  const parts = addressParts(addr);
  const supporting: string[] = [];
  if (l.photos != null && l.photos <= 2) supporting.push(`Only ${l.photos} photo${l.photos === 1 ? "" : "s"} on the listing. RankLens can't see whether any show the outside of the building: open the listing and look at the photos.`);

  if (MAILBOX.test(addr)) {
    out.push({ kind: "virtual-address", sign: "mailbox", level: "likely", text: "The address is a mailbox, not a shop.", evidence: [`Address: ${addr}`, "A PMB, a P.O. box or a mail-store address cannot be where cars are serviced.", ...supporting] });
  } else if (VIRTUAL_OFFICE.test(addr)) {
    out.push({ kind: "virtual-address", sign: "virtual-office", level: "possible", text: "The address is a virtual-office or co-working address.", evidence: [`Address: ${addr}`, ...supporting] });
  }
  // A suite that many unrelated listings use.
  if (parts?.suite) {
    const key = `${parts.street}|${parts.suite}`;
    const same = all.filter((o) => o.key !== l.key && (() => { const p = addressParts(o.address); return !!p && `${p.street}|${p.suite}` === key; })());
    const names = same.filter((o) => letters(o.name) !== letters(l.name));
    if (names.length >= 2) {
      out.push({
        kind: "virtual-address",
        sign: "shared-suite",
        level: "likely",
        text: `${names.length + 1} different businesses use this exact suite.`,
        evidence: [`Address: ${addr}`, ...names.slice(0, 5).map((o) => `Also listed here: ${o.name}`), ...supporting],
        partners: names.slice(0, 8).map((o) => ({ cid: o.cid, name: o.name })),
      });
    }
  }
  const storefront = STOREFRONT.test(String(l.category ?? "")) && !MOBILE.test(String(l.category ?? ""));
  if (storefront && !out.length) {
    if (APARTMENT.test(addr)) out.push({ kind: "virtual-address", sign: "apartment", level: "possible", text: "The address is an apartment, for a category that needs a shop.", evidence: [`Address: ${addr}`, `Category: ${l.category}`, ...supporting] });
    else if (!parts?.suite && RESIDENTIAL_STREET.test(addr) && l.photos != null && l.photos <= 5) out.push({ kind: "virtual-address", sign: "residential-street", level: "possible", text: "The address looks like a house on a residential street, for a category that needs a shop.", evidence: [`Address: ${addr}`, `Category: ${l.category}`, ...supporting] });
  }
  return out;
}

// --- duplicates ---------------------------------------------------------------------------------------------------------------

const nameShare = (a: string, b: string) => {
  const ta = new Set(tokensOf(a).filter((t) => !FILLER.has(t) && !SERVICE_WORDS.has(t)));
  const tb = tokensOf(b).filter((t) => !FILLER.has(t) && !SERVICE_WORDS.has(t));
  if (!ta.size || !tb.length) return letters(a) === letters(b);
  return tb.some((t) => ta.has(t)) || letters(a).includes(letters(b)) || letters(b).includes(letters(a));
};

function duplicateFlags(l: Listing, all: readonly Listing[], ctx: SpamContext): SpamFlag[] {
  const out: SpamFlag[] = [];
  const others = all.filter((o) => o.key !== l.key && !(o.cid && l.cid && o.cid === l.cid));
  const mine = { phone: phoneKey(l.phone), site: SHARED_SITES.test(hostOf(l.domain) ?? "") ? null : registrable(l.domain), addr: addressParts(l.address) };
  const isOwn = (o: Listing) => (!!ctx.ownCid && o.cid === ctx.ownCid) || (!!ctx.ownDomain && !!o.domain && registrable(o.domain) === registrable(ctx.ownDomain));
  const tell = (o: Listing) => `${o.name}${o.cid ? ` (cid ${o.cid})` : ""}${isOwn(o) ? " [YOUR listing]" : ""}`;

  const byPhone = mine.phone ? others.filter((o) => phoneKey(o.phone) === mine.phone) : [];
  if (byPhone.length) {
    const similar = byPhone.some((o) => nameShare(l.name, o.name));
    out.push({
      kind: "duplicate",
      sign: "same-phone",
      level: similar ? "likely" : "possible",
      text: similar ? "Another listing with a similar name has the same phone number." : "Another listing with a different name has the same phone number.",
      evidence: [`Phone: ${l.phone}`, ...byPhone.slice(0, 5).map((o) => `Also on: ${tell(o)}`)],
      partners: byPhone.slice(0, 8).map((o) => ({ cid: o.cid, name: o.name })),
    });
  }
  const bySite = mine.site ? others.filter((o) => !SHARED_SITES.test(hostOf(o.domain) ?? "") && registrable(o.domain) === mine.site) : [];
  if (bySite.length) {
    const sameAddr = bySite.filter((o) => { const p = addressParts(o.address); return !!p && !!mine.addr && p.street === mine.addr.street && p.suite === mine.addr.suite; });
    const similar = bySite.some((o) => nameShare(l.name, o.name));
    const level: SpamLevel = sameAddr.length || (similar && !bySite.some((o) => { const p = addressParts(o.address); return !!p && !!mine.addr && p.street !== mine.addr.street; })) ? "likely" : "possible";
    out.push({
      kind: "duplicate",
      sign: "same-website",
      level,
      text: level === "likely" ? "Another listing at the same place has the same website." : "Another listing has the same website. It may be a branch of the same business.",
      evidence: [`Website: ${l.domain}`, ...bySite.slice(0, 5).map((o) => `Also on: ${tell(o)}${o.address ? ` · ${o.address}` : ""}`)],
      partners: bySite.slice(0, 8).map((o) => ({ cid: o.cid, name: o.name })),
    });
  }
  if (mine.addr?.street) {
    const byAddr = others.filter((o) => { const p = addressParts(o.address); return !!p && p.street === mine.addr!.street && p.suite === mine.addr!.suite; });
    // A street address with no suite is a plaza with many tenants: it counts only when the names or the category agree.
    const counted = mine.addr.suite ? byAddr : byAddr.filter((o) => nameShare(l.name, o.name) || (!!l.category && l.category === o.category));
    if (counted.length) {
      const similar = counted.some((o) => nameShare(l.name, o.name));
      out.push({
        kind: "duplicate",
        sign: "same-address",
        level: similar ? "likely" : "possible",
        text: similar ? "Another listing with a similar name is at the same address." : "Another listing is at the same address and suite.",
        evidence: [`Address: ${l.address}`, ...counted.slice(0, 5).map((o) => `Also at this address: ${tell(o)}`)],
        partners: counted.slice(0, 8).map((o) => ({ cid: o.cid, name: o.name })),
      });
    }
  }
  return out;
}

// --- the detector --------------------------------------------------------------------------------------------------------------

/** Names whose website title is worth fetching: the name reads like keywords, so the page title would settle it. */
export function needsSiteTitle(l: Listing, ctx: SpamContext = {}, listings: readonly Listing[] = []): boolean {
  if (!l.domain || l.siteTitle) return false;
  const kw = keywordSets(ctx, listings.length ? listings : [l]);
  const toks = tokensOf(l.name);
  return toks.filter((t) => kw.service.has(t) || kw.city.has(t) || QUALIFIERS.has(t)).length >= 2;
}

const best = (l: Listing) => Math.min(99, ...l.positions.map((p) => p.rank));

/** Judge every listing but the client's own. A listing with no sign is not in the answer. */
export function detectSpam(listings: readonly Listing[], ctx: SpamContext = {}): SpamResult {
  const kw = keywordSets(ctx, listings);
  const isOwn = (l: Listing) => (!!ctx.ownCid && l.cid === ctx.ownCid) || (!!ctx.ownDomain && !!l.domain && registrable(l.domain) === registrable(ctx.ownDomain));
  const own = listings.find(isOwn) ?? null;
  const judged = listings.filter((l) => !isOwn(l));
  const findings: SpamFinding[] = [];
  for (const l of judged) {
    // The client's own listing is part of the comparison for duplicates (a rival on the client's phone is the worst kind).
    const pool = own ? [...judged, own] : judged;
    const flags: SpamFlag[] = [];
    const n = nameFlag(l, ctx, kw);
    if (n) flags.push(n);
    flags.push(...duplicateFlags(l, pool, ctx));
    flags.push(...virtualFlags(l, pool));
    if (!flags.length) continue;
    findings.push({ listing: l, level: flags.some((f) => f.level === "likely") ? "likely" : "possible", flags });
  }
  findings.sort((a, b) => Number(b.level === "likely") - Number(a.level === "likely") || b.flags.length - a.flags.length || best(a.listing) - best(b.listing) || a.listing.name.localeCompare(b.listing.name));
  return { findings, checked: judged.length };
}

// --- where to report ---------------------------------------------------------------------------------------------------------

/** Google's page for its Business Redressal Complaint Form (the form for fake listings and keyword-stuffed names). */
export const REDRESSAL_URL = "https://support.google.com/business/answer/16043467";

/** The listing on Google Maps, by its cid: open it, then Suggest an edit → report a problem. Null without a cid. */
export const listingUrl = (cid: string | null | undefined): string | null => (cid ? `https://www.google.com/maps?cid=${encodeURIComponent(cid)}` : null);

/** Where the owner reports a listing: nothing is sent from RankLens. */
export function reportLinks(l: Pick<Listing, "cid" | "name">): { listing: string | null; form: string; how: string } {
  return {
    listing: listingUrl(l.cid),
    form: REDRESSAL_URL,
    how: `Open the listing on Google Maps, choose "Suggest an edit", then the problem that fits; or use Google's Business Redressal Complaint Form (the evidence above goes in it). RankLens and Claude never send a report: you do.`,
  };
}

/** "#2 on ceramic coating naples, #5 on window tint" for a listing. */
export function positionsText(l: Pick<Listing, "positions">, max = 4): string {
  const p = [...l.positions].sort((a, b) => a.rank - b.rank);
  return p.length ? `${p.slice(0, max).map((x) => `#${x.rank} on ${x.keyword}`).join(", ")}${p.length > max ? ` and ${p.length - max} more` : ""}` : "not in the newest Maps checks";
}
