// ---------------------------------------------------------------------------
// The agency's reporting voice (the SEO-Main reporting kit: README, seo-report-deck skill, SEO-Reports-Project-Instructions).
//
// Hard rules for anything a client reads, applied here in one place:
//  - no SEO jargon: a shop owner has never heard of impressions, canonicals or backlinks (the kit's own list is in `JARGON`);
//  - no em dashes, anywhere;
//  - a number we do not have says TO CONFIRM, never a guess and never a zero;
//  - no external framework names.
//
// `plainText` is for the sentences RankLens writes itself (headlines, notes, labels, the plain lines of finished work), also when a report
// stored before this voice existed is drawn again. It is NOT run over data: a keyword, a page address, an anchor, an AI answer.
// Pure.
// ---------------------------------------------------------------------------

/** What a number we do not have is printed as. The agency's reviewer fills it in or takes the line out before anything is sent. */
export const TO_CONFIRM = "TO CONFIRM";

/** The kit's banned words (build-pdf.py JARGON), as the checker looks for them. `plainText` removes every one from RankLens's own wording. */
export const JARGON = ["impression", "CTR", "click-through rate", "canonical", "indexation", "SERP", "crawl", "aggregaterating", "backlink", "referring domain", "domain authority", "keyword difficulty", "anchor text", "nofollow", "301", "redirect", "meta description", "H1", "sitemap"];

/** Off-page tactics that are never client-safe (the kit's NEVER list). */
export const NEVER_TACTICS = ["SEO Neo", "social signal", "black hat", "grey hat", "PBN", "tier 1", "tier 2", "guest post", "vendor"];

const cap = (from: string, to: string) => (from[0] === from[0].toUpperCase() && from[0] !== from[0].toLowerCase() ? to[0].toUpperCase() + to.slice(1) : to);
/** A replacement that keeps a leading capital. */
const keepCase = (to: string) => (m: string) => cap(m, to);

