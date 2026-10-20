// The change Log's pure parts (Timeline → Log, the MCP's change_log): the time formatter (zone, daylight saving), merging the sources into one ordered
// log without two copies of a record, who-mapping, the filters and paging, the person-edit record (before → after) and its log on the server.
// Run: node test/change_log_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_ZONE, dayInZone, fmtClockLine, fmtDate, fmtDateTime, fmtTime, fmtWhenLines, getOwnerZone, isValidZone, localIso, setOwnerZone, startOfDayMs, zoneAbbr, zoneName, zoneOffsetMinutes,
} from "../src/lib/ui/format.ts";
import { whoOfActor, whoOfRecord, whoOfSource, whoOfSpend } from "../src/lib/changelog/who.ts";
import { buildChangeLog, entriesFromActivity, entriesFromChecks, entriesFromSpend, groupBursts } from "../src/lib/changelog/merge.ts";
import { countBy, filterEntries, pageEntries } from "../src/lib/changelog/filters.ts";
import { MEASURE_LABEL, measuresFor, resultSince, resultsFor } from "../src/lib/changelog/result.ts";
import { PERSON_TABLES, PERSON_WINDOW_MS, buildPersonEdit, isPersonWrite } from "../src/lib/changelog/personEdit.ts";
import { diffRows } from "../src/lib/changelog/diff.ts";
import { createActivityLog } from "../server/activityLog.mjs";
import { withLocalTimes } from "../mcp/toolkit.mjs";
import { runningTool } from "../mcp/vaultSource.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const T = (iso) => Date.parse(iso);

// --- the time formatter ----------------------------------------------------------------------------------------------------------------
assert.equal(DEFAULT_ZONE, "America/Los_Angeles");
assert.equal(getOwnerZone(), DEFAULT_ZONE, "Pacific unless the owner chose another");
const NOW = T("2026-10-15T21:29:00Z"); // 2:29 PM in Los Angeles (PDT)
assert.equal(fmtDateTime(NOW, { now: NOW }), "Thu 15 Oct, 2:29 PM PDT", "the date AND the time with the zone's label");
assert.equal(fmtClockLine(NOW), "Thu, Oct 15 · Pacific time · PDT", "the header clock's line");
assert.equal(fmtTime(NOW), "2:29 PM PDT");
assert.deepEqual(fmtWhenLines(NOW, { now: NOW }), ["Thu 15 Oct", "2:29 PM PDT"]);
assert.equal(localIso(NOW), "2026-10-15T14:29:00-07:00", "the ISO time with the zone's own offset");
assert.equal(zoneAbbr(NOW), "PDT");
assert.equal(zoneName(NOW), "Pacific time");
ok("a moment reads as the owner reads it: date, time and label");

// Daylight saving: the offset and the label change with the date; the server's UTC never does.
assert.equal(fmtDateTime(T("2026-01-15T21:29:00Z"), { now: NOW }), "Thu 15 Jan, 1:29 PM PST", "winter is PST, eight hours behind");
assert.equal(localIso(T("2026-01-15T21:29:00Z")), "2026-01-15T13:29:00-08:00");
assert.equal(zoneOffsetMinutes(T("2026-07-01T00:00:00Z")), -420);
assert.equal(zoneOffsetMinutes(T("2026-12-01T00:00:00Z")), -480);
// Spring forward: Sun 8 Mar 2026, 2:00 AM becomes 3:00 AM. 09:59 UTC is 1:59 AM PST, 10:00 UTC is 3:00 AM PDT.
assert.equal(fmtDateTime(T("2026-03-08T09:59:00Z"), { now: NOW }), "Sun 8 Mar, 1:59 AM PST");
assert.equal(fmtDateTime(T("2026-03-08T10:00:00Z"), { now: NOW }), "Sun 8 Mar, 3:00 AM PDT");
// Fall back: Sun 1 Nov 2026, 2:00 AM PDT becomes 1:00 AM PST. 08:59 UTC is 1:59 AM PDT, 09:00 UTC is 1:00 AM PST again.
assert.equal(fmtDateTime(T("2026-11-01T08:59:00Z"), { now: NOW }), "Sun 1 Nov, 1:59 AM PDT");
assert.equal(fmtDateTime(T("2026-11-01T09:00:00Z"), { now: NOW }), "Sun 1 Nov, 1:00 AM PST");
ok("daylight saving: PDT in summer, PST in winter, and the two jumps of the year");

// Another zone, and a zone set once.
assert.equal(fmtDateTime(NOW, { tz: "America/New_York", now: NOW }), "Thu 15 Oct, 5:29 PM EDT");
assert.equal(fmtDateTime(NOW, { tz: "UTC", now: NOW }), "Thu 15 Oct, 9:29 PM UTC");
assert.equal(localIso(NOW, "Asia/Kolkata"), "2026-10-16T02:59:00+05:30", "a half-hour zone");
assert.equal(isValidZone("America/Los_Angeles"), true);
assert.equal(isValidZone("Pacific Standard"), false);
assert.equal(isValidZone(""), false);
assert.equal(isValidZone(null), false);
assert.equal(setOwnerZone("Not/AZone"), DEFAULT_ZONE, "a name that is not a zone is ignored");
assert.equal(setOwnerZone("America/New_York"), "America/New_York");
assert.equal(fmtDateTime(NOW, { now: NOW }), "Thu 15 Oct, 5:29 PM EDT", "the default now follows the owner's zone");
assert.equal(fmtDate(T("2026-10-16T02:00:00Z")), "15 Oct 2026", "a moment's day is the day in the owner's zone (10 PM on the 15th in New York)");
setOwnerZone(DEFAULT_ZONE);
assert.equal(fmtDate(T("2026-10-16T05:00:00Z")), "15 Oct 2026", "10 PM on the 15th in Los Angeles");
ok("a zone is set once; any other is shown on request; a bad name is refused");

