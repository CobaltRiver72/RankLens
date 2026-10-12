// The issue history (docs/ISSUES-HISTORY-PLAN.md), the parts that need no server: the dates a status change sets, the diff that makes events,
// what status an issue had on a day, the month's found / fixed / open / set-aside list in a client's words, the frozen snapshot part, the
// report page, the timeline markers, the history store (kept for good), the save hook's recorder and the one-time backfill.
// Run: node test/issues_history_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { buildIssue, statusDates } from "../src/lib/issues/model.ts";
import { backfillEvents, diffIssue, eventLine, fixedDay, setAsideDay, statusOn } from "../src/lib/issues/history.ts";
import { buildIssuesMonth, clientLineOf, issueAsWork, renderIssuesMonthHtml } from "../src/lib/issues/month.ts";
import { issueTimelineEvents } from "../src/lib/issues/timeline.ts";
import { issuesPart } from "../src/lib/report/snapshot.ts";
import { buildReport, htmlRuleProblem, renderReportHtml } from "../src/lib/report/monthly.ts";
import { buildSinceReport, renderSinceHtml } from "../src/lib/report/since.ts";
import { buildYearReport, renderYearHtml } from "../src/lib/report/year.ts";
import { assemble } from "../src/lib/report/snapshot.ts";
import { changedIssueRows, createHistoryBackfill, createIssueRecorder, issueRowsOfVault, openHistoryStore } from "../server/historyStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const at = (day, hour = 10) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
const ctxFor = (today) => ({ now: at(today), today, random: () => `r-${Math.random().toString(36).slice(2)}` });
let n = 0;
const newId = () => `e${++n}`;
const C = "https://c.example";

// --- the dates a status change sets ---------------------------------------------------------------------------------------------------
const a = buildIssue(
  { projectId: "p1", title: "Two H1s on /ceramic/", category: "on-page", severity: "high", url: `${C}/ceramic/`, dedupeKey: "two-h1", createdBy: "claude", clientLine: "The ceramic coating page had two main headings, which made it unclear to Google what the page is for." },
  ctxFor("2026-09-10"),
);
assert.equal(a.fixedOn, undefined);
assert.equal(a.firstSeen, "2026-09-10");
assert.deepEqual(statusDates(a, "fixed", "2026-09-20"), { statusChangedOn: "2026-09-20", fixedOn: "2026-09-20" });
assert.deepEqual(statusDates({ status: "fixed", fixedOn: "2026-09-20" }, "open", "2026-09-25"), { statusChangedOn: "2026-09-25" }, "reopening keeps fixedOn");
assert.deepEqual(statusDates({ status: "open", fixedOn: "2026-09-20" }, "fixed", "2026-10-02"), { statusChangedOn: "2026-10-02" }, "fixed again: the first fixed day stays");
assert.deepEqual(statusDates({ status: "open" }, "wontfix", "2026-09-21"), { statusChangedOn: "2026-09-21", setAsideOn: "2026-09-21" });
const back = statusDates({ status: "wontfix", setAsideOn: "2026-09-21" }, "open", "2026-09-30");
assert.ok("setAsideOn" in back && back.setAsideOn === undefined, "taken out of won't fix: the set-aside day goes");
assert.deepEqual(statusDates(a, "open", "2026-09-20"), {}, "no change, no dates");
assert.equal(buildIssue({ projectId: "p1", title: "x", category: "technical", severity: "low", status: "fixed" }, ctxFor("2026-09-10")).fixedOn, "2026-09-10");
ok("a status change dates itself: statusChangedOn, the first fixedOn (kept when reopened), setAsideOn (gone when it leaves won't fix)");

