// Header fingerprinting for backlink exports (GSC / Ahrefs / Semrush).
//
// Two stages, mirroring src/lib/import/detect.ts:
//   1. classifyBacklinkHeader() maps one header to a logical BacklinkField via a
//      priority-ordered "header contains token" match (localization-tolerant).
//   2. detectBacklinkTable() builds a column map, scores it against every known
//      report format, and returns the best fit (or null when nothing is plausible).
//
// Fingerprints live in one table (FORMAT_RULES) so adding Moz/Majestic later is
// one entry. The filename hint is a tiebreaker only, never the sole signal.

import { normHeader } from "@/lib/import/normalize";
import type {
  BacklinkColumnMap,
  BacklinkField,
  BacklinkFormat,
  BacklinkReportType,
  BacklinkTool,
  FormatConfidence,
  LinkGranularity,
} from "@/lib/backlinks/types";

/**
 * Contains-match tokens per field (lowercased). Reference dictionary; the actual
 * classification priority is encoded in CLASSIFY_ORDER below to resolve overlaps
 * (e.g. "target pages" ⊃ "target page", "incoming links" ⊃ "links").
 */
export const BACKLINK_HEADER_TOKENS: Record<BacklinkField, string[]> = {
  sourceUrl: ["referring page url", "source url", "url from", "backlink url", "links"],
  targetUrl: ["target url", "target page", "url to"],
  sourceDomain: ["referring domain", "root domain", "domain", "site"],
  anchor: ["anchor", "link text", "anchor text"],
  firstSeen: ["first seen", "first discovered"],
  lastSeen: ["last seen", "last check", "last visited"],
  domainRating: ["domain rating", "dr"],
  urlRating: ["url rating", "ur"],
  authorityScore: ["page ascore", "domain ascore", "authority score"],
  citationFlow: ["citation flow"],
  trustFlow: ["trust flow"],
  nofollow: ["nofollow"],
  ugc: ["ugc"],
  sponsored: ["sponsored"],
  linkType: ["type"],
  lostStatus: ["lost status", "lost", "deleted"],
  httpCode: ["http code", "response code"],
  linkCount: ["linking pages", "incoming links", "links to target", "backlinks"],
  targetCount: ["target pages"],
  externalLinks: ["external links"],
  internalLinks: ["internal links"],
  domainTraffic: ["domain traffic", "traffic"],
  pageTraffic: ["page traffic"],
  isSpam: ["is spam"],
  referringTitle: ["referring page title", "title"],
  platform: ["platform"],
  linksInGroup: ["links in group"],
};

/**
 * Priority-ordered classification rules. First match wins per header.
 *
 * `contains` = substring match (for distinctive multi-word headers).
 * `exact`    = whole-header equality (for AMBIGUOUS short tokens that would
 *              otherwise shadow the real column). Real exports proved this is
 *              essential: "discovered" (substring) stole "Discovered status"
 *              from the real "First seen" date column; "domain" matched
 *              "Domain traffic"; "links" matched "Links to target"; "type"
 *              matched "Page type"; "dr" matched "Drop reason". These short
 *              tokens are now exact-only, so decoy columns fall through to
 *              `unmappedHeaders` instead of hijacking a field.
 */