// Year, midnight, days, invalid input.
assert.equal(fmtDateTime(T("2025-12-31T23:00:00Z"), { now: NOW }), "Wed 31 Dec 2025, 3:00 PM PST", "another year says so");
assert.equal(fmtDateTime(T("2026-10-15T07:00:00Z"), { now: NOW }), "Thu 15 Oct, 12:00 AM PDT", "midnight is 12:00 AM");
assert.equal(fmtDateTime(T("2026-10-15T19:00:00Z"), { now: NOW }), "Thu 15 Oct, 12:00 PM PDT", "noon is 12:00 PM");
assert.equal(fmtDateTime(null), "—");
assert.equal(fmtDateTime("nonsense"), "—");
assert.equal(fmtDateTime("2026-10-14"), "14 Oct 2026", "a day with no time keeps its own date");
assert.equal(dayInZone(T("2026-10-16T05:00:00Z")), "2026-10-15");
assert.equal(startOfDayMs("2026-10-15"), T("2026-10-15T07:00:00Z"), "the day starts at 7:00 UTC in PDT");
assert.equal(startOfDayMs("2026-01-15"), T("2026-01-15T08:00:00Z"), "and at 8:00 UTC in PST");
assert.equal(startOfDayMs("2026-03-08"), T("2026-03-08T08:00:00Z"), "the spring-forward day starts in PST");
assert.equal(startOfDayMs("2026-03-09"), T("2026-03-09T07:00:00Z"), "the next day in PDT");
ok("years, midnight and noon, days in the zone, unreadable values");

// --- who ---------------------------------------------------------------------------------------------------------------------------------
assert.equal(whoOfActor("claude"), "claude");
assert.equal(whoOfActor("person"), "you");
assert.equal(whoOfActor("operator"), "you");
assert.equal(whoOfActor("monitor"), "schedule", "the server's own passes are the schedule");
assert.equal(whoOfActor(""), "schedule");
assert.equal(whoOfActor("linkmap"), "linkmap");
assert.equal(whoOfRecord({}), "you", "no mark: the owner made it in the app");
assert.equal(whoOfRecord({ createdBy: "claude" }), "claude");
assert.equal(whoOfRecord({ createdBy: "operator", updatedBy: "claude" }), "claude");
assert.equal(whoOfRecord({ createdBy: "operator", updatedBy: "claude" }, "created"), "you");
assert.equal(whoOfRecord({ source: "linkmap" }), "linkmap");
assert.equal(whoOfSource("schedule"), "schedule");
assert.equal(whoOfSource("manual"), "you");
assert.equal(whoOfSource("claude"), "claude");
assert.equal(whoOfSource("brightlocal"), "you", "an imported report is the owner's");
assert.equal(whoOfSpend("person"), "you");
assert.equal(whoOfSpend("claude-mcp"), "claude");
assert.equal(whoOfSpend("schedule"), "schedule");
assert.equal(whoOfSpend("linkmap-request"), "linkmap");
assert.equal(whoOfSpend("linkmap-reported"), "linkmap");
ok("who: you, Claude, the schedule, LinkMap from every way a hand is recorded");

