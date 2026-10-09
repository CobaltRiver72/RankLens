// LinkMap's crawl findings into the Issues register (docs/LINKMAP-API-CONTRACT.md §12, docs/ISSUES-HISTORY-PLAN.md §7): the safety rules in
// src/lib/issues/findings.ts, each with its own test, and then the routes over a real throwaway server.
// Run: node test/issues_findings_check.mjs
import assert from "node:assert/strict";
import { diffIssue, eventLine } from "../src/lib/issues/history.ts";
import { buildIssuesMonth } from "../src/lib/issues/month.ts";
import { KNOWN_RULES, crawlDayOf, findingsIssueId, findingsReadBack, openCount, parseFindings, planFindings } from "../src/lib/issues/findings.ts";
import { issuesPart } from "../src/lib/report/snapshot.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-10-09T15:00:00Z");
const crawlBody = (o = {}) => ({ snapshotId: "snap-1", crawledAt: "2026-10-09T14:02:00Z", engine: "full", pages: 412, complete: true, ...o });
const urls = (n, p = "/p") => Array.from({ length: n }, (_, i) => ({ url: `https://c.example${p}${i}/`, detail: "missing", target: null }));
const group = (o = {}) => ({ rule: "missing-meta", category: "on-page", severity: "medium", label: "Missing meta description", fix: "Write a meta description of 70–160 characters.", count: 27, items: urls(27), ...o });
const body = (groups, crawl) => ({ crawl: crawlBody(crawl), groups });

// --- checking the post ------------------------------------------------------------------------------------------------------------------
{
  const big = parseFindings(body([group({ count: 500, dismissed: 40, items: urls(200) }), group({ rule: "thin", label: "L", count: 0, items: [] })]), NOW);
  assert.equal(big.groups[0].count, 500, "count is every finding, as sent");
  assert.equal(big.groups[0].items.length, 200);
  assert.equal(openCount(big.groups[0]), 460, "the open number is count - dismissed");
  assert.equal(big.groups[1].dismissed, 0, "dismissed absent is 0");
  assert.deepEqual(big.crawl, { snapshotId: "snap-1", crawledAt: Date.parse("2026-10-09T14:02:00Z"), engine: "full", pages: 412, complete: true });
  const long = parseFindings(body([group({ label: "L".repeat(500), fix: "f".repeat(900), items: [{ url: `https://c.example/${"u".repeat(2500)}`, detail: "d".repeat(900), target: "t".repeat(2500) }] })]), NOW);
  assert.equal(long.groups[0].label.length, 300);
  assert.equal(long.groups[0].fix.length, 600, "fix is capped at 600");
  assert.equal(long.groups[0].items[0].detail.length, 300);
  assert.equal(long.groups[0].items[0].url.length, 2000, "url and target at 2,000");
  assert.equal(long.groups[0].items[0].target.length, 2000);
  for (const [name, b] of [
    ["no snapshotId", body([], { snapshotId: "" })],
    ["a bad date", body([], { crawledAt: "yesterday" })],
    ["a date in the future", body([], { crawledAt: "2026-10-12T00:00:00Z" })],
    ["a bad engine", body([], { engine: "fast" })],
    ["pages not a number", body([], { pages: "412" })],
    ["complete not a boolean", body([], { complete: "yes" })],
    ["a duplicate rule", body([group(), group()])],
    ["a bad category", body([group({ category: "social" })])],
    ["a bad severity", body([group({ severity: "huge" })])],
    ["dismissed above count", body([group({ count: 3, dismissed: 4, items: [] })])],
    ["more than 200 items", body([group({ count: 300, items: urls(201) })])],
    ["count not a number", body([group({ count: -1 })])],
    ["no rule id", body([group({ rule: "a b" })])],
  ]) assert.throws(() => parseFindings(b, NOW), (e) => e.status === 400, name);
  assert.throws(() => parseFindings({ crawl: crawlBody(), groups: "no" }, NOW), (e) => e.status === 400);
  assert.throws(() => parseFindings(null, NOW), (e) => e.status === 400);
  // Not an error: a rule id this build does not know, an empty label, a label that breaks a hard rule. The rest of the post stands.
  const mixed = parseFindings(body([group({ rule: "brand-new-rule" }), group({ rule: "thin", label: "" }), group({ rule: "dup-meta", label: "Shop Positioner says fix this" }), group({ rule: "title-long" })]), NOW);
  assert.deepEqual(mixed.groups.map((g) => g.rule), ["title-long"]);
  assert.deepEqual(mixed.ignored.map((x) => x.rule), ["brand-new-rule", "thin", "dup-meta"]);
  assert.match(mixed.ignored[0].reason, /unknown rule/);
  assert.match(mixed.ignored[2].reason, /hard rule/);
  assert.equal(KNOWN_RULES.size, 46, "LinkMap's 46 rules (contract §12.4)");
  const rules = parseFindings(body([group({ rule: "thin", fix: "Disavow the links", items: [{ url: "https://c.example/a/", detail: "ShopPositioner" }] })]), NOW);
  assert.equal(rules.groups[0].fix, null, "text that breaks a hard rule is never stored");
  assert.equal(rules.groups[0].items[0].detail, null);
  ok("the post is checked as the contract says: a malformed body is a 400 (duplicate rule, bad category or severity, dismissed above count, over 200 items), an unknown rule is ignored and named, caps are 300 / 600 / 2,000, hard-rule text is never kept");
}

