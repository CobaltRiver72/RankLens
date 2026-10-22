// Link gap → the client's page that matches the competitor page a site links to (src/lib/backlinks/matchPage.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/match_page_check.ts
import assert from "node:assert/strict";
import { buildClientIndex, displayPage, gapRowPages, isBlogPath, matchClientPage, UNKNOWN_NO_TARGET, UNKNOWN_REFDOMAINS } from "../src/lib/backlinks/matchPage";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// So Fresh So Clean-shaped: a home page, five service pages, city pages with a service page under one of them.
const SITE = "https://sofreshsocleandetailers.com";
const sitePages = [
  { url: `${SITE}/`, kind: "home" },
  { url: `${SITE}/auto-detailing/`, kind: "service" },
  { url: `${SITE}/ceramic-coating/`, kind: "service" },
  { url: `${SITE}/paint-protection-film/`, kind: "service" },
  { url: `${SITE}/window-tinting/`, kind: "service" },
  { url: `${SITE}/marine-detailing/`, kind: "service" },
  { url: `${SITE}/area-we-serve/`, kind: "locindex" },
  { url: `${SITE}/area-we-serve/estero-fl/`, kind: "location" },
  { url: `${SITE}/area-we-serve/bonita-springs-fl/`, kind: "location" },
  { url: `${SITE}/area-we-serve/bonita-springs-fl/ceramic-coatings/`, kind: "location" },
  { url: `${SITE}/blog/how-long-does-ceramic-coating-last/`, kind: "blogpost" },
];
const services = [
  { name: "Ceramic Coating", url: `${SITE}/ceramic-coating/`, core: true, keywords: ["ceramic coating naples fl"] },
  { name: "PPF", url: `${SITE}/paint-protection-film/`, core: true, synonyms: ["clear bra"] },
  { name: "Car Window Tinting", url: `${SITE}/window-tinting/`, core: true },
  { name: "Auto Detailing", core: false }, // no page filed on the service: found by its keywords below
];
const keywords = [
  { query: "auto detailing naples", pageUrl: `${SITE}/auto-detailing/`, status: "active" },
  { query: "car detailing naples fl", pageUrl: `${SITE}/auto-detailing/`, status: "active" },
  { query: "ceramic coating estero", pageUrl: `${SITE}/area-we-serve/estero-fl/`, status: "active" },
  { query: "boat detailing naples", pageUrl: `${SITE}/marine-detailing/`, status: "active" },
];
const idx = buildClientIndex({ home: `${SITE}/`, sitePages, services, keywords });
const m = (url: string, anchors: string[] = []) => matchClientPage({ url, anchors }, idx);

// --- the service ---------------------------------------------------------------------------------------------------------------------
{
  const r = m("https://ap3-ppf.com/ceramic-coating/");
  assert.equal(r.url, `${SITE}/ceramic-coating/`);
  assert.deepEqual([r.by, r.home, r.from], ["service", false, "slug"]);
  assert.equal(m("https://rival.com/ceramic-coatings-naples-fl/?utm=x").url, `${SITE}/ceramic-coating/`, "a city the client has no page for: the service page");
  assert.equal(m("https://rival.com/window-tint/").url, `${SITE}/window-tinting/`, "window tint → the tint page (a synonym)");
  assert.equal(m("https://rival.com/car-window-tinting-services/").url, `${SITE}/window-tinting/`, "fillers (services) are dropped");
  assert.equal(m("https://rival.com/clear-bra/").url, `${SITE}/paint-protection-film/`, "clear bra → the PPF page");
  assert.equal(m("https://rival.com/xpel-ppf/").url, `${SITE}/paint-protection-film/`, "a brand modifier changes nothing");
  assert.equal(m("https://rival.com/services/boat-detailing").url, `${SITE}/marine-detailing/`, "a service with no Services page: the site page of that service");
  ok("a competitor's service slug → the client's page for that service (Services' page, else its keywords' page, else a site page)");
}
{
  const r = m("https://rival.com/auto-detailing/");
  assert.equal(r.url, `${SITE}/auto-detailing/`, "a service with no page filed: the page its tracked keywords aim at");
  assert.equal(m("https://rival.com/about-us/").home, true);
  ok("a service filed with no page falls back to the page its tracked keywords aim at");
}

// --- a city ----------------------------------------------------------------------------------------------------------------------------
{
  const r = m("https://rival.com/locations/estero-fl/");
  assert.equal(r.url, `${SITE}/area-we-serve/estero-fl/`);
  assert.deepEqual([r.by, r.city, r.service], ["city", "Estero", undefined]);
  const s = m("https://rival.com/bonita-springs/ceramic-coating/");
  assert.equal(s.url, `${SITE}/area-we-serve/bonita-springs-fl/ceramic-coatings/`, "service + city → that city's service page");
  assert.deepEqual([s.by, s.city, s.service], ["service-city", "Bonita Springs", "Ceramic Coating"]);
  const c = m("https://rival.com/bonita-springs-window-tint/");
  assert.equal(c.url, `${SITE}/area-we-serve/bonita-springs-fl/`, "a city with no page for that service: the city page, never the service page");
  assert.deepEqual([c.by, c.service], ["city", "Car Window Tinting"]);
  assert.match(c.reason, /no car window tinting page for it/);
  ok("a city in the slug → that city's location page; service + city → the city's page for that service when it has one");
}

