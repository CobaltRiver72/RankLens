// The Business Profile extras' MCP tools end to end: a REAL server on a throwaway state directory with seeded Maps checks, a real MCP client, and
// DataForSEO answered by a local stand-in (test/lib/fakeGbpxFetch.mjs): nothing real is reached, nothing can be bought. For each tool: the stored read,
// the dry run that calls and writes nothing, the confirmed write or read. Run: node test/gbp_extras_mcp_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const log = (...a) => console.log(...a);
const PW = "gbpx mcp check";
const FAKE = fileURLToPath(new URL("./lib/fakeGbpxFetch.mjs", import.meta.url));
const LOGFILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-gbpx-")), "outbound.jsonl");
fs.writeFileSync(LOGFILE, "");
const outbound = () => fs.readFileSync(LOGFILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !/user_data/.test(r.url));
const DAY = 86_400_000;
const P = { id: "p-gbpx-1", name: "Extras Detailer", domain: "extras-detailer.invalid", cities: ["Naples", "Estero"], homePoint: { cid: "me", lat: 26.1, lng: -81.8 }, createdAt: 1, updatedAt: 1 };
const KW = ["ceramic coating naples", "window tint naples"];
const biz = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, category: "Auto detailing service", ratingValue: 4.8, ratingVotes: 100, totalPhotos: 40, ...o });

const srv = await startThrowawayServer({
  password: PW,
  env: { DATAFORSEO_LOGIN: "fake-login", DATAFORSEO_PASSWORD: "fake-password", GBPX_FAKE_LOG: LOGFILE, NODE_OPTIONS: `--import ${FAKE}` },
  async beforeStart(stateDir) {
    const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    assert.ok(m.ok, m.reason);
    const items = [
      biz(1, "Best Ceramic Coating Naples FL | Cheap Tint Near Me", "s1", { domain: "joesglass.invalid", address: "5 Oak Rd, Naples, FL 34102" }),
      biz(2, "Rival One", "r1", { domain: "rival1.invalid", phone: "(239) 555-0142", address: "9 Bay Blvd, Naples, FL" }),
      biz(3, "Rival One Detailing", "r2", { phone: "239-555-0142", address: "10 Gulf Dr, Naples, FL" }),
      biz(4, "So Fresh Extras", "me", { domain: "extras-detailer.invalid", phone: "(239) 555-0100", address: "100 Main St, Naples, FL" }),
      biz(5, "Third Rival", "r3", { domain: "rival3.invalid" }),
    ];
    KW.forEach((k, i) => m.store.addCheck({ id: `m${i}`, projectId: P.id, keyword: k, kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: Date.now() - DAY, items }, "schedule"));
    m.store.close();
  },
});

const seed = {
  project: [P],
  workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkAction: [],
  trackedKeyword: KW.map((q, i) => ({ id: `tk${i}`, projectId: P.id, query: q, status: "active", tier: "money", createdAt: 1, updatedAt: 1 })),
  servicePage: [{ id: "sv1", projectId: P.id, name: "Ceramic Coating", keywords: ["ceramic coating"], createdAt: 1, updatedAt: 1 }],
  sitePage: [],
};

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  process.env.RANKLENS_GBPX_POLL_MS = "200";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "gbpx-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 3000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 900)}`);
  return body;
}
const stats = async () => (await srv.app("GET", "/api/gbpx/status")).body.store;