// --- the diff ---------------------------------------------------------------------------------------------------------------------------
const made = diffIssue(null, a, { at: at("2026-09-10"), source: "mcp", actor: "claude", newId });
assert.equal(made.length, 1);
assert.deepEqual([made[0].kind, made[0].who, made[0].after, made[0].note, made[0].day, made[0].client], ["created", "claude", "open", "Two H1s on /ceramic/", "2026-09-10", "p1"]);
const a2 = { ...a, status: "fixed", ...statusDates(a, "fixed", "2026-09-20"), severity: "critical", verifiedHow: "live curl 200", lastVerifiedAt: at("2026-09-20"), linkedWorkItemIds: ["w1"], updatedBy: "operator", updatedAt: at("2026-09-20") };
const changed = diffIssue(a, a2, { at: at("2026-09-20"), source: "app", actor: null, newId });
assert.deepEqual(changed.map((e) => e.kind), ["status", "severity", "verified", "linked"]);
assert.ok(changed.every((e) => e.who === "you" && e.day === "2026-09-20" && e.source === "app"));
assert.equal(eventLine(changed[0]), "Status Open → Fixed");
assert.equal(eventLine(changed[1]), "Severity High → Critical");
assert.match(eventLine(changed[2]), /Checked on the live site: live curl 200/);
assert.deepEqual(diffIssue(a2, { ...a2, updatedAt: at("2026-09-21") }, { at: at("2026-09-21"), source: "app", newId }), [], "only updatedAt moving is nothing");
const edited = diffIssue(a2, { ...a2, title: "One H1 too many on /ceramic/", notes: "ask the developer" }, { at: at("2026-09-22"), source: "app", newId });
assert.deepEqual(edited.map((e) => [e.kind, e.field]), [["edited", "title"], ["edited", "notes"]]);
assert.deepEqual([edited[0].before, edited[0].after], ["Two H1s on /ceramic/", "One H1 too many on /ceramic/"]);
const unlinked = diffIssue(a2, { ...a2, linkedWorkItemIds: [] }, { at: at("2026-09-22"), source: "app", newId });
assert.deepEqual([unlinked[0].kind, unlinked[0].before], ["unlinked", "w1"]);
ok("a save makes one event per thing that changed (status, severity, a live check, a linked work item, an edited field), by whom, and nothing for a save that changed nothing");

// --- what status it had on a day ---------------------------------------------------------------------------------------------------------
const issueNow = { ...a, status: "fixed" }; // no fixedOn: the history has to say
const e1 = diffIssue(null, a, { at: at("2026-09-10"), source: "mcp", actor: "claude", newId });
const step = (from, to, day) => diffIssue({ ...a, status: from }, { ...a, status: to }, { at: at(day), source: "app", newId });
const hist = [...e1, ...step("open", "fixed", "2026-09-20"), ...step("fixed", "open", "2026-09-25"), ...step("open", "fixed", "2026-10-02")];
assert.equal(statusOn(issueNow, hist, "2026-09-01"), null, "before it was found");
assert.equal(statusOn(issueNow, hist, "2026-09-15"), "open");
assert.equal(statusOn(issueNow, hist, "2026-09-22"), "fixed");
assert.equal(statusOn(issueNow, hist, "2026-09-30"), "open", "reopened on the 25th");
assert.equal(statusOn(issueNow, hist, "2026-10-05"), "fixed");
assert.equal(fixedDay(issueNow, hist), "2026-09-20", "the first time it was fixed, even though it was fixed again later");
assert.equal(fixedDay({ ...issueNow, fixedOn: "2026-09-19" }, hist), "2026-09-19", "its own date wins");
assert.equal(fixedDay(issueNow, []), null);
assert.equal(statusOn({ ...issueNow, status: "fixed", statusChangedOn: "2026-10-03" }, [], "2026-09-30"), "open", "no history: its own change date says it was still open");
ok("the status on any day, read back from the history: reopening and fixing again included; with no history its own dates are used");

