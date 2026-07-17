// Standalone check of backlink header fingerprinting.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlink_detect_check.ts
import { classifyBacklinkHeader, detectBacklinkTable, scopeFromName } from "@/lib/backlinks/detect";
import type { BacklinkField, BacklinkReportType, BacklinkTool, LinkGranularity } from "@/lib/backlinks/types";

let failures = 0;
function check(label: string, cond: boolean): void {
  if (!cond) {
    failures++;
    console.error(`FAIL: ${label}`);
  }
}

// Realistic header rows per §6.1 of the reconciliation plan.
const FIXTURES: Array<{
  label: string;
  headers: string[];
  nameHint?: string;
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  granularity: LinkGranularity;
  /** Fields whose column must be mapped (index >= 0). */
  keyColumns: BacklinkField[];
}> = [
  {
    label: "gsc top linking sites",
    headers: ["Site", "Linking pages", "Target pages"],
    nameHint: "example.com-Top linking sites-2026-07-01.csv",
    tool: "gsc",
    reportType: "gsc_top_linking_sites",
    granularity: "domain",
    keyColumns: ["sourceDomain", "linkCount", "targetCount"],
  },
  {
    label: "gsc top target pages",
    headers: ["Target page", "Incoming links", "Linking sites"],
    nameHint: "example.com-Top target pages-2026-07-01.csv",
    tool: "gsc",
    reportType: "gsc_top_target_pages",
    granularity: "targetPage",
    keyColumns: ["targetUrl", "linkCount"],
  },
  {
    label: "gsc latest links",
    headers: ["Links", "First discovered"],
    nameHint: "example.com-Latest links-2026-07-01.csv",
    tool: "gsc",
    reportType: "gsc_latest_links",
    granularity: "sourcePage",
    keyColumns: ["sourceUrl", "firstSeen"],
  },
  {
    label: "gsc sample links",
    headers: ["Links"],
    nameHint: "example.com-More sample links-2026-07-01.csv",
    tool: "gsc",
    reportType: "gsc_sample_links",
    granularity: "sourcePage",
    keyColumns: ["sourceUrl"],
  },
  {
    label: "ahrefs backlinks",
    headers: [
      "Referring page title",
      "Referring page URL",
      "Language",
      "Platform",
      "Referring page HTTP code",
      "Domain rating",
      "Domain traffic",
      "Target URL",
      "Left context",
      "Anchor",
      "Right context",
      "Type",
      "Nofollow",
      "UGC",
      "Sponsored",
      "Lost status",
      "Drop reason",
      "Discovered status",
      "First seen",
      "Last seen",
      "Links in group",
    ],
    nameHint: "example.com-backlinks-subdomains.csv",
    tool: "ahrefs",
    reportType: "ahrefs_backlinks",
    granularity: "link",
    keyColumns: ["sourceUrl", "targetUrl", "anchor", "domainRating"],
  },
  {
    label: "ahrefs refdomains",
    headers: [
      "Domain",
      "Domain rating",
      "Domain traffic",
      "Links to target",
      "Dofollow links to target",
      "New links",
      "Lost links",
      "First seen",
      "Last seen",
    ],
    nameHint: "example.com-refdomains-subdomains.csv",
    tool: "ahrefs",
    reportType: "ahrefs_refdomains",
    granularity: "domain",
    keyColumns: ["sourceDomain", "domainRating"],
  },
  {
    label: "semrush backlinks",
    headers: [
      "Page ascore",
      "Source title",
      "Source url",
      "Target url",
      "Anchor",
      "External links",
      "Internal links",
      "Nofollow",
      "Sponsored",
      "UGC",
      "Sitewide",
      "First seen",
      "Last seen",
      "New/Lost",
    ],
    nameHint: "semrush-backlinks-example.com.csv",
    tool: "semrush",
    reportType: "semrush_backlinks",
    granularity: "link",
    keyColumns: ["sourceUrl", "targetUrl", "authorityScore", "anchor"],
  },
  {
    label: "semrush refdomains",
    headers: ["Domain ascore", "Root domain", "Backlinks", "IP", "Country", "First seen", "Last seen"],
    nameHint: "semrush-refdomains-example.com.csv",
    tool: "semrush",
    reportType: "semrush_refdomains",
    granularity: "domain",
    keyColumns: ["sourceDomain", "authorityScore"],
  },
  {
    label: "mangools linkminer backlinks",
    headers: [
      "Backlink URL", "Title", "Target URL", "Anchor", "Citation Flow", "Trust Flow",
      "Website Popularity Rank", "Facebook Shares", "Link Strength", "External Links", "Internal Links",
      "Flag: Alt", "Flag: Deleted", "Flag: Frame", "Flag: Image", "Flag: Mention", "Flag: NoFollow", "Flag: Redirect",
    ],
    nameHint: "linkminer_example_com.csv",
    tool: "mangools",
    reportType: "mangools_backlinks",
    granularity: "link",
    keyColumns: ["sourceUrl", "targetUrl", "anchor", "citationFlow", "trustFlow"],
  },
];