interface ClassifyRule {
  field: BacklinkField;
  contains?: string[];
  exact?: string[];
}
const CLASSIFY_ORDER: ClassifyRule[] = [
  { field: "targetCount", contains: ["target pages"] },
  { field: "linkCount", contains: ["linking pages", "incoming links", "links to target", "backlinks"] },
  { field: "externalLinks", contains: ["external links"] },
  { field: "internalLinks", contains: ["internal links"] },
  { field: "authorityScore", contains: ["page ascore", "domain ascore", "authority score"] },
  { field: "domainRating", contains: ["domain rating"] },
  { field: "urlRating", contains: ["url rating"] },
  // Mangools/Majestic metrics — distinctive multi-word, no collisions.
  { field: "citationFlow", contains: ["citation flow"] },
  { field: "trustFlow", contains: ["trust flow"] },
  { field: "httpCode", contains: ["http code", "response code"] },
  { field: "anchor", contains: ["anchor text", "anchor", "link text"] },
  // "discovered" removed — it matched Ahrefs' "Discovered status" decoy column.
  { field: "firstSeen", contains: ["first discovered", "first seen"] },
  { field: "lastSeen", contains: ["last seen", "last check", "last visited"] },
  { field: "targetUrl", contains: ["target url", "target page", "url to"] },
  // Distinctive Ahrefs metric/label columns — placed BEFORE the ambiguous
  // sourceUrl/sourceDomain rules so they can't be shadowed. "Referring page
  // title" must not fall to sourceUrl (which only matches "referring page url").
  // "title" exact = Mangools "Title" (referring page title); avoids matching
  // "Title tag" or longer decoys via substring.
  { field: "referringTitle", contains: ["referring page title"], exact: ["title"] },
  { field: "domainTraffic", contains: ["domain traffic"] },
  { field: "pageTraffic", contains: ["page traffic"] },
  { field: "linksInGroup", contains: ["links in group"] },
  { field: "isSpam", exact: ["is spam"] },
  { field: "platform", exact: ["platform"] },
  // "links" is exact-only (GSC's single "Links" column); substring stole "Links to target" etc.
  { field: "sourceUrl", contains: ["referring page url", "source url", "url from", "backlink url"], exact: ["links", "link url"] },
  // exact-only: bare "domain"/"site"/"root domain"/"referring domain" is the identity column;
  // "Domain traffic"/"Referring domains"/"Linked domains" are metrics and must NOT match.
  { field: "sourceDomain", exact: ["domain", "site", "root domain", "referring domain"] },
  { field: "nofollow", contains: ["nofollow"] },
  { field: "ugc", exact: ["ugc"] },
  { field: "sponsored", contains: ["sponsored"] },
  // "Lost status" (reason) via substring; bare "Lost" (date) via exact;
  // Mangools "Flag: Deleted" via "deleted" (value is boolean — handled in buildRow).
  // Semrush's boolean "Lost link" is exact-only: as a substring it would also
  // claim Ahrefs refdomains' "Lost links", which is a COUNT. Unmapped, every link
  // Semrush reported lost read as live.
  { field: "lostStatus", contains: ["lost status", "deleted"], exact: ["lost", "lost link"] },
  // exact "type" (Ahrefs link Type); avoids "Page type"/"Page category".
  { field: "linkType", exact: ["type"] },
  // two-letter codes exact-only so "Drop reason" (dr) / "…url…" (ur) never match.
  { field: "domainRating", exact: ["dr"] },
  { field: "urlRating", exact: ["ur"] },
  // LAST-resort: Ahrefs refdomains has a bare "Traffic" column = domain traffic.
  // Exact-only so it never hijacks "…traffic…" headers already claimed above.
  { field: "domainTraffic", exact: ["traffic"] },
];

/**
 * Recognize files that are clearly NOT backlink exports so the importer can
 * reject them with guidance instead of offering a (useless) column-mapping grid.
 *
 * "gsc-performance" = a Google Search Console "Performance on Search" export
 * (Queries/Pages/Countries/Devices/Dates/Chart/Filters/Search appearance). These
 * carry clicks/impressions/CTR/position — search-analytics data, no backlinks.
 * Detected by the unmistakable metric-header signature OR the export's fixed
 * filenames (covers Chart.csv / Filters.csv whose headers differ).
 */
export function detectNonBacklinkKind(headers: string[], nameHint?: string): "gsc-performance" | null {
  const norm = headers.map((h) => normHeader(h));
  const has = (t: string) => norm.some((h) => h === t || h.includes(t));
  // Search-analytics metric signature: clicks + impressions + (ctr or position).
  if (has("clicks") && has("impressions") && (has("ctr") || has("position"))) {
    return "gsc-performance";
  }
  // Filename signature — ONLY for the export's metric-less members (Chart.csv,
  // Filters.csv, Search appearance.csv), which the header signature above can't
  // catch. Queries/Pages/Countries/Devices/Dates all carry clicks+impressions
  // headers and are caught above — keeping them OUT of this list means a real
  // backlinks table that merely happens to be named "pages.csv" (or sits on an
  // Excel sheet called "Pages") stays importable via column-mapping.
  const stem = (nameHint ?? "")
    .toLowerCase()
    .replace(/^.*[\\/]/, "")
    .replace(/\.[a-z0-9]+$/, "")
    .trim();
  if (/^(filters|search appearance|chart)$/.test(stem)) {
    // Extra guard: never reject a table with an identifiable backlink column.
    const hasIdentity = headers.some((h) => {
      const f = classifyBacklinkHeader(h);
      return f === "sourceUrl" || f === "targetUrl" || f === "sourceDomain";
    });
    if (!hasIdentity) return "gsc-performance";
  }
  return null;
}