try {
  assert.equal((await srv.putVault(seed)).status, 200);
  await connectMcp();
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["gbp_spam", "set_listing_not_spam", "gbp_review_race", "save_review_reply_draft", "gbp_posts_photos", "gbp_profile_checklist", "set_profile_checklist_item", "gbp_other_sites", "gbp_extras_read", "set_gbp_extras_switch"]) assert.ok(names.includes(n), `${n} is registered`);

  log("\n1. gbp_spam: the evidence, the positions, where the owner reports");
  const spam = await call("gbp_spam", { project: P.id });
  assert.equal(spam.label, "evidence-not-a-decision");
  const stuffed = spam.findings.find((f) => f.cid === "s1");
  assert.equal(stuffed.level, "likely");
  assert.match(stuffed.holdsOnYourKeywords, /#1 on ceramic coating naples/);
  assert.equal(stuffed.googleMapsListing, "https://www.google.com/maps?cid=s1");
  assert.match(stuffed.howToReport, /never send a report/);
  assert.ok(spam.findings.some((f) => f.cid === "r1" && f.signs.some((s) => s.kind === "duplicate")), "the same phone on two listings");
  assert.ok(!spam.findings.some((f) => f.cid === "me"), "the client is not judged");
  assert.equal(outbound().length, 0, "reading it called DataForSEO for nothing");

  log("2. set_listing_not_spam: dry run first, then kept");
  const before = await stats();
  const dry = await call("set_listing_not_spam", { project: P.id, cid: "s1", notSpam: true });
  assert.equal(dry.wrote, false);
  assert.deepEqual(await stats(), before);
  const dry2 = await call("set_listing_not_spam", { project: P.id, cid: "s1", notSpam: true, confirm: true, dryRun: true });
  assert.equal(dry2.wrote, false);
  const mark = await call("set_listing_not_spam", { project: P.id, cid: "s1", notSpam: true, confirm: true, note: "the owner knows him" });
  assert.equal(mark.wrote, true);
  const spam2 = await call("gbp_spam", { project: P.id });
  assert.ok(spam2.findings.find((f) => f.cid === "s1").notSpam, "it stays, marked");
  assert.equal(spam2.counts.markedNotSpam, 1);
  await call("set_listing_not_spam", { project: P.id, cid: "s1", notSpam: false, confirm: true });
  assert.equal((await stats()).marks, 2, "the mark and the un-mark are both kept");

  log("3. gbp_review_race and gbp_posts_photos: nothing stored yet, said so; the price of reading it");
  const race = await call("gbp_review_race", { project: P.id });
  assert.deepEqual(race.rivals.map((r) => r.cid).sort(), ["r1", "r2", "s1"], "whoever holds the top of the Maps results, spam suspect or not");
  assert.equal(race.rivals.length, 3);
  assert.ok(race.notReadYet.length === 3, "no reviews stored for the rivals: not read, not zero");
  const pp = await call("gbp_posts_photos", { project: P.id });
  assert.equal(pp.you.postsRead, false);
  const dryRead = await call("gbp_extras_read", { project: P.id, feature: "reviews" });
  assert.equal(dryRead.dryRun, true);
  assert.equal(dryRead.wrote, false);
  assert.equal(dryRead.plan.businesses.length, 4, "the client and the top 3");
  assert.match(dryRead.summary, /\$0\.\d+/);
  assert.equal(outbound().length, 0, "a dry run asked DataForSEO nothing");

  log("4. set_gbp_extras_switch: off until turned on; only the price without confirm");
  const sw = await call("set_gbp_extras_switch", { project: P.id, feature: "posts", on: true });
  assert.equal(sw.dryRun, true);
  assert.ok(sw.monthlyUsd > 0);
  assert.equal((await srv.app("GET", `/api/gbpx/switches?client=${P.id}`)).body.switches.posts.on, false);
  const swQuote = await call("set_gbp_extras_switch", { project: P.id, feature: "reviews", on: true });
  assert.ok(swQuote.confirmToken, "the preview carries the server's signed quote of the month");
  const swBare = await call("set_gbp_extras_switch", { project: P.id, feature: "reviews", on: true, confirm: true });
  assert.equal(swBare.wrote, false, "confirm: true without the token only answers with the quote");
  assert.equal((await srv.app("GET", `/api/gbpx/switches?client=${P.id}`)).body.switches.reviews.on, false);
  const swOn = await call("set_gbp_extras_switch", { project: P.id, feature: "reviews", on: true, confirm: true, confirmToken: swQuote.confirmToken });
  assert.equal(swOn.wrote, true);
  assert.equal((await srv.app("GET", `/api/gbpx/switches?client=${P.id}`)).body.switches.reviews.on, true);
  const swOff = await call("set_gbp_extras_switch", { project: P.id, feature: "reviews", on: false });
  assert.equal(swOff.wrote, true);
  assert.equal(outbound().length, 0, "switching asked DataForSEO nothing");

  log("5. gbp_extras_read other-sites: confirmed, asked by cid, stored, read back");
  const readQuote = await call("gbp_extras_read", { project: P.id, feature: "other-sites" });
  assert.ok(readQuote.confirmToken);
  assert.equal((await call("gbp_extras_read", { project: P.id, feature: "other-sites", confirm: true })).dryRun, true, "no token, nothing bought");
  assert.equal(outbound().filter((r) => r.method === "POST").length, 0);
  const read = await call("gbp_extras_read", { project: P.id, feature: "other-sites", confirm: true, confirmToken: readQuote.confirmToken });
  assert.equal(read.wrote, true, JSON.stringify(read).slice(0, 500));
  assert.match(read.summary, /spent \$0\.012/, "four businesses at $0.003 each: the responses' own cost");
  const asked = outbound().filter((r) => r.method === "POST");
  assert.ok(asked.every((r) => r.url.endsWith("/extended_reviews/task_post")));
  assert.deepEqual(asked[0].body.map((t) => t.cid).sort(), ["me", "r1", "r2", "s1"]);
  const other = await call("gbp_other_sites", { project: P.id });
  assert.deepEqual(other.sites, ["Yelp"]);
  assert.equal(other.businesses.find((b) => b.you).bySite[0].reviews, 2);
  assert.equal(other.businesses.find((b) => b.you).googleReviewsThatCameWithThem, 1);

  log("6. checklist, tick and a reply draft");
  const cl = await call("gbp_profile_checklist", { project: P.id });
  assert.equal(cl.top3.length, 3);
  const line = cl.lines.find((l) => l.group === "Products");
  assert.ok(line, "the products line is always there");
  assert.equal(line.clientHas, null);
  const tickDry = await call("set_profile_checklist_item", { project: P.id, key: "products", done: true });
  assert.equal(tickDry.wrote, false);
  await call("set_profile_checklist_item", { project: P.id, key: "products", done: true, confirm: true });
  const cl2 = await call("gbp_profile_checklist", { project: P.id });
  assert.equal(cl2.lines.find((l) => l.key === "products").ownerTicked, true);
  const dr = await call("save_review_reply_draft", { project: P.id, reviewId: "me-r1", text: "Thank you, we loved working on your car!", dryRun: true });
  assert.equal(dr.wrote, false);
  const dr2 = await call("save_review_reply_draft", { project: P.id, reviewId: "me-r1", text: "Thank you, we loved working on your car!" });
  assert.equal(dr2.posted, false);
  assert.equal((await stats()).drafts, 1);
  log("\ngbp_extras_mcp_check: all passed");
} finally {
  await srv.stop();
}
process.exit(0);