// --- the month in a client's words --------------------------------------------------------------------------------------------------------
const mk = (o) => buildIssue({ projectId: "p1", sourceTool: "linkmap", ...o }, ctxFor(o.firstSeen ?? "2026-09-01"));
const i1 = { ...mk({ title: "Canonical missing on /ppf/", category: "technical", severity: "high", url: `${C}/ppf/`, firstSeen: "2026-09-05", clientLine: "The paint protection page was missing a signal that tells Google which address is the real one." }), status: "fixed", fixedOn: "2026-09-20", statusChangedOn: "2026-09-20", verifiedHow: "live curl 200", lastVerifiedAt: at("2026-09-20") };
const i2 = mk({ title: "Slow hero image", category: "speed", severity: "medium", url: `${C}/slow/`, firstSeen: "2026-09-12" });
const i3 = mk({ title: "Broken canonical sitewide", category: "technical", severity: "critical", firstSeen: "2026-08-20", clientLine: "LinkMap says the canonical is broken" });
const i4 = { ...mk({ title: "Thin tag pages", category: "content", severity: "low", firstSeen: "2026-09-15", notes: "internal: the client refused" }), status: "wontfix", setAsideOn: "2026-09-28", statusChangedOn: "2026-09-28" };
const i5 = { ...mk({ title: "Missing alt text", category: "on-page", severity: "high", url: `${C}/alt/`, firstSeen: "2026-09-02", clientLine: "ShopPositioner added the alt text" }), status: "fixed", fixedOn: "2026-10-03", statusChangedOn: "2026-10-03" };
const i6 = { ...mk({ title: "Duplicate service page", category: "duplication", severity: "medium", url: `${C}/dup/`, firstSeen: "2026-08-25" }), status: "fixed", fixedOn: "2026-09-02", statusChangedOn: "2026-09-02" };
const all = [i1, i2, i3, i4, i5, i6];
assert.doesNotMatch(clientLineOf(i3), /linkmap/i, "a line naming a tool is replaced by the standard one");
assert.doesNotMatch(clientLineOf(i5), /positioner/i, "a line naming the agency is replaced by the standard one");
assert.match(clientLineOf(i2), /slow-loading page/);
const m = buildIssuesMonth({ issues: all, events: [], month: "2026-09", after: { [i6.id]: { verdict: "improved", note: "Up after the work (28 days)." }, [i1.id]: { verdict: "improved", note: "too early" } } });
assert.equal(m.found.total, 4);
assert.deepEqual(m.found.bySeverity, { critical: 0, high: 2, medium: 1, low: 1 });
assert.equal(m.fixed.total, 2, "i1 and i6; i5 was fixed in October");
assert.deepEqual(m.fixed.items.map((x) => x.fixedOn), ["2026-09-02", "2026-09-20"]);
assert.equal(m.fixed.items[1].checked, "checked on the live site, 2026-09-20", "how it was checked, with no method or tool");
assert.equal(m.fixed.items[0].checked, "marked fixed");
assert.equal(m.stillOpen.total, 3, "open at month end: i2, i3 and i5 (not yet fixed on 30 Sept)");
assert.equal(m.stillOpen.openHighOrCritical, 2);
assert.deepEqual(m.stillOpen.items.map((x) => x.severity), ["critical", "high"], "worst first");
assert.equal(m.setAside, 1);
assert.deepEqual(m.after.map((x) => [x.line === clientLineOf(i6), x.after, x.verdict]), [[true, 28, "improved"]], "only a fix about 28, 56 or 90 days old has an after line");
assert.equal(setAsideDay(i4, []), "2026-09-28");
const none = buildIssuesMonth({ issues: [], events: [], month: "2026-09" });
assert.equal(none, null, "nothing to say, no section");
const html = renderIssuesMonthHtml(m, "September 2026");
assert.match(html, /<h2>Site issues this month<\/h2>/);
assert.match(html, /What Google did after earlier fixes/);
for (const bad of ["Canonical missing", "Slow hero image", "Thin tag pages", "internal:", "linkmap", "ShopPositioner", "live curl"]) assert.ok(!html.toLowerCase().includes(bad.toLowerCase()), `the client page does not show "${bad}"`);
ok("the month: found by severity, fixed with its day and how it was checked, still open at month end, a set-aside count; plain lines only, no titles, tools, notes or methods");

