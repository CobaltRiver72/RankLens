// MCP session B, §9: the Source Library gap, the citation plan and the link Action Queue, end to end. A REAL server on a throwaway
// state directory with a made-up client and library, and a real MCP client. Nothing touches a real vault.
// Run: node test/mcp_citations_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const PW = "citations check";
const srv = await startThrowawayServer({ password: PW });

const P1 = { id: "p-cit-1", name: "Citation Test Tint", client: null, domain: "cit-tint.invalid", industry: ["window-tint"], createdAt: 1, updatedAt: 1 };
const P2 = { id: "p-cit-2", name: "Second Cit Shop", client: "https://second-cit.invalid/", industry: [], createdAt: 1, updatedAt: 1 };

const src = (id, domainKey, name, extra = {}) => ({ id, domainKey, name, category: "citation", appliesTo: "both", industryTags: ["universal"], priority: "core", origin: "seed", active: true, createdAt: 1, updatedAt: 1, ...extra });
const library = [
  src("s-yelp", "yelp.com", "Yelp", { priority: "must-have", submitUrl: "https://biz.yelp.com/claim", free: true }),
  src("s-yp", "yellowpages.com", "Yellow Pages", { aliases: ["yp.com"], priority: "core" }),
  src("s-tint", "tintingsource.com", "Tinting Source", { category: "industry", industryTags: ["window-tint"], priority: "recommended", homepageUrl: "https://tintingsource.com/" }),
  src("s-bbb", "bbb.org", "Better Business Bureau", { category: "review", priority: "recommended", free: false }),
  src("s-pr", "pr-wire.example", "PR Wire", { category: "pr", priority: "optional" }),
  src("s-old", "archived.example", "Archived Source", { active: false }),
  src("s-roof", "roofing-only.example", "Roofing Only", { industryTags: ["roofing"] }),
];

const row = (n, importId, p, srcUrl, target, extra = {}) => {
  const srcKey = srcUrl.replace(/^https:\/\/(www\.)?/, "");
  const host = srcKey.split("/")[0];
  return { id: `br-${p.id}-${n}`, importId, projectId: p.id, granularity: "link", sourceUrlRaw: srcUrl, targetUrlRaw: `https://${target}/`, sourceUrlKey: srcKey, sourceUrlLenient: srcKey, sourceDomainKey: host, sourceRegDomain: host, targetUrlKey: target, linkKey: `${srcKey} ${target}`, ...extra };
};
const T = "cit-tint.invalid/";
const seed = {
  project: [P1, P2],
  workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkVendor: [], domainFlag: [], linkVerdict: [], "~tombstones": [],
  sourceLibrary: library,
  backlinkImport: [
    { id: "bi-a", projectId: P1.id, tool: "ahrefs", reportType: "ahrefs_backlinks", targetScope: "site", asOf: "2026-09-25", importedAt: 1 },
    { id: "bi-g", projectId: P1.id, tool: "gsc", reportType: "gsc_latest_links", targetScope: "site", asOf: "2026-09-25", importedAt: 2 },
  ],
  backlinkRow: [
    row(1, "bi-a", P1, "https://www.yelp.com/biz/cit-tint", T, { anchor: "Cit Tint", domainRating: 90 }),
    row(2, "bi-a", P1, "https://www.yp.com/listing/cit-tint", T, { anchor: "Cit Tint", domainRating: 70, nofollow: true }),
    row(3, "bi-a", P1, "https://queued-a.example/page", T, { anchor: "tint", domainRating: 20 }),
    row(4, "bi-a", P1, "https://queued-b.example/page", T, { anchor: "tint", domainRating: 25 }),
    // The GSC export also lists queued-a: so it is now confirmed.
    { id: "br-g1", importId: "bi-g", projectId: P1.id, granularity: "link", sourceUrlRaw: "https://queued-a.example/page", sourceUrlKey: "queued-a.example/page", sourceUrlLenient: "queued-a.example/page", sourceDomainKey: "queued-a.example", sourceRegDomain: "queued-a.example", targetUrlKey: T },
  ],
  linkAction: [
    // Made by the app: a citation on the plan (random id), and queue items: one to index (queued as unverified), one hidden, one of the kind this MCP doesn't manage.
    { id: "app-cit-1", projectId: P1.id, kind: "citation", subjectKind: "domain", subjectKey: "bbb.org", status: "submitted", submittedAt: 1_700_000_000_000, notes: "Better Business Bureau", createdAt: 5, updatedAt: 5 },
    { id: "app-q-1", projectId: P1.id, kind: "force-index", subjectKind: "link", subjectKey: "queued-a.example/page", subjectUrl: "https://queued-a.example/page", targetUrlKey: T, bucketAtQueueTime: "crawler-unverified", status: "todo", createdAt: 10, updatedAt: 10 },
    { id: "app-q-2", projectId: P1.id, kind: "force-index", subjectKind: "link", subjectKey: "old-hidden.example/p", subjectUrl: "https://old-hidden.example/p", status: "dismissed", createdAt: 9, updatedAt: 9 },
    { id: "app-q-3", projectId: P1.id, kind: "disavow-review", subjectKind: "link", subjectKey: "elsewhere.example/p", subjectUrl: "https://elsewhere.example/p", status: "todo", createdAt: 8, updatedAt: 8 },
  ],
};

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "citations-check", version: "1" });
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
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}
const outputs = [];
const keep = (x) => (outputs.push(x), x);