// --- the person-edit record --------------------------------------------------------------------------------------------------------------
const proj0 = { id: "p1", name: "Acme", updatedAt: 1, business: { telephone: "+13035550100", hours: [{ day: "mon", opens: "09:00", closes: "17:00" }], gbpPrimaryCategory: "Car detailing service" }, rankSchedule: { on: false } };
const proj1 = { ...proj0, updatedAt: 2, business: { ...proj0.business, hours: [{ day: "mon", opens: "08:00", closes: "17:00" }], gbpPrimaryCategory: "Car wash" } };
const e1 = buildPersonEdit({ table: "project", key: "p1", before: proj0, after: proj1, at: 1000, uid: "u1" });
assert.equal(e1.status, "updated");
assert.equal(e1.projectId, "p1");
assert.equal(e1.title, "Acme");
assert.deepEqual(Object.keys(e1.after).sort(), ["business.gbpPrimaryCategory", "business.hours"], "only the fields that changed, nested ones by path");
assert.equal(e1.before["business.gbpPrimaryCategory"], "Car detailing service");
assert.equal(e1.after["business.gbpPrimaryCategory"], "Car wash");
assert.equal("telephone" in (e1.after ?? {}), false);
assert.equal(JSON.stringify(e1).includes("updatedAt"), false, "bookkeeping is left out");
const d1 = diffRows(e1.before, e1.after);
assert.deepEqual(d1.map((d) => [d.label, d.from, d.to]), [
  ["Hours", "Mon 09:00–17:00", "Mon 08:00–17:00"],
  ["Primary category", "Car detailing service", "Car wash"],
], "before → after reads in words, hours spelled out");
assert.equal(buildPersonEdit({ table: "project", key: "p1", before: proj0, after: { ...proj0, updatedAt: 9 }, at: 1, uid: "u" }), null, "a write that changed only bookkeeping is not a change");
assert.equal(buildPersonEdit({ table: "project", key: "p1", before: proj0, after: { ...proj0, competitorDomains: ["a.com"], apiClientId: "x" }, at: 1, uid: "u" }), null, "fields the app keeps itself are not the owner's");
assert.equal(buildPersonEdit({ table: "rankFact", key: "r1", before: null, after: { id: "r1" }, at: 1, uid: "u" }), null, "a bulk table is not logged");
assert.equal(PERSON_TABLES.has("trackedKeyword") && PERSON_TABLES.has("project") && PERSON_TABLES.has("annotation"), true);
const kw0 = { id: "k1", projectId: "p1", query: "ceramic coating naples", status: "active", tier: "money", addedAt: 5 };
const eAdd = buildPersonEdit({ table: "trackedKeyword", key: "k1", before: null, after: kw0, at: 2000, uid: "u2" });
assert.equal(eAdd.status, "inserted");
assert.equal(eAdd.title, "ceramic coating naples");
assert.equal(eAdd.before, null);
assert.equal(eAdd.after.query, "ceramic coating naples");
const eUpd = buildPersonEdit({ table: "trackedKeyword", key: "k1", before: kw0, after: { ...kw0, status: "retired", updatedAt: 3 }, at: 3000, uid: "u3" });
assert.deepEqual(eUpd.before, { status: "active" });
assert.deepEqual(eUpd.after, { status: "retired" });
const wk = buildPersonEdit({ table: "workItem", key: "w1", before: { id: "w1", projectId: "p1", kind: "title", title: "T", status: "open", subjectKind: "page", subjectValue: "https://a.com/" }, after: { id: "w1", projectId: "p1", kind: "title", title: "T", status: "done", subjectKind: "page", subjectValue: "https://a.com/" }, at: 1, uid: "uw" });
assert.deepEqual(wk.ctx, { kind: "title", subjectKind: "page", subjectValue: "https://a.com/" }, "an update keeps what the record is about, beside what changed");
assert.deepEqual(wk.after, { status: "done" });
const eRem = buildPersonEdit({ table: "trackedKeyword", key: "k1", before: kw0, after: null, at: 4000, uid: "u4" });
assert.equal(eRem.status, "removed");
assert.equal(eRem.after, null);
assert.equal(eRem.before.query, "ceramic coating naples", "a remove keeps what was there: nothing is lost to the log");
const eBig = buildPersonEdit({ table: "annotation", key: "a1", before: { id: "a1", projectId: "p1", label: "x", note: "n" }, after: { id: "a1", projectId: "p1", label: "x", note: "y".repeat(10_000) }, at: 1, uid: "u5" });
assert.ok(JSON.stringify(eBig.after.note).length < 4200, "a very long field is cut");
// The gate: only a write just after the owner used the page.
assert.equal(isPersonWrite(10_000, 9_000), true);
assert.equal(isPersonWrite(10_000 + PERSON_WINDOW_MS, 10_000), true);
assert.equal(isPersonWrite(10_001 + PERSON_WINDOW_MS, 10_000), false, "a timer long after the last click is not the owner");
assert.equal(isPersonWrite(10_000, null), false, "no input yet: not the owner");
ok("the person edit records who, when, the client and only what changed, before → after; nothing is dropped");

// --- the person log on the server (appended like Claude's) ----------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-changelog-"));
const log = createActivityLog(dir);
const nowMs = Date.now();
const r1 = await log.appendPerson([{ ...e1, at: nowMs - 5000 }, { ...eAdd, at: nowMs - 4000 }, { table: "rankFact", key: "x", status: "inserted" }, { table: "project", key: "p1", status: "deleted" }, null]);
assert.deepEqual(r1, { accepted: 2, duplicates: 0, rejected: 3 });
const r2 = await log.appendPerson([{ ...e1, at: nowMs - 5000 }]);
assert.deepEqual(r2, { accepted: 0, duplicates: 1, rejected: 0 }, "a post sent again after a lost answer is not logged twice");
const read = await log.read({ project: "p1", limit: 50 });
assert.equal(read.length, 2);
assert.equal(read.every((x) => x.actor === "person"), true);
const fresh = createActivityLog(dir);
const r3 = await fresh.appendPerson([{ ...e1, at: nowMs - 5000 }]);
assert.equal(r3.duplicates, 1, "and not after a restart either (the tail of the file is read back)");
// A browser clock far in the future or the past is the server's now.
await log.appendPerson([{ uid: "far", table: "project", key: "p1", projectId: "p1", status: "updated", at: nowMs + 10 * 86_400_000, before: { a: 1 }, after: { a: 2 } }]);
const far = (await log.read({ project: "p1", limit: 50 })).find((x) => x.uid === "far");
assert.ok(Math.abs(far.at - Date.now()) < 5000);
// The whole path: the log's lines become entries with who "you".
const logged = await log.read({ project: "p1", limit: 50, cap: 100 });
const asEntries = entriesFromActivity(logged, { projectId: "p1" });
assert.equal(asEntries.every((e) => e.who === "you"), true);
const hours = asEntries.find((e) => e.kind === "gbp");
assert.ok(hours, "a Business Profile edit by the owner is a Business Profile entry");
assert.match(hours.title, /Changed Business Profile: /);
assert.deepEqual(hours.changes.map((c) => c.label), ["Hours", "Primary category"]);
ok("the person log is appended on the server, once, and reads back as the owner's entries");