// #50: fixed on the 20th, reopened on the 25th, fixed again on 2 Oct. September doesn't report it fixed; October counts the re-fix.
assert.equal(buildIssuesMonth({ issues: [issueNow], events: hist, month: "2026-09" }).fixed.total, 0, "reopened before the month ended: not fixed in September");
assert.deepEqual(buildIssuesMonth({ issues: [issueNow], events: hist, month: "2026-10" }).fixed.items.map((x) => x.fixedOn), ["2026-10-02"], "the re-fix is counted in October");
ok("#50: a reopened issue isn't reported as fixed; a re-fix is counted in its own month");

// --- the report page ----------------------------------------------------------------------------------------------------------------------------
const input = { client: { id: "p1", name: "Test Detailer", domain: "c.example" }, month: "2026-09", today: "2026-10-10", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: all.map((i) => ({ status: i.status, severity: i.severity, firstSeen: i.firstSeen })), issuesMonth: m };
const report = buildReport(input);
assert.ok(report.headline.some((h) => /2 site issues were fixed/.test(h)), JSON.stringify(report.headline));
const page = renderReportHtml(report);
assert.match(page, /Site issues this month/);
assert.equal(htmlRuleProblem(page), null, "the page breaks no hard rule");
const old = renderReportHtml(buildReport({ ...input, issuesMonth: undefined }));
assert.match(old, /<h2>Site issues<\/h2>/, "a report without the month's list keeps the old count");
ok("the monthly report carries the section and a headline line; without the list it keeps the old open count; the page passes the hard-rule check");

// --- the frozen snapshot part, Since we started, Year in review ----------------------------------------------------------------------------------
const spec = { kind: "month", month: "2026-09" };
const part = issuesPart(all, [], spec);
assert.deepEqual(part.totals, { found: 6, fixed: 2, open: 3, openHighOrCritical: 2, setAside: 1 });
assert.equal(part.day, "2026-09-30");
assert.equal(part.month.found.length, 4);
assert.equal(part.month.fixed.length, 2);
assert.equal(part.month.setAside, 1);
assert.deepEqual(part.byCategory.find((c) => c.category === "technical"), { category: "technical", label: "Technical", found: 2, fixed: 1 });
const start = issuesPart(all, [], { kind: "start", day: "2026-09-01" });
assert.deepEqual(start.totals, { found: 2, fixed: 0, open: 2, openHighOrCritical: 1, setAside: 0 });
assert.equal("month" in start, false, "a start snapshot has no month list");
assert.equal(issuesPart([], [], spec), null);
const client = { id: "p1", name: "Test Detailer" };
const snapOf = (sp, issues) => assemble(sp, client, { issues: issuesPart(issues, [], sp) }, at("2026-10-04"));
const baseSnap = snapOf({ kind: "start", day: "2026-09-01" }, all);
const nowSnap = snapOf({ kind: "now", day: "2026-10-10" }, all);
const since = buildSinceReport({ client, startedOn: "2026-09-01", baselineId: 1, baseline: baseSnap, now: nowSnap, work: [] });
assert.ok(since.headline.some((h) => /Site issues: 4 found and 3 fixed since the start, 2 still open/.test(h)), JSON.stringify(since.headline));
assert.match(renderSinceHtml(since), /<h2>Site issues<\/h2>/);
const oldBase = { ...baseSnap };
delete oldBase.issues;
const sinceOld = buildSinceReport({ client, startedOn: "2026-09-01", baselineId: 1, baseline: oldBase, now: nowSnap, work: [] });
assert.ok(!sinceOld.headline.some((h) => /Site issues/.test(h)), "a starting point written before issues were kept is never filled in");
assert.match(renderSinceHtml(sinceOld), /written before issues were kept/);
const monthSnap = snapOf(spec, all);
const year = buildYearReport({ client, startedOn: "2026-09-01", baseline: baseSnap, summaries: [{ ...monthSnap, month: "2026-09" }] });
assert.ok(year.issuesByCategory.length > 0);
assert.match(renderYearHtml(year), /Site issues, found and fixed/);
ok("the frozen snapshot holds the issue counts and the month's list; Since we started and the Year in review show them by category, and never invent a figure for a snapshot that predates them");

