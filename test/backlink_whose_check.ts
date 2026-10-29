// Whose links is a backlinks export: a file of another site's links is stopped before it replaces a competitor's (detaillounge.com's
// Ahrefs file saved as roughrate.com's, 2026-10-29), in the import window and again by the server's commit. Run: npx tsx test/backlink_whose_check.ts
import assert from "node:assert/strict";
import { fileNameSite, sameSite, whoseLinks, wrongSite } from "../src/lib/backlinks/whose.ts";

assert.equal(fileNameSite("detaillounge.com-backlinks-subdomains_2026-10-29_15-21-02.csv"), "detaillounge.com");
assert.equal(fileNameSite("roughrate.com-backlinks.csv"), "roughrate.com");
assert.equal(fileNameSite("linkminer_roughrate_com.csv"), "roughrate.com");
assert.equal(fileNameSite("orlando.turbotint.com-backlinks-subdomains_2026-10-29_13-46-34.csv"), "orlando.turbotint.com");
assert.equal(fileNameSite("export (3).csv"), null);
console.log("  ✓ the site a tool's file name names (Ahrefs, Semrush, Mangools)");

const rows = (host: string, n: number) => Array.from({ length: n }, (_, i) => ({ targetUrlRaw: `https://www.${host}/page-${i}` }));
const dl = { fileName: "detaillounge.com-backlinks-subdomains_2026-10-29_15-21-02.csv", rows: [...rows("detaillounge.com", 98), ...rows("other.com", 2)] };
const w = wrongSite(dl, "roughrate.com");
assert.ok(w && w.site === "detaillounge.com" && w.by === "rows" && Math.round((w.share ?? 0) * 100) === 98);
assert.equal(wrongSite(dl, "detaillounge.com"), null, "the right competitor passes");
console.log("  ✓ the 2026-10-29 mix-up is stopped; the same file for its own site passes");

assert.equal(wrongSite({ fileName: "x.csv", rows: rows("shop.turbotint.com", 20) }, "turbotint.com"), null, "a subdomain is the same site");
assert.ok(sameSite("orlando.turbotint.com", "https://www.orlando.turbotint.com/"));
assert.equal(wrongSite({ fileName: "roughrate.com-refdomains.csv", rows: [] }, "roughrate.com"), null);
assert.equal(wrongSite({ fileName: "detaillounge.com-refdomains.csv", rows: [] }, "roughrate.com")?.by, "file name", "no targets: the file name speaks");
assert.equal(wrongSite({ fileName: "export.csv", rows: [...rows("a.com", 5), ...rows("b.com", 5)] }, "c.com"), null, "can't tell: nothing is stopped");
assert.equal(whoseLinks({ fileName: "export.csv", rows: [...rows("a.com", 50), ...rows("b.com", 50)] }).site, null, "an even split says nothing");
assert.equal(wrongSite({ fileName: "linkminer_vive_houston_com.csv", rows: [] }, "vive-houston.com"), null, "Mangools writes '-' as '_' too");
assert.equal(wrongSite({ fileName: "linkminer_houston_ppf_com.csv", rows: [] }, "houston-ppf.com"), null);
assert.ok(wrongSite({ fileName: "linkminer_detaillounge_com.csv", rows: [] }, "ccdautoshield.com"), "a Mangools file of another site is still stopped");
console.log("  ✓ subdomains, referring-domains reports, Mangools names and files that can't say whose they are");
console.log("backlink whose checks passed");