// --- merging -----------------------------------------------------------------------------------------------------------------------------
const P = "p1";
const act = (o) => ({ at: 0, n: 0, actor: "claude", projectId: P, status: "updated", before: null, after: null, ...o });
const activity = [
  act({ at: T("2026-10-15T20:00:00Z"), table: "workItem", key: "w1", status: "inserted", after: { id: "w1", projectId: P, kind: "title", title: "Rewrite the Naples title", status: "open", subjectKind: "page", subjectValue: "https://acme.com/naples/" } }),
  act({ at: T("2026-10-15T20:30:00Z"), actor: "person", table: "workItem", key: "w1", before: { status: "open" }, after: { status: "done" }, title: "Rewrite the Naples title", ctx: { kind: "title", subjectKind: "page", subjectValue: "https://acme.com/naples/" } }),
  act({ at: T("2026-10-14T18:00:00Z"), actor: "monitor", table: "linkPlanItem", key: "l1", before: { status: "live" }, after: { status: "lost" }, title: "acme.com/naples" }),
  act({ at: T("2026-10-13T18:00:00Z"), actor: "person", table: "project", key: P, before: { "business.hours": [{ day: "mon", opens: "09:00", closes: "17:00" }], "rankSchedule.on": false }, after: { "business.hours": [{ day: "mon", opens: "08:00", closes: "17:00" }], "rankSchedule.on": true } }),
  act({ at: 1, projectId: "other", table: "workItem", key: "wX", status: "inserted", after: { id: "wX", title: "another client" } }),
];
const records = {
  annotation: [
    { id: "a1", projectId: P, date: "2026-10-12", kind: "gbp", label: "Added photos to the profile", createdAt: T("2026-10-12T15:00:00Z"), note: "12 new photos" },
    { id: "a2", projectId: P, date: "2026-10-10", kind: "title", label: "Title changed", source: "log-a-change" },
    // Typed on 15 Oct for 5 Oct, naming two keywords and no page.
    { id: "a3", projectId: P, date: "2026-10-05", kind: "content", label: "New copy", keywords: ["k one", "k two"], createdAt: T("2026-10-15T15:00:00Z") },
    { id: "ann|link-live|l9", projectId: P, date: "2026-10-09", kind: "links", label: "the link-live twin" },
    { id: "gu", projectId: P, date: "2026-10-01", kind: "algorithm-update", label: "A Google update" },
  ],
  workItem: [
    { id: "w1", projectId: P, kind: "title", title: "Rewrite the Naples title", status: "done", doneOn: "2026-10-15" },
    { id: "w2", projectId: P, kind: "content", title: "Write the Estero page", status: "done", doneOn: "2026-10-08", subjectKind: "page", subjectValue: "https://acme.com/estero/" },
  ],
  linkPlanItem: [{ id: "l2", projectId: P, vendorDomain: "chamber.org", targetPage: "https://acme.com/", liveAt: "2026-10-05", status: "live" }, { id: "l1", projectId: P, vendorDomain: "acme.com", targetPage: "https://acme.com/naples/", status: "lost", lostAt: T("2026-10-14T18:00:00Z") }],
  marked: [{ table: "trackedKeyword", rows: [{ id: "k9", projectId: P, query: "ppf naples", createdBy: "claude", addedAt: T("2026-09-30T12:00:00Z"), status: "active" }, { id: "k8", projectId: P, query: "hand made", addedAt: 1 }] }],
};
const spend = [
  { id: "r1", startedAt: T("2026-10-15T14:00:00Z"), endedAt: T("2026-10-15T14:01:00Z"), feature: "google-check", source: "schedule", label: "Scheduled pass", balanceBefore: 50, balanceAfter: 49.97, charged: 0.03, calls: 3 },
  { id: "r2", startedAt: T("2026-10-15T15:00:00Z"), endedAt: T("2026-10-15T15:00:30Z"), feature: "ai-questions", source: "claude-mcp", sourceDetail: "run_ai_check", label: "AI check", balanceBefore: 49.97, balanceAfter: 49.5, charged: 0.47, calls: 12 },
  { id: "r3", startedAt: T("2026-10-12T16:00:00Z"), endedAt: T("2026-10-12T16:05:00Z"), feature: "map-grid", source: "person", label: "Grid scan", balanceBefore: 50, balanceAfter: 49.88, charged: 0.12, calls: 49 },
  { id: "r4", startedAt: T("2026-10-11T16:00:00Z"), feature: "volumes", source: "person", label: "Volumes", charged: 0, calls: 1 },
];
const checks = [
  ...["ppf naples", "ceramic coating naples", "tint naples"].map((k, i) => ({ id: `c${i}`, keyword: k, location: "Naples,Florida,United States", checkedAt: T("2026-10-15T14:00:10Z") + i * 20_000, source: "schedule" })),
  { id: "m1", keyword: "ppf naples", location: "Naples,Florida,United States", checkedAt: T("2026-10-15T16:00:00Z"), source: "manual", kind: "maps" },
  { id: "c9", keyword: "ppf naples", location: "Naples,Florida,United States", checkedAt: T("2026-10-10T14:00:10Z"), source: "claude" },
];
const scans = [{ id: "s1", keyword: "ppf naples", startedAt: T("2026-10-12T16:00:10Z"), finishedAt: T("2026-10-12T16:04:50Z"), costUsd: 0.12, status: "done", source: "manual", size: 7 }, { id: "s2", keyword: "ppf naples", startedAt: T("2026-09-01T16:00:00Z"), finishedAt: T("2026-09-01T16:00:00Z"), costUsd: 0, status: "done", source: "brightlocal", size: 9, imported: true }];
const imports = [{ id: "i1", at: T("2026-10-09T12:00:00Z"), competitor: "rival.com", tool: "ahrefs", report: "backlinks", rows: 400, fileName: "rival.csv", source: "file" }, { id: "i2", at: T("2026-10-08T12:00:00Z"), competitor: "rival2.com", tool: "ahrefs", report: "refdomains", rows: 90, source: "claude" }];
const gbpEvents = [{ id: "g1", at: T("2026-10-07T12:00:00Z"), kind: "gbp_hours", summary: "Hours changed", detail: { you: true } }, { id: "g2", at: T("2026-10-07T12:00:00Z"), kind: "gbp_hours", summary: "A rival's hours changed", detail: { you: false } }, { id: "g3", at: T("2026-10-07T12:00:00Z"), kind: "serp_something", summary: "not a profile change", detail: { you: true } }];
const pageChanges = [{ id: "pc1", url: "https://acme.com/naples/", at: T("2026-10-06T12:00:00Z"), field: "title", before: "Old", after: "New", summary: "Title changed" }, { id: "pc2", url: "https://acme.com/naples/", at: T("2026-10-06T12:00:00Z"), field: "meta", before: null, after: "A description", summary: "Meta added" }];
const patches = [{ patchId: "pp1", page: "https://acme.com/estero/", handedOverAt: "2026-10-04T12:00:00Z", summary: "Tighten the intro", scores: { content: { before: 61, after: 74 } } }];
const log1 = buildChangeLog({ projectId: P, activity, records, spend, checks, scans, imports, gbpEvents, pageChanges, patches });

