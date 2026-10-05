// ---------------------------------------------------------------------------
// Link-TYPE heuristics — "can I edit this listing?" triage.
//
// Purpose: local-SEO cleanup means fixing NAP (name/address/phone) on links you
// CONTROL — social profiles, citations, business directories, generic profiles.
// You CANNOT edit blogs, news, press releases or guest posts. This classifier
// tags every reconciled link with a best-effort kind + an `editable` flag so the
// UI can shortlist the fixable links, cutting manual review roughly in half.
//
// HONEST SCOPE: this is a heuristic (curated platform domains + URL-path/domain
// patterns + your Source Library categories), not ground truth. It's a strong
// shortlist you still eyeball — tuned to favour recall on "editable" (a false
// positive costs one manual check; a false negative hides a fixable link).
//
// Pure + synchronous: safe to call from column accessors and filter predicates.
// ---------------------------------------------------------------------------

import type { LinkEntity, SourceCategory } from "./types";
import { STARTER_SOURCES } from "./sourceSeed";

export type LinkKind =
  | "social" // FB/IG/LinkedIn/etc. profile — editable
  | "citation" // NAP business listing / data aggregator / review profile — editable
  | "directory" // general/niche business directory listing — editable
  | "profile" // generic user/company profile page — editable
  | "blog" // editorial blog post — NOT editable
  | "news" // news outlet article — NOT editable
  | "press" // press release / syndication — NOT editable
  | "other"; // unknown — treated as NOT confidently editable

export interface LinkTypeResult {
  kind: LinkKind;
  /** Can you log in and change the NAP / listing details? */
  editable: boolean;
  /** Short human reason (for tooltips / audit). */
  why: string;
}

const EDITABLE_KINDS = new Set<LinkKind>(["social", "citation", "directory", "profile"]);

export const LINK_KIND_LABEL: Record<LinkKind, string> = {
  social: "Social",
  citation: "Citation",
  directory: "Directory",
  profile: "Profile",
  blog: "Blog",
  news: "News",
  press: "Press release",
  other: "Other",
};

/** Map a Source Library category to a link kind. */
function kindFromCategory(cat: SourceCategory): LinkKind {
  switch (cat) {
    case "social":
      return "social";
    case "citation":
    case "data-aggregator":
    case "review":
    case "maps":
      return "citation";
    case "directory":
    case "industry":
      return "directory";
    default:
      return "other";
  }
}

// domainKey → kind, built from the curated Source Library (stays in sync) plus a
// supplement for common platforms not in the seed. Registrable domains only.
const DOMAIN_KIND = new Map<string, LinkKind>();
for (const s of STARTER_SOURCES) {
  const kind = kindFromCategory(s.category);
  if (kind === "other") continue;
  for (const d of [s.domainKey, ...(s.aliases ?? [])]) DOMAIN_KIND.set(d.toLowerCase(), kind);
}
// Supplement: big platforms a citation profile lives on but the seed may omit.
const SUPPLEMENT: Record<string, LinkKind> = {
  "linkedin.com": "social",
  "twitter.com": "social",
  "x.com": "social",
  "instagram.com": "social",
  "youtube.com": "social",
  "pinterest.com": "social",
  "tiktok.com": "social",
  "tumblr.com": "social",
  "reddit.com": "social",
  "medium.com": "social",
  "crunchbase.com": "citation",
  "trustpilot.com": "citation",
  "glassdoor.com": "citation",
  "angi.com": "citation",
  "angieslist.com": "citation",
  "houzz.com": "citation",
  "thumbtack.com": "citation",
  "alignable.com": "citation",
  "apple.com": "citation",
};
for (const [d, k] of Object.entries(SUPPLEMENT)) if (!DOMAIN_KIND.has(d)) DOMAIN_KIND.set(d, k);

// URL-path SEGMENTS (exact path components, not substrings — "/account" as a
// substring matched "accounting-services", "/profile" matched
// "/profiles-of-10-great-installers").
//
// Strong editable markers are unambiguous profile/listing containers and win
// even next to content words. Weak ones ("business", "company", "pages") also
// appear in news-section URLs (bbc.com/news/business/…), so any content marker
// beats them.
const STRONG_EDITABLE_SEGMENTS = new Set([
  "profile",
  "profiles",
  "user",
  "users",
  "member",
  "members",
  "u",
  "in",
  "biz",
  "listing",
  "listings",
  "dir",
  "directory",
  "businessprofile",
]);
const WEAK_EDITABLE_SEGMENTS = new Set([
  "company",
  "companies",
  "business",
  "account",
  "pages",
  "place",
  "places",
]);
const CONTENT_SEGMENTS = new Set([
  "blog",
  "story",
  "stories",
  "news",
  "article",
  "articles",
  "press",
  "press-release",
  "press-releases",
  "pr",
]);
// Domain-name hints for the long tail (news/blog outlets vs directories).
const NEWS_HOST = /(news|times|daily|journal|magazine|herald|tribune|gazette|chronicle|dispatch|post\.|press\.|lifestyle|blog)/;
const DIRECTORY_HOST = /(director|listing|local\.|localguide|citation|findus|find-us|yellow|bizlist)/;

function contentKindOf(seg: string): LinkKind {
  if (seg.startsWith("press") || seg === "pr") return "press";
  if (seg === "news") return "news";
  return "blog";
}

