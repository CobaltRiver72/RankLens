// Jobs v1 (server/jobs.mjs, docs/JOBS.md): the one job list. No Slack, no Chrome, no network, nothing paid.
// Covers: the same ask joins one job; a join adds the new asker; per-kind limit 1; people before schedules and "N ahead"; the heartbeat; cancel (queued,
// running at the next step boundary, the asker, an owner, nobody else, a joiner leaves without stopping the job); a time limit; a restart re-queues a
// free job ONCE and a second restart gives up; a scheduled run and anything that spends are never re-run by themselves; delivery goes to each ask once.
// Run: node test/jobs_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createJobs, JobFailure, jobSummary } from "../server/jobs.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const quiet = { warn() {}, log() {} };
const gate = () => { let go; const p = new Promise((r) => (go = r)); return { p, go }; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-jobs-"));
let clock = 1_000_000;
const now = () => clock;
const slack = (channel, threadTs, slackId, name, isOwner = false) => ({ where: { type: "slack", channel, threadTs, isOwner }, who: { name, slackId } });
const ask = (jobs, o) => jobs.enqueue({ kind: "pdf", client: "p-a", month: "2026-10", ...o });

// ---- the same ask joins one job; a join adds the asker ------------------------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const g = gate();
  let runs = 0;
  jobs.register("pdf", async () => { runs++; await g.p; return { result: { ok: 1 } }; });
  const a = ask(jobs, slack("C1", "1.1", "UA", "Ali"));
  const b = ask(jobs, slack("C1", "1.1", "UA", "Ali"));   // Slack sent the event again during a deploy: the same message
  const c = ask(jobs, slack("C2", "2.2", "UB", "Bo"));    // another person, another thread, the same report
  assert.equal(a.joined, false);
  assert.equal(b.joined, true);
  assert.equal(b.alreadyAsked, true, "the same asker in the same thread is not added twice");
  assert.equal(c.joined, true);
  assert.equal(c.alreadyAsked, false);
  assert.equal(b.job.id, a.job.id);
  assert.equal(c.job.id, a.job.id);
  assert.equal(jobs.get(a.job.id).asks.length, 2, "two askers: Ali's thread and Bo's thread");
  assert.equal(jobs.list().open.length, 1, "one open job");
  g.go();
  await jobs.idle();
  assert.equal(runs, 1, "the work ran once");
  const again = ask(jobs, slack("C1", "1.1", "UA", "Ali"));
  assert.equal(again.joined, false, "once it is over, a new ask is a new job (a new file)");
  await jobs.idle();
  assert.equal(runs, 2);
  ok("the same ask twice (or Slack re-sending the event) joins one job; another asker is added to it; after it ends a new ask is a new job");
}

// ---- per-kind limit, people before schedules, N ahead ----------------------------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const order = [], gates = {};
  let atOnce = 0, peak = 0;
  jobs.register("report_build", async (job) => {
    atOnce++; peak = Math.max(peak, atOnce);
    order.push(job.client);
    gates[job.client] = gate();
    await gates[job.client].p;
    atOnce--;
    return {};
  });
  const add = (client, origin) => jobs.enqueue({ kind: "report_build", client, month: "2026-10", origin, where: { type: origin === "schedule" ? "schedule" : "app" } });
  const first = add("c1", "person");
  const sched = add("c2", "schedule");
  const person = add("c3", "person");
  assert.equal(first.ahead, 0, "free lane: it runs now, nothing ahead");
  assert.equal(sched.ahead, 1);
  assert.equal(person.ahead, 1, "a person's ask goes ahead of the schedule's: only the running one is ahead of it");
  assert.equal(jobs.aheadOf(sched.job.id), 2, "…and the scheduled one is now behind both");
  assert.equal(peak, 1, "one report build at a time");
  gates.c1.go();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(order, ["c1", "c3"], "the person's job was picked before the scheduled one that was queued earlier");
  gates.c3.go(); await new Promise((r) => setTimeout(r, 5)); gates.c2.go();
  await jobs.idle();
  assert.deepEqual(order, ["c1", "c3", "c2"]);
  assert.equal(peak, 1);
  // a person asking for what the schedule already queued takes its place in line
  const s2 = add("c4", "schedule");
  const p2 = add("c5", "person");
  const joined = jobs.enqueue({ kind: "report_build", client: "c4", month: "2026-10", origin: "person", where: { type: "app" } });
  assert.equal(joined.joined, true);
  assert.equal(joined.job.priority, 0, "a person joining a scheduled job makes it a person's job");
  // c4 was promoted to a person's job, so it runs before c5
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(order.at(-1), "c4");
  gates.c4.go(); await new Promise((r) => setTimeout(r, 5)); gates.c5.go();
  await jobs.idle();
  assert.equal(s2.job.id, joined.job.id);
  assert.equal(p2.joined, false);
  ok("per-kind limit of 1 holds; a person's ask goes ahead of a scheduled one; the queue position (N ahead) is right; a person joining a scheduled job promotes it");
}