// ordered, newest first, no other client's records
for (let i = 1; i < log1.length; i++) assert.ok(log1[i - 1].at >= log1[i].at, `entry ${i} is not newer than the one before it`);
assert.equal(log1.some((e) => e.title.includes("another client")), false);
const byId = (frag) => log1.filter((e) => e.id.includes(frag));
// no record twice
const workEntries = log1.filter((e) => /Rewrite the Naples title/.test(e.title));
assert.equal(workEntries.length, 2, "the work item is two entries (Claude added it, you marked it done), not a third from the record");
assert.equal(log1.some((e) => e.id === "rec|work|w1"), false, "the record's own 'done' is covered by the activity log");
assert.equal(log1.filter((e) => e.id.startsWith("rec|work|w2")).length, 1, "a done item the log has never seen comes from the record");
assert.equal(log1.some((e) => e.title.includes("link-live twin")), false, "a link going live is one entry, not also its annotation");
assert.equal(log1.some((e) => e.title.includes("Google update")), false, "a Google update is the fleet's, not this client's doing");
assert.equal(log1.some((e) => e.id.startsWith("rec|link|l1")), false, "the lost link is in the activity log: not read again from the record");
assert.equal(log1.filter((e) => e.id.startsWith("rec|link|l2")).length, 1);
ok("one ordered list, newest first, no record twice, no other client's");

// who, kind, what changed
const doneByYou = log1.find((e) => e.title.startsWith("Marked work done"));
assert.equal(doneByYou.who, "you");
assert.equal(doneByYou.kind, "site");
assert.deepEqual(doneByYou.changes.map((c) => [c.label, c.from, c.to]), [["Status", "open", "done"]]);
assert.deepEqual(doneByYou.subject, { kind: "page", value: "https://acme.com/naples/" }, "an update carries what kind of record it was and what it was about");
const added = log1.find((e) => e.title.startsWith("Added work item"));
assert.equal(added.who, "claude");
assert.deepEqual(added.subject, { kind: "page", value: "https://acme.com/naples/" });
const lost = log1.find((e) => e.title.startsWith("Changed planned link"));
assert.equal(lost.who, "schedule", "the placement monitor is the schedule");
// a client record edit splits by what it touched
const splits = log1.filter((e) => e.id.startsWith("act|") && e.id.includes("|project|"));
assert.deepEqual(splits.map((e) => e.kind).sort(), ["gbp", "settings"], "hours are Business Profile, the SERP schedule is a setting");
assert.ok(splits.every((e) => e.who === "you"));
const settings = splits.find((e) => e.kind === "settings");
assert.deepEqual(settings.changes.map((c) => [c.label, c.from, c.to]), [["On", "no", "yes"]]);
ok("who, kind and before → after come out right for Claude, you and the schedule");

// the records with createdBy and the annotations
const kwMarked = log1.find((e) => e.id.startsWith("rec|trackedKeyword|k9"));
assert.equal(kwMarked.who, "claude");
assert.equal(kwMarked.kind, "settings");
assert.equal(log1.some((e) => e.id.includes("k8")), false, "a record nobody marked is not claimed by anyone");
const ann = log1.find((e) => e.id === "rec|annotation|a1");
assert.equal(ann.kind, "gbp");
assert.equal(ann.dayOnly, undefined, "it has the moment it was typed");
assert.equal(ann.detail, "12 new photos");
const ann2 = log1.find((e) => e.id === "rec|annotation|a2");
assert.equal(ann2.dayOnly, true, "a change logged only for a day has no time");
assert.equal(ann2.kind, "site");
assert.equal(ann2.at, T("2026-10-10T12:00:00Z"));
const ann3 = log1.find((e) => e.id === "rec|annotation|a3");
assert.equal(ann3.chart.day, "2026-10-05", "a change typed on 15 Oct for 5 Oct is read from 5 Oct, not from the day it was typed");
assert.equal(ann3.onDay, "2026-10-05");
assert.deepEqual(ann3.resultScope, { kind: "keywords", values: ["k one", "k two"] }, "a note naming two keywords is read for those keywords, not the whole client");
assert.equal(ann.onDay, undefined, "a change typed on its own day has nothing to say");
assert.equal(ann2.resultScope, undefined);
ok("records marked as Claude's, logged changes and day-only entries; a note is read from the day it says and for the keywords it names");