// --- the timeline markers -----------------------------------------------------------------------------------------------------------------------------
const marks = issueTimelineEvents([i1, i3], []);
assert.deepEqual(marks.map((x) => [x.kind, x.day]), [["issue-found", "2026-08-20"], ["issue-found", "2026-09-05"], ["issue-fixed", "2026-09-20"]]);
assert.equal(marks[2].ref.issueId, i1.id);
assert.equal(marks[2].tone, "up");
ok("found and fixed markers for the timeline, each opening its issue");

// --- an issue as finished work (what Google did after) -----------------------------------------------------------------------------------------
assert.deepEqual(
  [issueAsWork(i1, "2026-09-20")?.subjectKind, issueAsWork(i3, "2026-09-20")?.subjectKind, issueAsWork({ ...i3, subject: "ceramic coating" }, "2026-09-20", new Set(["ceramic coating"]))?.subjectKind, issueAsWork(i3, null)],
  ["page", "site", "keyword", null],
);
ok("a fixed issue is read as work done on its page, a tracked keyword or the whole site, and an unfixed one is not read at all");

// --- the store: kept for good -------------------------------------------------------------------------------------------------------------------
const opened = await openHistoryStore(":memory:");
assert.ok(opened.ok, opened.reason);
const store = opened.store;
const live = [...made, ...changed].map((e, i) => ({ ...e, id: `live-${i}` }));
assert.equal(store.addEvents(live), live.length);
assert.equal(store.addEvents(live), 0, "an event stored twice is stored once");
assert.deepEqual(store.events("p1").map((e) => e.id), live.map((e) => e.id), "oldest first");
assert.equal(store.events("p1", { issueId: "nope" }).length, 0);
assert.deepEqual(store.events("p1", { from: at("2026-09-15") }).map((e) => e.kind), ["status", "severity", "verified", "linked"]);
assert.throws(() => store.db.exec("UPDATE issue_event SET who = 'someone'"), /never changed/);
assert.throws(() => store.db.exec("DELETE FROM issue_event WHERE source = 'app'"), /never deleted/);
assert.throws(() => store.db.exec("DELETE FROM issue_event"), /never deleted/);
assert.equal(store.events("p1").length, live.length, "what the app and Claude changed is still all there");
store.setMeta("x", { a: 1 });
assert.deepEqual(store.meta("x"), { a: 1 });
assert.equal(store.meta("nope", "dflt"), "dflt");
const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-history-")), "copy.sqlite");
store.backupTo(copy);
const cdb = new DatabaseSync(copy, { readOnly: true });
assert.equal(Number(cdb.prepare("SELECT COUNT(*) AS n FROM issue_event").get().n), live.length, "a verified copy for the daily off-server set");
cdb.close();
ok("the store keeps every event: stored once, oldest first, never edited or deleted, and copied for the daily off-server set");

// --- the save hook's recorder --------------------------------------------------------------------------------------------------------------------------
const rec = createIssueRecorder({ store, now: () => at("2026-10-05", 12) });
const buf = (rows) => Buffer.from(JSON.stringify(rows));
const b1 = mk({ title: "New one", category: "schema", severity: "low", firstSeen: "2026-10-05" });
assert.equal(rec.onIssueRows({ source: "app", prev: buf([a2]), next: buf([a2]) }), 0, "the same bytes: nothing to read");
assert.equal(rec.onIssueRows({ source: "app", prev: buf([a2]), next: buf([{ updatedAt: 9, ...a2 }]) }), 0, "the same row in another key order and a moved updatedAt only: no event");
assert.equal(rec.onIssueRows({ source: "app", prev: buf([a2]), next: buf([{ ...a2, status: "wontfix" }, b1]) }), 2, "one changed, one new");
assert.equal(rec.onIssueRows({ source: "mcp", actor: "claude", results: [{ table: "issue", status: "updated", before: b1, after: { ...b1, severity: "high", updatedBy: "claude" } }, { table: "workItem", status: "updated", before: {}, after: {} }, { table: "issue", status: "unchanged", before: a, after: a }] }), 1);
const last = store.events("p1").at(-1);
assert.deepEqual([last.kind, last.who, last.source, last.before, last.after], ["severity", "claude", "mcp", "low", "high"]);
assert.equal(rec.onIssueRows({ source: "app", prev: Buffer.from("not json"), next: Buffer.from("[]") }), 0, "garbage is not a crash");
assert.equal(createIssueRecorder({ store: { addEvents() { throw new Error("disk full"); } }, log: { warn() {} } }).onIssueRows({ source: "app", prev: buf([]), next: buf([b1]) }), 0, "a failed write never throws into the save");
assert.equal(changedIssueRows(null, buf([b1])).length, 1);
const vault = Buffer.from(JSON.stringify({ project: [], issue: [a, b1], workItem: [] }));
assert.deepEqual(issueRowsOfVault(vault).map((r) => r.id), [a.id, b1.id]);
ok("the recorder turns a whole-vault save and an MCP patch into events, ignores what did not change, and can never fail the save");

