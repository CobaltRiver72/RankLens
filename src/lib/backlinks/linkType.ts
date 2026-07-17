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

// URL-path markers. Editable = a profile/listing you own; content = editorial.
const EDITABLE_PATHS = [
  "/profile",
  "/profiles",
  "/user/",
  "/users/",
  "/members",
  "/member/",
  "/u/",
  "/in/",
  "/company/",
  "/companies/",
  "/business/",
  "/biz/",
  "/listing",
  "/listings",
  "/dir/",
  "/directory",
  "/place/",
  "/places/",
  "/account",
  "/pages/",
];
const CONTENT_PATHS = [
  "/blog",
  "/story",
  "/stories",
  "/news",
  "/article",
  "/articles",
  "/press",
  "/press-release",
  "/pr/",
  "/category/",
  "/tag/",
];
// Domain-name hints for the long tail (news/blog outlets vs directories).
const NEWS_HOST = /(news|times|daily|journal|magazine|herald|tribune|gazette|chronicle|dispatch|post\.|press\.|lifestyle|blog)/;
const DIRECTORY_HOST = /(director|listing|local\.|localguide|citation|findus|find-us|yellow|bizlist)/;

/** Classify one link entity into a kind + editability, best-effort. */
export function classifyLinkKind(e: Pick<LinkEntity, "displayUrl" | "sourceDomainKey" | "platform">): LinkTypeResult {
  const dk = (e.sourceDomainKey || "").toLowerCase();

  // 1. Curated / known platform domain — highest confidence.
  const known = DOMAIN_KIND.get(dk);
  if (known) return { kind: known, editable: EDITABLE_KINDS.has(known), why: `known ${LINK_KIND_LABEL[known].toLowerCase()} platform` };

  const url = (e.displayUrl || "").toLowerCase();
  const path = pathOf(url);

  // 2. Editable path marker (profile/listing) beats content markers — a profile
  //    hosted under a content-y domain is still editable.
  for (const p of EDITABLE_PATHS) {
    if (path.includes(p)) return { kind: "profile", editable: true, why: `profile/listing URL (${p})` };
  }

  // 3. Content path marker → not editable.
  for (const p of CONTENT_PATHS) {
    if (path.includes(p)) {
      const kind: LinkKind = p.includes("press") || p.includes("/pr/") ? "press" : p.includes("news") ? "news" : "blog";
      return { kind, editable: false, why: `content URL (${p})` };
    }
  }
  // Date path (/2024/07/…) is a strong blog/news signal.
  if (/\/(19|20)\d\d\//.test(path)) return { kind: "blog", editable: false, why: "dated article URL" };

  // 4. Domain-name heuristics for the long tail.
  if (DIRECTORY_HOST.test(dk)) return { kind: "directory", editable: true, why: "directory-style domain" };
  if (NEWS_HOST.test(dk)) return { kind: "news", editable: false, why: "news/blog-style domain" };

  // 5. Ahrefs "Platform" hint (weak).
  const plat = (e.platform || "").toLowerCase();
  if (plat.includes("blog") || plat.includes("wordpress") || plat.includes("cms")) {
    return { kind: "blog", editable: false, why: `platform: ${e.platform}` };
  }

  // 6. Unknown → not confidently editable.
  return { kind: "other", editable: false, why: "unclassified" };
}

/** Convenience: just the editability flag (for filter predicates). */
export function isEditableLink(e: Pick<LinkEntity, "displayUrl" | "sourceDomainKey" | "platform">): boolean {
  return classifyLinkKind(e).editable;
}

function pathOf(url: string): string {
  // Extract the path (+ trailing slash) without a URL parser (may be a bare host).
  const noProto = url.replace(/^https?:\/\//, "");
  const slash = noProto.indexOf("/");
  if (slash < 0) return "/";
  const p = noProto.slice(slash).split(/[?#]/)[0];
  return p.endsWith("/") ? p : p + "/";
}
