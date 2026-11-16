// Two PDFs asked in one message ("share approved PDFs of these clients") used to clash: the second hit "PDF maker busy" and failed.
// serialPdf is gone (jobs v1): the "pdf" job kind has a limit of 1, so PDFs are made one at a time, and a busy maker (another job holds Chrome) is
// waited for a little instead of being an error. Run: node test/slack_serial_pdf_check.mjs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createJobs } from "../server/jobs.mjs";
import { registerPdfJob } from "../server/jobKinds.mjs";

const mk = (make, opts = {}) => {
  const jobs = createJobs({ db: new DatabaseSync(":memory:"), log: { warn() {} } });
  registerPdfJob(jobs, { makePdf: make, waitMs: 1, ...opts });
  return jobs;
};
const ask = (jobs, client) => jobs.enqueue({ kind: "pdf", client, month: "2026-10", who: { name: "App" }, where: { type: "app" } });

// one at a time, and a busy maker (twice) is waited for
{
  let busy = false, maxAtOnce = 0, atOnce = 0, outsideBusy = 2;
  const jobs = mk(async (c) => {
    if (outsideBusy-- > 0) throw Object.assign(new Error("busy"), { status: 429 }); // another job (the monthly pass) holds the maker
    assert.equal(busy, false, "never two at once");
    busy = true; atOnce++; maxAtOnce = Math.max(maxAtOnce, atOnce);
    await new Promise((r) => setTimeout(r, 5));
    busy = false; atOnce--;
    return { bytes: Buffer.from(c), stored: { status: "approved" } };
  });
  const a = ask(jobs, "deco"), b = ask(jobs, "soflo");
  assert.equal(b.ahead, 1, "the second PDF knows one is ahead of it");
  const [da, db] = await Promise.all([jobs.wait(a.job.id), jobs.wait(b.job.id)]);
  assert.equal(da.job.state, "done");
  assert.equal(db.job.state, "done");
  assert.equal(String(da.payload.bytes), "deco");
  assert.equal(String(db.payload.bytes), "soflo");
  assert.equal(maxAtOnce, 1);
  console.log("  ✓ PDFs are made one at a time; a busy maker is waited for");
}
// still busy after the tries: a plain 'busy' failure, not a crash
{
  const jobs = mk(async () => { throw Object.assign(new Error("busy"), { status: 429 }); }, { tries: 3 });
  const done = await jobs.wait(ask(jobs, "x").job.id);
  assert.equal(done.job.state, "failed");
  assert.equal(done.job.error.status, 429);
  assert.match(done.job.error.plain, /PDF maker is busy/);
  console.log("  ✓ a maker that stays busy ends the job with the polite busy line");
}
// a real failure is not retried
{
  let calls = 0;
  const jobs = mk(async () => { calls++; throw Object.assign(new Error("chrome"), { status: 424 }); });
  const done = await jobs.wait(ask(jobs, "x").job.id);
  assert.equal(done.job.state, "failed");
  assert.equal(calls, 1, "a real failure is not retried");
  console.log("  ✓ a real failure is not retried");
}
console.log("slack_serial_pdf_check: all passed");