for (const fx of FIXTURES) {
  const fmt = detectBacklinkTable(fx.headers, fx.nameHint);
  if (!fmt) {
    failures++;
    console.error(`FAIL: ${fx.label} → detected null`);
    continue;
  }
  check(`${fx.label} → tool ${fx.tool}`, fmt.tool === fx.tool);
  check(`${fx.label} → reportType ${fx.reportType}`, fmt.reportType === fx.reportType);
  check(`${fx.label} → granularity ${fx.granularity}`, fmt.granularity === fx.granularity);
  check(`${fx.label} → exact confidence`, fmt.formatConfidence === "exact");
  for (const col of fx.keyColumns) {
    check(`${fx.label} → maps ${col}`, typeof fmt.columns[col] === "number" && (fmt.columns[col] as number) >= 0);
  }
}

// classifyBacklinkHeader collision spot-checks.
check("classify: Target pages → targetCount", classifyBacklinkHeader("Target pages") === "targetCount");
check("classify: Target page → targetUrl", classifyBacklinkHeader("Target page") === "targetUrl");
check("classify: Incoming links → linkCount", classifyBacklinkHeader("Incoming links") === "linkCount");
check("classify: Referring page URL → sourceUrl", classifyBacklinkHeader("Referring page URL") === "sourceUrl");
check("classify: Domain rating → domainRating", classifyBacklinkHeader("Domain rating") === "domainRating");
check("classify: Site → sourceDomain", classifyBacklinkHeader("Site") === "sourceDomain");
check("classify: DR → domainRating", classifyBacklinkHeader("DR") === "domainRating");
check("classify: UR → urlRating", classifyBacklinkHeader("UR") === "urlRating");
check("classify: gibberish → null", classifyBacklinkHeader("Xyzzy") === null);

// scopeFromName.
check("scope: subdomains", scopeFromName("example.com-backlinks-subdomains.csv") === "subdomains");
check("scope: prefix", scopeFromName("example.com-backlinks-prefix-blog.csv") === "prefix");
check("scope: default", scopeFromName("example.com-backlinks.csv") === "default");
check("scope: undefined → default", scopeFromName() === "default");

// Unknown header set → null (nothing plausible).
{
  const fmt = detectBacklinkTable(["Foo", "Bar", "Baz total", "Widget count"], "mystery.csv");
  check("unknown headers → null", fmt === null);
}

// A URL-shaped but unmapped set should still not force a false positive, and
// unmapped headers must be surfaced when a format IS detected.
{
  const fmt = detectBacklinkTable(["Referring page URL", "Target URL", "Whatchamacallit"], "ahrefs.csv");
  check("ahrefs minimal → detected", fmt !== null);
  check("ahrefs minimal → unmapped surfaced", !!fmt && fmt.unmappedHeaders.includes("Whatchamacallit"));
}