// ---- another kind has its own lane ------------------------------------------------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const g = gate(); const running = [];
  jobs.register("pdf", async () => { running.push("pdf"); await g.p; return {}; });
  jobs.register("report_build", async () => { running.push("build"); await g.p; return {}; });
  ask(jobs, { where: { type: "app" } });
  jobs.enqueue({ kind: "report_build", client: "p-a", month: "2026-10", where: { type: "app" } });
  assert.deepEqual(running, ["pdf", "build"], "a PDF and a report build do not wait for each other");
  g.go(); await jobs.idle();
  ok("each kind has its own limit: a PDF and a report build run side by side");
}

// ---- delivery goes to each ask once; a failure for one ask does not stop the others; the plain line comes from the job row -----------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const sent = [], told = [];
  jobs.setDelivery("slack", async (job, a) => { if (a.channel === "C2") throw Object.assign(new Error("x"), { plain: "I couldn't attach it for C2." }); sent.push(a.channel); });
  jobs.subscribe((ev) => { if (ev.type === "notice") { told.push([ev.ask.channel, ev.line]); jobs.markTold(ev.job.id, ev.index); } });
  jobs.register("pdf", async (job, ctx) => { ctx.checkpoint(); const out = await ctx.deliver({ bytes: 1 }); return { result: out }; });
  const g = gate();
  jobs.register("report_build", async () => { await g.p; return {}; });
  const a = ask(jobs, slack("C1", "1", "UA", "Ali"));
  ask(jobs, slack("C2", "2", "UB", "Bo"));
  ask(jobs, slack("C3", "3", "UC", "Cy"));
  await jobs.idle();
  const job = jobs.get(a.job.id);
  assert.equal(job.state, "done");
  assert.deepEqual(sent, ["C1", "C3"], "each ask that could be delivered got it, once");
  assert.deepEqual(told, [["C2", "I couldn't attach it for C2."]], "the ask that failed is told its own plain line, from the job row");
  assert.deepEqual(job.asks.map((x) => !!x.delivered), [true, false, true]);
  g.go();
  ok("one delivery per ask; a failure for one ask does not stop the others and is told as one plain line");
}

// ---- failure and the time limit are told in one plain line from the job row -----------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet, heartbeatMs: 3600_000 });
  const told = [];
  jobs.subscribe((ev) => { if (ev.type === "notice") { told.push(ev.line); jobs.markTold(ev.job.id, ev.index); } });
  const g = gate();
  jobs.register("pdf", async (job) => { if (job.client === "bad") throw new JobFailure("raw message", { plain: "The PDF maker is busy, try again in a minute.", status: 429, code: "busy" }); await g.p; return {}; }, { maxMs: 1000, label: "report PDF" });
  const bad = ask(jobs, { client: "bad", ...slack("C1", "1", "UA", "Ali") });
  await jobs.idle();
  assert.equal(jobs.get(bad.job.id).state, "failed");
  assert.deepEqual(told, ["The PDF maker is busy, try again in a minute."]);
  const slow = ask(jobs, { client: "slow", params: { label: "SoFlo Suds, October 2026" }, ...slack("C2", "2", "UB", "Bo") });
  clock += 5_000; // past the time limit
  jobs.tick();
  assert.equal(jobs.get(slow.job.id).state, "timed_out");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(told[1], "SoFlo Suds, October 2026 took longer than 1 minutes, so I stopped it. Please try again.");
  // the lane is free again: another job starts even though the late handler is still hanging
  const next = ask(jobs, { client: "next", ...slack("C3", "3", "UC", "Cy") });
  assert.equal(jobs.get(next.job.id).state, "running");
  g.go(); await jobs.idle();
  assert.equal(jobs.get(slow.job.id).state, "timed_out", "a late result never overwrites a time-out");
  ok("a failure and a time-out are each told in one plain line from the job row; a late finish does not undo a time-out; the lane is freed");
}

