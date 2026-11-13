// An owner-edited headline (Buffalo Car Care, October 2026): the page may take out the AI sentence of an AI-off client and nothing else. Every other word, number, date
// and status the owner wrote stays exactly as written. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_owner_headline_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { resolvePackage } from "../src/lib/packages/model.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const LINES = [
  "Google visits recorded 22 lead events in October, compared with 19 in September. These are tracked actions, not confirmed bookings.",
  "Google searches brought 232 clicks to your website, down 19.2% from September. We will review this dip in November.",
  "Your website appeared on Google's first page for 17 of 34 measured searches. AI tools named your shop in 37 of 99 answers.",
  "October work included tracking setup and 10 cloud links. SEO work started on October 27, so full-month traffic includes earlier days.",
  "Your paint protection film press release is drafted. Distribution, including USA Today, is planned for November.",
];
const EXPECT = [LINES[0], LINES[1], "Your website appeared on Google's first page for 17 of 34 measured searches.", LINES[3], LINES[4]];
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/\s+/g, " ");
const pkgOf = (name: string, scope: string) => {
  const state = { packages: [{ id: name, name, scope, allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null }], assignments: { [name]: [{ at: 1, by: "t", before: {}, after: { packageId: name, startDate: "2026-10-01", overrides: {}, notes: "" } }] } };
  return { clientPackage: resolvePackage(state, name, name, "2026-10", "2026-11-13"), nextClientPackage: resolvePackage(state, name, name, "2026-11", "2026-11-13") };
};
for (const [name, scope, aiOff] of [["Level 2", "maps-website", true], ["Clarity", "full", false]] as const) {
  const base = buildReport(monthlyInput());
  const r = { ...base, ...pkgOf(name, scope), builtHeadline: base.headline, headline: LINES, headlineEdited: true } as never;
  const html = renderReportHtml(r);
  const t = text(html);
  const want = aiOff ? EXPECT : LINES;
  for (const line of want) assert.ok(t.includes(line), `${name}: the owner's line is on the page exactly as written:\n  ${line}\nPAGE: ${(/summary-lines[\s\S]{0,1500}/.exec(html)?.[0] ?? "no summary-lines").replace(/<[^>]+>/g, " | ").slice(0, 900)}`);
  if (aiOff) assert.doesNotMatch(t, /AI tools named your shop|37 of 99/, `${name}: only the AI sentence goes`);
}
// The same lines when a press release IS published that month (the page then rewrites "drafted" in its own press lines, never in the owner's), and with an owner line that
// carries numbers the build would refresh (a stale "page 1" count stays as written; the Reports screen warns about it, nothing rewrites it).
{
  const base = buildReport(monthlyInput());
  const camp = [{ releaseId: "r1", headline: "PPF release", campaignMonth: base.month, publishedOn: "2026-10-20", placements: [{ url: "https://news.example.test/ppf", outlet: "News Example", publishedOn: "2026-10-20" }] }] as never;
  const stale = "Your website appeared on Google's page 1 for 3 of 99 tracked searches. Your cloud links were 10 in October. It started October 27.";
  const lines = [LINES[2], LINES[4], stale];
  for (const [name, scope] of [["Level 2", "maps-website"], ["Clarity", "full"]] as const) {
    const r = { ...base, ...pkgOf(name, scope), publicationCampaigns: camp, builtHeadline: base.headline, headline: lines, headlineEdited: true } as never;
    const t = text(renderReportHtml(r));
    for (const line of [name === "Level 2" ? EXPECT[2] : LINES[2], LINES[4], stale]) assert.ok(t.includes(line), `${name} (published press): ${line}`);
  }
}
ok("an owner-edited headline: an AI-off client loses the AI sentence only; the other four lines (numbers, dates, 'drafted') are word for word");
console.log("report_owner_headline_check: passed");
