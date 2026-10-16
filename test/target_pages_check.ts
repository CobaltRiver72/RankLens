// Plan a link → Target page: the client's pages by kind, so a page is picked, not typed (src/lib/linkplan/targetPages.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/target_pages_check.ts
import assert from "node:assert/strict";
import { pageKey, targetPageGroups } from "../src/lib/linkplan/targetPages";

const ok = (m: string) => console.log(`  ✓ ${m}`);
assert.equal(pageKey("https://www.808Shine.com/ceramic-coating/?utm=1"), "808shine.com/ceramic-coating");
const g = targetPageGroups({
  sitePages: [
    { url: "https://808shine.com/", kind: "home", kindConfirmed: true },
    { url: "https://808shine.com/ceramic-coating/", kind: "service" },
    { url: "https://808shine.com/paint-correction/", kind: "service", kindConfirmed: true },
    { url: "https://808shine.com/hilo/", kind: "location" },
    { url: "https://808shine.com/blog/ceramic-vs-wax/", kind: "blogpost" },
    { url: "https://808shine.com/privacy/", kind: "legal" },
    { url: "https://808shine.com/random/" },
  ],
  services: [{ name: "Ceramic Coating", url: "https://808shine.com/ceramic-coating" }],
  keywords: [
    { query: "ceramic coating hilo", pageUrl: "https://808shine.com/ceramic-coating/", status: "active" },
    { query: "ceramic coating cost hilo", pageUrl: "https://www.808shine.com/ceramic-coating", status: "active" },
    { query: "old one", pageUrl: "https://808shine.com/old/", status: "retired" },
  ],
});
assert.deepEqual(g.map((x) => [x.label, x.pages.map((p) => p.path)]), [
  ["Keyword targets", ["/ceramic-coating/"]],
  ["Services", ["/ceramic-coating", "/paint-correction/"]],
  ["Locations", ["/hilo/"]],
  ["Blog", ["/blog/ceramic-vs-wax/"]],
  ["Main pages", ["/"]],
  ["Other", ["/privacy/", "/random/"]],
]);
assert.equal(g[0].pages[0].note, "ceramic coating hilo, ceramic coating cost hilo", "one page, both keywords aimed at it; a retired keyword left out");
assert.equal(g[1].pages[0].note, "Ceramic Coating", "a service page says its service, once");
assert.equal(g[1].pages[1].guessed, undefined, "a confirmed kind");
assert.equal(g[2].pages[0].guessed, true, "a kind read from the sitemap and not confirmed says so");
ok("pages grouped: keyword targets (with their keywords), services (by name), locations, blog, main pages, other; one URL whatever its spelling");
assert.deepEqual(targetPageGroups({ sitePages: [], services: [], keywords: [] }), []);
ok("nothing read yet: no groups");
console.log("target pages checks passed");
