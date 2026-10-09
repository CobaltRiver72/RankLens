// MCP session B, §6: backlink triage, end to end. A REAL server on a throwaway state directory (no keys, nothing real), two made-up
// clients that share a linking site, and a real MCP client. Nothing touches a real vault.
// Run: node test/mcp_backlink_triage_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const PW = "triage check";
// Search Console pages for the first client (the real pages of the site), stored as a finished, synced history.
const HISTORY_FROM = earliestAvailableDay();
const HISTORY_TO = Math.floor(Date.now() / 86_400_000) - FINAL_AFTER_DAYS - 1;
const srv = await startThrowawayServer({
  password: PW,
  async beforeStart(stateDir) {
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const from = toDay("2026-05-10");
    const to = toDay("2026-05-28");
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = from; d <= to; d++) {
      for (const page of ["https://triage-detailer.invalid/", "https://triage-detailer.invalid/ceramic-coating/", "https://triage-detailer.invalid/window-tint/"]) rows.page.push({ day: d, keys: [page], clicks: 5, impressions: 100, position: 5 });
      rows.total.push({ day: d, keys: [], clicks: 15, impressions: 300, position: 5 });
    }
    o.store.replaceDays("sc-domain:triage-detailer.invalid", Math.min(from, HISTORY_FROM), Math.max(to, HISTORY_TO), rows, () => true);
    o.store.setTracked("sc-domain:triage-detailer.invalid", true);
    o.store.close();
  },
});

const P1 = { id: "p-tri-1", name: "Triage Detailer", client: null, gscProperty: "sc-domain:triage-detailer.invalid", domain: "triage-detailer.invalid", createdAt: 1, updatedAt: 1 };
const P2 = { id: "p-tri-2", name: "Second Triage Shop", client: "https://www.second-triage.invalid/", createdAt: 1, updatedAt: 1 };