/** Classify one link entity into a kind + editability, best-effort. */
export function classifyLinkKind(e: Pick<LinkEntity, "displayUrl" | "sourceDomainKey" | "platform">): LinkTypeResult {
  const dk = (e.sourceDomainKey || "").toLowerCase();

  // 1. Curated / known platform domain — highest confidence.
  const known = DOMAIN_KIND.get(dk);
  if (known) return { kind: known, editable: EDITABLE_KINDS.has(known), why: `known ${LINK_KIND_LABEL[known].toLowerCase()} platform` };

  const url = (e.displayUrl || "").toLowerCase();
  const segs = pathOf(url).split("/").filter(Boolean);

  // 2. Dated article URLs (/2024/07/…) are content regardless of other markers
  //    — catches /company/blog/2024/07/… style paths.
  if (segs.some((s) => /^(19|20)\d\d$/.test(s))) {
    return { kind: "blog", editable: false, why: "dated article URL" };
  }

  // 3. Strong profile/listing containers win outright (myanimelist.net/profile/x,
  //    freelistingusa.com/listings/…).
  const strong = segs.find((s) => STRONG_EDITABLE_SEGMENTS.has(s));
  if (strong) return { kind: "profile", editable: true, why: `profile/listing URL (/${strong}/)` };

  // 4. Content markers beat WEAK editable words — bbc.com/news/business/… and
  //    sfchronicle.com/business/article/… are articles, not listings.
  const content = segs.find((s) => CONTENT_SEGMENTS.has(s));
  if (content) {
    const kind = contentKindOf(content);
    return { kind, editable: false, why: `content URL (/${content}/)` };
  }

  // 5. Weak editable markers (business/company/pages/…) apply only when no
  //    content signal was present (bulkadspost.com/business/category/…).
  const weak = segs.find((s) => WEAK_EDITABLE_SEGMENTS.has(s));
  if (weak) return { kind: "profile", editable: true, why: `listing-style URL (/${weak}/)` };

  // 6. Domain-name heuristics for the long tail.
  if (DIRECTORY_HOST.test(dk)) return { kind: "directory", editable: true, why: "directory-style domain" };
  if (NEWS_HOST.test(dk)) return { kind: "news", editable: false, why: "news/blog-style domain" };

  // 7. Ahrefs "Platform" hint (weak).
  const plat = (e.platform || "").toLowerCase();
  if (plat.includes("blog") || plat.includes("wordpress") || plat.includes("cms")) {
    return { kind: "blog", editable: false, why: `platform: ${e.platform}` };
  }

  // 8. Unknown → not confidently editable.
  return { kind: "other", editable: false, why: "unclassified" };
}

/** Convenience: just the editability flag (for filter predicates). */
export function isEditableLink(e: Pick<LinkEntity, "displayUrl" | "sourceDomainKey" | "platform">): boolean {
  return classifyLinkKind(e).editable;
}

/** The rel flags a link actually carries. `dofollow` is the absence of nofollow. */
export type RelToken = "dofollow" | "nofollow" | "ugc" | "sponsored" | "mixed";
type RelFlags = Pick<LinkEntity, "nofollow" | "ugc" | "sponsored" | "relDisagreement">;

/**
 * EVERY rel token true of this link, not just the headline one.
 *
 * This is the set a filter must match on, and it is deliberately NOT the badge's
 * answer: relLabel() below picks ONE token by precedence for display, so a link
 * that is both nofollow and UGC shows the "UGC" badge. Filtering `rel: nofollow`
 * still has to find it — that is what the existing "Nofollow/UGC" preset means
 * (`nofollow || ugc || sponsored`, presets.tsx), and a precedence-based filter
 * would quietly drop those rows from their own bucket.
 */
export function relTokens(e: RelFlags): RelToken[] {
  const out: RelToken[] = [e.nofollow ? "nofollow" : "dofollow"];
  if (e.ugc) out.push("ugc");
  if (e.sponsored) out.push("sponsored");
  if (e.relDisagreement) out.push("mixed");
  return out;
}

/**
 * The ONE token the Rel badge shows, by the badge's own precedence
 * (mixed → sponsored → ugc → nofollow → dofollow — see RelBadge in badges.tsx).
 * Used as the column's sort/search key so the text you can sort on is the text
 * on screen.
 */
export function relLabel(e: RelFlags): RelToken {
  if (e.relDisagreement) return "mixed";
  if (e.sponsored) return "sponsored";
  if (e.ugc) return "ugc";
  if (e.nofollow) return "nofollow";
  return "dofollow";
}

/** How many tools cover a link (sort key for the Tools column). */
export function linkToolCount(
  e: Pick<LinkEntity, "gsc" | "inAhrefs" | "inSemrush" | "inMangools" | "inDataforseo">,
): number {
  return (
    (e.gsc !== "none" ? 1 : 0) +
    (e.inAhrefs ? 1 : 0) +
    (e.inSemrush ? 1 : 0) +
    (e.inMangools ? 1 : 0) +
    (e.inDataforseo ? 1 : 0)
  );
}

/** The tools that cover a link — the token set the "Found by" filter matches on. */
export function toolTokens(
  e: Pick<LinkEntity, "gsc" | "inAhrefs" | "inSemrush" | "inMangools" | "inDataforseo">,
): string[] {
  const out: string[] = [];
  if (e.gsc !== "none") out.push("gsc");
  if (e.inAhrefs) out.push("ahrefs");
  if (e.inSemrush) out.push("semrush");
  if (e.inMangools) out.push("mangools");
  if (e.inDataforseo) out.push("dataforseo");
  return out;
}

function pathOf(url: string): string {
  // Extract the path (+ trailing slash) without a URL parser (may be a bare host).
  const noProto = url.replace(/^https?:\/\//, "");
  const slash = noProto.indexOf("/");
  if (slash < 0) return "/";
  const p = noProto.slice(slash).split(/[?#]/)[0];
  return p.endsWith("/") ? p : p + "/";
}