// --- the anchor --------------------------------------------------------------------------------------------------------------------------
{
  const r = m("https://rival.com/p/8841", ["Ceramic coating in Naples", "click here"]);
  assert.equal(r.url, `${SITE}/ceramic-coating/`);
  assert.equal(r.from, "anchor");
  assert.match(r.reason, /read from the anchor/);
  assert.equal(m("https://rival.com/p/8841", ["Estero window tint"]).url, `${SITE}/area-we-serve/estero-fl/`);
  assert.equal(m("https://rival.com/ceramic-coating/", ["window tinting"]).url, `${SITE}/ceramic-coating/`, "the slug wins over the anchor");
  ok("a slug that names nothing is read from the anchor; a slug that names a service wins over its anchor");
}

// --- home, blog, nothing --------------------------------------------------------------------------------------------------------------
{
  for (const url of ["https://rival.com/", "https://www.rival.com", "https://rival.com/index.html", "https://rival.com/?utm_source=x"]) {
    const r = m(url, ["ceramic coating"]);
    assert.deepEqual([r.url, r.home, r.by], [`${SITE}/`, true, "home"], url);
    assert.match(r.reason, /^home \(no matching page\)/);
  }
  const blog = m("https://rival.com/blog/how-long-does-ceramic-coating-last/", ["ceramic coating"]);
  assert.deepEqual([blog.home, blog.url], [true, `${SITE}/`], "a blog post never matches a service, whatever its slug and anchor say");
  assert.equal(m("https://rival.com/2024/05/ppf-vs-ceramic/").home, true, "a dated post is a blog post");
  assert.equal(m("https://rival.com/news/").home, true);
  assert.equal(m("https://rival.com/contact-us/").home, true, "unknown page");
  assert.equal(m("https://rival.com/p/8841", ["click here"]).home, true, "unknown slug, anchor says nothing");
  assert.equal(isBlogPath("https://rival.com/blog/x"), true);
  assert.equal(isBlogPath("https://rival.com/ceramic-coating/"), false);
  ok("the competitor's home page, a blog post, or nothing found → your home page, marked \"home (no matching page)\"");
}

// --- a client with nothing set up ---------------------------------------------------------------------------------------------------
{
  const bare = buildClientIndex({ home: SITE, sitePages: [], services: [], keywords: [] });
  const r = matchClientPage({ url: "https://rival.com/ceramic-coating/" }, bare);
  assert.deepEqual([r.home, r.url], [true, SITE], "no pages known: the home page, never an invented URL");
  // A client service of its own kind, not a known label.
  const own = buildClientIndex({ home: `${SITE}/`, sitePages: [], services: [{ name: "Headlight Restoration", url: `${SITE}/headlights/` }], keywords: [] });
  assert.equal(matchClientPage({ url: "https://rival.com/headlight-restoration/" }, own).url, `${SITE}/headlights/`);
  ok("no pages known → home; a service of the client's own kind matches by its name");
}

// --- one gap row ------------------------------------------------------------------------------------------------------------------------
{
  const row = gapRowPages(
    [
      { domain: "ap3-ppf.com", links: 4, pageCount: 7, pagesKnown: true, pages: [{ url: "https://ap3-ppf.com/ceramic-coating/", links: 3, anchors: [{ anchor: "ceramic coating naples", links: 2 }, { anchor: "AP3", links: 1 }] }, { url: "https://ap3-ppf.com/", links: 1, anchors: [{ anchor: "AP3 PPF", links: 1 }] }] },
      { domain: "rival2.com", links: 2, pagesKnown: false, refdomainsOnly: true },
      { domain: "rival3.com", links: 1, pagesKnown: false },
    ],
    idx,
  );
  console.log("\n  sample gap row (a site that links to three competitors):");
  for (const p of row.pages) console.log(`    ${p.competitor}: ${p.shown} (${p.links} link${p.links === 1 ? "" : "s"}; ${p.anchors.join(" · ")}) → ${p.match.home ? "home (no matching page)" : p.match.path}  [${p.match.reason}]`);
  for (const u of row.unknown) console.log(`    ${u.competitor}: ${u.why}`);
  console.log(`    more pages: ${row.more}; Plan a link aims at ${row.plan.match.url}\n`);
  assert.deepEqual(row.pages.map((p) => [p.shown, p.match.path]), [["ap3-ppf.com/ceramic-coating/", "/ceramic-coating/"], ["ap3-ppf.com/", "/"]]);
  assert.equal(row.more, 5, "7 pages, 2 listed");
  assert.deepEqual(row.unknown, [{ competitor: "rival2.com", why: UNKNOWN_REFDOMAINS }, { competitor: "rival3.com", why: UNKNOWN_NO_TARGET }]);
  assert.equal(row.plan.match.url, `${SITE}/ceramic-coating/`, "Plan a link aims at the first page that matched something, not the home page");
  assert.equal(row.plan.from?.competitor, "ap3-ppf.com");
  const onlyHome = gapRowPages([{ domain: "a.com", links: 1, pages: [{ url: "https://a.com/", links: 1 }] }], idx);
  assert.equal(onlyHome.plan.match.home, true);
  const nothing = gapRowPages([{ domain: "a.com", links: 1, refdomainsOnly: true }], idx);
  assert.deepEqual([nothing.pages.length, nothing.plan.match.home, nothing.plan.from], [0, true, null], "a referring-domains report: no page, never guessed; the plan stays on the home page");
  assert.equal(displayPage("https://www.ap3-ppf.com/ceramic-coating/?utm=1"), "ap3-ppf.com/ceramic-coating/");
  assert.equal(displayPage("https://ap3-ppf.com"), "ap3-ppf.com/");
  ok("a gap row: each competitor page with its match, \"+N more\", unknown pages said plainly, and the page Plan a link aims at");
}
