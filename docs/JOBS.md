# Jobs v1: one job list for long-running work

Built 2026-11-13 (branch `claude/jobs-v1-3b3fca`). Code: `server/jobs.mjs` (the table and the runner), `server/jobKinds.mjs` (what a PDF job does),
`server/reportService.mjs` (report builds, build-all, the app's PDF route), `server/slackTools.mjs` + `server/slackBot.mjs` (Slack reads job state),
`mcp/tools/jobs.mjs` (the read-only `jobs` tool). Tests: `test/jobs_check.mjs`, `test/slack_jobs_check.mjs`, `test/slack_serial_pdf_check.mjs`.

## Why

A report PDF, a report build and build-all ran with nothing tracking them. Slack gave up after its answer deadline while the work kept going, a
restart killed it silently, and the same ask twice ran twice.

## What is in the list (and what is not)

| Kind | What | Limit | Time limit |
|---|---|---|---|
| `pdf` | a monthly report PDF: Slack's `report_pdf` and the app's `/api/reports/pdf` | 1 at a time | 6 min |
| `report_build` | one client's report for one month (the app's Build, background or not) | 1 at a time | 10 min |
| `build_all` | the all-clients build: the app's Build all, MCP `build_all_reports`, and the 3-hourly schedule | 1 at a time | 45 min |
| `slack_answer` | the bot's own bookkeeping: a Slack message being answered (this **replaces `slack_pending`**). Never listed. | 100 | 15 min |

Not in it, on purpose: `client_document`, `refresh_report`, the monthly handoff PDFs (`slackCycle`), scans, syncs, LinkMap, every paid provider task.
They are untouched.

## The table (`jobs`, in `reports.sqlite`, so it is in the daily off-site backup)

kind, who asked and where (`asks`: one entry per asker: a Slack channel + thread, `app`, or `schedule`), state (`queued`, `running`, `done`, `failed`,
`cancelled`, `timed_out`), `started_at`, `heartbeat`, `result` or `error`, and the idempotency key `kind|client|month` (a partial unique index allows one
open job per key). Rows are never deleted.

## Rules

- **Same ask = one job.** An open job with the same key is **joined**: the new asker is added and gets the file too. Slack re-sending an event during a
  deploy, or two people asking for the same report, make one PDF. A person joining a scheduled job makes it a person's job.
- **Runner:** in this process (no HTTP to itself). People go ahead of schedules. A heartbeat every 12 s (a timer, not each step).
- **Cancel:** "stop that" in Slack (no AI needed). The asker stops their own ask; an owner stops anyone's. A queued job is cancelled at once; a running
  one at its next step boundary (`ctx.checkpoint()`: before the PDF is delivered, between clients in build-all). Someone who leaves while another asker
  is still waiting does not stop the job for them.
- **Restart:** a job left `running` with a heartbeat older than 45 s is re-queued **once** if it is free work and someone is waiting for it, and the
  asker is told in the thread. A second interruption gives up with one line. Never re-run by itself: anything with `free: false` (the asker is told),
  a scheduled run (the 3-hour wait after a restart, `report_runtime`, still decides when scheduled builds come back), a PDF only the app was waiting for.
  A `slack_answer` is re-queued only while it is 15 minutes old or less, else the person is told to ask again.
- **Delivery:** the runner makes the PDF; the bot's delivery function posts it (owner/draft rules unchanged: `slackTools.mjs deliverToSlack`).
  `slack_delivery` / `claimDelivery` keeps a file from being posted twice within one attempt; each ask also records `delivered` on the job row.
- **Failure and time-out:** one plain line per asker, from the job row (`error.plain`, or "X took longer than N minutes, so I stopped it").
- **Slack and the app only read job state.** The bot replies at once with its hold line (`📄 Pulling the report…`) and `N ahead` when there is a queue.

## Start-up order

`index.mjs` hands the bot the job list (`slackBot.attachJobs()`) as soon as the report service exists and BEFORE `svc.start()` starts the runner. The runner
leaves a row whose kind is not registered yet alone, `register()` recovers that kind's stale rows when it is registered, and a notice or a "put back in the
queue" note emitted with nobody listening is replayed when a subscriber attaches (the bot de-duplicates with `claimDelivery`), so a deploy that cuts off an
answer or a PDF never loses it, whichever side comes up first.

## Known, accepted in v1

A job that times out frees its slot while its handler keeps running until its next checkpoint, so two PDFs can overlap briefly after a time-out. The late
result is dropped and never overwrites the time-out.

## Reading it

MCP `jobs` (read-only; `recent`, `kind`): open and recent jobs with state, kind, client, who asked, where, age. Server route: `GET /api/reports/jobs`.
There is no tool that starts, stops or changes a job, and no Jobs screen in v1.

## Left out of v1

A Jobs screen; moving heavy work to a worker thread (a separate step); scans, syncs, LinkMap, paid tasks, `client_document`.
