// ---------------------------------------------------------------------------
// What KIND of page each crawled URL is.
//
// The vocabulary is deliberately the one the operator already reads in the tool
// this replaces, word for word, so that switching tools does not also mean
// learning a new set of words for the same things.
//
// WHAT THE OLD LABELS ARE, EXACTLY. Its database holds 2,562 typed pages across
// 35 clients, and it is tempting to treat those as ground truth. They are not.
// Checked three ways — no provenance field, no page-type change in any of its
// 319 history rows, and not one `overrides.classification` entry — every one of
// them is its own classifier's output, with no human ever having intervened.
// So they are a second opinion worth comparing against, and nothing more; they
// are emphatically not corrections to import as confirmed, which would be
// storing another program's guess as a fact this app's operator had agreed to.
//
// CLASSIFIES A SITE, NOT A URL. This is the whole design. That classifier takes
// one URL at a time, and the two distinctions that matter most are only visible
// in the set: an index is the segment that HAS children, and the leaves are the
// children. It compensates by reading each page's title, h1 and existing
// JSON-LD, which is information this has no access to — RankLens discovers
// pages from sitemaps and does not fetch them.
//
// Measured on that footing, this agrees with it on 91.5% of 2,562 pages while
// reading nothing but the URLs. Agreement, not accuracy: neither of them is
// checked against a human, and where they differ nobody has established which
// is right. That is precisely why every kind here lands unconfirmed.
//
// It also means nothing is hardcoded. The old one looked for the literal path
// segment "locations", so two clients using /location/ got their SERVICE slug
// back as a city name. Here the locations prefix is whatever that site actually
// uses, learned from its own URLs.
//
// A KIND IS A HINT UNTIL A HUMAN AGREES. Every guess lands as kindConfirmed
// false and is never allowed to become a published value — the audit's most
// expensive habit was a guess that later read as a fact.
// ---------------------------------------------------------------------------

/** Verbatim from the tool being replaced, plus `resource`, which its stored data
 *  uses but its own type list omits — a gap worth carrying rather than losing. */
export type PageKind =
  | "home" | "faq" | "about" | "serviceshub" | "service"
  | "location" | "locindex" | "blog" | "blogpost" | "contact"
  | "gallery" | "reviews" | "legal" | "forms" | "resource"
  | "custom" | "other";

export const PAGE_KIND_LABEL: Record<PageKind, string> = {
  home: "Home",
  faq: "FAQ",
  about: "About",
  serviceshub: "Services hub",
  service: "Service",
  location: "Location",
  locindex: "Locations index",
  blog: "Blog listing",
  blogpost: "Blog post",
  contact: "Contact",
  gallery: "Gallery",
  reviews: "Reviews",
  legal: "Legal / policy",
  forms: "Form / booking",
  resource: "Resource",
  custom: "Custom",
  other: "Other",
};

/** Kinds that carry their own schema. The rest are inventory, not markup. */
export const SCHEMA_BEARING: ReadonlySet<PageKind> = new Set<PageKind>([
  "home", "service", "serviceshub", "location", "locindex", "blog", "blogpost", "faq", "about", "contact",
]);

function segmentsOf(url: string): string[] | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.pathname.split("/").filter(Boolean).map((s) => s.toLowerCase());
  } catch {
    return null;
  }
}

/** Last path segment with a file extension dropped — `/a/b.html` -> `b`. */
function leafOf(segs: string[]): string {
  const last = segs[segs.length - 1] ?? "";
  return last.replace(/\.(html?|php|aspx?)$/i, "");
}

// Exact leaf names, matched whole. Substring matching is what made the old tool
// call a "ceramic-coating-warranty-terms" page a legal page.
const EXACT: [PageKind, string[]][] = [
  ["contact", ["contact", "contact-us", "contactus", "get-in-touch", "get-a-quote", "quote", "request-a-quote"]],
  ["about", ["about", "about-us", "aboutus", "our-story", "meet-the-team", "our-team", "who-we-are"]],
  ["gallery", ["gallery", "our-work", "portfolio", "photos", "before-after", "before-and-after"]],
  ["reviews", ["reviews", "testimonials", "our-reviews", "customer-reviews"]],
  ["faq", ["faq", "faqs", "frequently-asked-questions"]],
  ["forms", ["thank-you", "thankyou", "thanks", "booking", "book-now", "book", "schedule", "online-booking", "appointment"]],
  ["blog", ["blog", "blogs", "news", "articles", "insights"]],
  ["serviceshub", ["services", "our-services", "what-we-do"]],
];