// checks, scans, spend: one record, one entry, with its cost
const sched = log1.find((e) => e.id.startsWith("chk|organic|schedule"));
assert.equal(sched.title, "SERP check: 3 keywords", "a pass of checks is one entry");
assert.equal(sched.count, 3);
assert.equal(sched.who, "schedule");
assert.deepEqual(sched.cost, { usd: 0.03, balanceBefore: 50, balanceAfter: 49.97 }, "the pass carries what it cost and the balance before and after");
assert.equal(log1.some((e) => e.id === "spend|r1"), false, "and that spend is not listed again");
assert.equal(log1.filter((e) => e.kind === "spend").map((e) => e.id).join(), "spend|r2", "the AI check has no entry of its own: it is listed as spend");
const aiSpend = log1.find((e) => e.id === "spend|r2");
assert.equal(aiSpend.who, "claude");
assert.equal(aiSpend.cost.usd, 0.47);
assert.match(aiSpend.whoDetail, /Claude \(MCP\) · run_ai_check/);
assert.equal(log1.some((e) => e.id === "spend|r3"), false, "a grid scan's spend is on the scan");
assert.equal(log1.some((e) => e.id === "spend|r4"), false, "a free run is not spend");
const scan = log1.find((e) => e.id === "scan|s1");
assert.equal(scan.cost.usd, 0.12);
assert.equal(scan.who, "you");
assert.equal(scan.kind, "checks");
assert.match(scan.title, /Map grid scan: ppf naples/);
const impScan = log1.find((e) => e.id === "scan|s2");
assert.match(impScan.title, /Imported map grid scan/);
assert.equal(impScan.cost, undefined);
const mapsCheck = log1.find((e) => e.id.startsWith("chk|maps"));
assert.equal(mapsCheck.who, "you");
assert.match(mapsCheck.title, /Google Maps rank check: ppf naples/);
const claudeCheck = log1.find((e) => e.id.startsWith("chk|organic|claude"));
assert.equal(claudeCheck.who, "claude");
ok("checks and scans carry their cost and the spend run that bought them is not listed twice");

// imports, profile reads, page changes, patches
assert.equal(log1.find((e) => e.id === "imp|i1").who, "you");
assert.equal(log1.find((e) => e.id === "imp|i2").who, "claude");
assert.equal(log1.filter((e) => e.kind === "gbp" && e.who === "seen").length, 1, "only the client's own profile change is seen; a rival's and a non-profile event are not");
const pw = log1.find((e) => e.id === "pw|pc1");
assert.equal(pw.who, "seen");
assert.deepEqual(pw.changes.map((c) => [c.label, c.from, c.to]), [["Title", "Old", "New"], ["Meta", "—", "A description"]], "two fields of one read are one entry");
const patch = log1.find((e) => e.id === "patch|pp1");
assert.equal(patch.who, "linkmap");
assert.deepEqual(patch.changes, [{ field: "contentScore", label: "Content score", from: "61", to: "74" }]);
ok("imports, profile reads, page changes and LinkMap's patches");

// every entry can open the Chart at its day
assert.ok(log1.every((e) => e.chart && /^\d{4}-\d{2}-\d{2}$/.test(e.chart.day)));
assert.equal(log1.find((e) => e.id === "chk|organic|schedule|c0").chart.day, "2026-10-15");
assert.equal(log1.find((e) => e.id.startsWith("act|") && e.kind === "gbp").chart.metric, "coverage");
// 5 PM PDT on the 15th is the 16th in UTC: the chart's day is the owner's day
const late = buildChangeLog({ projectId: P, activity: [act({ at: T("2026-10-16T03:00:00Z"), table: "annotation", key: "z", status: "inserted", after: { id: "z", label: "late", kind: "title" } })] });
assert.equal(late[0].chart.day, "2026-10-15");
ok("each entry knows the Chart's day, in the owner's zone");

// bursts: many like things at once are one entry
const burst = [];
for (let i = 0; i < 12; i++) burst.push(act({ at: T("2026-10-15T18:00:00Z") + i * 500, n: i, actor: "person", table: "trackedKeyword", key: `kb${i}`, status: "inserted", title: `keyword ${i}`, after: { id: `kb${i}`, query: `keyword ${i}` } }));
burst.push(act({ at: T("2026-10-15T18:30:00Z"), actor: "person", table: "trackedKeyword", key: "solo", status: "inserted", title: "lone keyword", after: { id: "solo", query: "lone keyword" } }));
const grouped = entriesFromActivity(burst, { projectId: P });
assert.equal(grouped.length, 2);
const g = grouped.find((e) => e.count === 12);
assert.equal(g.title, "Added 12 tracked keywords");
assert.equal(g.items.length, 8);
assert.equal(g.who, "you");
assert.equal(grouped.find((e) => e.title.includes("lone keyword")).count, undefined, "a lone one stays itself");
const two = entriesFromActivity(burst.slice(0, 2), { projectId: P });
assert.equal(two.length, 2, "two are not a burst");
const claudeBurst = burst.slice(0, 5).map((b) => ({ ...b, actor: "claude" }));
assert.equal(entriesFromActivity([...burst.slice(0, 5), ...claudeBurst.map((b, i) => ({ ...b, key: `c${i}`, n: 20 + i }))], { projectId: P }).length, 2, "your burst and Claude's are two");
ok("a burst of like changes by one hand is one entry with a count");