/** Classify one header into a logical field, or null when unrecognized. */
export function classifyBacklinkHeader(header: string): BacklinkField | null {
  const h = normHeader(header);
  if (!h) return null;
  for (const rule of CLASSIFY_ORDER) {
    if (rule.exact?.includes(h)) return rule.field;
    if (rule.contains?.some((t) => h.includes(t))) return rule.field;
  }
  return null;
}

/**
 * Locate a raw table's header row and return up to 5 following data rows. Used
 * by the manual column-mapping fallback for files that `detectBacklinkTable`
 * could not fingerprint: even when we recognize no columns, the UI still needs
 * the header labels and a few sample rows to build a mapping grid.
 *
 * The header is the first row (within the first 8) that either contains a
 * URL-/domain-ish column (classifies to sourceUrl/targetUrl/sourceDomain) OR
 * classifies >= 2 cells as known backlink fields. Falls back to row 0.
 */
export function headerPreview(
  rows: string[][],
): { headerRowIndex: number; headers: string[]; sample: string[][] } {
  if (rows.length === 0) return { headerRowIndex: -1, headers: [], sample: [] };

  const limit = Math.min(rows.length, 8);
  let headerRowIndex = 0;
  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    let known = 0;
    let urlish = false;
    for (const c of row) {
      const field = classifyBacklinkHeader(String(c));
      if (field !== null) known++;
      if (field === "sourceUrl" || field === "targetUrl" || field === "sourceDomain") urlish = true;
    }
    if (urlish || known >= 2) {
      headerRowIndex = i;
      break;
    }
  }

  const headers = (rows[headerRowIndex] ?? []).map((h) => String(h));
  const sample = rows
    .slice(headerRowIndex + 1)
    .filter((r) => r.some((c) => String(c ?? "").trim() !== ""))
    .slice(0, 5)
    .map((r) => r.map((c) => String(c ?? "")));
  return { headerRowIndex, headers, sample };
}

/**
 * Parse Ahrefs-style filename scope hints. "…subdomains…" → "subdomains";
 * "…prefix…" → "prefix"; otherwise "default".
 */
export function scopeFromName(name?: string): string {
  const n = normHeader(name ?? "");
  if (!n) return "default";
  // Ahrefs writes the SINGULAR "-subdomain" and even truncates it ("-subdomai"
  // in real exports) — matching only the plural made same-day imports of two
  // different scopes collide and silently replace each other.
  if (n.includes("subdomain") || n.includes("subdomai")) return "subdomains";
  if (n.includes("prefix")) return "prefix";
  return "default";
}

// --- Format fingerprints ----------------------------------------------------

interface FormatRule {
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  granularity: LinkGranularity;
  /** All must be present in the column map or the format is disqualified. */
  required: BacklinkField[];
  /** Any present disqualifies the format. */
  disallow?: BacklinkField[];
  /** Distinctive raw tokens; presence → "exact" confidence. */
  distinctive: (normHeaders: string[]) => boolean;
  /** Filename-hint tiebreaker. */
  nameHint?: RegExp;
}

const hasTok = (headers: string[], tok: string) => headers.some((h) => h.includes(tok));