// Linking sites. `shared-spam.example` links to both clients; `usatoday-like.example` is flagged by Ahrefs but is fine.
const row = (n, p, importId, src, target, anchor, extra = {}) => {
  const srcKey = src.replace(/^https:\/\//, "");
  const host = srcKey.split("/")[0];
  return { id: `br-${p.id}-${n}`, importId, projectId: p.id, granularity: "link", sourceUrlRaw: src, targetUrlRaw: `https://${target}/`, sourceUrlKey: srcKey, sourceUrlLenient: srcKey, sourceDomainKey: host, sourceRegDomain: host, targetUrlKey: target, linkKey: `${srcKey} ${target}`, anchor, ...extra };
};
const T1 = "triage-detailer.invalid/ceramic-coating";
const rows1 = [
  row(1, P1, "bi-a1", "https://shared-spam.example/p1", T1, "cheap pills", { domainRating: 12, urlRating: 5, firstSeen: "2026-01-05", lastSeen: "2026-09-01" }),
  row(2, P1, "bi-a1", "https://news-one.example/story", T1, "ceramic coating", { domainRating: 60, urlRating: 40, firstSeen: "2026-03-01", lastSeen: "2026-09-20" }),
  row(3, P1, "bi-a1", "https://usatoday-like.example/a", T1, "Triage Detailer", { domainRating: 90, urlRating: 70, isSpam: true, firstSeen: "2026-02-01", lastSeen: "2026-09-20" }),
  row(4, P1, "bi-a1", "https://gone-site.example/x", T1, "window tint", { domainRating: 30, urlRating: 10, lost: true, firstSeen: "2025-05-01", lastSeen: "2026-02-10" }),
  row(5, P1, "bi-a1", "https://blog-two.example/post", "triage-detailer.invalid/window-tint", "tint", { domainRating: 45, nofollow: true, firstSeen: "2026-08-01", lastSeen: "2026-09-25" }),
  // Made-up pages: six links from one site to six pages the client doesn't have, random anchors.
  ...[1, 2, 3, 4, 5, 6].map((i) => row(10 + i, P1, "bi-a1", `https://hack-farm.example/p${i}`, `triage-detailer.invalid/xq${i}/casino-${i}`, ["aJo", "cBDIdq", "NfsVw", "tAMP", "SxQua", "qWeR"][i - 1], { domainRating: 8 })),
];
const rows1m = [row(21, P1, "bi-m1", "https://news-one.example/story", T1, "ceramic coating", { domainRating: 60 }), row(22, P1, "bi-m1", "https://mangools-only.example/z", T1, "triage", { domainRating: 25 })];
const rows2 = [row(1, P2, "bi-b1", "https://shared-spam.example/other", "second-triage.invalid/", "free money", { domainRating: 12 }), row(2, P2, "bi-b1", "https://second-friend.example/", "second-triage.invalid/", "Second Triage Shop", { domainRating: 33 })];
// Two imports of one report for P1 so "changes since the previous import" has something to compare.
const rows1old = [row(31, P1, "bi-a0", "https://news-one.example/story", T1, "ceramic coating", { domainRating: 60 }), row(32, P1, "bi-a0", "https://dropped.example/old", T1, "old", { domainRating: 20 })];

const seed = {
  project: [P1, P2],
  workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [],
  linkVendor: [{ id: "v-shared", domain: "shared-spam.example", status: "contacted", minPrice: 50, contacts: [], source: "manual", createdAt: 1, updatedAt: 1 }],
  domainFlag: [
    // The operator's own mark in the app: not spam (no updatedBy), and an old tombstoned one.
    { id: "usatoday-like.example", flag: "clean", note: "fine", setAt: 1_700_000_000_000 },
  ],
  linkVerdict: [],
  backlinkImport: [
    { id: "bi-a0", projectId: P1.id, tool: "ahrefs", reportType: "ahrefs_backlinks", targetScope: "site", asOf: "2026-08-01", importedAt: 1 },
    { id: "bi-a1", projectId: P1.id, tool: "ahrefs", reportType: "ahrefs_backlinks", targetScope: "site", asOf: "2026-09-25", importedAt: 2 },
    { id: "bi-m1", projectId: P1.id, tool: "mangools", reportType: "mangools_backlinks", targetScope: "site", asOf: "2026-09-25", importedAt: 3 },
    { id: "bi-b1", projectId: P2.id, tool: "ahrefs", reportType: "ahrefs_backlinks", targetScope: "site", asOf: "2026-09-25", importedAt: 1 },
  ],
  backlinkRow: [...rows1, ...rows1m, ...rows2, ...rows1old],
  verificationResult: [{ id: "vr1", projectId: P1.id, kind: "page-indexed", subjectKey: "news-one.example/story", indexed: true, checkedAt: 5 }],
  domainMetricsResult: [],
  "~tombstones": [{ t: "domainFlag", k: "was-cleared.example", at: Date.now() - DAY }],
  servicePage: [], sitePage: [],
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
  client = new Client({ name: "triage-check", version: "1" });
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
const domainsOf = (r) => r.links.map((l) => l.domain);

try {
  const put = await srv.putVault(seed);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const sync = await srv.app("POST", "/api/companion/v1/clients/sync", { clients: [{ clientId: "triage-detailer", projectId: P1.id, name: P1.name, domain: "triage-detailer.invalid", gscProperty: P1.gscProperty }, { clientId: "second-triage", projectId: P2.id, name: P2.name, domain: "second-triage.invalid" }] });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  await connectMcp();
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["set_domain_flag", "undo_domain_flag", "list_domain_flags", "set_link_verdict", "list_link_verdicts", "backlink_overview", "injected_domains"]) assert.ok(names.includes(n), `${n} is registered`);

  // 1. A spam mark is global: preview first, evidence required, nothing written without confirm.
  log("\n1. Domain spam mark: preview, confirm, undo");
  await call("set_domain_flag", { domain: "shared-spam.example", flag: "spam" }, { expectError: true }); // no evidence
  const pre = await call("set_domain_flag", { domain: "https://www.shared-spam.example/anything", flag: "spam", evidence: "pharma anchors on both sites" });
  assert.equal(pre.wrote, false, "no confirm, nothing written");
  assert.equal(pre.needsConfirm, true);
  assert.match(pre.summary, /^Would mark 1 domain spam for EVERY client \(2 clients/);
  assert.deepEqual(pre.domains[0].appliesTo.clients.map((c) => c.name).sort(), ["Second Triage Shop", "Triage Detailer"], "it lists every client the domain is in");
  assert.ok(pre.domains[0].warnings.some((w) => /Link Marketplace/.test(w)), "it warns that the domain is a vendor");
  assert.equal((await table("domainFlag")).filter((f) => f.id === "shared-spam.example").length, 0, "the preview wrote nothing");
  const dry = await call("set_domain_flag", { domain: "shared-spam.example", flag: "spam", evidence: "x y z", confirm: true, dryRun: true });
  assert.equal(dry.wrote, false, "dryRun beats confirm");
  const before1 = await call("list_backlinks", { project: P1.id });
  assert.ok(domainsOf(before1).includes("shared-spam.example"), "visible before the mark");

  const done = await call("set_domain_flag", { domain: "shared-spam.example", flag: "spam", evidence: "pharma anchors on both sites", confirm: true });
  assert.equal(done.wrote, true);
  assert.match(done.summary, /^Marked 1 domain spam for every client \(2 clients/);
  const flagRow = (await table("domainFlag")).find((f) => f.id === "shared-spam.example");
  assert.equal(flagRow.flag, "spam");
  assert.equal(flagRow.updatedBy, "claude");
  assert.equal(flagRow.createdBy, "claude");
  assert.equal(flagRow.evidence, "pharma anchors on both sites");
  assert.equal(flagRow.previous, null);
  for (const p of [P1, P2]) {
    const r = await call("list_backlinks", { project: p.id });
    assert.ok(!domainsOf(r).includes("shared-spam.example"), `hidden for ${p.name}`);
  }
  const quarantined = await call("list_backlinks", { project: P1.id, excludeQuarantined: false });
  assert.equal(quarantined.links.find((l) => l.domain === "shared-spam.example").quarantineReason, "override");
  const again = await call("set_domain_flag", { domain: "shared-spam.example", flag: "spam", evidence: "same again", confirm: true });
  assert.equal(again.wrote, false);
  assert.match(again.summary, /^Already marked spam/);

  // The client's own site is never marked spam.
  await call("set_domain_flag", { domain: "https://www.triage-detailer.invalid/", flag: "spam", evidence: "no", confirm: true }, { expectError: true });
  // A deletion record from the app: refused with a reason, nothing written.
  const refused = await call("set_domain_flag", { domain: "was-cleared.example", flag: "spam", evidence: "again", confirm: true }, { expectError: true });
  assert.match(JSON.stringify(refused), /deletion record/);

  // Undo: preview, then apply. The first mark had nothing before it, so undo writes "none" (no mark), never a delete.
  const upre = await call("undo_domain_flag", { domain: "shared-spam.example" });
  assert.equal(upre.wrote, false);
  assert.equal(upre.needsConfirm, true);
  assert.equal((await table("domainFlag")).find((f) => f.id === "shared-spam.example").flag, "spam", "undo preview wrote nothing");
  const undone = await call("undo_domain_flag", { domain: "shared-spam.example", confirm: true });
  assert.equal(undone.wrote, true);
  const rowAfter = (await table("domainFlag")).find((f) => f.id === "shared-spam.example");
  assert.equal(rowAfter.flag, "none", "the row stays (nothing is hard-deleted)");
  assert.ok(domainsOf(await call("list_backlinks", { project: P1.id })).includes("shared-spam.example"), "visible again after undo");
  const undoneAgain = await call("undo_domain_flag", { domain: "shared-spam.example", confirm: true });
  assert.equal(undoneAgain.wrote, false);
  assert.match(undoneAgain.summary, /^Nothing to undo/);
  // The same domain can be marked again after an undo.
  await call("set_domain_flag", { domain: "shared-spam.example", flag: "spam", evidence: "second look", confirm: true });
  assert.equal((await table("domainFlag")).find((f) => f.id === "shared-spam.example").previous, null, "a 'none' row counts as no previous mark");
  log("  ok: evidence required, preview lists both clients and the vendor warning, confirm writes with createdBy claude, own site refused, deletion record refused, undo keeps the row");

  // 2. Changing a mark the operator set in the app keeps it, and undo restores it exactly.
  log("\n2. Overruling the app's own mark, then undoing");
  const op = (await table("domainFlag")).find((f) => f.id === "usatoday-like.example");
  assert.equal(op.flag, "clean");
  const flip = await call("set_domain_flag", { domain: "usatoday-like.example", flag: "spam", evidence: "actually a link farm", confirm: true });
  assert.equal(flip.domains[0].status, "clean → spam");
  assert.equal(flip.domains[0].before.setBy, "operator");
  const flipped = (await table("domainFlag")).find((f) => f.id === "usatoday-like.example");
  assert.equal(flipped.previous.flag, "clean");
  assert.equal(flipped.previous.setAt, op.setAt);
  await call("undo_domain_flag", { domain: "usatoday-like.example", confirm: true });
  const restored = (await table("domainFlag")).find((f) => f.id === "usatoday-like.example");
  assert.equal(restored.flag, "clean");
  assert.equal(restored.setAt, op.setAt, "the operator's mark is back as it was");
  assert.equal(restored.note, "fine");
  const noUndo = await call("undo_domain_flag", { domain: "usatoday-like.example", confirm: true });
  assert.match(noUndo.domains[0].status, /cannot undo: the mark was set in the app/, "undo only touches marks Claude set");
  const listed = await call("list_domain_flags", { setBy: "claude" });
  assert.ok(listed.rows.every((r) => r.setBy === "claude"));
  log("  ok: clean → spam keeps the operator's mark as `previous`; undo restores it exactly; an app-set mark cannot be undone here");

  // 3. Link verdicts: a site, a link, a bad input, the previous value.
  log("\n3. Link verdicts");
  const vdry = await call("set_link_verdict", { project: P1.id, domain: "news-one.example", verdict: "toxic", dryRun: true });
  assert.equal(vdry.wrote, false);
  assert.equal((await table("linkVerdict")).length, 0);
  assert.match(vdry.effect, /quarantined \(spam\) for Triage Detailer only/);
  await call("set_link_verdict", { project: P1.id, domain: "news-one.example", url: "https://x.example/", verdict: "alive" }, { expectError: true });
  await call("set_link_verdict", { project: P1.id, verdict: "alive" }, { expectError: true });
  await call("set_link_verdict", { project: P1.id, domain: "nobody-links.example", verdict: "alive" }, { expectError: true });
  await call("set_link_verdict", { project: P1.id, url: "https://nobody-links.example/page", verdict: "alive" }, { expectError: true });
  await call("set_link_verdict", { project: P1.id, domain: "news-one.example", verdict: "great" }, { expectError: true });
  const v1 = await call("set_link_verdict", { project: P1.id, domain: "https://www.blog-two.example/", verdict: "404", note: "page is a 404", evidence: "opened it" });
  assert.equal(v1.wrote, true);
  const vrow = (await table("linkVerdict")).find((v) => v.subjectKey === "blog-two.example");
  assert.equal(vrow.verdict, "page-gone", "404 is stored as the app's page-gone");
  assert.equal(vrow.id, `${P1.id}|domain|blog-two.example`);
  assert.equal(vrow.createdBy, "claude");
  assert.equal(vrow.projectId, P1.id);
  const v2 = await call("set_link_verdict", { project: P1.id, url: "https://news-one.example/story", verdict: "alive" });
  assert.equal((await table("linkVerdict")).find((v) => v.subjectKind === "link").subjectKey, "news-one.example/story");
  const v3 = await call("set_link_verdict", { project: P1.id, domain: "blog-two.example", verdict: "dead" });
  assert.equal(v3.was.verdict, "page-gone");
  assert.equal(v3.restoreWith.args.verdict, "page-gone");
  assert.equal((await table("linkVerdict")).length, 2, "re-marking replaces, no duplicate");
  const lv = await call("list_link_verdicts", { project: P1.id });
  assert.equal(lv.total, 2);
  assert.equal(lv.byVerdict["site-dead"], 1);
  // A toxic domain verdict quarantines it for THIS client only.
  await call("set_link_verdict", { project: P1.id, domain: "gone-site.example", verdict: "toxic" });
  assert.ok(!domainsOf(await call("list_backlinks", { project: P1.id })).includes("gone-site.example"), "toxic hides it for this client");
  log("  ok: dry run writes nothing; bad input refused; 404 stored as page-gone; re-mark replaces and shows `was`; toxic quarantines for this client");

  // 4. Filters and sorts on list_backlinks / refdomain_summary.
  log("\n4. Filters");
  const L = (args) => call("list_backlinks", { project: P1.id, excludeQuarantined: false, ...args });
  assert.deepEqual(domainsOf(await L({ minDr: 50 })).sort(), ["news-one.example", "usatoday-like.example"].sort());
  assert.deepEqual(domainsOf(await L({ maxDr: 10 })).sort().filter((d, i, a) => a.indexOf(d) === i), ["hack-farm.example"]);
  assert.deepEqual(domainsOf(await L({ minUr: 60 })), ["usatoday-like.example"]);
  assert.deepEqual(domainsOf(await L({ anchorContains: "TINT" })).sort(), ["blog-two.example", "gone-site.example"]);
  assert.deepEqual(domainsOf(await L({ live: "lost" })), ["gone-site.example"]);
  assert.deepEqual(domainsOf(await L({ reportedLostBy: "ahrefs" })), ["gone-site.example"]);
  assert.equal((await L({ reportedLostBy: "semrush" })).matched, 0);
  assert.deepEqual(domainsOf(await L({ lostBefore: "2026-03-01" })), ["gone-site.example"]);
  assert.equal((await L({ lostBefore: "2025-01-01" })).matched, 0);
  assert.deepEqual(domainsOf(await L({ firstSeenFrom: "2026-08-01" })), ["blog-two.example"]);
  assert.deepEqual(domainsOf(await L({ lastSeenTo: "2026-03-01" })), ["gone-site.example"]);
  assert.deepEqual(domainsOf(await L({ referringDomain: "NEWS-one" })), ["news-one.example"]);
  assert.deepEqual(domainsOf(await L({ tool: "mangools" })).sort(), ["mangools-only.example", "news-one.example"]);
  assert.deepEqual(domainsOf(await L({ verdict: "alive" })), ["news-one.example"]);
  assert.deepEqual(domainsOf(await L({ verdict: "dead" })), ["blog-two.example"]);
  assert.equal((await L({ verdict: "not-reviewed" })).links.some((l) => l.domain === "news-one.example"), false);
  assert.ok((await L({ verdict: "reviewed" })).matched >= 3);
  assert.deepEqual(domainsOf(await L({ indexation: "indexed" })), ["news-one.example"]);
  assert.deepEqual(domainsOf(await L({ spamFlag: "flagged" })), ["usatoday-like.example"]);
  const byDr = await L({ sort: "dr", pageSize: 3 });
  assert.deepEqual(byDr.links.map((l) => l.domain), ["usatoday-like.example", "news-one.example", "blog-two.example"]);
  const byDrAsc = await L({ sort: "dr", order: "asc" });
  assert.equal(byDrAsc.links[0].domain, "hack-farm.example");
  const byFirst = await L({ sort: "first_seen", order: "asc", pageSize: 1 });
  assert.equal(byFirst.links[0].domain, "gone-site.example");
  assert.deepEqual((await L({ minDr: 50 })).filters, { bucket: null, tool: null, rel: null, target: null, minDr: 50 });
  const rd = (args) => call("refdomain_summary", { project: P1.id, excludeQuarantined: false, ...args });
  assert.deepEqual((await rd({ minDr: 80 })).domains.map((d) => d.domain), ["usatoday-like.example"]);
  assert.deepEqual((await rd({ tool: "mangools" })).domains.map((d) => d.domain).sort(), ["mangools-only.example", "news-one.example"]);
  assert.deepEqual((await rd({ verdict: "dead" })).domains.map((d) => d.domain), ["blog-two.example"]);
  assert.deepEqual((await rd({ minLinks: 2 })).domains.map((d) => d.domain), ["hack-farm.example"].length ? ["hack-farm.example"] : []);
  assert.equal((await rd({ sort: "domain", pageSize: 1 })).domains[0].domain, "blog-two.example");
  assert.equal((await rd({ sort: "links", pageSize: 1 })).domains[0].domain, "hack-farm.example");
  assert.equal((await rd({ lastSeenFrom: "2026-09-21" })).matched, 1);
  log("  ok: DR/UR ranges, anchor, lost/live, reported-lost-by, lost-by date, first/last seen, verdict, indexation, spam flag, referring domain, mangools, sorts");

  // 5. Overview and injected domains.
  log("\n5. Overview and injected domains");
  const ov = await call("backlink_overview", { project: P1.id });
  assert.equal(ov.quarantined.domains, 2, "the toxic site and the Ahrefs-flagged... (usatoday-like is cleared) → shared-spam + gone-site");
  assert.ok(ov.toolOverlap.linksFoundBy.ahrefs > 0 && ov.toolOverlap.linksFoundBy.mangools === 2);
  assert.ok(ov.toolOverlap.linkCombinations.some((c) => c.tools.join("+") === "ahrefs+mangools"), "the overlap lists the combination");
  assert.equal(ov.rel.nofollow, 1);
  assert.ok(ov.reviewed.domainsReviewed >= 1);
  assert.equal(ov.imports.length, 3);
  assert.equal(ov.changesSincePreviousImport.compared.previous, "2026-08-01");
  assert.ok(ov.changesSincePreviousImport.linksNoLongerInExport >= 1, "a link missing from the newer export");
  assert.match(ov.changesSincePreviousImport.note, /NOT proof/);
  assert.ok(ov.changesSincePreviousImport.newDomainsSample.includes("hack-farm.example"));
  const inj = await call("injected_domains", { project: P1.id });
  assert.equal(inj.count, 1, JSON.stringify(inj));
  assert.equal(inj.domains[0].domain, "hack-farm.example");
  assert.equal(inj.domains[0].links, 6);
  assert.equal(inj.domains[0].missingPages, 6);
  assert.equal(inj.markAllSpam.tool, "set_domain_flag");
  assert.deepEqual(inj.markAllSpam.args.domains, ["hack-farm.example"]);
  const none = await call("injected_domains", { project: P2.id });
  assert.match(none.note ?? "", /No Search Console pages stored/, "without stored pages it says so instead of guessing");
  // The ready call is previewed, not run: and it is global.
  const injPre = await call("set_domain_flag", { ...inj.markAllSpam.args, confirm: undefined });
  assert.equal(injPre.wrote, false);
  assert.equal(injPre.domains[0].appliesTo.clientCount, 1);
  log("  ok: overview buckets/overlap/imports/changes; injected_domains finds the made-up-page site from stored Search Console pages and hands over the preview call");

  // 6. Every write shows in the activity log; no disavow anywhere.
  log("\n6. Activity and the no-disavow rule");
  const act = await call("list_activity", { limit: 200 });
  const text = JSON.stringify(act);
  assert.ok(/"type":"spam mark"/.test(text) && /"type":"link verdict"/.test(text), "the marks and verdicts are in list_activity");
  const everything = JSON.stringify([ov, pre, done, undone, v1, lv, await L({})]).toLowerCase();
  assert.ok(!everything.includes("disavow"), "no disavow wording");
  log("  ok: writes show in list_activity; no disavow");

  log("\nMCP backlink triage checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