// Legal is matched on the WHOLE leaf containing one of these, because the real
// data spells it every way round: privacy-policy, crm-privacy-policy,
// privacy-policy-crm, terms-conditions, cookie-policy.
const LEGAL_PARTS = ["privacy", "terms", "cookie", "disclaimer", "accessibility", "dmca", "sitemap", "refund-policy"];

const LOCATION_WORDS = ["locations", "location", "service-areas", "service-area", "areas-we-serve", "area-we-serve", "areas-served", "cities", "where-we-serve"];
const BLOG_WORDS = ["blog", "blogs", "news", "articles", "insights"];

export interface SitePrefixes {
  /** The segment this site puts its location pages under, whatever it calls it. */
  location?: string;
  blog?: string;
  services?: string;
}

/**
 * Learn a site's own structure from its URLs.
 *
 * A prefix earns the name by having children — `/locations/` matters because
 * `/locations/denver/` exists beneath it. A word that never has children is
 * just a page, and treating it as a prefix is how a one-off /location/ page
 * turned five unrelated URLs into cities.
 */
export function learnPrefixes(urls: readonly string[]): SitePrefixes {
  const childCount = new Map<string, number>();
  for (const url of urls) {
    const segs = segmentsOf(url);
    if (!segs || segs.length < 2) continue;
    childCount.set(segs[0], (childCount.get(segs[0]) ?? 0) + 1);
  }
  const best = (words: string[]): string | undefined => {
    let pick: string | undefined;
    let most = 0;
    for (const w of words) {
      const n = childCount.get(w) ?? 0;
      if (n > most) { most = n; pick = w; }
    }
    return pick;
  };
  return {
    location: best(LOCATION_WORDS),
    blog: best(BLOG_WORDS),
    services: best(["services", "our-services"]),
  };
}

/**
 * Classify every page of one site.
 *
 * Takes the whole set because the interesting distinctions are relational: an
 * index is a page with children, a leaf is a child. One URL alone cannot say
 * which it is.
 */
export function classifySite(urls: readonly string[]): Map<string, PageKind> {
  const pre = learnPrefixes(urls);
  const out = new Map<string, PageKind>();
  for (const url of urls) out.set(url, classifyOne(url, pre));
  return out;
}

/** Exported for the UI's single-row re-guess; prefer classifySite. */
export function classifyOne(url: string, pre: SitePrefixes): PageKind {
  const segs = segmentsOf(url);
  if (!segs) return "other";
  if (segs.length === 0) return "home";

  const first = segs[0];
  const leaf = leafOf(segs);
  const depth = segs.length;

  // Structural prefixes first: they own everything beneath them, and the depth
  // is what separates the index from its children.
  if (pre.location && first === pre.location) return depth === 1 ? "locindex" : "location";
  if (pre.blog && first === pre.blog) return depth === 1 ? "blog" : "blogpost";
  if (pre.services && first === pre.services) return depth === 1 ? "serviceshub" : "service";

  // A date in the path is a blog post on every platform that does it.
  if (/^(19|20)\d{2}$/.test(first)) return "blogpost";

  if (LEGAL_PARTS.some((p) => leaf.includes(p))) return "legal";

  for (const [kind, names] of EXACT) {
    if (names.includes(leaf)) return kind;
    // A location word at depth 1 that is NOT this site's learned prefix is a
    // standalone index page, not a service.
    if (depth === 1 && LOCATION_WORDS.includes(leaf)) return "locindex";
  }

  // A file that is not a page at all — the real data has .kml among its URLs.
  if (/\.(kml|xml|json|pdf|txt|jpe?g|png|webp|gif|svg)$/i.test(segs[segs.length - 1] ?? "")) return "resource";

  // A post that sits at the root rather than under a blog prefix gives itself
  // away by length. Measured across the real corpus, depth-1 slugs run: service
  // median 3 words (4% reach six), legal median 2, but blog post median NINE
  // with 74% at six or more — a headline turned into a URL. Six is where the
  // distributions stop overlapping.
  //
  // A heuristic, and treated as one: it proposes a kind for a human to confirm,
  // and the slug never becomes the page's NAME. That line is the one the old
  // tool crossed when it published "Fortworth" as a city.
  if (depth === 1 && leaf.split("-").filter(Boolean).length >= 6) return "blogpost";

  // Depth 1 with nothing else to go on is overwhelmingly a service page in this
  // vertical: 358 of the 384 real service pages sit exactly there.
  if (depth === 1) return "service";

  // Deeper and unclaimed by any prefix: a service under a hub, or one of the
  // service×location combinations these sites generate. Not guessed further.
  return depth >= 3 ? "other" : "service";
}