// --- Real-export regression (header names only, from actual Ahrefs exports) ---
// Locks the decoy-shadowing bugs found against real client data: greedy
// substring tokens must NOT hijack a field from the real column.
// classify() decoy spot-checks:
check("classify: Discovered status → null (not firstSeen)", classifyBacklinkHeader("Discovered status") === null);
check("classify: Domain traffic → domainTraffic (not sourceDomain)", classifyBacklinkHeader("Domain traffic") === "domainTraffic");
check("classify: Referring domains → null (count, not sourceDomain)", classifyBacklinkHeader("Referring domains") === null);
check("classify: Referring page title → referringTitle", classifyBacklinkHeader("Referring page title") === "referringTitle");
check("classify: Page traffic → pageTraffic", classifyBacklinkHeader("Page traffic") === "pageTraffic");
check("classify: Is spam → isSpam", classifyBacklinkHeader("Is spam") === "isSpam");
check("classify: Links in group → linksInGroup", classifyBacklinkHeader("Links in group") === "linksInGroup");
check("classify: Platform → platform", classifyBacklinkHeader("Platform") === "platform");
check("classify: Traffic → domainTraffic (refdomains bare column)", classifyBacklinkHeader("Traffic") === "domainTraffic");
check("classify: Page type → null (not linkType)", classifyBacklinkHeader("Page type") === null);
check("classify: Drop reason → null (not domainRating)", classifyBacklinkHeader("Drop reason") === null);
check("classify: Links to target → linkCount", classifyBacklinkHeader("Links to target") === "linkCount");
check("classify: First seen → firstSeen", classifyBacklinkHeader("First seen") === "firstSeen");
check("classify: Type → linkType", classifyBacklinkHeader("Type") === "linkType");
check("classify: Lost status → lostStatus", classifyBacklinkHeader("Lost status") === "lostStatus");
check("classify: Lost → lostStatus", classifyBacklinkHeader("Lost") === "lostStatus");

// Mangools/Majestic (LinkMiner) header spot-checks.
check("classify: Citation Flow → citationFlow", classifyBacklinkHeader("Citation Flow") === "citationFlow");
check("classify: Trust Flow → trustFlow", classifyBacklinkHeader("Trust Flow") === "trustFlow");
check("classify: Backlink URL → sourceUrl", classifyBacklinkHeader("Backlink URL") === "sourceUrl");
check("classify: Title → referringTitle", classifyBacklinkHeader("Title") === "referringTitle");
check("classify: Flag: NoFollow → nofollow", classifyBacklinkHeader("Flag: NoFollow") === "nofollow");
check("classify: Flag: Deleted → lostStatus", classifyBacklinkHeader("Flag: Deleted") === "lostStatus");
check("classify: Link Strength → null (not a mapped field)", classifyBacklinkHeader("Link Strength") === null);
check("classify: Website Popularity Rank → null", classifyBacklinkHeader("Website Popularity Rank") === null);

// Real Ahrefs "Backlinks" export header (37 cols, UTF-16/tab in the wild):
{
  const H = [
    "Referring page title", "Referring page URL", "Language", "Platform", "Referring page HTTP code",
    "Domain rating", "UR", "Domain traffic", "Referring domains", "Linked domains", "External links",
    "Page traffic", "Keywords", "Target URL", "Left context", "Anchor", "Right context",
    "Redirect Chain URLs", "Redirect Chain status codes", "Type", "Is spam", "Content", "Nofollow",
    "UGC", "Sponsored", "Rendered", "Raw", "Lost status", "Drop reason", "Discovered status",
    "First seen", "Last seen", "Lost", "Author", "Page type", "Page category", "Links in group",
  ];
  const f = detectBacklinkTable(H, "www.example.com-backlinks-subdomain_2026-07-08.csv");
  check("real ahrefs backlinks → detected", !!f);
  if (f) {
    check("real ahrefs bl → ahrefs_backlinks", f.reportType === "ahrefs_backlinks");
    check("real ahrefs bl → sourceUrl=1", f.columns.sourceUrl === 1);
    check("real ahrefs bl → targetUrl=13", f.columns.targetUrl === 13);
    // THE regression: First seen (30) must win over Discovered status (29).
    check("real ahrefs bl → firstSeen=30 (not 29)", f.columns.firstSeen === 30);
    check("real ahrefs bl → lastSeen=31", f.columns.lastSeen === 31);
    check("real ahrefs bl → linkType=19 (Type, not Page type)", f.columns.linkType === 19);
    check("real ahrefs bl → domainRating=5, urlRating=6", f.columns.domainRating === 5 && f.columns.urlRating === 6);
    check("real ahrefs bl → nofollow=22/ugc=23/sponsored=24", f.columns.nofollow === 22 && f.columns.ugc === 23 && f.columns.sponsored === 24);
    check("real ahrefs bl → lostStatus=27", f.columns.lostStatus === 27);
    // New high-value Ahrefs columns must map at their real indices.
    check("real ahrefs bl → referringTitle=0", f.columns.referringTitle === 0);
    check("real ahrefs bl → platform=3", f.columns.platform === 3);
    check("real ahrefs bl → domainTraffic=7", f.columns.domainTraffic === 7);
    check("real ahrefs bl → pageTraffic=11", f.columns.pageTraffic === 11);
    check("real ahrefs bl → isSpam=20", f.columns.isSpam === 20);
    check("real ahrefs bl → linksInGroup=36", f.columns.linksInGroup === 36);
    // Decoys must NOT claim identity fields (worker derives domain from the URL).
    check("real ahrefs bl → sourceDomain UNMAPPED (Domain traffic no longer even a decoy)", f.columns.sourceDomain === undefined);
  }
}

