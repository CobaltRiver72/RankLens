// ---------------------------------------------------------------------------
// Building the markup, from facts only.
//
// Written last on purpose. The page inventory, the resolved places and the
// validator all came first, because each one removes a way this file could lie:
// without the inventory it would invent URLs, without resolved places it would
// invent cities, and without a validator written independently of it, it would
// define its own blind spots. By the time this exists there is not much left for
// it to get wrong, which is the whole design.
//
// EVERY NODE IS A PURE FUNCTION of the record. No stored output, no per-page
// parameters on shared entities, no mutable object threaded through a loop. The
// business is built by exactly ONE function taking exactly the profile, so the
// question "do these two pages agree about the business" cannot arise — there is
// one object and every other page holds its @id. The old generator copied the
// whole node onto every page, up to 208 of them, and on one client the copies
// had already drifted apart from one another.
//
// ABSENT BEATS INVENTED, everywhere and without exception. No default opening
// hours, no publication date derived from a sitemap's lastmod, no city read off
// a URL slug, no Wikidata id that nobody looked up. Each of those is a real
// thing the old generator published as fact — fabricated hours went out on 25
// of 35 sites — and the rule that prevents all of them is the same one: if the
// record does not say it, this does not emit it.
//
// A REFUSAL IS AN ANSWER. Generation returns a reason when it cannot proceed,
// never an empty array. Eleven clients in the old system produced nothing at all
// and reached a fully unlocked export with a green banner, because "no site URL"
// and "no pages" and "everything excluded" all came back as []. They are three
// different things for the operator to go and do.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { WEEKDAYS, type BusinessFacts, type OwnerIdentity, type DayHours } from "@/lib/client/types";
import type { SitePage } from "@/lib/schema/sitePages";
import type { ServicePage } from "@/lib/client/services";
import type { PlaceRef } from "@/lib/schema/places";
import type { Brand } from "@/lib/schema/brands";
import { placeSchemaId, placeSameAs, placeIdOf, placesForProject, expandRegion } from "@/lib/schema/places";
import { brandId, brandSameAs } from "@/lib/schema/brands";
import { conceptFor, conceptThing } from "@/lib/schema/concepts";
import { parsePrice, offerFields, currencyForCountry } from "@/lib/schema/price";
import { validateSite, summarize, type Finding } from "@/lib/schema/validate";
import { keysForUrl } from "@/lib/backlinks/canonical";
import type { PageKind } from "@/lib/schema/pageKinds";

type Node = Record<string, unknown>;

/**
 * The kinds blockFor actually emits a block for.
 *
 * Kept next to the switch it describes, because the two drifting apart is how
 * the business entity came to be assigned to a page that produced nothing.
 */
const BUILT_KINDS: ReadonlySet<PageKind> = new Set<PageKind>([
  "home", "service", "serviceshub", "location", "locindex", "about", "contact", "blog", "blogpost",
]);

export type RefusalCode =
  | "NO_SITE_URL"
  | "NO_PAGES"
  | "NO_BUSINESS_NAME"
  | "NO_CLASSIFIED_PAGES";

export interface GeneratedBlock {
  /** The page this belongs on. */
  page: string;
  kind: PageKind;
  /** Named from the FULL path, so a filename identifies its page. The old
   *  export suffixed collisions as name-2.json and 100+ files stopped saying
   *  where they went. */
  filename: string;
  node: Node;
}

export interface GenerateResult {
  ok: boolean;
  refusal?: { code: RefusalCode; message: string };
  blocks: GeneratedBlock[];
  findings: Finding[];
  /** Facts that would improve the output, named so they can be filled in. */
  gaps: string[];
}

/**
 * A block as the text that goes on the client's site. The ONE serializer for
 * everything that leaves this app as markup — the copy button, the download
 * and the preview — so what is checked on screen is byte for byte what ships.
 *
 * The operator pastes this inside `<script type="application/ld+json">`, and
 * the HTML parser does not know it is holding JSON: a `</script` in any value
 * — a description, a service name, a county label that came back from
 * Wikidata, which anyone can edit — ends the element there and runs the rest
 * as the client's page. JSON.stringify escapes none of it. `<`, `>` and `&`
 * written as \u escapes are the same JSON to every parser and inert to the
 * HTML one; U+2028 and U+2029 go too, for the consumers that read the block
 * as JavaScript. Only string contents can hold any of these, so the escape can
 * never land in the JSON's own syntax.
 */
