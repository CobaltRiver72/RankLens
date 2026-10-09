// The due day and the Work Plan's groups, as pure functions (src/lib/work/model.ts, board.ts). Run: node test/work_due_check.mjs
import assert from "node:assert/strict";
import { buildWorkItem, patchWorkItem, isOverdue, checkDueOn } from "../src/lib/work/model.ts";
import { acrossGroups, addMonths, compareWork, effectiveDue, lastDayOfMonth, matchesFilter, monthProgress, nextUp, planGroups, weekEnd, whyLine } from "../src/lib/work/board.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const clock = { now: Date.UTC(2026, 9, 14, 12), today: "2026-10-14", month: "2026-10" }; // a Wednesday
const mk = (over = {}, id = Math.random().toString(36).slice(2)) => buildWorkItem({ projectId: "p1", kind: "schema", ...over }, id, clock);

// --- the due day on an item ---------------------------------------------------------------
{
  const a = mk({ plannedFor: "2026-10", dueOn: "2026-10-20" });
  assert.equal(a.dueOn, "2026-10-20");
  assert.equal(mk({ dueOn: "2026-11-03" }).plannedFor, "2026-11", "a due day with no month sets the month");
  assert.equal("dueOn" in mk({}), false, "no due day: the field is not there");
  assert.throws(() => mk({ plannedFor: "2026-10", dueOn: "2026-11-02" }), /not inside the planned month 2026-10/);
  assert.throws(() => mk({ dueOn: "2026-02-30" }), /not a date/);
  assert.throws(() => checkDueOn("10/20/2026", "2026-10"), /not a date/);
  ok("a due day must be a real date inside the planned month; with no month given it sets the month");

  const moved = patchWorkItem(a, { plannedFor: "2026-11" }, clock);
  assert.equal(moved.dueOn, undefined, "moved to another month: the old day goes");
  const movedWithDay = patchWorkItem(a, { plannedFor: "2026-11", dueOn: "2026-11-05" }, clock);
  assert.equal(movedWithDay.dueOn, "2026-11-05");
  assert.throws(() => patchWorkItem(a, { dueOn: "2026-11-05" }, clock), /not inside the planned month/);
  assert.equal(patchWorkItem(a, { dueOn: undefined }, clock).dueOn, undefined, "an explicit undefined clears it");
  assert.equal(patchWorkItem(a, { dueOn: "" }, clock).dueOn, undefined, "an empty date clears it");
  assert.equal(patchWorkItem(a, { priority: "high" }, clock).dueOn, "2026-10-20", "other changes keep it");
  assert.equal(patchWorkItem(a, { status: "done", doneOn: "2026-10-13" }, clock).dueOn, "2026-10-20", "done keeps it (history)");
  ok("moving to another month drops the old day, a new day is checked against its month, and it can be cleared");
}

// --- overdue counts from the day ----------------------------------------------------------
{
  const due = mk({ plannedFor: "2026-10", dueOn: "2026-10-13" });
  assert.equal(isOverdue(due, "2026-10", "2026-10-14"), true, "past its day, inside its month");
  assert.equal(isOverdue(due, "2026-10"), false, "no today given: the month rule, as before");
  assert.equal(isOverdue(mk({ plannedFor: "2026-10", dueOn: "2026-10-14" }), "2026-10", "2026-10-14"), false, "due today is not overdue");
  assert.equal(isOverdue(mk({ plannedFor: "2026-10" }), "2026-10", "2026-10-31"), false, "no day: not overdue until the month turns");
  assert.equal(isOverdue(mk({ plannedFor: "2026-09" }), "2026-10", "2026-10-01"), true);
  assert.equal(isOverdue(mk({ plannedFor: "2026-10", dueOn: "2026-10-01", status: "done" }), "2026-10", "2026-10-14"), false, "done is never overdue");
  assert.equal(isOverdue(mk({ plannedFor: "2026-10", dueOn: "2026-10-01", status: "dropped" }), "2026-10", "2026-10-14"), false);
  ok("with a due day, overdue starts the day after it; without one the month turning, as before");
}