// Real Ahrefs "Referring domains" export header (11 cols):
{
  const H = ["Domain", "Is spam", "DR", "Dofollow ref. domains", "Dofollow linked domains", "Traffic ", "Keywords ", "Links to target", "Dofollow links", "First seen", "Lost"];
  const f = detectBacklinkTable(H, "www.example.com-refdomains-subdomains_2026-07-08.csv");
  check("real ahrefs rd → detected", !!f);
  if (f) {
    check("real ahrefs rd → ahrefs_refdomains", f.reportType === "ahrefs_refdomains");
    check("real ahrefs rd → sourceDomain=0", f.columns.sourceDomain === 0);
    check("real ahrefs rd → domainRating=2 (DR)", f.columns.domainRating === 2);
    check("real ahrefs rd → linkCount=7 (Links to target)", f.columns.linkCount === 7);
    check("real ahrefs rd → firstSeen=9", f.columns.firstSeen === 9);
    check("real ahrefs rd → isSpam=1", f.columns.isSpam === 1);
    check("real ahrefs rd → domainTraffic=5 (bare Traffic)", f.columns.domainTraffic === 5);
    check("real ahrefs rd → sourceUrl UNMAPPED (Links to target decoy)", f.columns.sourceUrl === undefined);
  }
}

// Real Mangools LinkMiner "Backlinks" export header (18 cols, from actual export):
{
  const H = [
    "Backlink URL", "Title", "Target URL", "Anchor", "Citation Flow", "Trust Flow",
    "Website Popularity Rank", "Facebook Shares", "Link Strength", "External Links", "Internal Links",
    "Flag: Alt", "Flag: Deleted", "Flag: Frame", "Flag: Image", "Flag: Mention", "Flag: NoFollow", "Flag: Redirect",
  ];
  const f = detectBacklinkTable(H, "linkminer_precisiontintga_com.csv");
  check("real mangools → detected", !!f);
  if (f) {
    check("real mangools → mangools_backlinks", f.reportType === "mangools_backlinks");
    check("real mangools → tool mangools", f.tool === "mangools");
    check("real mangools → exact confidence", f.formatConfidence === "exact");
    check("real mangools → sourceUrl=0 (Backlink URL)", f.columns.sourceUrl === 0);
    check("real mangools → referringTitle=1 (Title)", f.columns.referringTitle === 1);
    check("real mangools → targetUrl=2", f.columns.targetUrl === 2);
    check("real mangools → anchor=3", f.columns.anchor === 3);
    check("real mangools → citationFlow=4", f.columns.citationFlow === 4);
    check("real mangools → trustFlow=5", f.columns.trustFlow === 5);
    check("real mangools → externalLinks=9", f.columns.externalLinks === 9);
    check("real mangools → internalLinks=10", f.columns.internalLinks === 10);
    check("real mangools → lostStatus=12 (Flag: Deleted)", f.columns.lostStatus === 12);
    check("real mangools → nofollow=16 (Flag: NoFollow)", f.columns.nofollow === 16);
    // Metric-less/unknown flag columns must NOT hijack identity fields.
    check("real mangools → sourceDomain UNMAPPED", f.columns.sourceDomain === undefined);
  }
}

if (failures > 0) {
  throw new Error(`${failures} detect check(s) failed`);
}
console.log("OK");