try {
  const put = await srv.putVault(seed);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  await connectMcp();
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["source_gap", "citation_plan", "queue_citation", "set_citation_status", "unqueue_citation", "action_queue", "queue_link_action", "update_queue_item"]) assert.ok(names.includes(n), `${n} is registered`);

  // 1. The gap.
  log("\n1. source_gap");
  const gap = keep(await call("source_gap", { project: P1.id }));
  // In scope: Yelp, Yellow Pages, Tinting Source, BBB. Out: PR (not a checklist item), archived, roofing-only.
  assert.equal(gap.total, 4, "four sources apply");
  assert.deepEqual(gap.counts, { sources: 4, present: 2, missing: 2, missingMustHaveOrCore: 0, queued: 1 });
  assert.deepEqual(gap.rows.map((r) => r.domain), ["yelp.com", "yellowpages.com", "tintingsource.com", "bbb.org"], "must-have, core, then the recommended ones by category");
  const by = (d) => gap.rows.find((r) => r.domain === d);
  assert.equal(by("yelp.com").status, "present");
  assert.equal(by("yelp.com").present.listingUrl, "https://www.yelp.com/biz/cit-tint");
  assert.deepEqual(by("yelp.com").present.foundBy, ["ahrefs"]);
  assert.equal(by("yellowpages.com").status, "present", "found through its alias yp.com");
  assert.equal(by("tintingsource.com").status, "missing");
  assert.equal(by("tintingsource.com").where, "https://tintingsource.com/", "the homepage when there is no submit page");
  assert.equal(by("bbb.org").queued.stored, "submitted", "the app's own queued citation shows");
  const missing = await call("source_gap", { project: P1.id, status: "missing" });
  assert.deepEqual(missing.rows.map((r) => r.domain).sort(), ["bbb.org", "tintingsource.com"]);
  assert.equal((await call("source_gap", { project: P1.id, status: "queued" })).total, 1);
  assert.equal((await call("source_gap", { project: P1.id, category: "industry" })).total, 1);
  assert.equal((await call("source_gap", { project: P1.id, priority: "must-have" })).rows[0].domain, "yelp.com");
  assert.equal((await call("source_gap", { project: P1.id, free: true })).total, 1);
  const paged = await call("source_gap", { project: P1.id, pageSize: 3 });
  assert.equal(paged.returned, 3);
  assert.ok(paged.nextCursor);
  const second = await call("source_gap", { project: P2.id });
  assert.equal(second.total, 3, "a client with no industry tags gets the universal sources only (Yelp, Yellow Pages, BBB)");
  assert.equal(second.counts.present, 0);
  log("  ok: industry tags decide the niche sources; alias match; PR, archived and other-industry left out; filters; paging");

  // 2. queue_citation.
  log("\n2. queue_citation");
  await call("queue_citation", { project: P1.id }, { expectError: true });
  await call("queue_citation", { project: P1.id, source: "nowhere.example" }, { expectError: true });
  await call("queue_citation", { project: P1.id, source: "roofing-only.example" }, { expectError: false }); // in the library, so it can be queued by hand
  const dry = await call("queue_citation", { project: P1.id, sources: ["tintingsource.com", "Yelp"], dryRun: true });
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /^Would add 2 sources/);
  assert.equal((await table("linkAction")).filter((a) => a.kind === "citation").length, 2, "a dry run wrote nothing (the app's one + the roofing one above)");
  const q = await call("queue_citation", { project: P1.id, sources: ["tintingsource.com", "Yelp", "bbb.org"], evidence: "missing core source" });
  assert.deepEqual(q.sources.map((s) => [s.domain, s.result]), [["tintingsource.com", "queued"], ["yelp.com", "queued"], ["bbb.org", "already on the plan"]]);
  assert.ok(q.sources.find((s) => s.domain === "yelp.com").alreadyPresent, "present, but queued because it was asked for");
  const rows = await table("linkAction");
  const ty = rows.find((a) => a.subjectKey === "tintingsource.com");
  assert.equal(ty.id, `la|claude|${P1.id}|citation|tintingsource.com`);
  assert.equal(ty.kind, "citation");
  assert.equal(ty.subjectKind, "domain");
  assert.equal(ty.status, "todo");
  assert.equal(ty.notes, "Tinting Source", "the source name, as the app writes it");
  assert.equal(ty.createdBy, "claude");
  assert.equal(ty.evidence, "missing core source");
  assert.equal(rows.filter((a) => a.subjectKey === "bbb.org").length, 1, "the app's own citation is not duplicated");
  assert.equal(rows.find((a) => a.subjectKey === "bbb.org").status, "submitted", "and not touched");
  const again = await call("queue_citation", { project: P1.id, source: "tintingsource.com" });
  assert.equal(again.wrote, false);
  assert.match(again.summary, /^Nothing to add/);
  log("  ok: unknown refused; dry run writes nothing; queued with the app's shape (kind citation, notes = name); idempotent; the app's own row kept");

  // 3. citation_plan and statuses.
  log("\n3. citation_plan, set_citation_status");
  const plan = await call("citation_plan", { project: P1.id });
  assert.deepEqual(plan.byStatus, { "to do": 3, submitted: 1 });
  assert.equal(plan.total, 4, "tinting source, yelp, bbb and roofing-only");
  assert.equal(plan.items[plan.items.length - 1].present, true, "outstanding work first; present last (Yelp)");
  assert.ok(plan.items.find((i) => i.domain === "yelp.com").presentAt.listingUrl);
  const ss = await call("set_citation_status", { project: P1.id, source: "tintingsource.com", status: "submitted" });
  assert.match(ss.summary, /Set 1 citation to submitted/);
  const t1 = (await table("linkAction")).find((a) => a.subjectKey === "tintingsource.com");
  assert.equal(t1.status, "submitted");
  assert.ok(t1.submittedAt, "stamped the first time");
  const stamped = t1.submittedAt;
  await call("set_citation_status", { project: P1.id, source: "tintingsource.com", status: "todo" });
  await call("set_citation_status", { project: P1.id, source: "tintingsource.com", status: "submitted" });
  assert.equal((await table("linkAction")).find((a) => a.subjectKey === "tintingsource.com").submittedAt, stamped, "the first submitted date is kept");
  await call("set_citation_status", { project: P1.id, source: "tintingsource.com", status: "live" });
  assert.equal((await table("linkAction")).find((a) => a.subjectKey === "tintingsource.com").status, "indexed", "live is the app's indexed");
  const noop = await call("set_citation_status", { project: P1.id, source: "tintingsource.com", status: "live" });
  assert.equal(noop.wrote, false);
  const notQ = await call("set_citation_status", { project: P1.id, source: "yellowpages.com", status: "submitted" });
  assert.equal(notQ.wrote, false);
  assert.match(notQ.sources[0].result, /not on the plan: queue_citation first/);
  const dryS = await call("set_citation_status", { project: P1.id, source: "bbb.org", status: "live", dryRun: true });
  assert.equal(dryS.wrote, false);
  assert.equal((await table("linkAction")).find((a) => a.id === "app-cit-1").status, "submitted");
  await call("set_citation_status", { project: P1.id, source: "bbb.org", status: "live" });
  assert.equal((await table("linkAction")).find((a) => a.id === "app-cit-1").status, "indexed", "the app's row is updated in place");
  log("  ok: plan order; submitted stamps once and keeps the first date; live = indexed; not-queued says so; dry run; the app's row updated in place");

  // 4. unqueue.
  log("\n4. unqueue_citation");
  const un = await call("unqueue_citation", { project: P1.id, sources: ["yelp.com"], dryRun: true });
  assert.equal(un.wrote, false);
  assert.equal((await table("linkAction")).find((a) => a.subjectKey === "yelp.com").status, "todo");
  await call("unqueue_citation", { project: P1.id, source: "yelp.com", evidence: "the user claimed it already" });
  const gone = (await table("linkAction")).find((a) => a.subjectKey === "yelp.com");
  assert.equal(gone.status, "dismissed", "kept, not deleted");
  assert.equal(gone.statusBeforeDismissed, "todo");
  assert.equal(gone.updatedBy, "claude");
  assert.equal((await call("source_gap", { project: P1.id })).rows.find((r) => r.domain === "yelp.com").queued, null, "not on the plan any more");
  assert.ok(!(await call("citation_plan", { project: P1.id })).items.some((i) => i.domain === "yelp.com"));
  assert.ok((await call("citation_plan", { project: P1.id, includeRemoved: true })).items.some((i) => i.domain === "yelp.com"));
  const stuck = await call("set_citation_status", { project: P1.id, source: "yelp.com", status: "live" });
  assert.match(stuck.sources[0].result, /removed/);
  await call("unqueue_citation", { project: P1.id, source: "yelp.com" });
  assert.match((await call("unqueue_citation", { project: P1.id, source: "yelp.com" })).summary, /^Nothing to remove/);
  await call("set_citation_status", { project: P1.id, source: "bbb.org", status: "submitted" });
  await call("unqueue_citation", { project: P1.id, source: "bbb.org" });
  const back = await call("queue_citation", { project: P1.id, sources: ["yelp.com", "bbb.org"] });
  assert.deepEqual(back.sources.map((s) => s.result), ["put back on the plan", "put back on the plan"]);
  const rowsBack = await table("linkAction");
  assert.equal(rowsBack.find((a) => a.subjectKey === "yelp.com").status, "todo");
  assert.equal(rowsBack.find((a) => a.id === "app-cit-1").status, "submitted", "back with the status it had");
  assert.equal(rowsBack.find((a) => a.subjectKey === "yelp.com").statusBeforeDismissed, undefined);
  log("  ok: removal keeps the row as dismissed; gap and plan leave it out; queueing again restores the status it had");

  // 5. The Action Queue.
  log("\n5. Action Queue");
  const aq = keep(await call("action_queue", { project: P1.id }));
  assert.deepEqual(aq.rows.map((r) => r.id), ["app-q-1"], "dismissed and the unmanaged kind are not listed");
  const item = aq.rows[0];
  assert.equal(item.queuedAs, "Not in GSC export");
  assert.equal(item.now, "Confirmed");
  assert.equal(item.nowConfirmed, true);
  assert.equal(item.suggestIndexed, true);
  assert.equal(item.link, "https://queued-a.example/page");
  assert.deepEqual(aq.counts, { todo: 1, dismissed: 1 }, "the unmanaged kind isn't counted either");
  assert.equal((await call("action_queue", { project: P1.id, status: "dismissed" })).total, 1);
  assert.equal((await call("action_queue", { project: P1.id, status: "open" })).total, 1);

  const qd = await call("queue_link_action", { project: P1.id, urls: ["https://queued-b.example/page", "https://www.queued-a.example/page", "https://not-linked.example/x"], dryRun: true });
  assert.equal(qd.wrote, false);
  assert.deepEqual(qd.links.map((l) => l.result), ["queued", "already queued (to do)"]);
  assert.deepEqual(qd.notInImportedData, ["https://not-linked.example/x"]);
  await call("queue_link_action", { project: P1.id, urls: ["https://not-linked.example/x"] }, { expectError: true });
  const qw = await call("queue_link_action", { project: P1.id, urls: ["https://queued-b.example/page"], kind: "outreach", notes: "ask for a followed link", evidence: "linking page, unverified" });
  assert.equal(qw.wrote, true);
  const qrow = (await table("linkAction")).find((a) => a.subjectKey === "queued-b.example/page");
  assert.equal(qrow.id, `la|claude|${P1.id}|link|queued-b.example/page`);
  assert.equal(qrow.kind, "outreach");
  assert.equal(qrow.subjectUrl, "https://queued-b.example/page");
  assert.equal(qrow.bucketAtQueueTime, "crawler-unverified");
  assert.equal(qrow.createdBy, "claude");
  assert.equal(qrow.notes, "ask for a followed link");
  assert.equal((await call("queue_link_action", { project: P1.id, urls: ["https://queued-b.example/page"] })).wrote, false, "queued once");
  await call("queue_link_action", { project: P1.id, urls: ["https://old-hidden.example/p"] }, { expectError: true }); // a hidden item whose link left the data can't be re-queued

  const upDry = await call("update_queue_item", { ids: ["app-q-1", qrow.id], status: "submitted", dryRun: true });
  assert.equal(upDry.wrote, false);
  assert.equal((await table("linkAction")).find((a) => a.id === "app-q-1").status, "todo");
  await call("update_queue_item", { ids: ["app-q-1"] }, { expectError: true });
  const up = await call("update_queue_item", { ids: ["app-q-1", qrow.id, "nope", "app-cit-1", "app-q-3"], status: "submitted", kind: "outreach", notes: "emailed the webmaster" });
  assert.deepEqual(up.items.map((i) => i.result), ["updated", "updated", "no such item", "not a queue item this MCP manages", "not a queue item this MCP manages"]);
  const upd = (await table("linkAction")).find((a) => a.id === "app-q-1");
  assert.equal(upd.status, "submitted");
  assert.ok(upd.submittedAt, "stamped");
  assert.equal(upd.kind, "outreach");
  assert.equal(upd.notes, "emailed the webmaster");
  assert.equal(upd.updatedBy, "claude");
  assert.equal((await table("linkAction")).find((a) => a.id === "app-q-3").kind, "disavow-review", "the other kind is untouched");
  assert.equal((await call("update_queue_item", { ids: ["app-q-1"], status: "submitted" })).wrote, false);
  await call("update_queue_item", { ids: ["app-q-1"], kind: "disavow-review" }, { expectError: true });
  await call("update_queue_item", { ids: ["app-q-1"], status: "dismissed" });
  assert.equal((await call("action_queue", { project: P1.id })).rows.some((r) => r.id === "app-q-1"), false, "dismissed hides it");
  log("  ok: queue joined to the live link (now Confirmed, suggest indexed); queue with the app's shape; dismissed and the unmanaged kind hidden; bulk status/kind/notes; refusals");

  // 6. Activity and the no-disavow rule.
  const act = JSON.stringify(await call("list_activity", { limit: 200 }));
  assert.ok(act.includes("linkAction") || /"type":"linkAction"/.test(act), "queue writes show in list_activity");
  const everything = JSON.stringify([...outputs, q, plan, back, up, qw]).toLowerCase();
  assert.ok(!everything.includes("disavow"), "no disavow wording anywhere");
  log("\nMCP citations and Action Queue checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