// --- the plan ---------------------------------------------------------------------------------------------------------------------------
const plan = (o) => planFindings({ projectId: "p1", existing: [], prevCompletePages: null, newestCrawlAt: null, now: NOW, ...o });
// A later crawl (snap-2 a week on) is parsed as of its own day: "now" never falls before the crawl being posted.
const parsed = (groups, crawl) => parseFindings(body(groups, crawl), Math.max(NOW, Date.parse(crawl?.crawledAt ?? "") + 3_600_000 || NOW));
const GROUPS = [
  group(),
  group({ rule: "title-long", severity: "low", label: "Title too long", count: 3, items: urls(3, "/t") }),
  group({ rule: "title-short", severity: "notice", label: "Thin page", count: 4, items: urls(4, "/n") }),
  group({ rule: "noindex-linked", category: "indexability", severity: "critical", label: "Noindex on a live page", count: 1, items: urls(1, "/x") }),
  group({ rule: "broken", category: "links", severity: "high", label: "Broken internal links", count: 0, items: [] }),
];
const first = parsed(GROUPS);
const p1 = plan({ crawl: first.crawl, groups: first.groups });
{
  assert.deepEqual([p1.reply.created, p1.reply.updated, p1.reply.fixed, p1.reply.reopened], [4, 0, 0, 0], "a rule with no findings and no issue creates nothing");
  const byId = new Map(p1.rows.map((r) => [r.id, r]));
  const meta = byId.get(findingsIssueId("p1", "missing-meta"));
  assert.equal(meta.id, "lm|p1|missing-meta");
  assert.equal(meta.title, "Missing meta description: 27 pages");
  assert.deepEqual([meta.sourceTool, meta.createdBy, meta.category, meta.severity, meta.status, meta.firstSeen, meta.rule, meta.count, meta.lastSeenOn, meta.lastSnapshotId, meta.subject], ["linkmap", "linkmap", "on-page", "medium", "open", "2026-10-09", "missing-meta", 27, "2026-10-09", "snap-1", "missing-meta"]);
  assert.match(meta.evidence, /snapshot snap-1, 412 pages/);
  assert.match(meta.evidence, /and 7 more/, "the evidence lists 20 pages, then how many more");
  assert.match(meta.evidence, /Fix: Write a meta description/);
  assert.equal(byId.get("lm|p1|title-long").title, "Title too long: 3 pages");
  assert.equal(byId.get("lm|p1|noindex-linked").category, "technical", "indexability is technical");
  const notice = byId.get("lm|p1|title-short");
  assert.deepEqual([notice.severity, notice.lmSeverity], ["low", "notice"], "a notice is shown as low and remembered as a notice");
  assert.equal(p1.pages.get("lm|p1|missing-meta").total, 27);
  assert.equal(p1.pages.get("lm|p1|missing-meta").items.length, 27);
  assert.equal(p1.pages.get("lm|p1|missing-meta").fix.slice(0, 5), "Write");
  assert.equal(crawlDayOf(first.crawl.crawledAt), "2026-10-09");
  ok("one issue per rule per client: id lm|client|rule, titled with its count, from LinkMap, with its pages, the fix and the crawl as evidence; notice is low");
}
const existing1 = p1.rows;
const later = (o) => ({ snapshotId: "snap-2", crawledAt: "2026-10-16T14:00:00Z", ...o });
{
  const g = parsed([group({ count: 12, items: urls(12) }), GROUPS[1], GROUPS[2], GROUPS[3], GROUPS[4]], later());
  const p = plan({ crawl: g.crawl, groups: g.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual([p.reply.created, p.reply.updated, p.reply.fixed, p.reply.reopened], [0, 4, 0, 0]);
  const meta = p.rows.find((r) => r.id === "lm|p1|missing-meta");
  assert.equal(meta.title, "Missing meta description: 12 pages");
  assert.equal(meta.count, 12);
  assert.equal(meta.lastSeenOn, "2026-10-16");
  assert.equal(meta.firstSeen, "2026-10-09", "first seen never moves");
  // The history sees the count go 27 → 12 (as a dated event).
  const ev = diffIssue(existing1.find((r) => r.id === meta.id), meta, { at: NOW, source: "mcp", actor: "linkmap-api", newId: () => "e" });
  const c = ev.find((e) => e.kind === "count");
  assert.deepEqual([c.before, c.after, c.who], ["27", "12", "linkmap"]);
  assert.equal(eventLine(c), "Pages affected 27 → 12");
  ok("a later crawl updates the count, the pages and last seen; the change of count is an event in the history (27 → 12)");
}
{
  // Fixed by evidence: a complete crawl, not under half the last complete crawl's pages.
  const g = parsed([group({ count: 0, items: [] })], later({ pages: 206 }));
  const fixed = plan({ crawl: g.crawl, groups: g.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(fixed.reply.fixed, 1);
  const row = fixed.rows[0];
  assert.deepEqual([row.status, row.fixedOn, row.count, row.statusChangedOn, row.lastVerifiedAt], ["fixed", "2026-10-16", 0, "2026-10-16", g.crawl.crawledAt], "fixedOn is the crawl's day; exactly half the pages is enough");
  assert.match(row.verifiedHow, /snap-2/, "the proof names the crawl");
  assert.match(row.evidence, /Fixed by evidence/);
  assert.equal(row.updatedBy, "linkmap");
  // Not from an incomplete crawl.
  const inc = parsed([group({ count: 0, items: [] })], later({ complete: false }));
  const p = plan({ crawl: inc.crawl, groups: inc.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(p.reply.fixed, 0);
  assert.equal(p.rows.length, 0, "nothing is written");
  assert.match(p.reply.ignored[0].reason, /incomplete/);
  // Nor from a crawl with under half the pages.
  const small = parsed([group({ count: 0, items: [] })], later({ pages: 205 }));
  const q = plan({ crawl: small.crawl, groups: small.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(q.reply.fixed, 0);
  assert.match(q.reply.ignored[0].reason, /under half/);
  // An incomplete crawl still adds and updates.
  const inc2 = parsed([group({ count: 20, items: urls(20) })], later({ complete: false }));
  const r = plan({ crawl: inc2.crawl, groups: inc2.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(r.reply.updated, 1);
  assert.match(r.rows[0].evidence, /incomplete crawl/);
  // With no earlier complete crawl to compare with, a complete crawl may fix.
  assert.equal(plan({ crawl: g.crawl, groups: g.groups, existing: existing1, prevCompletePages: null, newestCrawlAt: first.crawl.crawledAt }).reply.fixed, 1);
  ok("fixed only on a complete crawl with at least half the previous complete crawl's pages; an incomplete one still adds and updates");
}
{
  // Reopened, never silently.
  const fixedRow = { ...existing1[0], status: "fixed", fixedOn: "2026-10-16", statusChangedOn: "2026-10-16", count: 0 };
  const g = parsed([group({ count: 5, items: urls(5) })], { snapshotId: "snap-3", crawledAt: "2026-10-23T14:00:00Z" });
  const p = plan({ crawl: g.crawl, groups: g.groups, existing: [fixedRow], prevCompletePages: 412, newestCrawlAt: Date.parse("2026-10-16T14:00:00Z") });
  assert.deepEqual([p.reply.reopened, p.reply.updated], [1, 0]);
  assert.deepEqual([p.rows[0].status, p.rows[0].fixedOn, p.rows[0].statusChangedOn, p.rows[0].count], ["open", "2026-10-16", "2026-10-23", 5], "reopened; the first fixed day stays");
  assert.equal(p.foundAgain.length, 1);
  assert.match(p.foundAgain[0].note, /5 pages in the crawl of 2026-10-23/);
  const ev = diffIssue(fixedRow, p.rows[0], { at: NOW, source: "mcp", newId: () => "e" });
  assert.ok(ev.some((e) => e.kind === "status" && e.before === "fixed" && e.after === "open" && e.who === "linkmap"), "the reopening is a status event");
  ok("a fixed issue that is found again is reopened, with a found-again entry: never silently");
}
{
  // Won't fix stays won't fix.
  const wont = { ...existing1[0], status: "wontfix", setAsideOn: "2026-10-12", statusChangedOn: "2026-10-12" };
  const g = parsed([group({ count: 40, items: urls(40) })], later());
  const p = plan({ crawl: g.crawl, groups: g.groups, existing: [wont], prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual([p.rows[0].status, p.rows[0].setAsideOn, p.rows[0].count, p.rows[0].lastSeenOn], ["wontfix", "2026-10-12", 40, "2026-10-16"], "still set aside; only the count and last seen update");
  assert.equal(p.reply.reopened, 0);
  const gone = parsed([group({ count: 0, items: [] })], later());
  assert.equal(plan({ crawl: gone.crawl, groups: gone.groups, existing: [wont], prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt }).rows.length, 0, "and a clean crawl does not touch it");
  ok("won't fix stays won't fix");
}
{
  // The owner's severity is kept.
  const raised = { ...existing1[0], severity: "high", lmSeverity: "medium" };
  const g = parsed([group({ severity: "medium", count: 12, items: urls(12) })], later());
  const p = plan({ crawl: g.crawl, groups: g.groups, existing: [raised], prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(p.rows[0].severity, "high", "the owner raised it: kept");
  const follows = parsed([group({ severity: "high", count: 12, items: urls(12) })], later());
  const f = plan({ crawl: follows.crawl, groups: follows.groups, existing: [existing1[0]], prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual([f.rows[0].severity, f.rows[0].lmSeverity], ["high", "high"], "left alone, it follows LinkMap");
  const ownerLower = { ...existing1[0], severity: "low" };
  const l = plan({ crawl: follows.crawl, groups: follows.groups, existing: [ownerLower], prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(l.rows[0].severity, "low", "the owner lowered it: kept");
  ok("a severity the owner changed is kept; one they left follows LinkMap");
}
{
  // An older crawl changes nothing.
  const old = parsed([group({ count: 99, items: urls(99) })], { snapshotId: "snap-0", crawledAt: "2026-10-01T00:00:00Z" });
  const p = plan({ crawl: old.crawl, groups: old.groups, existing: existing1, prevCompletePages: null, newestCrawlAt: first.crawl.crawledAt });
  assert.equal(p.rows.length, 0);
  assert.equal(p.reply.ignored[0].rule, "*");
  ok("a crawl older than the newest one taken changes nothing");
}
{
  // Notices stay out of what a client reads, and out of its counts.
  const issues = p1.rows;
  const m = buildIssuesMonth({ issues, events: [], month: "2026-10" });
  assert.equal(m.found.total, 3, "four found, one of them a notice");
  assert.ok(!m.found.items.some((x) => x.id === "lm|p1|title-short"));
  const part = issuesPart(issues, [], { kind: "now", day: "2026-10-31" });
  assert.equal(part.totals.found, 3);
  assert.equal(findingsReadBack(issues).length, 4, "but LinkMap reads every rule back");
  ok("a notice is low, and left out of the client report and its counts");
}

{
  // count includes the dismissed ones; only count 0 fixes; a rule left out of a post is "not checked".
  const part = parsed([group({ count: 10, dismissed: 4, items: urls(6) })], later());
  const a = plan({ crawl: part.crawl, groups: part.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual([a.rows[0].count, a.rows[0].title], [6, "Missing meta description: 6 pages"], "the open number is count - dismissed");
  assert.match(a.rows[0].evidence, /4 more dismissed in LinkMap/);
  const allDismissed = parsed([group({ count: 5, dismissed: 5, items: [] })], later());
  const kept = plan({ crawl: allDismissed.crawl, groups: allDismissed.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual([kept.reply.fixed, kept.reply.updated, kept.rows[0].status, kept.rows[0].count], [0, 1, "open", 0], "all findings dismissed is still found: never fixed");
  assert.equal(kept.rows[0].title, "Missing meta description: none open (5 dismissed in LinkMap)");
  assert.equal(plan({ crawl: allDismissed.crawl, groups: allDismissed.groups }).rows.length, 0, "and no new issue is made for findings that were all dismissed");
  const fixedRow = { ...existing1[0], status: "fixed", fixedOn: "2026-10-12", count: 0 };
  const noReopen = plan({ crawl: allDismissed.crawl, groups: allDismissed.groups, existing: [fixedRow], prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual([noReopen.reply.reopened, noReopen.rows[0].status], [0, "fixed"], "dismissed findings do not reopen a fixed issue");
  // A rule that is missing from the post was not checked: its issue stays exactly as it is, even on a complete crawl.
  const only = parsed([group({ rule: "title-long", severity: "low", label: "Title too long", count: 3, items: urls(3) })], later());
  const p = plan({ crawl: only.crawl, groups: only.groups, existing: existing1, prevCompletePages: 412, newestCrawlAt: first.crawl.crawledAt });
  assert.deepEqual(p.rows.map((r) => r.id), ["lm|p1|title-long"], "only the rule that was sent is touched");
  ok("count includes the dismissed ones (open = count - dismissed), only count 0 fixes, all-dismissed is never fixed or reopened, and a rule left out of a post is left alone");
}
{
  // waf-blocked is LinkMap being refused by a firewall: kept, but never in what a client reads.
  const w = parsed([group({ rule: "waf-blocked", category: "technical", severity: "medium", label: "Blocked by the site's security layer", count: 12, items: urls(12) })]);
  const row = plan({ crawl: w.crawl, groups: w.groups }).rows[0];
  assert.equal(row.rule, "waf-blocked");
  assert.equal(buildIssuesMonth({ issues: [row], events: [], month: "2026-10" }), null, "not in the client's month");
  assert.equal(issuesPart([row], [], { kind: "now", day: "2026-10-31" }), null);
  ok("waf-blocked is kept in the register and left out of the client report");
}

// --- the routes -------------------------------------------------------------------------------------------------------------------------------
const srv = await startThrowawayServer();
try {
  const P = { id: "p-find", name: "Findings Test", client: "https://find.invalid/", createdAt: 1, updatedAt: 1, linkmapSync: { on: true, since: Date.now() - 5000 } };
  const OFF = { id: "p-off", name: "Switched Off", client: "https://off.invalid/", createdAt: 1, updatedAt: 1 };
  const tables = (issue) => ({ project: [P, OFF], trackedKeyword: [], workItem: [], annotation: [], issue, "~tombstones": [] });
  assert.equal((await srv.putVault(tables([]))).status, 200);
  const TOKEN = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
  const READ = (await srv.app("POST", "/api/settings/integration-tokens", { name: "Reader", scopes: ["read"] })).body.token;
  const path = (id) => `/api/v1/clients/${id}/findings`;
  const post = (b, id = P.id, token = TOKEN) => srv.v1(token, "POST", path(id), b);
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  const recent = (o = {}) => ({ snapshotId: "s1", crawledAt: ago(60), engine: "full", pages: 100, complete: true, ...o });
  const dayOf = (iso) => iso.slice(0, 10);
  const T = { s1: ago(60), s2: ago(30), s3: ago(10), s4: ago(5), s5: ago(2) };
  const eventsOf = async (issue) => (await srv.app("GET", `/api/history/issue-events?client=${P.id}&issue=${encodeURIComponent(issue)}`)).body.events;
  const issuesNow = async () => (await (await fetch(`${srv.base}/__vault/tables?names=issue`, { headers: { cookie: srv.cookie } })).json()).tables.issue;

  assert.equal((await post({ crawl: recent(), groups: [] }, OFF.id)).status, 409, "Send to LinkMap is off for that client");
  assert.equal((await post({ crawl: recent(), groups: [] }, "nope")).status, 404);
  assert.equal((await srv.v1(READ, "POST", path(P.id), { crawl: recent(), groups: [] })).status, 403, "needs the results scope");
  assert.equal((await post({ crawl: recent({ snapshotId: "" }), groups: [] })).status, 400);
  assert.equal((await srv.v1(null, "POST", path(P.id), {})).status, 401);

  // A first crawl.
  const day1 = dayOf(T.s1);
  const r1 = await post({ crawl: recent(), groups: [group({ count: 27, items: urls(27) }), group({ rule: "dup-title", category: "technical", severity: "high", label: "Duplicate titles", count: 6, items: urls(6, "/d") }), group({ rule: "title-short", severity: "notice", label: "Thin page", count: 2, items: urls(2, "/n") })] });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.deepEqual([r1.body.created, r1.body.updated, r1.body.fixed, r1.body.reopened], [3, 0, 0, 0]);
  let issues = await issuesNow();
  const meta = issues.find((i) => i.id === `lm|${P.id}|missing-meta`);
  assert.deepEqual([meta.title, meta.sourceTool, meta.createdBy, meta.count, meta.firstSeen], ["Missing meta description: 27 pages", "linkmap", "linkmap", 27, day1]);
  const ev1 = await eventsOf(meta.id);
  assert.deepEqual(ev1.map((e) => [e.kind, e.who]), [["created", "linkmap"]], "the history starts with the crawl's finding, by linkmap");
  const pages = (await srv.app("GET", `/api/history/finding-pages?issue=${encodeURIComponent(meta.id)}`)).body.pages;
  assert.deepEqual([pages.total, pages.items.length, pages.snapshotId], [27, 27, "s1"]);
  assert.match(pages.fix, /meta description/);
  // A re-post of the same crawl replays and writes nothing.
  const again = await post({ crawl: recent(), groups: [group({ count: 1, items: urls(1) })] });
  assert.equal(again.status, 200);
  assert.equal(again.body.replayed, true);
  assert.equal(again.body.created, 3, "the first answer, replayed");
  assert.equal((await issuesNow()).find((i) => i.id === meta.id).count, 27, "nothing was applied again");
  ok("POST findings: 409 while Send to LinkMap is off, 403 without the results scope, 400 for a bad crawl; a crawl creates one issue per rule with its history and pages; a re-post replays");

  // A second crawl: the count falls, one rule is fixed by evidence.
  const r2 = await post({ crawl: recent({ snapshotId: "s2", crawledAt: T.s2 }), groups: [group({ count: 12, items: urls(12) }), group({ rule: "dup-title", category: "technical", severity: "high", label: "Duplicate titles", count: 0, items: [] }), group({ rule: "title-short", severity: "notice", label: "Thin page", count: 2, items: urls(2, "/n") })] });
  assert.deepEqual([r2.body.created, r2.body.updated, r2.body.fixed, r2.body.reopened], [0, 2, 1, 0], JSON.stringify(r2.body));
  issues = await issuesNow();
  const dups = issues.find((i) => i.id === `lm|${P.id}|dup-title`);
  assert.deepEqual([dups.status, dups.fixedOn, dups.count], ["fixed", dayOf(T.s2), 0], "fixed by evidence, with the crawl's day");
  assert.match(dups.verifiedHow, /s2/);
  const kinds = (await eventsOf(meta.id)).map((e) => e.kind);
  assert.deepEqual(kinds, ["created", "count"], "27 → 12 is a dated event");
  assert.deepEqual((await eventsOf(dups.id)).map((e) => e.kind), ["created", "status", "verified", "count"], "found, then fixed by the crawl, with the count going to 0");

  // Found again: reopened with its own event. Then the owner sets it aside; it stays aside.
  const r3 = await post({ crawl: recent({ snapshotId: "s3", crawledAt: T.s3 }), groups: [group({ rule: "dup-title", category: "technical", severity: "high", label: "Duplicate titles", count: 3, items: urls(3, "/d") })] });
  assert.deepEqual([r3.body.reopened, r3.body.updated], [1, 0]);
  assert.equal((await issuesNow()).find((i) => i.id === dups.id).status, "open");
  assert.ok((await eventsOf(dups.id)).some((e) => e.kind === "found-again" && e.who === "linkmap"), "a found-again event");
  const set = (await issuesNow()).map((i) => (i.id === dups.id ? { ...i, status: "wontfix", setAsideOn: day1, statusChangedOn: day1, updatedBy: "operator", updatedAt: Date.now() } : i));
  assert.equal((await srv.putVault(tables(set))).status, 200);
  const r4 = await post({ crawl: recent({ snapshotId: "s4", crawledAt: T.s4 }), groups: [group({ rule: "dup-title", category: "technical", severity: "high", label: "Duplicate titles", count: 9, items: urls(9, "/d") })] });
  assert.deepEqual([r4.body.reopened, r4.body.updated], [0, 1]);
  const kept = (await issuesNow()).find((i) => i.id === dups.id);
  assert.deepEqual([kept.status, kept.count], ["wontfix", 9], "won't fix stays; the count still moves");

  // An incomplete crawl never fixes.
  const r5 = await post({ crawl: recent({ snapshotId: "s5", complete: false, crawledAt: T.s5 }), groups: [group({ count: 0, items: [] })] });
  assert.deepEqual([r5.body.fixed, r5.body.ignored.length], [0, 1]);
  assert.equal((await issuesNow()).find((i) => i.id === meta.id).status, "open");
  ok("the same rules over HTTP: fixed by evidence on a complete crawl, found again reopens with its own event, won't fix stays, an incomplete crawl fixes nothing");

  // Read back.
  const back = await srv.v1(READ, "GET", path(P.id));
  assert.equal(back.status, 200);
  assert.equal(back.body.sendToLinkmap, true);
  assert.deepEqual(Object.keys(back.body).filter((k) => ["ok", "schemaVersion", "items", "nextCursor"].includes(k)).sort(), ["items", "nextCursor", "ok", "schemaVersion"], "the list envelope of the other reads");
  assert.equal(back.body.nextCursor, null);
  const byRule = Object.fromEntries(back.body.items.map((f) => [f.rule, f]));
  assert.deepEqual([byRule["dup-title"].status, byRule["dup-title"].wontFix, byRule["dup-title"].fixedOn], ["wontfix", true, dayOf(T.s2)]);
  assert.deepEqual([byRule["missing-meta"].status, byRule["missing-meta"].fixedOn, byRule["missing-meta"].wontFix], ["open", null, false]);
  ok("GET findings reads each crawl-found issue back as {rule, status, fixedOn, wontFix} in the list envelope");
  console.log("issues findings: all checks passed");
} finally {
  await srv.stop();
}
process.exit(0);