// --- dates ---------------------------------------------------------------------------------
{
  assert.equal(lastDayOfMonth("2026-02"), "2026-02-28");
  assert.equal(lastDayOfMonth("2028-02"), "2028-02-29");
  assert.equal(addMonths("2026-11", 2), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
  assert.equal(weekEnd("2026-10-14"), "2026-10-18", "Wednesday: that Sunday");
  assert.equal(weekEnd("2026-10-18"), "2026-10-18", "Sunday is its own week's end");
  assert.equal(weekEnd("2026-10-19"), "2026-10-25");
  assert.equal(effectiveDue({ plannedFor: "2026-10" }), "2026-10-31");
  assert.equal(effectiveDue({ plannedFor: "2026-10", dueOn: "2026-10-02" }), "2026-10-02");
  ok("month ends, month arithmetic and the week's Sunday");
}

// --- one client's month --------------------------------------------------------------------
const ITEMS = [
  mk({ title: "late by day", plannedFor: "2026-10", dueOn: "2026-10-10", priority: "low" }, "a"),
  mk({ title: "earlier month", plannedFor: "2026-09", priority: "high" }, "b"),
  mk({ title: "due today", plannedFor: "2026-10", dueOn: "2026-10-14" }, "c"),
  mk({ title: "this week", plannedFor: "2026-10", dueOn: "2026-10-16", priority: "high" }, "d"),
  mk({ title: "later, no day", plannedFor: "2026-10" }, "e"),
  mk({ title: "later, a day", plannedFor: "2026-10", dueOn: "2026-10-28", status: "doing" }, "f"),
  mk({ title: "finished", plannedFor: "2026-10", status: "done", doneOn: "2026-10-05" }, "g"),
  mk({ title: "next month", plannedFor: "2026-11", priority: "high" }, "h"),
  mk({ title: "far off", plannedFor: "2027-03" }, "i"),
  mk({ title: "dropped", plannedFor: "2026-10", status: "dropped" }, "j"),
  mk({ title: "old and done", plannedFor: "2026-05", status: "done", doneOn: "2026-05-04" }, "k"),
];
const id = (list) => list.map((i) => i.id);
{
  const g = planGroups(ITEMS, { month: "2026-10", currentMonth: "2026-10", today: "2026-10-14" });
  assert.deepEqual(id(g.overdue), ["a", "b"].sort((x, y) => compareWork(ITEMS.find((i) => i.id === x), ITEMS.find((i) => i.id === y))), "overdue by day and by month, earliest due first");
  assert.deepEqual(id(g.overdue), ["b", "a"] /* b: Sep 30, a: Oct 10 */);
  assert.deepEqual(g.months.map((m) => m.month), ["2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(id(g.months[0].items), ["c", "d", "f", "e", "g"], "this month: by due day, then the ones with no day at the month's end by priority; done stays");
  assert.deepEqual(id(g.months[1].items), ["h"]);
  assert.deepEqual(id(g.other), ["i"], "beyond the three months, still visible");
  assert.deepEqual(id(g.dropped), ["j"]);
  assert.equal([...g.overdue, ...g.months.flatMap((m) => m.items), ...g.other, ...g.dropped].some((i) => i.id === "k"), false, "an old finished item lives in the Log");
  const next = planGroups(ITEMS, { month: "2026-11", currentMonth: "2026-10", today: "2026-10-14" });
  assert.deepEqual(id(next.other).sort(), ["c", "d", "e", "f", "i"].sort(), "picking next month: this month's open, not-overdue work is not lost");
  ok("overdue, three months, other months and dropped: every open item is in exactly one group");

  const p = monthProgress(ITEMS, "2026-10", "2026-10", "2026-10-14");
  assert.deepEqual({ total: p.total, planned: p.planned, doing: p.doing, done: p.done, overdue: p.overdue }, { total: 7, planned: 3, doing: 1, done: 1, overdue: 2 }, "the month's 6 (one dropped) + the earlier overdue one; they add up");
  assert.equal(p.planned + p.doing + p.done + p.overdue, p.total);
  assert.equal(p.pct.done, 14);
  assert.equal(monthProgress([], "2026-10", "2026-10", "2026-10-14").pct.done, 0);
  ok("progress adds up to the total; an overdue item counts as overdue only");
}

// --- filters -------------------------------------------------------------------------------
{
  const f = (flt) => ITEMS.filter((i) => matchesFilter(i, flt, "2026-10", "2026-10-14")).map((i) => i.id).sort();
  assert.deepEqual(f({ status: "overdue" }), ["a", "b"]);
  assert.deepEqual(f({ status: "doing" }), ["f"]);
  assert.deepEqual(f({ priority: "high" }), ["b", "d", "h"]);
  assert.deepEqual(f({ search: "THIS week" }), ["d"]);
  assert.deepEqual(f({ area: "gmb" }), []);
  ok("filters: status (incl. overdue), priority, area, search");
}

// --- every client --------------------------------------------------------------------------
{
  const g = acrossGroups(ITEMS, { month: "2026-10", currentMonth: "2026-10", today: "2026-10-14" });
  assert.deepEqual(id(g.overdue), ["b", "a"]);
  assert.deepEqual(id(g.today), ["c"]);
  assert.deepEqual(id(g.thisWeek), ["d"]);
  assert.deepEqual(id(g.later), ["f", "e"], "later this month: dated first, then undated");
  assert.deepEqual(id(nextUp(g, 3)), ["b", "a", "c"], "next up: earliest due first");
  assert.equal(nextUp(g).length, 5);
  const sunday = acrossGroups([mk({ plannedFor: "2026-10", dueOn: "2026-10-18" }, "s"), mk({ plannedFor: "2026-10", dueOn: "2026-10-19" }, "m")], { month: "2026-10", currentMonth: "2026-10", today: "2026-10-14" });
  assert.deepEqual([id(sunday.thisWeek), id(sunday.later)], [["s"], ["m"]], "this week ends on Sunday");
  const nov = acrossGroups(ITEMS, { month: "2026-11", currentMonth: "2026-10", today: "2026-10-14" });
  assert.deepEqual([id(nov.overdue), id(nov.today), id(nov.thisWeek), id(nov.later)], [["b", "a"], [], [], ["h"]], "another month: its work is later; what is overdue still shows");
  ok("overdue, today, this week (to Sunday), later this month; next up is the top by due day then priority");
}

// --- the Why line --------------------------------------------------------------------------
{
  const lm = whyLine({ source: "linkmap", reason: "Two competitors have a section on this", notes: "x", createdAt: Date.UTC(2026, 9, 5) });
  assert.deepEqual(lm, { text: "Two competitors have a section on this", source: "LinkMap", date: "2026-10-05" });
  const draft = whyLine({ dedupeKey: "plan:page-decline:/a", notes: "Clicks down 38% (112 → 69)", evidence: "Search Console, 2026-09-03 to 2026-09-30", createdAt: Date.UTC(2026, 9, 1) });
  assert.equal(draft.text, "Clicks down 38% (112 → 69)");
  assert.match(draft.source, /Search Console/);
  assert.deepEqual(whyLine({ createdAt: 1, notes: "just a note\nsecond line" }), { text: "just a note" });
  assert.equal(whyLine({ createdAt: 1, evidence: "https://www.example.com/report", notes: "n" }).source, "example.com");
  ok("the Why line: LinkMap reason, a drafted item's numbers, or the first line of the notes, with its source and date");
}
console.log("work due day / groups: all good");