const FORMAT_RULES: FormatRule[] = [
  {
    tool: "gsc",
    reportType: "gsc_top_linking_sites",
    granularity: "domain",
    required: ["sourceDomain", "linkCount", "targetCount"],
    distinctive: (h) => hasTok(h, "linking pages") && hasTok(h, "target pages"),
    nameHint: /top linking sites/i,
  },
  {
    tool: "gsc",
    reportType: "gsc_top_target_pages",
    granularity: "targetPage",
    required: ["targetUrl", "linkCount"],
    disallow: ["targetCount"],
    distinctive: (h) => hasTok(h, "incoming links"),
    nameHint: /top target pages|target pages/i,
  },
  {
    tool: "gsc",
    reportType: "gsc_latest_links",
    granularity: "sourcePage",
    required: ["sourceUrl", "firstSeen"],
    disallow: ["targetUrl", "sourceDomain", "domainRating", "authorityScore", "linkCount"],
    distinctive: (h) => hasTok(h, "first discovered"),
    nameHint: /latest links/i,
  },
  {
    tool: "gsc",
    reportType: "gsc_sample_links",
    granularity: "sourcePage",
    required: ["sourceUrl"],
    disallow: ["targetUrl", "sourceDomain", "domainRating", "authorityScore", "linkCount", "firstSeen"],
    distinctive: (h) => h.length === 1 && h[0] === "links",
    nameHint: /sample links/i,
  },
  {
    tool: "ahrefs",
    reportType: "ahrefs_backlinks",
    granularity: "link",
    required: ["sourceUrl", "targetUrl"],
    distinctive: (h) => hasTok(h, "referring page url") || hasTok(h, "domain rating") || hasTok(h, "left context"),
    nameHint: /ahrefs|-backlinks/i,
  },
  {
    tool: "ahrefs",
    reportType: "ahrefs_refdomains",
    granularity: "domain",
    required: ["sourceDomain", "domainRating"],
    disallow: ["targetUrl"],
    distinctive: (h) => hasTok(h, "dofollow links to target") || hasTok(h, "links to target"),
    nameHint: /refdomains|referring.?domains/i,
  },
  {
    tool: "semrush",
    reportType: "semrush_backlinks",
    granularity: "link",
    required: ["sourceUrl", "targetUrl"],
    distinctive: (h) => hasTok(h, "page ascore") || hasTok(h, "sitewide"),
    nameHint: /semrush|-backlinks/i,
  },
  {
    tool: "semrush",
    reportType: "semrush_refdomains",
    granularity: "domain",
    required: ["sourceDomain", "authorityScore"],
    disallow: ["targetUrl"],
    distinctive: (h) => hasTok(h, "domain ascore"),
    nameHint: /refdomains|referring.?domains/i,
  },
  {
    // Mangools LinkMiner link-level export. Citation Flow + Trust Flow are
    // Majestic-only metrics no other supported tool emits → very distinctive.
    tool: "mangools",
    reportType: "mangools_backlinks",
    granularity: "link",
    required: ["sourceUrl", "targetUrl"],
    distinctive: (h) => hasTok(h, "citation flow") && hasTok(h, "trust flow"),
    nameHint: /linkminer|mangools/i,
  },
];

/**
 * Fingerprint a header row into a BacklinkFormat, or null when no format is
 * plausible. `nameHint` (the source filename) only breaks ties between formats
 * whose required fields are all present.
 */
export function detectBacklinkTable(headers: string[], nameHint?: string): BacklinkFormat | null {
  const normHeaders = headers.map((h) => normHeader(h));

  // Build the column map (first header wins a field to keep the real column).
  const columns: BacklinkColumnMap = {};
  const unmappedHeaders: string[] = [];
  headers.forEach((raw, i) => {
    const field = classifyBacklinkHeader(raw);
    if (field === null) {
      unmappedHeaders.push(raw);
    } else if (!(field in columns)) {
      columns[field] = i;
    }
  });

  let best: { rule: FormatRule; score: number; exact: boolean } | null = null;
  for (const rule of FORMAT_RULES) {
    if (rule.required.some((f) => !(f in columns))) continue;
    if (rule.disallow?.some((f) => f in columns)) continue;

    const exact = rule.distinctive(normHeaders);
    let score = rule.required.length * 2;
    if (exact) score += 3;
    if (rule.nameHint && nameHint && rule.nameHint.test(nameHint)) score += 2;

    if (!best || score > best.score) best = { rule, score, exact };
  }

  if (!best) return null;

  const formatConfidence: FormatConfidence = best.exact ? "exact" : "fuzzy";
  return {
    tool: best.rule.tool,
    reportType: best.rule.reportType,
    granularity: best.rule.granularity,
    columns,
    formatConfidence,
    unmappedHeaders,
  };
}
