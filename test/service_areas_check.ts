// Client → Service areas (2026-10-20: "where the heck did the city keywords go?"): every filed keyword that no service holds, under the
// page it targets: city pages with their service pages under them, other pages, and No page yet; and setKeywordPage, which moves a
// keyword between pages without ever starting or stopping tracking.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/service_areas_check.ts
import "fake-indexeddb/auto";
import { db } from "../src/lib/db";
import { cityKeywordCount, serviceAreas, slugLabel } from "../src/lib/client/serviceAreas";
import { setKeywordPage, trackKeyword } from "../src/lib/rank/roster";
import type { TrackedKeyword } from "../src/lib/rank/types";

let failed = 0;
const assert = (c: unknown, m: string) => {
  console.log(`  ${c ? "ok" : "FAIL"}: ${m}`);
  if (!c) failed++;
};
const H = "https://www.precisiontintga.com";
const kw = (id: string, query: string, status: "active" | "retired", pageUrl?: string): TrackedKeyword => ({ id, projectId: "p1", query, status, addedAt: 1, ...(pageUrl ? { pageUrl } : {}) }) as TrackedKeyword;

// --- the grouping
const sitePages = [
  { url: `${H}/service-areas/buford/`, kind: "location" },
  { url: `${H}/service-areas/milton/`, kind: "location" },
  { url: `${H}/service-areas/milton/window-tinting/`, kind: "location" },
  { url: `${H}/service-areas/sandy-springs/`, kind: "location" },
  { url: `${H}/`, kind: "home" },
  { url: `${H}/blog/ppf-guide/`, kind: "blogpost" },
];
const roster = [
  kw("1", "ceramic coating buford", "retired", `${H}/service-areas/buford`), // no trailing slash: the same page
  kw("2", "car ceramic coating atlanta", "retired"),
  kw("3", "window tint milton", "active", `${H}/service-areas/milton/window-tinting/`),
  kw("3b", "window tint milton", "retired", `${H}/service-areas/milton/window-tinting/`), // another row of it: shown once, the active one
  kw("4", "precision auto styling", "active", `${H}/`),
  kw("5", "ppf near me", "active", `${H}/paint-protection-film/`),
  kw("6", "ceramic coating", "retired"),
  kw("7", "old ppf page keyword", "retired", `${H}/old-ppf/`),
];
const services = [
  { url: `${H}/paint-protection-film/`, keywords: ["ppf near me"] },
  { url: `${H}/ceramic-coating/`, keywords: ["ceramic coating"] },
];
const a = serviceAreas({ sitePages, roster, services });
assert(a.cities.map((c) => c.label).join(",") === "Buford,Milton,Sandy Springs", "one card per city page, named from its address");
const milton = a.cities.find((c) => c.label === "Milton")!;
assert(milton.children.length === 1 && milton.children[0].label === "Window tinting", "a city's service page sits under it");
assert(milton.children[0].keywords.length === 1 && milton.children[0].keywords[0].status === "active", "a keyword with two rows is shown once, the tracked one");
assert(cityKeywordCount(milton) === 1, "the card counts its service pages' keywords");
assert(a.cities[0].keywords[0]?.query === "ceramic coating buford", "the same page with or without the trailing slash");
assert(a.noPage.map((k) => k.query).join() === "car ceramic coating atlanta", "No page yet: not a service's keyword (ceramic coating stays on Services)");
assert(!JSON.stringify(a).includes("ppf near me"), "a service page's keyword is left to the Services tab");
const home = a.other.find((o) => o.label === "/");
assert(home?.kind === "home" && home.keywords[0].query === "precision auto styling", "Other pages: the home page, with its kind");
assert(a.other.find((o) => o.label === "/old-ppf/")?.missing === true, "a page the sitemap doesn't list is marked");
assert(slugLabel("sandy-springs") === "Sandy Springs" && slugLabel("ceramic-coatings", false) === "Ceramic coatings", "labels from the address");
assert(slugLabel("jacksonville-nc") === "Jacksonville, NC" && slugLabel("new-york") === "New York" && slugLabel("ga") === "Ga", "a state code at the end reads \"City, ST\"");
assert(serviceAreas({ sitePages: [], roster: [], services: [] }).cities.length === 0, "nothing stored: nothing shown");

// A target page typed as a path, or with another case, finds its city card (add_tracked_keyword takes free text).
const typed = serviceAreas({
  sitePages,
  roster: [kw("r1", "ceramic coating buford", "retired", "/service-areas/buford/"), kw("r2", "window tint milton ga", "retired", `${H}/Service-Areas/Milton/`), kw("r3", "ppf near me", "active", "/paint-protection-film"), kw("r4", "sandy springs ppf", "retired", "service-areas/sandy-springs")],
  services,
});
assert(typed.cities.find((c) => c.label === "Buford")?.keywords[0]?.query === "ceramic coating buford", "a relative path is the client's own page: it lands on its city card");
assert(typed.cities.find((c) => c.label === "Milton")?.keywords[0]?.query === "window tint milton ga", "a path in another case is the same page");
assert(!JSON.stringify(typed).includes("ppf near me"), "a relative service page's keyword is still the Services tab's");
assert(typed.other.some((o) => o.keywords[0]?.query === "sandy springs ppf") && !typed.cities.find((c) => c.label === "Sandy Springs")?.keywords.length, "a bare 'service-areas/…' (no leading slash) is not guessed at: it shows under Other pages, not in the sitemap");

// --- setKeywordPage
await db.open();
const now = Date.now();
await db.project.put({ id: "p1", name: "T", client: "t.com", createdAt: now, updatedAt: now } as never);
const row = async (q: string) => (await db.trackedKeyword.where("projectId").equals("p1").toArray()).find((k) => k.query === q);
await setKeywordPage("p1", "ppf buford ga", `${H}/service-areas/buford/`);
let k = await row("ppf buford ga");
assert(k?.pageUrl === `${H}/service-areas/buford/` && k.status === "retired", "a new keyword is filed on the page, not tracked");
await trackKeyword("p1", "ppf buford ga");
await setKeywordPage("p1", "ppf buford ga", undefined);
k = await row("ppf buford ga");
assert(k?.pageUrl === undefined && k.status === "active", "taken off its page: no page, still tracked (tracking never changes here)");
await setKeywordPage("p1", "ppf buford ga", `${H}/service-areas/milton/`);
k = await row("ppf buford ga");
assert(k?.pageUrl === `${H}/service-areas/milton/` && k.status === "active", "put on another page, still tracked");
await setKeywordPage("p1", "never filed", undefined);
assert((await row("never filed")) === undefined, "taking an unknown keyword off a page writes nothing");

if (failed) {
  console.error(`${failed} service areas check(s) failed`);
  process.exit(1);
}
console.log("service areas checks passed");
