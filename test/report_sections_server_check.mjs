// The Business Profile and phone rankings in a monthly report, read from REAL stores on a throwaway server (docs/REPORT-BRAND.md, round 3): seeded Maps checks, a computer and
// a phone Google check, reviews and posts of the client and its top 3, profile snapshots; the report is built through the MCP like the server's own monthly job. Nothing is
// bought: every read is of what is stored. Run: node test/report_sections_server_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PW = "sections check";
const DAY = 86_400_000;
// A day in the middle of last month's... no: "now" is fine, the report is for the month of yesterday (the seeded checks are all inside it).
const NOW = Date.now();
const yesterday = NOW - DAY;
const month = new Date(yesterday).toISOString().slice(0, 7);
const monthStart = Date.parse(`${month}-01T00:00:00Z`);
const inMonth = (n) => Math.min(yesterday, monthStart + n * DAY);
const P = { id: "p-sec", name: "Sections Detailer", domain: "sections-detailer.invalid", cities: ["Naples"], homePoint: { cid: "me", lat: 26.1, lng: -81.8 }, startedOn: new Date(monthStart - 60 * DAY).toISOString().slice(0, 10), createdAt: 1, updatedAt: 1, reportingClassification: { status: "seo", source: "test" } };
const KW = ["ceramic coating naples", "window tint naples"];
const biz = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, category: "Auto detailing service", ratingValue: 4.8, ratingVotes: 100, totalPhotos: 40, ...o });
const items = [biz(1, "Rival One", "r1", { domain: "rival1.invalid" }), biz(2, "Rival Two", "r2", { domain: "rival2.invalid" }), biz(3, "Rival Three", "r3", { domain: "rival3.invalid" }), biz(4, "Sections Detailer", "me", { domain: "sections-detailer.invalid" })];
const organic = (pos) => [...Array.from({ length: pos - 1 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.invalid` })), { type: "organic", rankGroup: pos, domain: "sections-detailer.invalid", url: "https://sections-detailer.invalid/x/" }];

const srv = await startThrowawayServer({
  password: PW,
  async beforeStart(stateDir) {
    const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    assert.ok(m.ok, m.reason);
    const s = m.store;
    KW.forEach((k, i) => {
      s.addCheck({ id: `m${i}`, projectId: P.id, keyword: k, kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: inMonth(20), items }, "schedule");
      s.addCheck({ id: `od${i}`, projectId: P.id, keyword: k, kind: "organic", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: inMonth(20), items: organic(6 + i) }, "schedule");
      s.addCheck({ id: `op${i}`, projectId: P.id, keyword: k, kind: "organic", locationName: "Naples,Florida,United States", device: "mobile", depth: 20, checkedAt: inMonth(20), items: organic(9 + i) }, "schedule");
    });
    // reviews and posts of the client and its top 3, dated in the month
    // (one old review each, so the stored reviews reach back past the start of the month: only then is "new reviews in the month" a count)
    const rv = (n, answered, who) => [{ reviewId: `${who}-old`, rating: 5, at: monthStart - 40 * DAY }, ...Array.from({ length: n }, (_, i) => ({ reviewId: `${who}-${i}`, rating: 5, at: inMonth(10) + i, ...(i < answered ? { ownerAnswer: "Thanks!", ownerAt: inMonth(11) } : {}) }))];
    s.addReviews(P.id, "me", rv(4, 3, "me"), NOW);
    s.addReviews(P.id, "r1", rv(9, 9, "r1"), NOW);
    s.addReviews(P.id, "r2", rv(2, 1, "r2"), NOW);
    s.addReviews(P.id, "r3", rv(1, 0, "r3"), NOW);
    s.addPosts(P.id, "r1", Array.from({ length: 5 }, (_, i) => ({ postId: `p${i}`, at: inMonth(5) + i })), NOW);
    // the profile's daily history: two months
    s.putProfile(P.id, "me", yesterday - 35 * DAY, { rating: 4.9, reviews: 90, totalPhotos: 30 });
    s.putProfile(P.id, "me", yesterday, { rating: 4.8, reviews: 100, totalPhotos: 40 });
    s.close();
  },
});

try {
  const seed = {
    project: [P], workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkAction: [],
    trackedKeyword: KW.map((q, i) => ({ id: `tk${i}`, projectId: P.id, query: q, status: "active", location:"Naples,Florida,United States", tier: i === 0 ? "money" : "supporting", createdAt: 1, updatedAt: 1 })),
    servicePage: [], sitePage: [], reportAgency: [],
  };
  assert.equal((await srv.putVault(seed)).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "sections-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name}: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };
  assert.equal((await srv.app("POST",`/api/reports/prefs?client=${P.id}`,{prefs:{settings:{device:"both"}}})).status,200,"fixture explicitly asks for its two recorded devices");
  await call("build_client_report", { project: P.id, month });
  const rep = await call("client_report", { project: P.id, month, includeHtml: true });

  // rankings: the computer and the phone, the main search first, the start of the work
  const rk = rep.report.rankings;
  assert.ok(rk, "rankings are in the report");
  const ceramic = rk.keywords.find((k) => k.keyword === "ceramic coating naples");
  // Since 2026-11-13 every client report shows phone ranks only, as "Google": a saved "both" is ignored.
  assert.equal(ceramic.google.end, 9, "the phone check is the Google column");
  assert.equal(ceramic.phone, undefined, "no separate phone column");
  assert.equal(ceramic.tier, 1, "a money search is a main search");
  assert.equal(rk.keywords.find((k) => k.keyword === "window tint naples").tier, 2);
  assert.equal(rk.summary.phone, undefined, "no separate phone summary");
  // Plain-words layout (2026-11-09): one "Google" column and one "Google map" column, no device-labelled columns. Here the recorded Computer check (#6) is the number shown, and the phone check (#9) never stands in for it.
  const rankSec = rep.html.match(/<section id="rank-sec"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(rankSec.replace(/<[^>]+>/g, " "), /Search\s+Google\s+Google map\s+Note[\s\S]*ceramic coating naples\s+#9\s+#4/, "the rankings table shows the phone position (as plain Google) and the map position");
  assert.doesNotMatch(rankSec, /#6\b/, "the computer position is not shown when a phone check exists");
  assert.doesNotMatch(rankSec, /\b(phone|computer|mobile|desktop)\b/i, "no device words in the rankings table");

  // the Business Profile: the client against the top 3, from the stored reviews and posts
  const g = rep.report.gbp;
  assert.ok(g, "the Business Profile part is built from the stores");
  const me = g.businesses.find((x) => x.isYou);
  assert.equal(me.name, "Sections Detailer");
  assert.equal(me.newReviews,null,"new-review data stays suppressed while its source repair is unverified");
  assert.deepEqual(me.replies, { answered: 3, of: 5 }, "answered of every stored review (the old one has no reply)");
  const r1 = g.businesses.find((x) => x.name === "Rival One");
  assert.equal(r1.newReviews,null);
  assert.deepEqual(r1.posts?.month, 5, "a rival's posts in the month, from the posts stored for it");
  assert.equal(me.posts, null, "the client's own posts were never read: not a made-up zero");
  assert.deepEqual(g.history.map((h) => h.reviews), [90, 100], "the profile's history, one point per month");
  assert.match(rep.html, /Your Google listing/);
  assert.match(rep.html, /Business[\s\S]*Rating[\s\S]*Reviews/,"the v2 listing comparison is visibly rendered");
  // Fix 15: a figure the reads did not give is left blank (never a zero, never "Not available yet"); a column nobody has data for is not printed.
  assert.doesNotMatch(rep.html, /Not available yet/);
  assert.match(rep.html, /<th class="n">Reviews you replied to<\/th>/, "Fix 13: the owner's replies, named as the owner's");
  assert.doesNotMatch(rep.html, /<th[^>]*>(?:Posts|Photos added)<\/th>/, "the work-volume guard empties every post and photo number, so the two columns are not printed (never a column of blanks)");
  assert.ok(!rep.html.includes("—"));
  assert.doesNotMatch(rep.html.replace(/<style[\s\S]*?<\/style>/g, ""), /\bcid\b|SERP|\bCTR\b/);
  ok("a monthly report built on the server from real stores: computer and phone positions, main search first, the Business Profile against the top 3 (reviews, replies as X of Y, posts), history; a read with nothing behind it is left out, never zero");
} finally {
  await srv.stop();
}
console.log("report_sections_server_check: all passed");