// ---- cancel -------------------------------------------------------------------------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const g = gate(); const steps = [];
  jobs.register("pdf", async (job, ctx) => {
    steps.push(`${job.client}:start`);
    await g.p;
    ctx.checkpoint(); // the next step boundary
    steps.push(`${job.client}:after-wait`);
    return {};
  });
  const running = ask(jobs, { client: "r", ...slack("C1", "1", "UA", "Ali") });
  const queued = ask(jobs, { client: "q", ...slack("C1", "1", "UA", "Ali") });
  // someone else can't, an owner can
  assert.deepEqual(jobs.cancel(running.job.id, { slackId: "UZ", name: "Zed", isOwner: false }), { ok: false, reason: "not-yours", askedBy: "Ali" });
  // the asker stops a queued job: at once
  const q1 = jobs.cancel(queued.job.id, { slackId: "UA", name: "Ali" });
  assert.equal(q1.effect, "cancelled");
  assert.equal(jobs.get(queued.job.id).state, "cancelled");
  // the asker stops the running one: it takes effect at the next step boundary, not before
  const r1 = jobs.cancel(running.job.id, { slackId: "UA", name: "Ali" });
  assert.equal(r1.effect, "stopping");
  assert.equal(jobs.get(running.job.id).state, "running", "still running until the next step boundary");
  g.go(); await jobs.idle();
  assert.equal(jobs.get(running.job.id).state, "cancelled");
  assert.ok(!steps.includes("r:after-wait"), "the step after the boundary never ran");
  // an owner stops someone else's job
  const g2 = gate();
  const j2 = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  j2.register("pdf", async (job, ctx) => { await g2.p; ctx.checkpoint(); return {}; });
  const theirs = j2.enqueue({ kind: "pdf", client: "x", month: "2026-10", ...slack("C9", "9", "UB", "Bo") });
  const o = j2.cancel(theirs.job.id, { slackId: "UK", name: "Kalraj", isOwner: true });
  assert.equal(o.effect, "stopping");
  g2.go(); await j2.idle();
  assert.equal(j2.get(theirs.job.id).state, "cancelled");
  assert.equal(j2.get(theirs.job.id).cancelledBy.name, "Kalraj");
  // a finished job can't be cancelled
  assert.deepEqual(j2.cancel(theirs.job.id, { slackId: "UK", isOwner: true }), { ok: false, reason: "not-open" });
  // a joiner who leaves does not stop the job for the asker who is still waiting
  const j3 = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const g3 = gate();
  j3.register("pdf", async () => { await g3.p; return {}; });
  const shared = j3.enqueue({ kind: "pdf", client: "y", month: "2026-10", ...slack("C1", "1", "UA", "Ali") });
  j3.enqueue({ kind: "pdf", client: "y", month: "2026-10", ...slack("C2", "2", "UB", "Bo") });
  const leave = j3.cancel(shared.job.id, { slackId: "UB", name: "Bo" });
  assert.equal(leave.effect, "detached");
  assert.equal(j3.get(shared.job.id).state, "running", "Ali still wants it");
  assert.deepEqual(j3.get(shared.job.id).asks.map((a) => a.who.name), ["Ali"]);
  const stopping = j3.cancel(shared.job.id, { slackId: "UA", name: "Ali" });
  assert.equal(stopping.effect, "stopping");
  assert.equal(j3.enqueue({ kind: "pdf", client: "y", month: "2026-10", ...slack("C3", "3", "UC", "Cy") }).stopping, true, "a new ask for a job that is being stopped is not joined");
  g3.go(); await j3.idle();
  ok("cancel: the asker stops their own job (queued at once, running at the next step boundary), an owner stops anyone's, nobody else can; a joiner leaving does not stop the job");
}

