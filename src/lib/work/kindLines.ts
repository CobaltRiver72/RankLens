// FIX 17, stage 5 follow-up: a client line for every known kind of work, in plain words and the future tense, for the work a client reads as a "next priority".
//
// A work item says in its own client line what it is. An item that has none (a standard plan item, a package item, anything made from a template) is not refused and is
// never shown under its internal title ("Replace the agency email as author in Person schema on all 41 posts"): the kind says it ("Add behind-the-scenes business
// details to your pages so Google reads them correctly."). Only a custom item with no client line AND no known kind has nothing to say and still stops the build.
// Housekeeping kinds (the monthly report itself, a client call, tracking set-up) are not something a client reads as a priority. Pure.

import { WORK_KIND_BY_KEY } from "./types.ts";

/** Kinds that are the agency's own housekeeping: never printed to a client as a priority. */
export const INTERNAL_KINDS: ReadonlySet<string> = new Set(["monthly-report", "client-call", "tracking-setup", "tracking-first-result", "monitoring-summary", "baseline-saved", "disavow"]);

const NEXT: Record<string, string> = {
  technical: "Fix technical problems that make it harder for Google to read your website.",
  entity: "Improve the information about your business on your home page.",
  "internal-links": "Connect your pages with stronger internal links.",
  schema: "Add behind-the-scenes business details to your pages so Google reads them correctly.",
  headings: "Improve the headings on your page.",
  "title-meta": "Rewrite the page titles and search descriptions on your page.",
  copy: "Improve the content on your page.",
  images: "Improve the images on your page and how they are described.",
  nap: "Make your shop's name, address and phone number match everywhere online.",
  socials: "Gather your social media profiles so we can connect them to your website.",
  "schema-sameas": "Connect your website to your social profiles so Google links them to your business.",
  "homepage-fixes": "Fix the things on your home page that hold back how it shows up on Google.",
  "new-page": "Add a new page to your website.",
  "service-page": "Improve your service page.",
  "location-page": "Add a new location page to your website.",
  blog: "Publish a new blog post.",
  faq: "Add questions and answers to your service pages.",
  indexing: "Fix the pages Google has trouble finding.",
  redirect: "Fix broken pages and redirects so visitors and Google reach the right page.",
  speed: "Make your website faster to open.",
  sitemap: "Fix the site map Google uses to find your pages.",
  canonical: "Fix duplicate pages so Google knows which one to show.",
  outreach: "Get new links to your website from other trusted sites.",
  citation: "List your business on a trusted local directory.",
  "guest-post": "Publish an article about your shop on another website.",
  "link-purchase": "Place a link to your website on another trusted site.",
  "force-index": "Ask Google to find a new link to your website.",
  pr: "Send out a press release about your shop.",
  "cloud-links": "Add links on big, trusted platforms that confirm your business details.",
  "citations-campaign": "List your business on more trusted local directories.",
  "gbp-links": "Get links that point to your Google listing.",
  "gmb-categories": "Update the categories on your Google listing.",
  "gmb-services": "Update the services on your Google listing.",
  "gmb-post": "Publish updates on your Google listing.",
  "gmb-photos": "Add new photos of your work to your Google listing.",
  "gmb-reviews": "Ask your happy customers for Google reviews.",
  "gmb-hours": "Check the hours and details on your Google listing.",
  "keyword-research": "Find the searches your customers use to find services like yours.",
  audit: "Review your website and Google listing for problems that hold back your results.",
  "ai-sources": "Find the websites AI tools cite when they recommend shops near you.",
  "ai-compare": "Compare how often AI tools name you against nearby competitors.",
  "map-report": "Prepare your visual local area map report.",
};

/** The plain future-tense line a kind says, or null for a kind this tool does not know (a custom one). */
export const kindNextLine = (kind: string | undefined): string | null => (kind ? NEXT[kind] ?? null : null);
/** True for a kind the tool knows: it can always say something to a client. */
export const knownKind = (kind: string | undefined): boolean => !!kind && (WORK_KIND_BY_KEY.has(kind) || kind in NEXT);