// spend entry rules on their own
assert.equal(entriesFromSpend([{ id: "x", startedAt: 1, feature: "volumes", source: "schedule", label: "", charged: 0.01 }])[0].title, "Paid: Keyword volumes");
assert.equal(entriesFromChecks([], []).entries.length, 0);
{
  // A SERP check started in the app opens its spend run with no feature, only the button (Check deeper): it is that check's cost, not a
  // second "Paid: Check deeper" entry (NVS, 15 Oct 2026).
  const check = { id: "c1", keyword: "window tint", location: "Wilmington", kind: "organic", source: "manual", checkedAt: 1_000_000 };
  const run = { id: "r1", startedAt: 1_000_200, feature: "", action: "Check deeper", source: "person", label: "Check deeper: 1 keyword, Wilmington", charged: 0.003, balanceBefore: 46.62254, balanceAfter: 46.61954 };
  const { entries, used } = entriesFromChecks([check], [run]);
  assert.equal(entries[0].cost?.usd, 0.003, "the check carries the run's cost");
  assert.ok(used.has("r1"));
  assert.equal(entriesFromSpend([run], { used }).length, 0, "and the run is not listed again");
  const other = { ...run, id: "r2", action: "Volumes", label: "Volumes: 3 keywords" };
  assert.equal(entriesFromChecks([check], [other]).entries[0].cost, undefined, "a featureless run of another button is not taken");
}

// --- filters and paging ------------------------------------------------------------------------------------------------------------------
const all = log1;
assert.ok(filterEntries(all, { kind: "checks" }).every((e) => e.kind === "checks"));
assert.ok(filterEntries(all, { kind: "checks" }).length >= 4);
assert.ok(filterEntries(all, { who: "claude" }).every((e) => e.who === "claude"));
assert.equal(filterEntries(all, { kind: "all", who: "all" }).length, all.length);
assert.ok(filterEntries(all, { who: "seen" }).length >= 2);
// a date range is whole days in the owner's zone
const day15 = filterEntries(all, { from: "2026-10-15", to: "2026-10-15" });
assert.ok(day15.length > 0);
assert.ok(day15.every((e) => (e.dayOnly ? new Date(e.at).toISOString().slice(0, 10) : dayInZone(e.at)) === "2026-10-15"), "everything on the 15th in Pacific, nothing from another day");
assert.equal(filterEntries(all, { from: "2026-10-16" }).length, 0, "nothing after the 15th");
const late2 = buildChangeLog({ projectId: P, activity: [act({ at: T("2026-10-16T03:00:00Z"), table: "annotation", key: "z", status: "inserted", after: { id: "z", label: "late", kind: "title" } })] });
assert.equal(filterEntries(late2, { from: "2026-10-15", to: "2026-10-15" }).length, 1, "9 PM PDT on the 15th is the 16th in UTC but still the 15th for the owner");
assert.equal(filterEntries(late2, { from: "2026-10-16" }).length, 0);
assert.equal(filterEntries(all, { from: "2026-10-10", to: "2026-10-12" }).every((e) => e.at >= startOfDayMs("2026-10-10") - 1 && e.at < startOfDayMs("2026-10-13")), true);
// the day-only entries stay in their own day
assert.equal(filterEntries(all, { from: "2026-10-08", to: "2026-10-08" }).some((e) => e.id === "rec|work|w2"), true);
assert.equal(filterEntries(all, { from: "2026-10-09" }).some((e) => e.id === "rec|work|w2"), false);
// words
assert.ok(filterEntries(all, { q: "naples title" }).length >= 2);
assert.equal(filterEntries(all, { q: "zzzz" }).length, 0);
assert.ok(filterEntries(all, { q: "hours" }).some((e) => e.kind === "gbp"), "a search reaches the changed fields");
// combined
assert.ok(filterEntries(all, { kind: "site", who: "you", from: "2026-10-15" }).every((e) => e.kind === "site" && e.who === "you"));
const counts = countBy(all);
assert.equal(Object.values(counts.kind).reduce((a, b) => a + b, 0), all.length, "the counts add up to the list");
assert.equal(Object.values(counts.who).reduce((a, b) => a + b, 0), all.length);
ok("filters: kind, who, a date range in the owner's zone, words");

const p1 = pageEntries(all, { limit: 5 });
assert.equal(p1.page.length, 5);
assert.equal(p1.total, all.length);
assert.ok(p1.next);
const p2 = pageEntries(all, { limit: 5, cursor: p1.next });
assert.equal(p2.page[0].id, all[5].id, "the next page starts right after the last one");
const seen = new Set();
let cur;
do {
  const pg = pageEntries(all, { limit: 4, cursor: cur });
  pg.page.forEach((e) => (assert.equal(seen.has(e.id), false, "no entry on two pages"), seen.add(e.id)));
  cur = pg.next;
} while (cur);
assert.equal(seen.size, all.length, "every entry on some page");
assert.equal(pageEntries(all, { limit: 1000 }).next, undefined);
assert.equal(pageEntries([], {}).page.length, 0);
ok("paging by cursor: every entry once, in order");