export function blockJson(node: unknown): string {
  return JSON.stringify(node, null, 2).replace(
    /[<>&\u2028\u2029]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

/**
 * A coordinate pair worth publishing, or nothing.
 *
 * NaN is what Number() makes of a pasted "32.93, -97.25", and JSON.stringify
 * writes NaN as null — so a business's location was emitted as `"latitude":
 * null`, and the validator had no rule to see it.
 */
function coords(lat?: number, lng?: number): { latitude: number; longitude: number } | undefined {
  if (typeof lat !== "number" || typeof lng !== "number") return undefined;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { latitude: lat, longitude: lng };
}

/** An array field as an array. A records file could put a string here, and a
 *  string iterates as its characters: alternateName came out as ["S","h","o"…]. */
function list<T>(v: readonly T[] | undefined): readonly T[] {
  return Array.isArray(v) ? v : [];
}

// --- small helpers -----------------------------------------------------------

/** Drop undefined, null, "" and [] — a property with nothing in it is noise. */
function clean(n: Node): Node {
  const out: Node = {};
  for (const [k, v] of Object.entries(n)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

/**
 * A list with set semantics.
 *
 * Every array-valued property goes through this, rather than a hand-picked few.
 * Duplicate members were completely unchecked in the old system and 39 duplicate
 * location-index entries shipped; making the list type itself deduplicating is
 * cheaper than remembering to check.
 */
function set<T>(items: readonly T[], key: (v: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    const k = key(it);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}

/** The host the site actually serves from, by majority of its own pages. */
async function majorityOrigin(projectId: string): Promise<string | undefined> {
  const pages = await db.sitePage.where("projectId").equals(projectId).toArray();
  const tally = new Map<string, number>();
  for (const p of pages) {
    const o = originOf(p.url);
    if (o) tally.set(o, (tally.get(o) ?? 0) + 1);
  }
  if (tally.size === 0) return undefined;
  return [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/** `locations__carolina-beach__window-tinting.json` — the whole path, so the
 *  file says where it goes without opening it. */
function filenameFor(url: string, origin: string): string {
  let path: string;
  let query = "";
  try {
    const u = new URL(url);
    path = u.pathname;
    // The query is part of the page's identity — canonicalUrlKey keeps it, and
    // one real client has both / and /?attachment_id=88 in its inventory. Built
    // from the path alone they both became index.json, and JSZip silently
    // replaced the first, so 140 blocks shipped as 139 files while the manifest
    // still claimed 140.
    query = u.search ? "__" + u.search.replace(/^\?/, "") : "";
  } catch {
    path = url.replace(origin, "");
  }
  const slug = (path.replace(/^\/+|\/+$/g, "").replace(/\//g, "__") || "index") + query;
  return `${slug.toLowerCase().replace(/[^a-z0-9._-]+/g, "_")}.json`;
}

// --- the entities ------------------------------------------------------------

/**
 * schema.org type for what this business does.
 *
 * Every one of these is a real subtype of AutomotiveBusiness, chosen because a
 * default that merely validates is worse than no default: 25 of 35 sites went
 * out as the generic LocalBusiness, including a tattoo studio. Where the record
 * genuinely does not say, this returns undefined and the caller treats it as a
 * gap to fill rather than picking the blandest legal answer.
 */
function businessType(facts: BusinessFacts): string | undefined {
  switch (facts.businessKind) {
    case "auto-body": return "AutoBodyShop";
    case "auto-repair": return "AutoRepair";
    case "car-wash": return "AutoWash";
    case "auto-detailing":
    case "window-tint":
    case "ppf":
      return "AutomotiveBusiness";
    default: return undefined;
  }
}

/**
 * Opening hours, and ONLY hours somebody recorded.
 *
 * The single most damaging thing the old generator did: it seeded unset hours
 * with Mon–Fri 08:00–17:00 and published them as fact on 25 of 35 sites, with
 * the lint rule meant to catch it unable to fire. A day with no times is not
 * emitted; a day marked closed is emitted as closed, which is a real fact
 * somebody entered.
 */
/** A time the way the hours editor writes one, and schema.org reads one. */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

function openingHours(hours: DayHours[] | undefined, gaps: Set<string>): Node[] {
  const rows = list(hours);
  if (!rows.length) return [];

  // Days sharing the same hours are grouped into one specification with a
  // dayOfWeek ARRAY, which Google documents and which turns seven near-identical
  // blocks into two. Order is preserved as the operator entered it, so a reader
  // sees their week the way they wrote it.
  const out: Node[] = [];
  const byHours = new Map<string, { days: string[]; opens: string; closes: string }>();
  let unreadable = 0;
  for (const h of rows) {
    // A day this app can name and times it can read. The editor only writes
    // those, but a record can arrive from a file — "mon", "9am" — and a day
    // or a time nobody can read is not one to publish by guessing at it.
    const dayName = typeof h?.day === "string" ? WEEKDAYS.find((d) => d.toLowerCase() === h.day.trim().toLowerCase()) : undefined;
    if (!dayName) { unreadable++; continue; }
    // A closed day is opens and closes both 00:00, which is what Google
    // documents for it — explicitly shut, rather than absent and ambiguous.
    const opens = h.closed ? "00:00" : h.opens;
    const closes = h.closed ? "00:00" : h.closes;
    if (!opens || !closes) continue;
    if (!HHMM.test(opens) || !HHMM.test(closes)) { unreadable++; continue; }
    const key = `${opens}-${closes}`;
    const day = `https://schema.org/${dayName}`;
    const g = byHours.get(key);
    if (g) {
      if (!g.days.includes(day)) g.days.push(day);
    } else {
      byHours.set(key, { days: [day], opens, closes });
    }
  }
  for (const g of byHours.values()) {
    out.push({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: g.days.length === 1 ? g.days[0] : g.days,
      opens: g.opens,
      closes: g.closes,
    });
  }
  if (unreadable > 0) {
    gaps.add(`${unreadable} opening-hours row(s) name a day or a time in a form that cannot be read, and were left out. Re-enter them on the Client tab.`);
  }
  return out;
}


function postalAddress(f: BusinessFacts): Node | undefined {
  const a = clean({
    "@type": "PostalAddress",
    streetAddress: [f.streetAddress, f.addressLine2].filter(Boolean).join(", ") || undefined,
    addressLocality: f.addressLocality,
    addressRegion: f.addressRegion,
    postalCode: f.postalCode,
    addressCountry: f.addressCountry ?? "US",
  });
  // A PostalAddress carrying only a country says nothing.
  return Object.keys(a).length > 2 ? a : undefined;
}

/** Profiles that are live AND have a URL. sameAs is corroboration; a profile
 *  nobody can open corroborates nothing. */
function sameAsFor(profiles: readonly { status: string; profileUrl?: string }[]): string[] {
  return set(
    profiles.filter((p) => p.status === "live" && p.profileUrl?.trim()).map((p) => p.profileUrl!.trim()),
    (u) => u.toLowerCase(),
  );
}

/** A recorded role as a job title. "other" says nothing, so it gets none. */
const ROLE_TITLE: Record<NonNullable<OwnerIdentity["role"]>, string | undefined> = {
  owner: "Owner",
  founder: "Founder",
  ceo: "CEO",
  other: undefined,
};

/**
 * The owner, emitted only when there is something to corroborate them with.
 *
 * A Person node of text fields alone is an assertion nothing supports, and the
 * audit found exactly that on 7 of 9 sites that had one. An image, a bio or a
 * profile link makes it a claim a reader can check.
 *
 * `employee` is never emitted from an owner: doing so told Google the business
 * has exactly one employee, on 9 of 10 sites that had an owner recorded.
 */
function personNode(
  owner: OwnerIdentity | undefined,
  id: string,
  sameAs: string[],
  businessId: string,
): Node | undefined {
  if (!owner) return undefined;
  const name = owner.displayName?.trim() || [owner.firstName, owner.lastName].filter(Boolean).join(" ").trim();
  if (!name) return undefined;
  const anchored = !!(owner.imageUrl || sameAs.length > 0 || owner.bio);
  if (!anchored) return undefined;
  return clean({
    "@type": "Person",
    "@id": id,
    name,
    // The parts, when they were recorded as parts. Collapsing them into `name`
    // and discarding them threw away something the record already held — and
    // givenName/familyName are what a knowledge graph matches a person on.
    givenName: owner.firstName,
    familyName: owner.lastName,
    // Written as a title, because for an owner it is now the ONLY place the
    // markup says so (see ownerRelation) and "owner" in lower case reads as
    // the enum value it is.
    jobTitle: owner.roleLabel || (owner.role ? ROLE_TITLE[owner.role] : undefined),
    description: owner.bio,
    disambiguatingDescription: owner.disambiguatingDescription,
    image: owner.imageUrl,
    sameAs: sameAs.length ? sameAs : undefined,
    // The link from this side, so the Person can be read on its own.
    worksFor: { "@id": businessId },
    // No `owns`, whatever the role. It used to be emitted for an owner, but
    // schema.org's `owns` takes an OwnershipInfo or a Product — a thing
    // bought — and a business is neither, so it said nothing any consumer
    // defines. The ownership is still stated, in words, by jobTitle.
    hasOccupation: owner.occupation ? { "@type": "Occupation", name: owner.occupation } : undefined,
    // gender is deliberately absent. It is recorded as a private note about a
    // named third party and is not this app's to publish.
  });
}

interface Ctx {
  origin: string;
  facts: BusinessFacts;
  owner?: OwnerIdentity;
  businessId: string;
  websiteId: string;
  ownerId: string;
  ownerNode?: Node;
  businessName: string;
  places: Map<string, PlaceRef>;
  brands: Map<string, Brand>;
  inventory: Set<string>;
  gaps: Set<string>;
}

/**
 * How the business names the person, when it can honestly name them at all.
 *
 * Returns a property to spread, so "no property" is expressible. The previous
 * shape was `[role === "founder" ? "founder" : "owner"]`, which meant every
 * role that was not "founder" — including undefined — asserted ownership.
 *
 * ONLY A FOUNDER GETS ONE. An owner used to publish `owner`, which is not a
 * property schema.org defines on Organization or anything below it, so every
 * page asserted a relationship no consumer reads. The nearest real property is
 * `founder`, and it is not the same claim: plenty of owners bought the shop
 * somebody else started. So an owner is introduced as a Person whose jobTitle
 * says so, and the business names no relationship it cannot state truthfully.
 */
function ownerRelation(ctx: Ctx): Node {
  if (!ctx.ownerNode) return {};
  const ref = { "@id": ctx.ownerId };
  switch (ctx.owner?.role) {
    case "owner":
      return {};
    case "founder":
      return { founder: ref };
    default:
      // "ceo", "other", or unrecorded. `employee` is not the answer either —
      // see personNode: emitting it told Google the business has exactly one
      // employee on 9 of 10 sites that had an owner recorded.
      ctx.gaps.add(
        "Owner role not set to owner or founder — the markup names the person but cannot say how they relate to the business.",
      );
      return {};
  }
}

/**
 * The business. ONE function, no per-page parameter, called once per site.
 *
 * That signature is the invariant: there is no way to build a business node
 * that knows which page it is on, so there is no way for two pages to disagree
 * about it.
 */
function businessNode(
  ctx: Ctx,
  sameAs: string[],
  areaServed: Node[],
  knowsAbout: Node[],
  hasOfferCatalog?: Node,
): Node {
  const f = ctx.facts;
  const address = postalAddress(f);
  const type = businessType(f);

  const at = coords(f.latitude, f.longitude);
  const strings = (v: readonly unknown[]) => v.filter((s): s is string => typeof s === "string" && !!s.trim());

  if (!address) ctx.gaps.add("No address — emitted as Organization, which cannot win a Local Business result.");
  if (!type) ctx.gaps.add("Business type not set — the markup cannot say what kind of business this is.");
  if (!f.telephone) ctx.gaps.add("No phone number.");
  if (!list(f.hours).length) ctx.gaps.add("No opening hours recorded — none will be published.");
  if (!f.logoUrl && !list(f.imageUrls).length) ctx.gaps.add("No logo or photo.");
  if ((f.latitude !== undefined || f.longitude !== undefined) && !at) {
    ctx.gaps.add("The recorded coordinates are not a readable latitude and longitude, so no location is published. Re-enter them on the Client tab.");
  }

  return clean({
    // Without an address this is NOT a LocalBusiness. Google requires one, and
    // emitting a LocalBusiness without it — 25 of 35 sites did — produces
    // markup that cannot do the job it exists for. Organization is the honest
    // type for a business whose address nobody has recorded.
    "@type": address ? (type ?? "LocalBusiness") : "Organization",
    "@id": ctx.businessId,
    name: ctx.businessName,
    legalName: f.legalName,
    alternateName: set(strings(list(f.alternateNames)), (s) => s.trim().toLowerCase()),
    description: f.description,
    disambiguatingDescription: f.disambiguatingDescription,
    url: ctx.origin + "/",
    telephone: f.telephone,
    email: f.email,
    // priceRange, hasMap and openingHoursSpecification are LocalBusiness
    // properties. Without an address this node is an Organization, and hanging
    // them off it is markup schema.org does not define.
    priceRange: address ? f.priceRange : undefined,
    logo: f.logoUrl,
    image: set(strings(list(f.imageUrls)), (s) => s.toLowerCase()),
    // Organization properties, so unlike priceRange they are correct with or
    // without an address. Both come from the client's own mouth by way of the
    // intake record; nothing derives them and nothing else in the toolchain
    // knows them.
    foundingDate: f.foundingDate,
    numberOfEmployees: employeeCount(f),
    address,
    geo: address && at ? { "@type": "GeoCoordinates", ...at } : undefined,
    hasMap: address ? f.hasMap : undefined,
    openingHoursSpecification: address ? openingHours(f.hours, ctx.gaps) : [],
    sameAs: sameAs.length ? sameAs : undefined,
    // Expertise that is NOT already a sellable service — the brands they are
    // certified in. The old generator filled this with a verbatim copy of the
    // service catalogue, which said the same thing twice.
    knowsAbout: knowsAbout.length ? knowsAbout : undefined,
    areaServed: areaServed.length ? areaServed : undefined,
    hasOfferCatalog,
    // Only a founder justifies a relationship property here — see
    // ownerRelation for why an owner no longer does. Every other role, and the
    // common case of nothing recorded, justifies none, and the person is still
    // present on the page as a Person with a jobTitle.
    ...ownerRelation(ctx),
  });
}

/**
 * How many people work there, as a QuantitativeValue.
 *
 * A range stays a range. The owner said "2 to 5" and publishing either end as
 * the number would be picking one and calling it a fact — the same move as
 * quoting a price floor as the price, which the offer builder already refuses.
 * minValue and maxValue exist for exactly this; an exact count uses `value`.
 */
function employeeCount(f: BusinessFacts): Node | undefined {
  const { employeesMin: min, employeesMax: max } = f;
  if (min === undefined && max === undefined) return undefined;
  if (min !== undefined && max !== undefined) {
    return min === max
      ? { "@type": "QuantitativeValue", value: min }
      : { "@type": "QuantitativeValue", minValue: min, maxValue: max };
  }
  // One end only: "12+" is a floor, and a ceiling with no floor is equally
  // meaningful. Neither becomes an exact count.
  return clean({ "@type": "QuantitativeValue", minValue: min, maxValue: max });
}

/** A resolved place, as a node. Unresolved places never reach here. */
function placeNode(p: PlaceRef): Node {
  const at = coords(p.latitude, p.longitude);
  return clean({
    "@type": "City",
    "@id": placeSchemaId(p),
    name: p.name,
    // The county, only when the city sits in exactly one — a city spanning four
    // has no single containing county and naming one would be a claim nobody
    // made. The state is still true and carries the geography.
    containedInPlace: p.containedIn
      ? { "@type": "AdministrativeArea", name: `${p.containedIn}, ${p.region}` }
      : p.region
        ? { "@type": "AdministrativeArea", name: p.region }
        : undefined,
    geo: at ? { "@type": "GeoCoordinates", ...at } : undefined,
    sameAs: placeSameAs(p),
  });
}

/**
 * The page itself.
 *
 * `breadcrumb` is linked from here rather than only sitting loose in the graph:
 * a BreadcrumbList nobody points at is a list, not this page's trail. The two
 * were being emitted side by side with nothing joining them.
 *
 * The template-variable fields appear only when the client's CMS will
 * substitute them — a page's own title, description and featured image are
 * per-page facts a sitemap crawl cannot see, and the alternative to asking the
 * page is inventing them.
 */
function webPageNode(ctx: Ctx, url: string, name: string, extra: Node = {}): Node {
  const vars = ctx.facts.schemaVars === "rankmath";
  return clean({
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: vars ? "%title%" : name,
    description: vars ? "%seo_description%" : undefined,
    isPartOf: { "@id": ctx.websiteId },
    about: { "@id": ctx.businessId },
    inLanguage: "en-US",
    breadcrumb: ctx.inventory.size > 0 ? { "@id": `${url}#breadcrumb` } : undefined,
    primaryImageOfPage: vars ? { "@type": "ImageObject", url: "%post_thumbnail%" } : undefined,
    ...extra,
  });
}

/**
 * Breadcrumbs built from pages that EXIST.
 *
 * Every ancestor is checked against the inventory, and an ancestor that is not
 * a real page is dropped rather than linked. The old generator concatenated a
 * base with a guessed folder and shipped 264 crumbs to URLs that 404 by
 * construction, including a /blog/ index that was never there.
 */
function breadcrumb(ctx: Ctx, url: string, name: string): Node | undefined {
  let path: string[];
  try {
    path = new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return undefined;
  }
  if (path.length === 0) return undefined;

  const items: Node[] = [{ "@type": "ListItem", position: 1, name: "Home", item: ctx.origin + "/" }];
  let acc = ctx.origin;
  for (let i = 0; i < path.length - 1; i++) {
    acc += "/" + path[i];
    const candidate = acc + "/";
    const key = keysForUrl(candidate)?.urlKey;
    if (!key || !ctx.inventory.has(key)) continue; // not a page — do not link it
    items.push({
      "@type": "ListItem",
      position: items.length + 1,
      name: path[i].replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      item: candidate,
    });
  }
  // The leaf is named for its OWN path segment, not for the entity the page is
  // about. On /locations/carolina-beach/window-tinting/ the city is already the
  // step above, and naming the leaf after it too gives one trail two identically
  // labelled steps. A crumb label is navigation text, not an entity's name.
  const leaf = path[path.length - 1].replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  items.push({ "@type": "ListItem", position: items.length + 1, name: leaf || name, item: url });
  if (items.length < 2) return undefined;
  return { "@type": "BreadcrumbList", "@id": `${url}#breadcrumb`, itemListElement: items };
}

/**
 * A service's offers.
 *
 * A TIER IS MORE THAN ITS PRICE. This used to drop the whole tier whenever the
 * price would not parse, which threw away two facts the client had actually
 * given — that the tier exists and what it warrants — because a third was
 * missing. "Call for pricing" is the commonest answer in this vertical and it
 * silently erased the tier that carried it.
 *
 * price.ts's rule ("no Offer rather than an Offer with a hole in it") is about
 * a PRICE, and was being applied one level too high. An Offer carrying a name
 * and a warranty and no price is not a hole; it is the documented shape for
 * "we do this, ask us what it costs", and this repo's own validator already
 * permits it — OFFER_EMPTY fires only when there is no price AND no
 * priceRange AND no availability AND no itemOffered.
 *
 * An Offer with nothing in it at all is still refused. And every offer names
 * what it is FOR, via itemOffered pointing at the enclosing Service — which
 * is both true and the precise shape this repo's validator documents as the
 * legitimate way to say "we do this, the price is not fixed". Without it a
 * priceless tier emits an error and blocks the whole download.
 */
function offersFor(svc: ServicePage, serviceId: string, currency: string): Node[] {
  const out: Node[] = [];
  for (const t of list(svc.tiers)) {
    // In the business's own currency. A Canadian shop's "$500" is Canadian
    // dollars, and every Offer used to say USD.
    const parsed = parsePrice(t?.price ?? "", currency);
    const fields = offerFields(parsed);
    const name = t.name?.trim() || undefined;
    const description = t.warranty?.trim() ? `Warranty: ${t.warranty.trim()}` : undefined;
    // Nothing recorded on this tier at all — not even a name. There is no
    // claim to make.
    if (!fields && !name && !description) continue;
    out.push(
      clean({
        // fields carries its own @type — Offer for one price, AggregateOffer
        // for a range — so it is spread FIRST and never overwritten. Without a
        // parsed price it is a plain Offer, which is what "ask us" is.
        ...(fields ?? { "@type": "Offer" as const }),
        name,
        description,
        itemOffered: { "@id": serviceId },
      }),
    );
  }
  return out;
}

// --- assembly ----------------------------------------------------------------

/**
 * Generate every block for one client.
 *
 * Only CONFIRMED page kinds are built. An unconfirmed kind is this app's guess,
 * and publishing markup chosen by a guess is the habit the whole rebuild exists
 * to remove — so an unconfirmed page is reported as a gap, not quietly skipped
 * and not quietly used.
 */
export async function generateForProject(projectId: string): Promise<GenerateResult> {
  const empty = (code: RefusalCode, message: string): GenerateResult => ({
    ok: false,
    refusal: { code, message },
    blocks: [],
    findings: [],
    gaps: [],
  });

  const project = await db.project.get(projectId);
  const facts: BusinessFacts = project?.business ?? {};
  const recorded = originOf(facts.website ?? "") ?? originOf(`https://${project?.client ?? ""}`);
  // The origin comes from the pages the site ACTUALLY serves, not from the field
  // somebody typed. One real client records the apex while every page in its
  // sitemap is www, and taking the typed value produced 250 host-mismatch errors
  // over markup whose URLs were all correct. The audit named this exact trap:
  // the site base must be derived from, or validated against, the crawl.
  const crawledOrigin = await majorityOrigin(projectId);
  const origin = crawledOrigin ?? recorded;
  if (!origin) {
    return empty("NO_SITE_URL", "This client has no website recorded. Set it on the Client tab — nothing can be generated without knowing where it goes.");
  }

  // The business's names and nothing else. `project.name` used to be the last
  // resort, and it is the label the operator gave this client INSIDE the app —
  // "TintProsWA" — which was emitted as the business's public name on every
  // page while the refusal below could never fire.
  const businessName = (facts.gmbName || facts.legalName || "").trim();
  if (!businessName) {
    return empty("NO_BUSINESS_NAME", "This client has no business name. Set the GMB name on the Client tab.");
  }

  const pages = await db.sitePage.where("projectId").equals(projectId).toArray();
  if (pages.length === 0) {
    return empty("NO_PAGES", "No pages discovered yet. Crawl the site first — the markup is built from the pages it actually has.");
  }
  const confirmed = pages.filter((p) => p.kind && p.kindConfirmed);
  if (confirmed.length === 0) {
    return empty(
      "NO_CLASSIFIED_PAGES",
      `${pages.length} page(s) found, but none has a confirmed kind. Confirm them above — a guessed kind is not something to publish markup from.`,
    );
  }

  const ctxGaps: string[] = [];
  if (crawledOrigin && recorded && crawledOrigin !== recorded) {
    ctxGaps.push(
      `The recorded website is ${recorded} but every crawled page is on ${crawledOrigin}. The crawl was used. Update the website on the Client tab so the two agree.`,
    );
  }

  const [profiles, services, allPlaces, allBrands] = await Promise.all([
    db.profileEntry.where("projectId").equals(projectId).toArray(),
    db.servicePage.where("projectId").equals(projectId).toArray(),
    db.placeRef.toArray(),
    db.brand.toArray(),
  ]);

  // Only places this client actually serves, and only ones that resolved.
  const { written } = await placesForProject(projectId);
  const wanted = new Set(written.map((w) => placeIdOf(w)));
  const places = new Map(
    allPlaces.filter((p) => wanted.has(p.id) && p.qid).map((p) => [p.id, p]),
  );

  const ctx: Ctx = {
    origin,
    facts,
    owner: project?.owner,
    businessId: `${origin}/#business`,
    websiteId: `${origin}/#website`,
    ownerId: `${origin}/#owner`,
    businessName,
    places,
    brands: new Map(allBrands.map((b) => [b.id, b])),
    inventory: new Set(pages.map((p) => p.urlKey)),
    gaps: new Set(ctxGaps),
  };

  const businessSameAs = sameAsFor(profiles.filter((p) => p.belongsTo === "business"));
  const ownerSameAs = sameAsFor(profiles.filter((p) => p.belongsTo === "owner"));
  ctx.ownerNode = personNode(project?.owner, ctx.ownerId, ownerSameAs, ctx.businessId);

  if (businessSameAs.length === 0) ctx.gaps.add("No live business profiles — sameAs will be empty.");
  if (wanted.size > places.size) {
    ctx.gaps.add(`${wanted.size - places.size} service area(s) are not resolved to a real place and will not be published.`);
  }

  const areaNodes: Node[] = [...places.values()].map((p) => ({ "@id": placeSchemaId(p)! }));
  // The named cities and the radius answer different questions — where they are
  // KNOWN to work, and how far they are WILLING to travel — so both belong when
  // both are recorded. Only emitted with a midpoint, since a circle with no
  // centre is not a claim about anywhere.
  const midpoint = coords(facts.latitude, facts.longitude);
  if (typeof facts.serviceRadiusM === "number" && Number.isFinite(facts.serviceRadiusM) && facts.serviceRadiusM > 0 && midpoint) {
    areaNodes.push({
      "@type": "GeoCircle",
      geoMidpoint: { "@type": "GeoCoordinates", ...midpoint },
      geoRadius: facts.serviceRadiusM,
    });
  }
  // knowsAbout carries what this business UNDERSTANDS, as entities rather than
  // phrases. Two sources, and neither is a repeat of the service catalogue.
  //
  // The subjects behind the services — "Car Window Tinting" is a product name,
  // window film is the thing itself, and only the second is something a
  // knowledge graph already holds an opinion about. A service whose subject
  // Wikidata has no entity for simply contributes nothing here.
  //
  // And the brands they are certified in, which is expertise a shop has that it
  // does not itself sell.
  const knowsAbout: Node[] = [];
  const seenConcept = new Set<string>();
  for (const svc of services) {
    if (svc.nameConfirmed === false) continue; // a proposed name is not a claim
    const c = conceptFor(svc.name);
    if (!c || seenConcept.has(c.qid)) continue;
    seenConcept.add(c.qid);
    knowsAbout.push(conceptThing(c));
  }
  for (const name of set(services.flatMap((s) => list(s.brands)), (b) => brandId(b))) {
    const b = allBrands.find((x) => x.id === brandId(name));
    knowsAbout.push(clean({ "@type": "Brand", name: b?.name ?? name, url: b?.url, sameAs: b ? brandSameAs(b) : undefined }));
  }

  // Every service the client sells, on the business node, the way a catalogue
  // reads. Built only from services whose page is in the inventory and whose
  // name a person has agreed to — a catalogue is a public list of what you do,
  // and a proposed name has no business appearing in one.
  const pageUrlByKey = new Map(pages.map((p) => [p.urlKey, p.url]));
  const catalogue = services.filter(
    (s) => s.urlKey && ctx.inventory.has(s.urlKey) && s.nameConfirmed !== false,
  );
  const offerCatalog: Node | undefined = catalogue.length
    ? {
        "@type": "OfferCatalog",
        name: `${businessName} — services`,
        itemListElement: catalogue.map((s) => ({
          "@type": "Offer",
          // No @id here, deliberately. The service page defines that entity in
          // full — provider, brand, offers — and giving this stub the same
          // identifier claimed the same @id described two different things,
          // which the validator caught the moment it was written. A catalogue
          // entry says WHAT is offered and points at where it lives; it does
          // not re-identify the entity.
          itemOffered: clean({
            "@type": "Service",
            name: s.name,
            // The inventory's spelling, not the service record's. One real
            // service is stored without its trailing slash while the page the
            // site serves has one; the canonical key matches either way, but
            // only one of them is a URL a visitor can open.
            url: pageUrlByKey.get(s.urlKey!) ?? s.url,
          }),
        })),
      }
    : undefined;
  if (!offerCatalog && services.length > 0) {
    ctx.gaps.add("No service catalogue: confirm the service names and map each to a crawled page, and every page starts listing what this business sells.");
  }

  const business = businessNode(ctx, businessSameAs, areaNodes, knowsAbout, offerCatalog);
  const website: Node = clean({
    "@type": "WebSite",
    "@id": ctx.websiteId,
    url: origin + "/",
    name: businessName,
    publisher: { "@id": ctx.businessId },
    inLanguage: "en-US",
  });

  const blocks: GeneratedBlock[] = [];
  const svcByKey = new Map(services.filter((s) => s.urlKey).map((s) => [s.urlKey!, s]));

  // Which page defines the business. The home page when there is one; otherwise
  // the shallowest URL, chosen deterministically so two runs never disagree
  // about where the entity lives.
  const home = confirmed.find((p) => p.kind === "home");
  // Eligible = the kinds blockFor's switch actually handles. SCHEMA_BEARING is
  // close but not the same set — it includes faq, which falls through to the
  // default branch and emits nothing, so a client whose only schema-bearing page
  // was an FAQ would host the business on a page that produces no block at all.
  const buildable = confirmed.filter((p) => p.kind && BUILT_KINDS.has(p.kind));
  const shallowest = [...(buildable.length ? buildable : confirmed)].sort(
    (a, b) =>
      a.url.split("/").filter(Boolean).length - b.url.split("/").filter(Boolean).length ||
      a.url.localeCompare(b.url),
  )[0];
  if (!home) {
    // Not "the business entity moves elsewhere" — it is emitted in full on
    // every page, and has been since the define-once-reference-everywhere
    // layout was removed. What is actually lost is the home page's own block:
    // the WebSite node's search action, the owner's Person node, and the trail
    // every breadcrumb starts from.
    ctx.gaps.add(
      `No confirmed home page (${new URL(shallowest.url).pathname} is the shallowest built page). Confirm it and the site gets a home block.`,
    );
  }

  for (const page of confirmed) {
    const node = blockFor(ctx, page, {
      business,
      website,
      services,
      svcByKey,
      confirmed,
      unresolvedCount: wanted.size - places.size,
      hasLocIndex: confirmed.some((p) => p.kind === "locindex"),
      pageUrlByKey,
    });
    if (!node) continue;
    blocks.push({
      page: page.url,
      kind: page.kind!,
      filename: filenameFor(page.url, origin),
      node,
    });
  }

  if (facts.schemaVars === "rankmath") {
    ctx.gaps.add(
      "Blog posts carry Rank Math variables (%title%, %date(c)%, %name%). They only resolve where Rank Math processes them — paste these into Rank Math, not into raw page HTML.",
    );
  }

  const unconfirmed = pages.length - confirmed.length;
  if (unconfirmed > 0) ctx.gaps.add(`${unconfirmed} page(s) still have an unconfirmed kind and were not built.`);

  const findings = validateSite(
    blocks.map((b) => ({ page: b.page, doc: b.node })),
    {
      inventory: ctx.inventory,
      origin,
      urlKey: (u) => keysForUrl(u)?.urlKey,
      templateVars: facts.schemaVars === "rankmath",
    },
  );

  return { ok: summarize(findings).errors === 0, blocks, findings, gaps: [...ctx.gaps] };
}

function blockFor(
  ctx: Ctx,
  page: SitePage,
  data: {
    business: Node;
    website: Node;
    services: ServicePage[];
    svcByKey: Map<string, ServicePage>;
    confirmed: SitePage[];
    unresolvedCount: number;
    hasLocIndex: boolean;
    /** The inventory's spelling of each page URL, by canonical key. Emitted
     *  URLs come from here, never from the service record: the key matches a
     *  trailing-slash variant either way, so a mismatch passes the validator
     *  and 301s in a browser. */
    pageUrlByKey: Map<string, string>;
  },
): Node | undefined {
  const url = page.url;
  const graph: Node[] = [];
  // The business and the site are DEFINED on exactly one page and referenced
  // from every other. Normally that page is the home page; when no home page is
  // confirmed, it is the shallowest page that was built. Without this, a client
  // whose home page happens to be unconfirmed emits a business reference from
  // every page and a definition from none — and each page still validates
  // perfectly on its own, which is what makes it worth an explicit rule.
  // EVERY page carries the full business and website nodes.
  //
  // A <script type="application/ld+json"> block is an independent document to a
  // consumer; there is no cross-document @id resolution. Defining the business
  // once and referencing it from the other 55 pages therefore told Google
  // nothing about the business on any of those pages. The audit's complaint
  // about the old generator copying this node everywhere was about DRIFT, not
  // about repetition — its own lesson says "if RankLens keeps self-contained
  // per-page graphs, the business node must be produced by exactly one pure
  // function of the profile with no per-page parameters". It is, so every copy
  // is byte-identical by construction, and the validator fails the build if two
  // emissions of one @id ever serialize differently.
  const kind = page.kind!;
  const name = ctx.businessName;

  // The business is DEFINED on the home page and REFERENCED everywhere else.
  const businessRef = { "@id": ctx.businessId };

  switch (kind) {
    case "home": {
      if (ctx.ownerNode) graph.push(ctx.ownerNode);
      graph.push(webPageNode(ctx, url, name));
      break;
    }

    case "service": {
      const mapped = data.svcByKey.get(page.urlKey);
      // A proposed name is a reading of a URL, not the name of a service. It is
      // offered so the mapping does not have to be typed out again, and it is
      // withheld from the markup until a person agrees with it — the same
      // bargain the page kinds make.
      const svc = mapped && mapped.nameConfirmed === false ? undefined : mapped;
      if (mapped && !svc) {
        ctx.gaps.add(
          `"${mapped.name}" is a name proposed from the URL of ${new URL(url).pathname}. Confirm or correct it on the Services tab and this page gets a full Service node.`,
        );
      }
      const crumb = breadcrumb(ctx, url, svc?.name ?? "Service");
      if (svc) {
        const offers = offersFor(svc, `${url}#service`, currencyForCountry(ctx.facts.addressCountry));
        const brands = set(list(svc.brands), (b) => brandId(b))
          .map((b) => ctx.brands.get(brandId(b)))
          .filter((b): b is Brand => !!b);
        graph.push(
          clean({
            "@type": "Service",
            "@id": `${url}#service`,
            name: svc.name,
            url,
            provider: businessRef,
            // The subject this service is an instance of. Absent when Wikidata
            // has no entity for it, which is the case for the single most
            // common service these shops sell.
            sameAs: (() => {
              const c = conceptFor(svc.name);
              return c ? conceptThing(c).sameAs : undefined;
            })(),
            // areaServed is NOT repeated here. The provider link already carries
            // it, and copying the business's whole area list onto every service
            // was 9 clients' worth of duplication in the old output.
            brand: brands.length
              ? brands.map((b) => clean({ "@type": "Brand", name: b.name, url: b.url, sameAs: brandSameAs(b) }))
              : undefined,
            offers: offers.length === 1 ? offers[0] : offers.length > 1 ? offers : undefined,
          }),
        );
      } else {
        ctx.gaps.add(`No service is mapped to ${new URL(url).pathname} — only a WebPage was built for it.`);
      }
      graph.push(webPageNode(ctx, url, svc?.name ?? name));
      if (crumb) graph.push(crumb);
      break;
    }

    case "serviceshub": {
      // The same predicate the offer catalogue uses, deliberately. Without
      // `nameConfirmed !== false` this list published names that
      // proposeServiceName had title-cased out of a URL slug — the precise
      // habit that mechanism exists to prevent — and the two lists of what the
      // shop sells could disagree with each other on the same site.
      const listed = data.services.filter(
        (s) => s.urlKey && ctx.inventory.has(s.urlKey) && s.nameConfirmed !== false,
      );
      const hasList = listed.length > 0;
      if (hasList) {
        graph.push({
          "@type": "ItemList",
          "@id": `${url}#services`,
          itemListElement: listed.map((s, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: s.name,
            // The inventory's spelling, not the record's. One real service is
            // stored without the trailing slash the site actually serves; the
            // canonical key matches either way, so the validator passes while
            // the emitted URL 301s. The catalogue already does this.
            item: data.pageUrlByKey.get(s.urlKey!) ?? s.url,
          })),
        });
      }
      // A list nobody points at is a list, not this page's contents — the same
      // defect webPageNode records for BreadcrumbList, which was emitted
      // beside its page with nothing joining them.
      graph.push(webPageNode(ctx, url, "Services", hasList ? { mainEntity: { "@id": `${url}#services` } } : {}));
      const crumb = breadcrumb(ctx, url, "Services");
      if (crumb) graph.push(crumb);
      break;
    }

    case "location": {
      // Which city this page is for, by matching the inventory path against the
      // resolved places — never by reading a name out of the slug.
      const place = cityForPage(ctx, page);
      if (!place) {
        ctx.gaps.add(`No resolved city for ${new URL(url).pathname} — it gets no areaServed.`);
      }
      graph.push(
        clean({
          "@type": "Service",
          "@id": `${url}#service`,
          name: place ? `${name} — ${place.name}` : name,
          url,
          provider: businessRef,
          areaServed: place ? { "@id": placeSchemaId(place)! } : undefined,
        }),
      );
      graph.push(webPageNode(ctx, url, place ? place.name : name));
      const crumb = breadcrumb(ctx, url, place?.name ?? "Location");
      if (crumb) graph.push(crumb);
      break;
    }

    case "locindex": {
      // One row per PLACE, not per page. The old generator mapped location pages
      // straight to rows, so a site with /locations/<city>/<service>/ listed the
      // same city once per service — Denver five times in twenty rows.
      const rows = [...ctx.places.values()];
      if (rows.length > 0) {
        graph.push({
          "@type": "ItemList",
          "@id": `${url}#locations`,
          itemListElement: rows.map((p, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: p.name,
            item: { "@id": placeSchemaId(p)! },
          })),
        });
        for (const p of rows) graph.push(placeNode(p));
      }
      graph.push(
        webPageNode(ctx, url, "Service areas", rows.length > 0 ? { mainEntity: { "@id": `${url}#locations` } } : {}),
      );
      break;
    }

    case "about": {
      // An About page is about the person as much as the business, so it names
      // the owner as its mainEntity and mentions them — which is what makes the
      // page answer "who is this" rather than merely "what is this".
      graph.push(
        webPageNode(ctx, url, `About ${name}`, {
          "@type": "AboutPage",
          mainEntity: ctx.ownerNode ? { "@id": ctx.ownerId } : { "@id": ctx.businessId },
          mentions: ctx.ownerNode ? [{ "@id": ctx.ownerId }] : undefined,
        }),
      );
      if (ctx.ownerNode) graph.push(ctx.ownerNode);
      const crumb = breadcrumb(ctx, url, "About");
      if (crumb) graph.push(crumb);
      break;
    }

    case "contact": {
      graph.push(webPageNode(ctx, url, `Contact ${name}`, { "@type": "ContactPage" }));
      const crumb = breadcrumb(ctx, url, "Contact");
      if (crumb) graph.push(crumb);
      break;
    }

    case "blog": {
      graph.push(
        clean({
          "@type": "Blog",
          "@id": `${url}#blog`,
          url,
          name: `${name} Blog`,
          publisher: businessRef,
        }),
      );
      graph.push(webPageNode(ctx, url, "Blog"));
      break;
    }

    case "blogpost": {
      // A blog post's own facts — headline, excerpt, author, dates — belong to
      // the post, and a sitemap crawl cannot see any of them. There are exactly
      // two honest options and this picks between them rather than guessing.
      //
      // Where the site runs Rank Math, the PAGE knows all four and will
      // substitute them. That is not inventing a date; it is letting the only
      // thing that actually knows it say so. Anywhere else, a WebPage and an
      // explicit gap — because the sitemap's lastmod is when the file changed,
      // not when the article was published, and the old generator published it
      // as datePublished on 32 clients, contradicting the date each page itself
      // displays.
      if (ctx.facts.schemaVars === "rankmath") {
        const blogPage = data.confirmed.find((p) => p.kind === "blog");
        graph.push(
          clean({
            "@type": "BlogPosting",
            "@id": `${url}#post`,
            headline: "%title%",
            description: "%excerpt%",
            // PHP's `c` is ISO 8601, which is what schema.org requires. The
            // bare %date% renders in the site's display format and would be
            // unparseable as a date.
            datePublished: "%date(c)%",
            dateModified: "%modified(c)%",
            // The post's own author, as a Person. The old generator emitted the
            // BUSINESS here a second time as an anonymous Organization on 28
            // clients, overriding real bylines.
            author: { "@type": "Person", name: "%name%" },
            publisher: { "@id": ctx.businessId },
            image: "%post_thumbnail%",
            mainEntityOfPage: { "@id": `${url}#webpage` },
            // Only when the site HAS a confirmed blog index. The old generator
            // fell back to base + "blog/" and pointed 32 clients at a page that
            // did not exist.
            isPartOf: blogPage ? { "@id": `${blogPage.url}#blog` } : undefined,
          }),
        );
      } else {
        ctx.gaps.add(
          "Blog posts get a WebPage only: no publication date is recorded, and a date must not be invented. If these sites run Rank Math, turn on template variables and the pages will supply their own dates, titles and authors.",
        );
      }
      graph.push(webPageNode(ctx, url, name));
      const crumb = breadcrumb(ctx, url, "Post");
      if (crumb) graph.push(crumb);
      break;
    }

    default:
      // faq, gallery, reviews, legal, forms, resource, custom, other — no
      // markup is generated from facts this app does not hold. An FAQPage in
      // particular must match visible questions on the page, and inventing them
      // would be a guideline violation, not merely a wrong answer.
      return undefined;
  }

  // Every city the business claims to serve is DESCRIBED on every page that
  // claims it, not merely referenced.
  //
  // I had these defined once site-wide, reasoning that a Wikidata @id resolves
  // globally. It does — to Wikidata. It does not tell a reader of THIS document
  // which place is meant, so areaServed became a list of bare URIs naming
  // nothing. That is the identical mistake made with the business node one
  // commit earlier: a script block is an independent document, and an entity
  // referenced but never described in it says nothing at all.
  //
  // The copies are byte-identical because placeNode is a pure function of the
  // row, so drift — the actual defect — remains impossible.
  if (ctx.places.size > 0 && graph.some((n) => n["@type"] !== "City")) {
    const described = new Set(graph.filter((n) => n["@type"] === "City").map((n) => String(n["@id"])));
    for (const p of ctx.places.values()) {
      const id = placeSchemaId(p);
      if (id && !described.has(id)) graph.push(placeNode(p));
    }
  }

  graph.unshift(data.business, data.website);

  // The owner, wherever the business names them.
  //
  // The third time this file has had to learn the same lesson, and the one
  // that survived the other two. businessNode carries `founder` as an @id
  // (and once carried `owner`) and the business node goes on EVERY page — so
  // every service page, location page, contact page and blog post asserted a
  // person and never said who. By this file's own argument that assertion
  // carries nothing: a script block is an independent document with no
  // cross-document @id resolution, which is exactly why the business stopped
  // being defined once and referenced 55 times, and why every city is
  // described on each page that claims it. The Person was left behind both
  // times.
  //
  // AFTER the unshift, deliberately. Written before it, this read a graph the
  // business node was not in yet, found no owner reference, and pushed
  // nothing — a fix that changed no output at all.
  //
  // No validator catches the original bug either: DANGLING_REF only fires on
  // a bare "#" fragment, and SITE_DANGLING_REF is satisfied because the
  // Person IS defined somewhere on the site. Somewhere else is not this
  // document.
  //
  // Byte-identical copies, because personNode is a pure function of the
  // record and the id. Drift, the actual defect, stays impossible.
  if (ctx.ownerNode && !graph.some((n) => n["@id"] === ctx.ownerId)) {
    const refsOwner = (v: unknown) => (v as { "@id"?: string } | undefined)?.["@id"] === ctx.ownerId;
    if (graph.some((n) => refsOwner(n.founder) || refsOwner(n.mainEntity))) {
      graph.push(ctx.ownerNode);
    }
  }
  // A page too shallow for a trail — the home page, anything one level deep —
  // builds no BreadcrumbList, and webPageNode links one unconditionally. Done
  // once here rather than in each of the six branches that push a crumb, since
  // six places to remember is six places to forget.
  if (!graph.some((n) => n["@type"] === "BreadcrumbList")) stripBreadcrumbRef(graph);
  return { "@context": "https://schema.org", "@graph": graph.map(clean) };
}

/**
 * Remove a breadcrumb reference when no trail was built.
 *
 * webPageNode links its breadcrumb unconditionally, and a page too shallow for
 * a trail — the home page, or anything one level deep — produces none. A link
 * to a list nothing defines is exactly the dangling reference the validator
 * exists to catch, so the reference goes when the list does.
 */
function stripBreadcrumbRef(graph: Node[]): void {
  for (const n of graph) {
    if (String(n["@type"]).includes("Page") && n.breadcrumb) delete n.breadcrumb;
  }
}

/**
 * The city a location page is about.
 *
 * Matched from the page's own path segment against the RESOLVED places, so the
 * slug only ever asks a question the place list answers. A slug that matches
 * nothing yields nothing — which is how "Window Tinting" stops being a town.
 */
function cityForPage(ctx: Ctx, page: SitePage): PlaceRef | undefined {
  let segs: string[];
  try {
    segs = new URL(page.url).pathname.split("/").filter(Boolean);
  } catch {
    return undefined;
  }
  const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const places = [...ctx.places.values()];

  // TWO PASSES, and the order matters. An exact match anywhere beats an
  // abbreviated match anywhere: with places [Wa/Colorado, Waco/Texas], a
  // single interleaved loop answers /locations/waco/ with "Wa" because that
  // place is tested first and its abbreviated form hits.
  for (const seg of segs) {
    const want = loose(seg);
    for (const p of places) {
      if (loose(p.name) === want || loose(`${p.name}${p.region}`) === want) return p;
    }
  }

  // Only then the "keller-tx" form — and only when those two letters really are
  // that place's own state. Stripping any two trailing letters and comparing the
  // rest made /locations/englewood-fl/ match Englewood, COLORADO on a real
  // client. The region must be KNOWN as well as equal: two empty regions
  // compare equal, which would let /locations/denver-zz/ match a Denver whose
  // state nobody has resolved, stripping a suffix that is not a state at all.
  for (const seg of segs) {
    const m = /^(.*)([a-z]{2})$/.exec(loose(seg));
    if (!m || !m[1]) continue;
    const region = expandRegion(m[2]);
    if (!region) continue;
    for (const p of places) {
      if (p.region && region === p.region && loose(p.name) === m[1]) return p;
    }
  }
  return undefined;
}