// ---- a restart: re-queued ONCE, delivered once ------------------------------------------------------------------------------------------------------
{
  const file = path.join(dir, "restart.sqlite");
  const delivered = [];
  const wire = (jobs, gate_) => {
    jobs.setDelivery("slack", async (job, a) => { delivered.push(`${job.attempts}:${a.channel}`); });
    jobs.register("pdf", async (job, ctx) => { ctx.checkpoint(); if (gate_) await gate_.p; ctx.checkpoint(); return { result: await ctx.deliver({ bytes: 1 }) }; });
  };
  const before = new DatabaseSync(file);
  const g = gate();
  const A = createJobs({ db: before, now, log: quiet, instanceId: "process-A", staleMs: 45_000 });
  wire(A, g);
  const asked = ask(A, slack("C1", "1.5", "UA", "Ali"));
  assert.equal(A.get(asked.job.id).state, "running");
  // the process dies mid-job (the handler is left hanging and never finishes)
  const B = createJobs({ db: new DatabaseSync(file), now, log: quiet, instanceId: "process-B", staleMs: 45_000 });
  const events = [];
  B.subscribe((ev) => events.push(ev.type));
  wire(B, null);
  B.start();
  assert.equal(B.get(asked.job.id).state, "running", "the heartbeat is still fresh: it is not taken yet");
  clock += 60_000; // the heartbeat goes stale
  B.tick();
  await B.idle();
  const job = B.get(asked.job.id);
  assert.equal(job.state, "done");
  assert.equal(job.attempts, 1, "re-queued once");
  assert.deepEqual(events.filter((e) => e === "requeued"), ["requeued"], "the asker is told it was put back");
  assert.deepEqual(delivered, ["1:C1"], "delivered once, by the second run");
  // the old process wakes up late: it is stopped at its next step boundary and delivers nothing
  g.go(); await A.idle();
  assert.deepEqual(delivered, ["1:C1"], "a stale process never delivers a second copy");
  assert.equal(B.get(asked.job.id).state, "done");
  ok("a restart mid-job: the stale job is re-queued once, the asker is told, the file is delivered once, and the old process cannot deliver a second copy");
}
{
  // interrupted twice: it gives up and says so
  const db = new DatabaseSync(":memory:");
  const never = gate();
  const mkp = (id) => { const j = createJobs({ db, now, log: quiet, instanceId: id }); j.register("pdf", async (job, ctx) => { await never.p; return {}; }); return j; };
  const A = mkp("A");
  const a = ask(A, slack("C1", "1", "UA", "Ali"));
  clock += 60_000;
  const B = mkp("B"); const told = []; B.subscribe((ev) => { if (ev.type === "notice") told.push(ev.line); });
  B.start();
  assert.equal(B.get(a.job.id).attempts, 1);
  assert.equal(B.get(a.job.id).state, "running", "re-run by the second process");
  clock += 60_000;
  const C = mkp("C"); C.subscribe((ev) => { if (ev.type === "notice") told.push(ev.line); });
  C.start();
  await C.idle({ timeoutMs: 50 }).catch(() => {});
  assert.equal(C.get(a.job.id).state, "failed");
  assert.match(C.get(a.job.id).error.plain, /restart stopped this twice/);
  assert.match(told.at(-1), /twice/);
  never.go();
  ok("interrupted a second time: it gives up with one plain line instead of looping");
}