// Order matters: longer phrases before the words inside them.
const TERMS: [RegExp, (m: string) => string][] = [
  [/Claude and Perplexity answers come from the providers' APIs: they may differ from what the apps show a person\./g, () => "Some of our AI checks read the answer straight from the AI provider, so they can differ a little from what a person sees in the app."],
  [/AI answers change from one run to the next/g, () => "AI answers change from one check to the next"],
  [/\bGoogle Analytics\b/g, () => "your website visits data"],
  [/\bAnalytics\b/g, () => "your website visits data"],
  [/\bclick[- ]through rate\b/gi, keepCase("share of appearances that got a click")],
  [/\baverage position\b/gi, keepCase("average place")],
  [/\bimpressions\b/gi, keepCase("appearances")],
  [/\bimpression\b/gi, keepCase("appearance")],
  [/\bCTR\b/g, () => "share that clicked"],
  [/\bSERPs?\b/g, () => "Google's results"],
  [/\bmap pack(?:'s)?\b/gi, keepCase("Google map")],
  [/\bGoogle Search Console\b/gi, () => "Google's search data"],
  [/\bSearch Console\b/gi, () => "Google's search data"],
  [/\bbacklinks\b/gi, keepCase("links from other websites")],
  [/\bbacklink\b/gi, keepCase("link from another website")],
  [/\breferring domains\b/gi, keepCase("websites linking to the site")],
  [/\breferring domain\b/gi, keepCase("website linking to the site")],
  [/\bdomain (?:rating|authority)\b/gi, keepCase("site strength score")],
  [/\bkeyword difficulty\b/gi, keepCase("how hard a search is to win")],
  [/\banchor text\b/gi, keepCase("link wording")],
  [/\bnofollow\b/gi, keepCase("link that passes no credit")],
  [/\b(?:301|302) redirects?\b/gi, keepCase("permanent forward")],
  [/\bredirected\b/gi, keepCase("forwarded")],
  [/\bredirecting\b/gi, keepCase("forwarding")],
  [/\bredirects\b/gi, keepCase("forwards")],
  [/\bredirect\b/gi, keepCase("forward")],
  [/\bcanonical (?:tags?|links?|urls?)\b/gi, keepCase("preferred-page setting")],
  [/\bcanonicals?\b/gi, keepCase("preferred-page setting")],
  [/\bindexation\b/gi, keepCase("being listed in Google")],
  [/\bindexing\b/gi, keepCase("getting listed in Google")],
  [/\bindexed\b/gi, keepCase("listed in Google")],
  [/\bcrawlers\b/gi, keepCase("scanners")],
  [/\bcrawler\b/gi, keepCase("scanner")],
  [/\bcrawled\b/gi, keepCase("scanned")],
  [/\bcrawling\b/gi, keepCase("scanning")],
  [/\bcrawls\b/gi, keepCase("scans")],
  [/\bcrawl\b/gi, keepCase("scan")],
  [/\bsitemap(?:\.xml)?(?: \/ robots)?\b/gi, keepCase("page list for Google")],
  [/\bmeta descriptions?\b/gi, keepCase("search result description")],
  [/\bH1\b/g, () => "main heading"],
  [/\bNAP\b/g, () => "name, address and phone"],
  [/\bcitations\b/gi, keepCase("business listings")],
  [/\bcitation\b/gi, keepCase("business listing")],
  [/\bGBP\b/g, () => "Google Business Profile"],
  [/\bkeywords\b/gi, keepCase("searches")],
  [/\bkeyword\b/gi, keepCase("search")],
  [/\bRankLens Work Plan\b/g, () => "our work records"],
  [/\bRankLens (?=(?:issue|work|rank|link|check)\b)/g, () => "our "],
  [/\bRankLens\b/g, () => "we"],
  [/\bAPI answers?\b/gi, keepCase("answer read straight from the provider")],
  [/\bAPIs\b/g, () => "data feeds"],
];

/** A sentence's dashes: " — " reads as a comma, a bare one as a hyphen. En dashes in ranges stay. */
export function noEmDash(s: string): string {
  return s.replace(/\s*—\s*/g, (m, off: number, all: string) => (off === 0 || off + m.length === all.length ? "" : ", ")).replace(/&mdash;/gi, ", ");
}

/**
 * Why a part of the report has no numbers, said for the client. The reason is written for the owner ("the user connects it on Imports", "could not be read (the
 * server's error text)"): the shop owner reads neither the screen to fix it nor the error. 2026-11-13: both printed on the client's page.
 */
export function clientReason(reason: string | undefined | null, fallback: string): string {
  const text = String(reason ?? "").trim();
  if (!text) return fallback;
  return text
    .replace(/\s*\((?:the user )?connects? it on Imports\)/i, "")
    .replace(/\b(could not be read)\s*\([^)]*\)/i, "$1 when this report was built")
    .replace(/\bThis client isn't\b/, "This site isn't")
    .replace(/\s+,/g, ",");
}

/** RankLens's own wording made fit for a shop owner: jargon in plain words, no em dashes. Safe to run twice. */
export function plainText(s: string): string {
  let t = noEmDash(s);
  for (const [re, to] of TERMS) t = t.replace(re, to);
  // "we" where a sentence began with the product's name ("RankLens saw it" → "We saw it").
  return t.replace(/(^|[.!?]\s+)(we|your website visits data)\b/g, (_m, p: string, w: string) => `${p}${w.charAt(0).toUpperCase()}${w.slice(1)}`);
}

/** A figure for a table cell or a stat: the number with its unit, or TO CONFIRM when there is none (never a zero). */
export function figure(n: number | null | undefined, unit = "", digits = 0): string {
  if (n == null || !Number.isFinite(n)) return TO_CONFIRM;
  const v = digits ? Math.round(n * 10 ** digits) / 10 ** digits : Math.round(n);
  return `${v.toLocaleString("en-US")}${unit}`;
}

/** Plain, client-facing names for the kinds of work (the Work Log's own labels are the team's shorthand). */
const CLIENT_KIND: Record<string, string> = {
  entity: "Homepage business description",
  "internal-links": "Links between your pages",
  schema: "Business details code (schema)",
  headings: "Page headings",
  "title-meta": "Page titles and search descriptions",
  copy: "Page wording",
  images: "Images and image descriptions",
  nap: "Business name, address and phone made consistent",
  socials: "Social profiles collected",
  "schema-sameas": "Business details code linking your social profiles",
  "homepage-fixes": "Home page fixes",
  "new-page": "New page",
  "service-page": "Service page",
  "location-page": "Location page",
  blog: "Blog post",
  faq: "Questions and answers on a page",
  indexing: "Getting a page listed in Google",
  redirect: "Old page sent to its replacement",
  speed: "Page speed",
  sitemap: "Page list for Google",
  canonical: "Duplicate pages sorted out",
  outreach: "Asking other websites for links",
  citation: "Business listing",
  "guest-post": "Article on another website",
  "link-purchase": "Link placed on another website",
  "force-index": "Getting a link noticed by Google",
  pr: "Press release",
  "citations-campaign": "Business listings cleanup",
  // FIX 16: no count and no promise; website links keep their own line ("Link placed on another website").
  "gbp-links": "Built links and trusted profiles that point to your Google listing.",
  "gmb-categories": "Google Business Profile categories",
  "gmb-services": "Google Business Profile services",
  "gmb-post": "Google Business Profile post",
  "gmb-photos": "Google Business Profile photos",
  "gmb-reviews": "Review requests",
  "gmb-hours": "Google Business Profile hours and details",
  "monthly-report": "Monthly report",
  "client-call": "Check-in call",
  audit: "Review of the site",
  "ai-sources": "AI sources review",
  "ai-compare": "AI comparison with nearby competitors",
  "map-report": "Local area map report",
};
export const clientKindLabel = (kind: string, fallback: string): string => CLIENT_KIND[kind] ?? plainText(fallback);

/** One plain sentence for a concept that has to be named (the kit: never a term left bare). A sentence is added to a report once, when its word appears. */
export const GLOSSARY: { when: RegExp; text: string }[] = [
  { when: /\bschema\b/i, text: "Schema is the hidden information on your website that tells Google exactly what your business is, what you sell and where." },
  { when: /\bsite strength score\b/i, text: "The site strength score is a number from another company's tool that estimates how strong a website looks to Google, from 0 to 100; higher is stronger." },
];

/** The sentences of the glossary a page's visible text needs. */
export function glossaryFor(text: string): string[] {
  return GLOSSARY.filter((g) => g.when.test(text)).map((g) => g.text);
}

/**
 * The standing paragraph every report carries (SEO-Reports-Project-Instructions, "Timelines"): Google updates its results a few times a year
 * and in small ways every day; we do not control that, we control and watch what it reads.
 */
export const ALGORITHM_PARAGRAPH =
  "Google makes about four major algorithm updates a year plus small unannounced changes daily. We do not control the algorithm. What we control, and monitor every month, are the trust signals it reads: your links, your listings, your content, your reviews. That is the work this report covers.";

/** What every decline is paired with when nothing more specific is on record: we saw it, and what happens next. */
export const SHARED_DOING = "We saw each of these. We are watching them and checking what changed on Google and on the page before we touch anything.";

/**
 * A page as a client reads it: its name, never its address. "/window-tint/" is "the window tint page"; the home page is "the home page". With `cap`, for the start of a
 * table cell: "Window tint page". An address that has no readable name ("/p/48213") is "a page on your site".
 */
/** Words a shop's blog titles always print in capitals, or in their own mixed case. */
const TITLE_WORDS: Record<string, string> = { xpel: "XPEL", ppf: "PPF", uv: "UV", suv: "SUV", suvs: "SUVs", faq: "FAQ", faqs: "FAQs", diy: "DIY", ai: "AI", "3m": "3M", stek: "STEK", llumar: "LLumar", suntek: "SunTek", gtechniq: "Gtechniq", gyeon: "Gyeon", tesla: "Tesla", fl: "FL", ny: "NY", hd: "HD", vs: "vs", ev: "EV", evs: "EVs" };
const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to", "vs"]);
const QUESTION = /^(?:(?:does|do|did|is|are|was|were|can|could|should|will|would|what|why|when|which|who|where)\b|how (?:do|does|did|can|long|much|often|many|much|soon)\b)/i;
/**
 * A blog post's name from its web address: the slug's words in normal capitals ("does-xpel-ppf-turn-yellow-over-time" → "Does XPEL PPF Turn Yellow Over Time?"). It is the
 * best the address allows: the page's own title is not stored with the report, so a brand name is capitalised only when it is one of the known ones above.
 */
export function blogTitleFromWords(words: string): string {
  const parts = words.split(" ").filter(Boolean);
  const t = parts.map((w, i) => TITLE_WORDS[w.toLowerCase()] ?? (i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(" ");
  return QUESTION.test(words) && !/[?!.]$/.test(t) ? `${t}?` : t;
}

export function pageName(address: string | null | undefined, o: { cap?: boolean; your?: boolean; title?: string } = {}): string {
  const raw = String(address ?? "").trim();
  let path = raw;
  try {
    path = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : raw.startsWith("/") ? `https://x.invalid${raw}` : `https://${raw}`).pathname;
  } catch {
    /* keep it as typed */
  }
  const seg = path.split("/").filter(Boolean).pop();
  const words = seg ? decodeURIComponent(seg.replace(/%(?![0-9a-f]{2})/gi, "")).replace(/\.[a-z0-9]+$/i, "").replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase() : "";
  const unreadable = !!seg && (!words || /^\d+$/.test(words) || /^[0-9a-f]{12,}$/.test(words));
  const blog = /\/(?:blogs?|news|articles?)\//i.test(path);
  const title = o.title?.replace(/\s*[|–]\s*.*$/, '').trim();
  const t = title ? (blog && !/blog post$/i.test(title) ? `"${title}" blog post` : title) : !raw || (!seg && !raw) ? "page" : !seg ? "home page" : unreadable ? "website page" : blog ? `"${blogTitleFromWords(words)}" blog post` : `${words} page`;
  const lead = t === "page on your site" ? "a " : o.your ? "your " : "the ";
  return o.cap ? t.charAt(0).toUpperCase() + t.slice(1) : lead + t;
}

/** "Naples,Florida,United States" → "Naples, Florida": how a person writes a place, not how a rank check stores it. */
export function prettyLocation(raw: string): string {
  const parts = raw.split(",").map((x) => x.trim()).filter(Boolean);
  while (parts.length > 1 && /^(united states( of america)?|usa|us)$/i.test(parts[parts.length - 1])) parts.pop();
  return parts.join(", ");
}