// --- the backfill ------------------------------------------------------------------------------------------------------------------------------------
const X = { ...mk({ title: "Old finding", category: "technical", severity: "high", firstSeen: "2026-08-01" }), status: "fixed", fixedOn: "2026-09-04", statusChangedOn: "2026-09-04" };
const X0 = { ...X, status: "in-progress", fixedOn: undefined, statusChangedOn: "2026-08-10" };
const X1 = { ...X };
const events = backfillEvents([X], [{ day: "2026-08-15", issues: [X0] }, { day: "2026-09-05", issues: [X1] }], "2026-10-09");
assert.deepEqual(events.map((e) => [e.kind, e.day, e.before, e.after, e.source]), [
  ["created", "2026-08-01", null, "open", "backfill"],
  ["status", "2026-08-10", "open", "in-progress", "backup"],
  ["status", "2026-09-04", "in-progress", "fixed", "backup"],
]);
assert.deepEqual(backfillEvents([X], [{ day: "2026-08-15", issues: [X0] }, { day: "2026-09-05", issues: [X1] }], "2026-10-09").map((e) => e.id), events.map((e) => e.id), "the same ids every time");
const lone = backfillEvents([X], [], "2026-10-09");
assert.deepEqual(lone.map((e) => [e.kind, e.day, e.source]), [["created", "2026-08-01", "backfill"], ["status", "2026-09-04", "backfill"]], "no backups: today's row, dated by its own fixed day");
assert.deepEqual(backfillEvents([X], [{ day: "2026-08-15", issues: [X0] }], "2026-10-09", { liveIssueIds: new Set([X.id]) }).map((e) => e.kind), ["created", "status"], "an issue with live history is walked only as far as the newest backup");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-backfill-"));
const backups = path.join(dir, "backups");
fs.mkdirSync(backups);
fs.writeFileSync(path.join(backups, "ranklens-vault.2026-08-15T10-00-00-000Z.json.gz"), zlib.gzipSync(JSON.stringify({ project: [], issue: [X0] })));
fs.writeFileSync(path.join(backups, "ranklens-vault.2026-09-05T10-00-00-000Z.json"), JSON.stringify({ project: [], issue: [X1] }));
const fresh = (await openHistoryStore(":memory:")).store;
const bf = createHistoryBackfill({ store: fresh, current: async () => [X], backupsDir: backups, now: () => new Date("2026-10-09T12:00:00Z"), log: { log() {}, warn() {} } });
const r1 = await bf.run();
assert.equal(r1.added, 3);
assert.equal(r1.fromLocal, 2);
assert.deepEqual(fresh.events("p1").map((e) => e.kind), ["created", "status", "status"]);
assert.equal((await bf.run()).skipped, true, "once");
fresh.addEvents([{ ...made[0], id: "live-1", source: "app", issueId: "other", client: "p1" }]);
const r2 = await bf.run({ force: true });
assert.equal(r2.added, 3, "run again: the backfill's own rows are replaced, the live row stays");
assert.equal(fresh.events("p1").length, 4);
assert.equal(fresh.stats().bySource.app, 1);
ok("the backfill: a created event from firstSeen, the status changes found between backups (marked from backups), once, and re-runnable without touching live history");

console.log("issues history: all checks passed");
