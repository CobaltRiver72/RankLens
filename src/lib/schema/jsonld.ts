// ---------------------------------------------------------------------------
// LocalBusiness + Person JSON-LD, built from the client record.
//
// The two nodes reference EACH OTHER — the business names its owner, the person
// names where they work — and that mutual pair is the whole of "build authority
// for the person and the company as well". Emitted separately they are two
// unrelated strings on a page; emitted as a @graph with stable @ids they are
// one claim a search engine can follow in both directions.
//
// Pure functions over Project + ProfileEntry[], so the output can be re-derived
// whenever the record changes and never goes stale in storage.
// ---------------------------------------------------------------------------

import type { Project } from "@/lib/db";
import type { BusinessKind, DayHours } from "@/lib/client/types";
import { sameAsFrom, type ProfileEntry } from "@/lib/client/profiles";

/**
 * schema.org has no AutoDetailing or WindowTinting type. AutomotiveBusiness has
 * a fixed set of subtypes and neither is among them, so the honest mapping is
 * to the nearest real type and no further — an invented @type is ignored, and
 * a wrong one is worse than a general one.
 */
const TYPE_FOR: Record<BusinessKind, string> = {
  "auto-detailing": "AutoWash",
  "car-wash": "AutoWash",
  "window-tint": "AutoRepair",
  ppf: "AutomotiveBusiness",
  "auto-body": "AutoBodyShop",
  "auto-repair": "AutoRepair",
  other: "LocalBusiness",
};

function clean<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

/**
 * One OpeningHoursSpecification per rule.
 *
 * Closed days emit 00:00–00:00, which is Google's own convention for "shut";
 * dropping them instead would leave the day merely unstated, which is not the
 * same claim. An overnight shift stays ONE entry with closes < opens.
 */
function hoursSpec(hours: DayHours[] | undefined) {
  if (!hours?.length) return undefined;
  return hours
    .filter((h) => h.closed || (h.opens && h.closes))
    .map((h) =>
      clean({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: `https://schema.org/${h.day}`,
        opens: h.closed ? "00:00" : h.opens,
        closes: h.closed ? "00:00" : h.closes,
      }),
    );
}

export function businessNodeId(p: Project): string | undefined {
  const site = p.business?.website || (p.client ? `https://${p.client}` : undefined);
  return site ? `${site.replace(/\/+$/, "")}/#business` : undefined;
}

export function ownerNodeId(p: Project): string | undefined {
  const site = p.business?.website || (p.client ? `https://${p.client}` : undefined);
  return site ? `${site.replace(/\/+$/, "")}/#owner` : undefined;
}

export function ownerName(p: Project): string | undefined {
  const o = p.owner;
  if (!o) return undefined;
  return o.displayName || [o.firstName, o.lastName].filter(Boolean).join(" ") || undefined;
}

export function buildBusinessNode(p: Project, profiles: readonly ProfileEntry[]) {
  const b = p.business;
  if (!b) return undefined;
  const id = businessNodeId(p);
  const addr = clean({
    "@type": "PostalAddress",
    streetAddress: [b.streetAddress, b.addressLine2].filter(Boolean).join(", ") || undefined,
    addressLocality: b.addressLocality,
    addressRegion: b.addressRegion,
    postalCode: b.postalCode,
    addressCountry: b.addressCountry,
  });
  const geo =
    typeof b.latitude === "number" && typeof b.longitude === "number"
      ? { "@type": "GeoCoordinates", latitude: b.latitude, longitude: b.longitude }
      : undefined;

  const person = ownerName(p);
  const ownerRef = person && ownerNodeId(p) ? { "@id": ownerNodeId(p) } : undefined;
  // founder and owner are different claims; role decides which is true.
  const roleKey = p.owner?.role === "founder" ? "founder" : "owner";

  return clean({
    "@type": TYPE_FOR[b.businessKind ?? "other"],
    "@id": id,
    name: b.gmbName || p.name,
    legalName: b.legalName,
    alternateName: b.alternateNames,
    description: b.description,
    url: b.website,
    telephone: b.telephone,
    email: b.email,
    priceRange: b.priceRange,
    address: Object.keys(addr).length > 1 ? addr : undefined,
    geo,
    hasMap: b.hasMap,
    logo: b.logoUrl,
    image: b.imageUrls?.length ? b.imageUrls : b.logoUrl ? [b.logoUrl] : undefined,
    openingHoursSpecification: hoursSpec(b.hours),
    // The service-area list already on the project; no second field for it.
    areaServed: p.cities?.length ? p.cities : undefined,
    sameAs: sameAsFrom(profiles, "business"),
    [roleKey]: ownerRef,
  });
}

export function buildPersonNode(p: Project, profiles: readonly ProfileEntry[]) {
  const name = ownerName(p);
  if (!name) return undefined;
  const o = p.owner!;
  const b = p.business;

  return clean({
    "@type": "Person",
    "@id": ownerNodeId(p),
    name,
    givenName: o.firstName,
    familyName: o.lastName,
    jobTitle: o.roleLabel || (o.role ? o.role.toUpperCase() === "CEO" ? "CEO" : o.role[0].toUpperCase() + o.role.slice(1) : undefined),
    description: o.bio,
    image: o.imageUrl,
    // Only when they DIFFER from the business line: an identical duplicate adds
    // nothing to the markup and doubles what is published about a named person.
    telephone: o.telephone && o.telephone !== b?.telephone ? o.telephone : undefined,
    email: o.email && o.email !== b?.email ? o.email : undefined,
    sameAs: sameAsFrom(profiles, "owner"),
    worksFor: businessNodeId(p) ? { "@id": businessNodeId(p) } : undefined,
    // gender is deliberately absent — see OwnerIdentity.gender.
  });
}

/** Both nodes in one @graph, so the pair can be pasted as a single block. */
export function buildJsonLd(p: Project, profiles: readonly ProfileEntry[]): string {
  const graph = [buildBusinessNode(p, profiles), buildPersonNode(p, profiles)].filter(Boolean);
  if (graph.length === 0) return "";
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2);
}

/**
 * The NAP block, in one canonical spelling, for pasting into citation forms.
 *
 * This is the thing retyped once per directory per client, and retyping is
 * exactly how a name picks up an "LLC" on one listing and loses it on the next.
 */
export function napText(p: Project): string {
  const b = p.business;
  if (!b) return "";
  const cityLine = [b.addressLocality, [b.addressRegion, b.postalCode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return [
    b.gmbName || p.name,
    [b.streetAddress, b.addressLine2].filter(Boolean).join(", "),
    cityLine,
    b.telephone,
    b.website,
  ]
    .filter(Boolean)
    .join("\n");
}