// ---- nothing that spends is re-run; a scheduled run is not re-queued; nobody waiting means nothing to re-run --------------------------------------------
{
  const db = new DatabaseSync(":memory:");
  const calls = [];
  const never = gate();
  const mkp = (id) => {
    const j = createJobs({ db, now, log: quiet, instanceId: id });
    j.register("paid_thing", async (job) => { calls.push(`${id}:paid`); await never.p; return {}; }, { free: false });
    j.register("build_all", async (job) => { calls.push(`${id}:all`); await never.p; return {}; }, { free: true });
    j.register("pdf", async (job) => { calls.push(`${id}:pdf`); await never.p; return {}; }, { free: true });
    return j;
  };
  const A = mkp("A");
  const paid = A.enqueue({ kind: "paid_thing", client: "p-a", month: "2026-10", ...slack("C1", "1", "UA", "Ali") });
  const sched = A.enqueue({ kind: "build_all", client: "*", month: "2026-10", origin: "schedule", where: { type: "schedule" } });
  const appPdf = A.enqueue({ kind: "pdf", client: "p-a", month: "2026-10", who: { name: "app" }, where: { type: "app" } });
  clock += 60_000;
  const B = mkp("B"); const told = []; B.subscribe((ev) => { if (ev.type === "notice") told.push(ev.line); });
  B.start();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(B.get(paid.job.id).state, "failed");
  assert.match(B.get(paid.job.id).error.plain, /may have cost money, so I did not run it again/);
  assert.equal(B.get(sched.job.id).state, "failed", "a scheduled run waits for its next schedule (report_runtime's 3 hours), it is not re-queued");
  assert.equal(B.get(appPdf.job.id).state, "failed", "a PDF the app was waiting for has nobody left to receive it");
  assert.deepEqual(calls.filter((c) => c.startsWith("B:")), [], "nothing was re-run by the new process");
  assert.ok(told.some((l) => /did not run it again/.test(l)), "the asker is told");
  never.go();
  ok("nothing that spends is re-run by itself (the asker is told); a scheduled run and an app-only PDF are not re-queued");
}

// ---- heartbeat: every 12 s, not every step ------------------------------------------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet, heartbeatMs: 20 });
  const g = gate();
  jobs.register("pdf", async (job, ctx) => { for (let i = 0; i < 50; i++) ctx.checkpoint(); await g.p; return {}; });
  const a = ask(jobs, { where: { type: "app" } });
  const t0 = jobs.get(a.job.id).heartbeat;
  clock += 12_000;
  await new Promise((r) => setTimeout(r, 60)); // the timer fires
  assert.equal(jobs.get(a.job.id).heartbeat, t0 + 12_000, "the runner's own timer beat; fifty checkpoints did not write one each");
  g.go(); await jobs.idle(); jobs.stop();
  ok("the heartbeat is the runner's timer (12 s by default), not a write at every step");
}

// ---- read-only summary for the app and the MCP -------------------------------------------------------------------------------------------------
{
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), now, log: quiet });
  const g = gate();
  jobs.register("pdf", async () => { await g.p; return { result: { delivered: 1 } }; });
  const a = ask(jobs, { client: "p-a", ...slack("C1", "1.2", "UA", "Ali") });
  const b = ask(jobs, { client: "p-b", ...slack("C1", "1.3", "UA", "Ali") });
  const listed = jobs.list({ recent: 5 });
  assert.equal(listed.open.length, 2);
  const s = jobSummary(listed.open[1], clock);
  assert.equal(s.state, "queued");
  assert.equal(s.ahead, 1);
  assert.equal(s.askedBy, "Ali");
  assert.equal(s.where, "Slack C1/1.3");
  assert.ok(!("asks" in s) && !("owner" in s), "no internals");
  g.go(); await jobs.idle();
  const after = jobs.list({ recent: 5 });
  assert.equal(after.open.length, 0);
  assert.equal(after.recent.length, 2);
  assert.equal(after.recent[0].state, "done");
  ok("list gives open and recent jobs; the summary has state, kind, client, who asked, where, age and queue position, no internals");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("jobs_check: all passed");
process.exit(0);
