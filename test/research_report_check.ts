// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// The client report's "Authority and traffic" section (src/lib/report/authority.ts, monthly.ts, gather.ts): built from stored research months,
// left out when there is nothing, honest about the source and the date, never naming the agency. Pure.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/research_report_check.ts
import assert from "node:assert/strict";
import { buildAuthorityPart } from "../src/lib/report/authority.ts";
import { buildReport, htmlRuleProblem, legacyRenderReportHtml as renderReportHtml } from "../src/lib/report/monthly.ts";
import { gatherReport } from "../src/lib/report/gather.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const row = (domain: string, source: string, month: string, o: Record<string, number | null> = {}) => ({ domain, source, month, ...o });
const months = (domain: string, source: string, from: number, to: number, f: (i: number) => Record<string, number | null>) =>
  Array.from({ length: to - from + 1 }, (_, k) => {
    const i = from + k;
    const y = 2025 + Math.floor((i - 1) / 12);
    return row(domain, source, `${y}-${String(((i - 1) % 12) + 1).padStart(2, "0")}`, f(i));
  });
// 2025-09 .. 2026-09: thirteen months.
const view = {
  domain: "client.example",
  competitors: ["rival-one.example", "rival-two.example", "nothing-yet.example"],
  rows: [
    ...months("client.example", "ahrefs", 9, 21, (i) => ({ dr: 10 + (i - 9), orgTraffic: 100 + (i - 9) * 10, refdomains: 20 + i })),
    ...months("rival-one.example", "ahrefs", 9, 21, (i) => ({ dr: 40, orgTraffic: 900 - (i - 9) * 5 })),
    ...months("rival-two.example", "dataforseo", 9, 21, (i) => ({ rank: 30 + (i - 9) / 2, orgTraffic: 500 })),
  ],
  reads: [
    { domain: "client.example", at: Date.parse("2026-09-12T10:00:00Z"), status: "ok" },
    { domain: "rival-one.example", at: Date.parse("2026-09-12T10:01:00Z"), status: "ok" },
    { domain: "rival-two.example", at: Date.parse("2026-09-03T10:01:00Z"), status: "ok" },
    { domain: "nothing-yet.example", at: Date.parse("2026-09-20T10:01:00Z"), status: "failed" },
  ],
  switch: { source: "ahrefs" },
};

// 1. the part: the client first, a year apart, only sites with stored months.
const part = buildAuthorityPart(view, "2026-09")!;
assert.ok(part);
assert.deepEqual(part.sites.map((s) => s.domain), ["client.example", "rival-one.example", "rival-two.example"], "the client first; a competitor with nothing stored is left out, not shown as zero");
const c = part.sites[0];
assert.equal(c.isClient, true);
assert.equal(c.measure, "Domain Rating");
assert.equal(c.latestMonth, "2026-09");
assert.equal(c.authority, 22);
assert.equal(c.authorityBefore, 10, "twelve months before the latest month: 2025-09");
assert.equal(c.authorityChange, 12);
assert.equal(c.traffic, 220);
assert.equal(c.trafficChange, 120);
assert.equal(part.sites[2].measure, "DataForSEO rank", "a different source keeps its own scale and name");
assert.equal(part.sites[2].source, "dataforseo");
assert.equal(part.asOf, "2026-09-12", "the newest read behind the figures; a failed read does not count");
ok("the part: the client first, now against a year earlier, each site on its own source's scale, the date of the newest read");

// 2. a rebuilt older report does not read the future
const older = buildAuthorityPart(view, "2026-03")!;
assert.equal(older.sites[0].latestMonth, "2026-03");
assert.equal(older.sites[0].authority, 16);
assert.equal(older.sites[0].authorityBefore, 10, "only 7 months stored by then: compared with the first month, which the table says");
assert.equal(older.sites[0].since, "2025-09");
ok("a report for an earlier month uses only the months up to it");

// 3. nothing stored, or nothing for the client: no part
assert.equal(buildAuthorityPart(null, "2026-09"), null);
assert.equal(buildAuthorityPart({ ...view, rows: [] }, "2026-09"), null);
assert.equal(buildAuthorityPart({ ...view, rows: view.rows.filter((r) => r.domain !== "client.example") }, "2026-09"), null, "competitors alone are not a report about the client");
assert.equal(buildAuthorityPart({ ...view, domain: null }, "2026-09"), null);
const single = buildAuthorityPart({ domain: "client.example", competitors: [], rows: [row("client.example", "ahrefs", "2026-09", { dr: 30, orgTraffic: 50 })] }, "2026-09")!;
assert.equal(single.sites[0].authorityBefore, null, "one month stored: there is no earlier to compare");
assert.equal(single.sites[0].authorityChange, null);
ok("nothing stored (or only competitors): no section; one month stored: no invented comparison");

// 4. the report carries it, renders it, and passes the rules
const input = { client: { id: "p1", name: "Test Detailer", domain: "client.example" }, month: "2026-09", today: "2026-10-10", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [], authority: part };
const report = buildReport(input as never);
assert.equal(report.authority?.sites.length, 3);
const html = renderReportHtml(report);
assert.match(html, /<h2>How strong the site looks, next to the competition<\/h2>/);
assert.match(html, /<strong>This site<\/strong> client\.example/);
assert.match(html, /last read on 2026-09-12/);
assert.doesNotMatch(html, /Ahrefs|DataForSEO|Domain Rating/, "no tool is named and no score name is left bare");
assert.match(html, /estimates from an outside tool, not this site's own numbers/);
assert.match(html, /The strength score runs from 0 to 100, higher is stronger/, "one plain sentence says what the score is");
assert.match(html, /<span class="tag">different scale<\/span>/, "a site on another scale is labelled as such");
assert.match(html, /\+12/);
assert.equal(htmlRuleProblem(html, null), null, "no agency name, no disavow");
ok("the report renders the section in plain words with the source, the date, and the estimate caveat");

// 5. absent when not given, and an older stored report (no field) still renders
const bare = buildReport({ ...input, authority: undefined } as never);
assert.equal("authority" in bare, false);
assert.ok(!renderReportHtml(bare).includes("next to the competition"));
assert.ok(!renderReportHtml({ ...bare } as never).includes("next to the competition"));
const emptyPart = buildReport({ ...input, authority: { asOf: null, sites: [] } } as never);
assert.equal("authority" in emptyPart, false, "an empty part is dropped");
ok("no part: no section, and no field on the report");

// 6. gatherReport passes it through
const gathered = await gatherReport({ client: input.client, month: "2026-09", today: "2026-10-10", readers: null, tables: {} as never, authority: part });
assert.equal(gathered.authority?.sites.length, 3);
const gatheredNone = await gatherReport({ client: input.client, month: "2026-09", today: "2026-10-10", readers: null, tables: {} as never });
assert.equal("authority" in gatheredNone, false);
ok("gatherReport passes the part along, and leaves it out when it has none");

console.log("research_report_check: all passed");
