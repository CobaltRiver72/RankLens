// "Progress We Made For You": the plain line for finished work that has no line of its own (Kalraj, 2026-11-13, Fix 10).
//
// A line is made ONLY from a work item that is done and recorded (this is called with finished work, never planned work), so none of these
// is a promise. The title, city and service come from the work item itself; when the item does not name one, the line is the same sentence
// without it. Nothing is invented. Pure.
//
// Website lines belong to packages that include website work, and the AI lines to packages that show AI data: the package rules
// (src/lib/packages/report.ts) take those lines out, so a Google Maps only or no-AI client never reads one.

import { pageName } from "./brand/plain.ts";

/** Work kinds that exist only to say something about AI search. Removed from a report that shows no AI data. */
export const AI_WORK_KINDS: ReadonlySet<string> = new Set(["ai-sources", "ai-compare"]);

export const LINE = {
  schema: "Updated your website's business details so Google reads your services and locations correctly.",
  internalLinks: "Connected your service and location pages with stronger internal links.",
  fixedPages: "Fixed broken pages and redirects so visitors and Google reach the right page.",
  aiSources: "Identified the websites AI tools cite when they recommend shops near you.",
  aiCompare: "Compared how often AI tools name you versus nearby competitors.",
  faqAi: "Prepared answer-style content (FAQs) for your service pages.",
  /** The same FAQ work for a client whose report shows no AI data. */
  faqPlain: "Added questions and answers to your service pages.",
  categories: "Updated your Google listing categories and services.",
  photos: "Added new photos of your work to your Google listing.",
  weeklyPosts: "Published weekly updates on your Google listing.",
  onePost: "Published an update on your Google listing.",
  mapReport: "Delivered your visual local area map report.",
} as const;

export interface ProgressWork {
  kind: string;
  title?: string;
  subjectKind?: string;
  subjectValue?: string;
  clientLine?: string;
  targetService?: string;
  deliveredCount?: number;
}

/** A client line that only looks ahead ("Prepare 2 SEO blogs.") is not a record of finished work. */
const PLANNING = /^\s*(?:prepare|plan|draft|proposed|propose|review and optimi[sz]e|review your)\b/i;
export const isPlanningLine = (s: string | undefined): boolean => PLANNING.test(s ?? "");

const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^["'“‘]+|["'”’]+$/g, "").replace(/[.:;,\s]+$/g, "").trim();
const titleCase = (s: string) => s.replace(/\b([a-z])([a-z']*)/gi, (_m, a: string, b: string) => a.toUpperCase() + b.toLowerCase());
const GENERIC_BLOG = /^(?:(?:prepare|publish|write|draft)\s+)?(?:\d+|an?|one|new)?\s*(?:new\s+)?(?:seo\s+)?blogs?(?:\s+posts?)?$/i;
const SERVICE_WORDS = /\b(?:tint|tinting|ppf|paint|protection|film|ceramic|coating|detail|detailing|wrap|wash|polish|window|windshield|service|services|location|locations|page|pages|near|me)\b/i;

/** The blog post's own title from the work item, or "" when it only says "blog". */
function blogTitle(w: ProgressWork): string {
  // The work item's own title, without the Work Plan's labels ("Blog: ...", "Write a blog post about ...").
  const raw = clean(w.title ?? "");
  const stripped = raw
    .replace(/^(?:blog(?:\s+post)?|article|post)\s*[:\-–]\s*/i, "")
    .replace(/^(?:write|draft|prepare|publish|create)\s+(?:an?\s+|the\s+)?(?:new\s+)?(?:seo\s+)?(?:blog(?:\s+post)?|article|post)\s*(?:about|on|called|titled|:|-)?\s*/i, "");
  const t = stripped ? stripped.charAt(0).toUpperCase() + stripped.slice(1) : "";
  if (t && !GENERIC_BLOG.test(t) && !GENERIC_BLOG.test(raw) && !/^blog post$/i.test(t)) return t;
  if (w.subjectKind === "page" && w.subjectValue) {
    const n = pageName(w.subjectValue, { cap: true });
    if (n && !/^(?:home page|website page|page|a page on your site)$/i.test(n)) return n.replace(/\s+blog post$/i, "").replace(/^"(.*)"$/, "$1");
  }
  return "";
}

/** The city a location page is for, from the item's own words or its page name; "" when it does not say. */
function cityOf(w: ProgressWork): string {
  const title = clean(w.title ?? "");
  const fromTitle = /\b(?:for|in|of)\s+([A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*){0,3})(?:\s+(?:location|page)s?\b|\s*$)/.exec(title) ?? /^([A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*){0,3})\s+location(?:\s+page)?\b/.exec(title);
  if (fromTitle) return clean(fromTitle[1]);
  if (w.subjectKind === "page" && w.subjectValue) {
    const seg = pageName(w.subjectValue).replace(/\s+(?:page|blog post)$/i, "").replace(/^(?:the|your)\s+/i, "");
    if (seg && !/^(?:home|website|a)\b/i.test(seg) && !SERVICE_WORDS.test(seg)) return titleCase(seg);
  }
  return "";
}

/** The service a page edit is about, from the item (`targetService`) or its page name; "" when it does not say. */
function serviceOf(w: ProgressWork): string {
  if (w.targetService?.trim()) return clean(w.targetService).toLowerCase();
  if (w.subjectKind === "page" && w.subjectValue) {
    const seg = pageName(w.subjectValue).replace(/\s+page$/i, "").replace(/^(?:the|your)\s+/i, "");
    if (seg && !/^(?:home|website|a|page)\b/i.test(seg) && SERVICE_WORDS.test(seg)) return seg.toLowerCase();
  }
  return "";
}

/**
 * The Fix 10 line for finished work of this kind, or null when the kind has none (the item keeps its own line, or the kind's plain label).
 * `posts` is how many Google listing posts were finished in the same month: more than one reads as weekly updates.
 */
export function progressLine(w: ProgressWork, posts = 1): string | null {
  switch (w.kind) {
    case "blog": {
      const t = blogTitle(w);
      return t ? `Published a new blog post: ${t}.` : "Published a new blog post.";
    }
    case "location-page": {
      const c = cityOf(w);
      return c ? `Launched a new location page for ${c}.` : "Launched a new location page.";
    }
    // Say only what that kind of work did (PM, 2026-11-13): a title/description change is not "headings, content and internal links".
    case "service-page": {
      const s = serviceOf(w);
      return `Optimized your ${s || "service"} page: headings, content and internal links.`;
    }
    case "copy": {
      const s = serviceOf(w);
      return `Improved the content on your ${s || "service"} page.`;
    }
    case "headings": {
      const s = serviceOf(w);
      return `Improved the headings on your ${s || "service"} page.`;
    }
    case "title-meta":
      return null; // keeps its own line: "Page titles and search descriptions on your … page."
    case "schema":
    case "schema-sameas":
      return LINE.schema;
    case "internal-links":
      return LINE.internalLinks;
    case "redirect":
    case "canonical":
    case "indexing":
      return LINE.fixedPages;
    case "ai-sources":
      return LINE.aiSources;
    case "ai-compare":
      return LINE.aiCompare;
    case "faq":
      return LINE.faqAi;
    case "gmb-categories":
    case "gmb-services":
      return LINE.categories;
    case "gmb-photos":
      return LINE.photos;
    case "gmb-post":
      return posts > 1 || (w.deliveredCount ?? 0) > 1 ? LINE.weeklyPosts : LINE.onePost;
    case "map-report":
      return LINE.mapReport;
    default:
      return null;
  }
}
