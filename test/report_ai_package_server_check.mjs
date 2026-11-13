// Fix 11 (AI only for Foundation, Clarity and Growth) and Fix 10 (more "Progress We Made For You" lines), on a real throwaway server with seeded data.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_ai_package_server_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { dayAt, project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOV = "2026-11", OCT = "2026-10";
const srv = await startThrowawayServer({ beforeStart: seedStores });
const AI_WORDS = [/ChatGPT/, /Gemini/, /AI answers/, /AI tools/, /AI box/, /AI Mode/, /AI search/, /Google's AI/, /\bAI\b/];
const body = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ");
const withoutNote = (html) => body(html).replace(/<section id="note"[\s\S]*?<\/section>/, " ");
const visible = (html) => withoutNote(html).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/\s+/g, " ");
const aiHits = (html) => AI_WORDS.filter((re) => re.test(visible(html))).map(String);
try {
  const p = project({ startedOn: "2026-09-01", startedAt: Date.parse("2026-09-01T00:00:00Z") });
  const v = vault(p);
  const done = (id, kind, title, extra = {}) => ({ id, projectId: "c1", kind, title, status: "done", doneOn: "2026-11-05", createdAt: 1, updatedAt: 1, ...extra });
  const doneOct = (id, kind, title, extra = {}) => done(id, kind, title, { doneOn: "2026-10-08", ...extra });
  v.trackedKeyword = [
    { id: "c1|ceramic coating naples", projectId: "c1", query: "ceramic coating naples", status: "active", addedAt: 1, location: "Naples, FL", tier: "money" },
    { id: "c1|window tint naples", projectId: "c1", query: "window tint naples", status: "active", addedAt: 1, location: "Naples, FL", tier: "money" },
  ];
  v.workItem = [
    // November: every Fix 10 kind, with no client line of its own
    done("n-blog", "blog", "Window tint laws in New York"),
    done("n-loc", "location-page", "Location page for Estero"),
    done("n-svc", "service-page", "Ceramic coating page", { targetService: "Ceramic Coating" }),
    done("n-sch", "schema", "Add LocalBusiness schema"),
    done("n-int", "internal-links", "Link service pages"),
    done("n-red", "redirect", "Redirect old tint page"),
    done("n-ai1", "ai-sources", "Which sites AI tools cite"),
    done("n-ai2", "ai-compare", "AI vs rivals"),
    done("n-faq", "faq", "FAQ for tint page"),
    done("n-cat", "gmb-categories", "Update categories"),
    done("n-pho", "gmb-photos", "Photos"),
    done("n-pos1", "gmb-post", "Post 1"),
    done("n-pos2", "gmb-post", "Post 2", { doneOn: "2026-11-09" }),
    done("n-map", "map-report", "Local area map report"),
    // A work item with the old-style AI line (live data has one), and one planned item that must never print as done
    done("n-old-ai", "audit", "AI review", { clientLine: "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop.", dedupeKey: "2026-10-oct-work-ai-review" }),
    { id: "n-plan", projectId: "c1", kind: "blog", title: "Plan a blog about wraps", status: "planned", plannedFor: NOV, createdAt: 1, updatedAt: 1 },
    // October
    doneOct("o-ai", "audit", "AI review", { clientLine: "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop.", dedupeKey: "2026-10-oct-work-ai-review" }),
    doneOct("o-sch", "schema", "Add schema"),
    doneOct("o-map", "map-report", "Map report"),
  ];
  assert.equal((await srv.putVault(v)).status, 200);
  const api = (m, p2, b) => srv.app(m, p2, b);

  async function applyJson(route, bodyIn) {
    const dry = await api("POST", route, { ...bodyIn, dryRun: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.body));
    const done2 = await api("POST", route, { ...bodyIn, dryRun: false, previewToken: dry.body.previewToken });
    assert.equal(done2.status, 200, JSON.stringify(done2.body));
    return done2.body;
  }
  const makePackage = async (name, terms = {}) => (await applyJson("/api/packages", { name, reportType: "full", allowances: {}, ...terms })).after.id;
  let nextDay = 11;
  const assign = (packageId, extra = {}) => applyJson("/api/client-package", { client: "c1", packageId, startDate: `2026-11-${String(nextDay++).padStart(2, "0")}`, ...extra });
  const build = async (month) => {
    const r = await api("POST", `/api/reports/build?client=c1&month=${month}`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 600));
    return r.body.report;
  };
  const htmlOf = (r) => r.html ?? r.page ?? "";

  // --- no package assigned: AI off ("Package not set" = off, with the existing internal warning) ---
  const noPkg = await build(NOV);
  assert.equal(noPkg.report.clientPackage.state, "not-set");
  assert.equal(noPkg.report.clientPackage.aiInReport, false);
  assert.deepEqual(aiHits(htmlOf(noPkg)), [], "a client with no package set has no AI in the report");
  ok("Package not set: no AI in the report");

  // --- Level 2: AI off, in October (package not started yet) and in November ---
  const level2 = await makePackage("Level 2", { scope: "maps-website", allowances: { blogs: 1, locationPages: 1 } });
  await assign(level2);
  const octL2 = await build(OCT);
  assert.equal(octL2.report.clientPackage.state, "not-started", "October is before the package's start date");
  assert.equal(octL2.report.clientPackage.aiInReport, false);
  assert.deepEqual(aiHits(htmlOf(octL2)), [], "October: AI rule applies before the start date");
  assert.doesNotMatch(visible(htmlOf(octL2)), /Tracked how often/, "the old AI work line is not on the October page");
  assert.match(visible(htmlOf(octL2)), /Updated your website's business details/, "October still shows the Fix 10 schema line (other rules wait, nothing is removed)");
  ok("Level 2, October: zero AI words; the other package rules still wait for the start date");

  const novL2 = await build(NOV);
  assert.equal(novL2.report.clientPackage.aiInReport, false);
  assert.deepEqual(aiHits(htmlOf(novL2)), [], "Level 2 November: zero AI words");
  const textL2 = visible(htmlOf(novL2));
  assert.match(textL2, /Search visibility/);
  assert.doesNotMatch(textL2, /Blends your Google, map and AI/);
  assert.match(textL2, /Blends your Google and map results|Search visibility/);
  ok("Level 2, November: zero AI words");

  // Fix 10 lines
  for (const re of [
    /Published a new blog post: Window tint laws in New York\./,
    /Launched a new location page for Estero\./,
    /Optimized your ceramic coating page: headings, content and internal links\./,
    /Updated your website's business details so Google reads your services and locations correctly\./,
    /Connected your service and location pages with stronger internal links\./,
    /Fixed broken pages and redirects so visitors and Google reach the right page\./,
    /Updated your Google listing categories and services\./,
    /Added new photos of your work to your Google listing\./,
    /Published weekly updates on your Google listing\./,
    /Delivered your visual local area map report\./,
    /Added questions and answers to your service pages\./,
  ]) assert.match(textL2, re, String(re));
  for (const re of [/Identified the websites AI tools cite/, /Compared how often AI tools name you/, /answer-style content/, /Plan a blog about wraps/, /Published a new blog post: Plan/]) assert.doesNotMatch(textL2, re, `Level 2 never reads ${re}`);
  ok("Level 2: every Fix 10 line prints from done work; AI lines and planned work never print");

  // --- Clarity (follows its name), explicit settings win ---
  const clarity = await makePackage("Clarity", { scope: "full" });
  await assign(clarity);
  const novC = await build(NOV);
  assert.equal(novC.report.clientPackage.aiInReport, true);
  assert.equal(novC.report.clientPackage.aiInReportBasis, "name");
  const textC = visible(htmlOf(novC));
  assert.match(textC, /Do AI tools name your shop\?/);
  assert.match(textC, /AI answers/);
  assert.match(textC, /Identified the websites AI tools cite/);
  assert.match(textC, /Compared how often AI tools name you/);
  assert.match(textC, /Prepared answer-style content \(FAQs\)/);
  assert.match(textC, /Blends your Google, map and AI results|Search visibility/);
  ok("Clarity: every AI part kept");

  const growth = await makePackage("Growth", { scope: "full" });
  await assign(growth);
  assert.equal((await build(NOV)).report.clientPackage.aiInReport, true);
  const foundation = await makePackage("Foundation", { scope: "maps-website" });
  await assign(foundation);
  const novF = await build(NOV);
  assert.equal(novF.report.clientPackage.aiInReport, true);
  assert.match(visible(htmlOf(novF)), /Do AI tools name your shop\?/);
  ok("Growth and Foundation: AI kept");

  const l3 = await makePackage("Level 3", { scope: "maps-website", aiInReport: true });
  await assign(l3);
  assert.equal((await build(NOV)).report.clientPackage.aiInReport, true, "an explicit 'on' wins over the name");
  const clarityOff = await makePackage("Clarity Lite", { scope: "full", aiInReport: false });
  await assign(clarityOff);
  const novOff = await build(NOV);
  assert.equal(novOff.report.clientPackage.aiInReport, false, "an explicit 'off' wins");
  assert.deepEqual(aiHits(htmlOf(novOff)), []);
  ok("an explicit AI in report setting wins over the package name");

  // --- Level 1 (Google Maps only): website lines leave Progress We Made For You from November ---
  const l1 = await makePackage("Level 1", { scope: "maps-only", allowances: { gbpPostsPerWeek: 1 } });
  await assign(l1);
  const novL1 = await build(NOV);
  const work1 = visible(htmlOf(novL1));
  assert.deepEqual(aiHits(htmlOf(novL1)), []);
  assert.doesNotMatch(work1, /Published a new blog post|Launched a new location page|Optimized your|business details so Google|stronger internal links|Fixed broken pages/);
  assert.match(work1, /Updated your Google listing categories and services\./);
  assert.match(work1, /Added new photos of your work/);
  ok("Level 1: website lines are out of Progress We Made For You; Google listing lines stay");

  // --- the package list and the read tools say the AI answer ---
  const one = (await api("GET", "/api/client-package?client=c1&month=2026-11")).body;
  assert.equal(one.aiInReport, false);
  const list = (await api("GET", "/api/packages")).body.packages;
  assert.ok(list.find((x) => x.name === "Level 3").aiInReport === true);
  ok("package reads carry the AI in report answer");
} finally {
  await srv.stop();
}
console.log("report_ai_package_server_check: passed");