// --- the result so far -------------------------------------------------------------------------------------------------------------------
const pts = (rows) => rows.map(([day, value]) => ({ day, value }));
// Daily readings, one value from a day to a day.
const flat = (from, to, v) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push({ day: new Date(t).toISOString().slice(0, 10), value: v });
  return out;
};
const rank = [...flat("2026-09-03", "2026-09-30", 12), ...flat("2026-10-02", "2026-10-14", 8)];
const up = resultSince("rank", rank, "2026-10-01", "2026-10-15");
assert.equal(up.tone, "up", "a lower rank number is better");
assert.equal(up.before, 12, "the 28 days before the day");
assert.equal(up.after, 8);
assert.match(up.text, /Average rank 12 → 8: Better after the change \(so far: 14 of 28 days, against the 28 days before\)/);
assert.match(resultSince("rank", [...flat("2026-06-12", "2026-07-09", 12), ...flat("2026-07-11", "2026-10-08", 8)], "2026-07-10", "2026-10-15").text, /\(90 days, against the 28 days before\)/, "a change over 90 days old is read against the 90-day window");
assert.equal(resultSince("rank", rank, "2026-10-12", "2026-10-15").tone, "soon", "under a week there is nothing to say");
assert.equal(resultSince("rank", [], "2026-09-01", "2026-10-15").tone, "none");
assert.equal(resultSince("rank", pts([["2026-09-30", 5]]), "2026-10-01", "2026-10-15").tone, "none", "too few readings (and none since)");
assert.match(resultSince("rank", pts([["2026-09-30", 5]]), "2026-10-01", "2026-10-15").text, /Too few readings to tell/);
assert.equal(resultSince("rank", flat("2026-10-02", "2026-10-14", 5), "2026-10-01", "2026-10-15").tone, "none", "no readings from before");
const clicks = [...flat("2026-09-03", "2026-09-30", 10), ...flat("2026-10-02", "2026-10-14", 20)];
assert.equal(resultSince("clicks", clicks, "2026-10-01", "2026-10-15").tone, "up");
assert.equal(resultSince("clicks", [...flat("2026-09-03", "2026-09-30", 20), ...flat("2026-10-02", "2026-10-14", 10)], "2026-10-01", "2026-10-15").tone, "down");
assert.match(resultSince("clicks", [...flat("2026-09-03", "2026-09-30", 0), ...flat("2026-10-02", "2026-10-14", 1)], "2026-10-01", "2026-10-15").text, /Too few clicks to tell/, "13 clicks in all say nothing");
assert.equal(resultSince("rank", [...flat("2026-09-03", "2026-09-30", 8), ...flat("2026-10-02", "2026-10-14", 8.4)], "2026-10-01", "2026-10-15").tone, "flat", "under a position is no clear change");
assert.equal(resultSince("coverage", pts([["2026-09-25", 30], ["2026-09-29", 30], ["2026-10-10", 55], ["2026-10-14", 55]]), "2026-10-01", "2026-10-15").tone, "up");
assert.equal(MEASURE_LABEL.coverage, "Map coverage");
assert.deepEqual(measuresFor({ kind: "checks" }), [], "a reading is not a change to measure");
assert.deepEqual(measuresFor({ kind: "spend" }), []);
assert.deepEqual(measuresFor({ kind: "imports" }), []);
assert.deepEqual(measuresFor({ kind: "gbp" }), ["coverage", "rank"]);
assert.deepEqual(measuresFor({ kind: "site", subject: { kind: "keyword", value: "x" } }), ["rank", "coverage"]);
assert.deepEqual(measuresFor({ kind: "links", subject: { kind: "page", value: "https://a.com/" } }), ["rank", "clicks"]);
const rl = resultsFor({ kind: "site", at: T("2026-10-01T12:00:00Z"), chart: { day: "2026-10-01" } }, { rank, clicks: undefined }, "2026-10-15");
assert.equal(rl.length, 1, "a measure whose series was not read is left out");
ok("the result so far: better, worse, about the same, too soon, no readings; what is measured and what is not");

// --- the MCP's local times -----------------------------------------------------------------------------------------------------------------
const answer = { checkedAt: "2026-10-15T21:29:00.000Z", rows: [{ at: "2026-01-15T21:29:00Z", n: 1 }], note: "x", atLocal: "kept", at: "2026-10-15T21:29:00Z" };
const out = withLocalTimes(answer, "America/Los_Angeles");
assert.equal(out.checkedAt, answer.checkedAt, "the ISO field stays");
assert.equal(out.checkedAtLocal, "Thu 15 Oct, 2:29 PM PDT", "the local time is added beside it");
assert.equal(out.rows[0].at, "2026-01-15T21:29:00Z");
assert.equal(out.rows[0].atLocal, "Thu 15 Jan, 1:29 PM PST");
assert.equal(out.atLocal, "kept", "a field that already has its twin is left alone");
assert.equal(out.timeZone, "America/Los_Angeles");
assert.equal(out.note, "x");
assert.deepEqual(withLocalTimes({ n: 1 }, "UTC"), { n: 1 }, "an answer with no time is untouched");
assert.deepEqual(withLocalTimes([{ at: "nope" }], "UTC"), [{ at: "nope" }]);
// LinkMap's frozen reads gain nothing
for (const tool of ["summary", "game_plan", "list_backlinks", "local_grid"]) {
  const same = runningTool.run(tool, () => withLocalTimes({ checkedAt: "2026-10-15T21:29:00.000Z" }, "UTC"));
  assert.deepEqual(same, { checkedAt: "2026-10-15T21:29:00.000Z" }, `${tool}: shape untouched`);
}
assert.equal(runningTool.run("change_outcome", () => withLocalTimes({ at: "2026-10-15T21:29:00Z" }, "UTC")).atLocal, "Thu 15 Oct, 9:29 PM UTC");
ok("the MCP adds the local time beside every UTC time, never to a frozen read, never replacing a field");

fs.rmSync(dir, { recursive: true, force: true });
console.log("change_log_check: all passed");
