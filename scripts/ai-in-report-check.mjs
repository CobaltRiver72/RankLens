#!/usr/bin/env node
// Read-only. For a month: each client, its package, whether AI shows in its report (on or off), and, for a stored draft or approved report, how many AI words
// the stored page still has (the opening note does not count). Used after the Fix 11 deploy, then the drafts that still have AI words are rebuilt.
//
//   node scripts/ai-in-report-check.mjs --month=2026-10            every client
//   node scripts/ai-in-report-check.mjs --month=2026-10 --problems  only the ones to rebuild or look at
//   node scripts/ai-in-report-check.mjs --month=2026-10 --json      the same, as JSON
//
// "AI words" is the page as the app serves it now (a draft is drawn again from its saved data on every read). A draft for a client whose AI is off is also flagged when
// its saved search visibility score was worked out before the rule (it still has AI in it): that needs a rebuild.
//
// It reads the live app through the saved connection (the same one the other reporting scripts use) and only ever asks (GET): it builds nothing, approves
// nothing, sends nothing, writes nothing and spends nothing.
import { pathToFileURL } from "node:url";

/** The words that point at AI in a client's report. The opening note may still say people use ChatGPT, so it is cut out first. */
const WORDS = [
  ["ChatGPT", /ChatGPT/gi],
  ["Gemini", /Gemini/g],
  ["Perplexity", /Perplexity/gi],
  ["AI answers", /AI answers?/g],
  ["AI tools", /AI tools?/g],
  ["AI box", /AI box|AI Overviews?/g],
  ["AI Mode", /AI Mode/g],
  ["AI search", /AI search/g],
  ["other AI", /\bAI\b/g],
];
export function aiWordsIn(html) {
  const text = String(html ?? "")
    .replace(/<section id="note"[\s\S]*?<\/section>/, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<head>[\s\S]*?<\/head>/, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;|&#x27;|&rsquo;/g, "'")
    .replace(/&amp;/g, "&");
  const found = {};
  let total = 0;
  for (const [label, re] of WORDS) {
    // "AI answers" also contain "AI": count each word once, under its most specific label.
    const n = (text.match(re) ?? []).length - (label === "other AI" ? Object.values(found).reduce((a, b) => a + b, 0) : 0);
    if (n > 0) { found[label] = n; total += n; }
  }
  return { total, found };
}

/** The rows for a month, from `read(url)` (a GET to the app). Pure apart from those reads. */
export async function checkMonth({ read, month }) {
  const packages = (await read(`/api/client-package?month=${month}`)).clients;
  const reports = await read(`/api/reports?month=${month}`);
  const status = new Map([...reports.reports, ...(reports.excluded ?? [])].map((r) => [r.client, r.status]));
  const rows = [];
  for (const c of packages.sort((a, b) => a.name.localeCompare(b.name))) {
    const state = status.get(c.client) ?? "none";
    const row = {
      client: c.name,
      id: c.client,
      package: c.packageName,
      packageState: c.state,
      ai: c.aiInReport ? "on" : "off",
      basis: c.aiInReportBasis === "package" ? "set on the package" : c.aiInReportBasis === "name" ? "from the package name" : "package not set",
      report: state,
      aiWords: null,
      words: {},
      action: "",
    };
    if (state === "draft" || state === "approved") {
      const one = (await read(`/api/reports/one?client=${encodeURIComponent(c.client)}&month=${month}`)).report;
      const w = aiWordsIn(one?.html);
      row.aiWords = w.total;
      row.words = w.found;
      // A draft is drawn again from its saved data every time it is read, so the AI words are already out of the page; its search visibility score is not (it was worked
      // out with AI when the draft was built), so the page hides the score until the draft is rebuilt.
      const scoreHasAi = state === "draft" && !!one?.report?.marketShare && one.report.marketShare.aiFree !== true;
      row.scoreHasAi = c.aiInReport === false && scoreHasAi;
      if (c.aiInReport === false && w.total > 0) row.action = state === "draft" ? "REBUILD the draft: it still has AI words" : "approved: frozen, do not change; tell Kalraj";
      else if (c.aiInReport === false && scoreHasAi) row.action = "REBUILD the draft: its search visibility score still has AI in it";
      else row.action = "ok";
    } else if (state === "none") row.action = c.aiInReport ? "" : "no report yet: it will build without AI";
    rows.push(row);
  }
  return rows;
}

export const isProblem = (r) => !!r.action && r.action !== "ok" && !r.action.startsWith("no report yet");

async function main() {
  const arg = (name) => process.argv.slice(2).find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  const month = arg("month")?.split("=")[1] ?? (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const onlyProblems = !!arg("problems"), asJson = !!arg("json");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Use --month=yyyy-mm.");
  const { connect } = await import("./reporting-fix9-connection.mjs");
  const rows = await checkMonth({ read: await connect(), month });
  const shown = onlyProblems ? rows.filter(isProblem) : rows;
  if (asJson) return console.log(JSON.stringify({ month, clients: shown }, null, 2));
  console.log(`AI in the client report, ${month}: ${rows.length} clients, ${rows.filter((r) => r.ai === "on").length} with AI on, ${rows.filter((r) => r.ai === "off").length} with AI off.`);
  console.log(`Drafts to rebuild: ${rows.filter((r) => r.action.startsWith("REBUILD")).length}. Approved reports with AI words (frozen): ${rows.filter((r) => r.action.startsWith("approved")).length}.\n`);
  const pad = (s, n) => String(s ?? "").padEnd(n).slice(0, Math.max(n, String(s ?? "").length));
  console.log(`${pad("Client", 34)}${pad("Package", 14)}${pad("AI", 5)}${pad("Report", 10)}${pad("AI words", 9)}What to do`);
  for (const r of shown) console.log(`${pad(r.client, 34)}${pad(r.package, 14)}${pad(r.ai, 5)}${pad(r.report, 10)}${pad(r.aiWords ?? "-", 9)}${r.action}${r.aiWords ? `   (${Object.entries(r.words).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
