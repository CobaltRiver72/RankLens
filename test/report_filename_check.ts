// The report file name rule (src/lib/reports/fileName.ts): what the print dialog proposes as the PDF's name.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_filename_check.ts
import assert from "node:assert/strict";
import { fileSafe, reportFileName, storedReportTitle, withHtmlTitle } from "../src/lib/reports/fileName.ts";

// the examples from the brief
assert.equal(reportFileName({ kind: "monthly", client: "NVS Customs", month: "2026-10" }), "NVS-Customs-October-2026-SEO-Report");
assert.equal(reportFileName({ kind: "since", client: "NVS Customs", asOf: "2026-10-22" }), "NVS-Customs-Since-We-Started-Report-October-2026");
assert.equal(reportFileName({ kind: "year", client: "NVS Customs", asOf: "2026-09" }), "NVS-Customs-Year-2026-Review");
assert.equal(reportFileName({ kind: "year", client: "NVS Customs", asOf: "2026-09-30" }), "NVS-Customs-Year-2026-Review");
assert.equal(reportFileName({ kind: "portfolio", asOf: "2026-10-22" }), "RankLens-Portfolio-October-2026");

// unsafe characters, quotes, repeats
assert.equal(fileSafe(`A/B\\C:D*E?F"G<H>I|J`), "A-B-C-D-E-FG-H-I-J");
assert.equal(fileSafe(`Bob's "Best" Auto   Detail`), "Bobs-Best-Auto-Detail");
assert.equal(fileSafe("  --Tint & PPF Pros--  "), "Tint-PPF-Pros");
assert.equal(fileSafe("808 Shine Auto Detail"), "808-Shine-Auto-Detail");
assert.equal(fileSafe("Café Détail"), "Café-Détail", "letters of any language are kept");
assert.equal(fileSafe("///"), "Client", "nothing left: a plain stand-in");
assert.equal(fileSafe("A".repeat(200)).length, 80);
assert.ok(!/[\/\\:*?"<>|\s]/.test(fileSafe(`x/y\\z:*?"<>| w`)));
assert.equal(reportFileName({ kind: "monthly", client: "Acme Plumbing (Sample)", month: "2026-01" }), "Acme-Plumbing-Sample-January-2026-SEO-Report");

// a bad month leaves the parts out rather than printing "undefined"
assert.equal(reportFileName({ kind: "monthly", client: "X", month: "nope" }), "X-SEO-Report");
assert.equal(reportFileName({ kind: "monthly", client: "X", month: "2026-13" }), "X-SEO-Report");

// the page's own <title>
assert.equal(withHtmlTitle("<!doctype html><html><head><meta charset=utf-8><title>Old, title</title></head><body></body></html>", "NVS-Customs-October-2026-SEO-Report"), "<!doctype html><html><head><meta charset=utf-8><title>NVS-Customs-October-2026-SEO-Report</title></head><body></body></html>");
assert.equal(withHtmlTitle("<html><head></head></html>", "A&B"), "<html><head><title>A&amp;B</title></head></html>", "no title yet: one is added");
assert.equal(withHtmlTitle("<p>fragment</p>", "T"), "<p>fragment</p>", "not a page: untouched");
assert.equal(withHtmlTitle("<head><title>x</title></head>", "$&"), "<head><title>$&amp;</title></head>", "a dollar in the name is not a replacement pattern");

// the stored form (the private-link page)
assert.equal(storedReportTitle({ kind: "monthly", month: "2026-09", report: { client: { name: "NVS Customs" } } }), "NVS-Customs-September-2026-SEO-Report");
assert.equal(storedReportTitle({ kind: "since", month: "2026-10-22", report: { client: { name: "NVS Customs" } } }), "NVS-Customs-Since-We-Started-Report-October-2026");
assert.equal(storedReportTitle({ kind: "year", month: "2026-09", report: { client: { name: "NVS Customs" } } }), "NVS-Customs-Year-2026-Review");
assert.equal(storedReportTitle({ kind: "monthly", month: "2026-09", report: null }), null);
console.log("report filename check: passed");
