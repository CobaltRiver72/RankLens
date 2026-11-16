# RankLens Slack bot

The team uses Slack as its window into RankLens. Tag **@RankLens**, send a DM, or follow up
without a tag in a channel thread where this bot has already replied. Other threads, edits
and bots are ignored. Thread membership is saved; older threads are checked against Slack.
Messages use short words. Owners are called “Sir” in greetings.

## Files

| Piece | File |
|---|---|
| Signed events and interactivity, Slack uploads, guarded AI loop | `server/slackBot.mjs` |
| Fixed tool table and existing MCP reads | `server/slackTools.mjs` |
| Client intake, draft documents, refresh, missing information | `server/slackWorkflow.mjs`, `server/slackData.mjs` |
| Digests and alerts | `server/slackScheduler.mjs` |
| Monthly drafts, owner approval and Ali's handoff | `server/slackCycle.mjs` |
| Restricted team task closure | `server/slackWork.mjs` |
| SQLite requests, team, settings, usage, delivery records | `server/slackStore.mjs` |
| Signed-in settings and request routes | `server/slackApi.mjs` |
| Settings and Requests screens | `src/components/SlackSettings.tsx`, `src/views/Requests.tsx` |
| MCP inbox reads and owner updates | `mcp/tools/requests.mjs` |
| Proof words, the claim guard, "are you sure" / "what did you do" detectors, the trace as text | `server/slackTrace.mjs` |
| MCP `slack_trace` (read-only audit of the bot's answers) | `mcp/tools/slackTrace.mjs` |
| Slack app manifest | `docs/SLACK-APP-MANIFEST.yml` |

## Hard rules

- Paid tools and provider writes are absent from the bot's handler map. No rank checks, map
  scans, fresh GBP/AI reads, DataForSEO, Ahrefs, Semrush or Mangools work can start from Slack.
  Paid requests are logged for Kalraj. Free price previews are used where available; missing
  scope or prices are stated plainly. A quote is never approval to start work.
- OpenAI answers reserve against `openaiUsd` before each call, including the full output
  allowance. Usage returned by OpenAI is recorded by Pacific day in `slack_ai_usage`.
  Model defaults to `gpt-4.1` (Kalraj, 2026-11-15); Settings → Slack bot also offers `gpt-6-luna` and `gpt-5-nano` (retires December 11, 2026).
  Existing saved selections stay in effect until changed. Settings → Daily limits controls the existing limit.
- Nothing goes to a client. Generated documents and refreshed reports are drafts. Only a
  signed, explicit press by Kalraj can approve a report. The AI has no approval tool.
- No Google or GA4 connections, arbitrary MCP writes, delete tools, routes or buttons.
- Reads run in-process; no HTTP calls from the server to itself. Dependencies stay at root.
- Team replies and documents have no RankLens links; owners may get app links. Team gets files.
- Keys and tokens are masked and never put into replies, documents or error messages.

### Model pricing and compatibility

Standard USD rates per million tokens: GPT-6 Luna $0.10 input / $0.50 output ($0.01 cached input);
GPT-5 nano $0.05 input / $0.40 output ($0.005 cached input). The $1.50 and $0.90 figures shown in
Settings are examples for 1,000 AI calls of 10,000 input and 1,000 output tokens each, before caching.
One Slack answer can use several AI calls. Completion usage includes billable reasoning tokens.

GPT-4.1 $2 input / $8 output ($0.50 cached input).

Chat Completions tool calling uses `reasoning_effort: none` for Luna; GPT-4.1 (not a reasoning model) uses `temperature: 0.2` and
allows 1,500 completion tokens and up to 10 model calls per answer (the others 900 tokens and 6 calls). GPT-5 nano uses `low`,
omits temperature, and allows 4,096 completion tokens so reasoning leaves room for the answer.
The spending guard reserves the full allowance. Dated model IDs use the same pricing and request settings.
The OpenAI connection test also reports whether the account lists each model; this is a free model-list call.

Settings → Slack bot has a model dropdown, Save model, and Test selected model. The saved model is
captured at the start of each answer and used throughout that answer's tool loop. Tests make two
guarded AI calls with a harmless test tool; they do not post to Slack or change the saved selection.

Costs → AI costs shows all entered/tracked AI provider costs and a paginated OpenAI call history.
`slack_ai_call` records an attempt before the request, then stores the actual model, provider request ID,
numeric usage, cache reads/writes, reasoning, rates and calculated USD. No message text or credentials
are stored. Completion tokens already include reasoning; cache writes replace ordinary input charges.
Luna's long-context surcharge is applied above 272,000 input tokens. Missing usage and interrupted
attempts stay unknown, never zero. Unknown model/tier prices are marked estimated. Daily historical
totals are preserved without inventing model attribution. Finalization is idempotent and atomic with
the daily total. OpenAI usage also appears in the Costs overview. These are usage calculations, not
invoice reconciliation; provider credits, taxes and calls outside RankLens are not inferred.

Sources: [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna),
[GPT-5 nano](https://developers.openai.com/api/docs/models/gpt-5-nano),
[retirement dates](https://developers.openai.com/api/docs/deprecations).

## Bot v2: truthful, auditable, deeper (2026-11-15)

Why: on 15 Nov the bot said it had refreshed Fick's Detailing October and, asked "are you sure?", said yes, but the draft's build time had not moved (a
rebuild with no data change returns the stored draft). The tool only said `reportReady`, so the bot could not know.

**Proof on every action.** `refresh_report`, `report_pdf`, `log_request`, `close_work`, `client_document` and `request_info` return a `proof`
(`action`, `happened`, `changed`, before → after, the job id and state) and an `exactReply` the bot posts as it is. A refresh reads the stored report
BEFORE and AFTER the build (never the build's own return value): "I rebuilt Fick's Detailing October 2026: nothing in its data changed since Sun 15 Nov
5:11 AM PT, so it's the same draft (built 61 times)." A changed build says before → after; a failed or locked one says what is stored. A queued PDF is a
job ("job 3f2a9c1d"), never "attached". Code, not only the prompt, holds the rule: a first-person claim of an action ("I refreshed it", "the PDF is
attached") in the AI's own words is posted only when a tool result of THIS turn has `proof.happened === true` for it; otherwise the AI gets one nudge and
then `NO_ACTION_LINE` is posted instead (trace outcome `claim-blocked`). "Are you sure?" / "did you really…?" forces `recheck_last_action`: it re-reads the
stored report row (build time, count, status) and the PDF job and says what the last action was and what is stored now. It never runs the build again.

**A trace of what the bot did.** Per Slack message: who asked, the question (first 200 characters), each tool call (name, short arguments, outcome,
milliseconds, the proof) and the answer (first 200 characters and how it ended). Tables `slack_trace` and `slack_trace_step` in `slack.sqlite`: INSERT-ONLY
(steps are inserted as they happen, so a time-out or crash still leaves them); no code updates or deletes a row. Reads show the last 90 days
(`TRACE_DAYS`); older rows stay in the file, which is in the daily backup. Keys and tokens are blanked before storing.
- **"What did you do?"** (also "which tools did you use", "show me your steps"): the OWNER asks in a thread and the bot answers from that thread's trace,
  written in code (no AI, so it works with the allowance used up). The team gets one line telling them to ask Kalraj.
- **Settings → Slack bot → What the bot did:** the last 100 answers with their tools, read-only. Route `GET /api/slack/trace` (GET only).
- **MCP `slack_trace`:** the same, read-only; filters by asker, tool, thread, days.

**Thinking.** Default model `gpt-4.1`. For a data question the prompt says: read every relevant tool first (several in one step), answer with the actual
numbers, the client and the month, then a last line `Checked: <tools>`. That line is also added in code from the read tools that really ran (a line the AI
wrote is replaced), so it cannot name a source that was not read. One short question only when the client or month is truly unclear. Never pad.

**Reach.** 20 new read tools on top of 22 (42 tools; MCP reads reachable 10 → 29): `rank_history`, `serp_changes`, `competitor_positions`,
`map_grid_competitors`, `gbp_reviews`, `gbp_posts_photos`, `gbp_profile_checklist`, `gbp_changes`, `ai_visibility`, `ai_competitors`,
`search_console_status`, `search_opportunities`, `monthly_summaries`, `alerts`, `link_plan`, `link_results`, `issue_summary`, `ga4_summary`, `change_log`,
and `recheck_last_action`. Each is a stored, free MCP read picked by name; `captureMcpReads` drops any tool whose inputs include `dryRun`, `confirm`,
`confirmToken` or `force`, and `confirm`, `dryRun` and the like are never passed on. Not reachable, on purpose: anything that spends, approves, sends, deletes
or connects an account, and the reads that live inside `mcp/server.mjs` (`summary`, `top_pages`, `work_log`: it is not imported by the server).
Tests: `slack_truthful_check.mjs`, `slack_reads_check.mjs`, `slack_trace_mcp_check.mjs`.

### Bot v2 fixes after the first live test (2026-11-16)

- **"Refresh Fick's rankings"** has no tool that runs a check, so `rank_check_info` (forced by `wantsRankRefresh`) answers from the stored data: when the Google ranks
  were last checked, whether scheduled checks are on and when the next is due, the schedule's 30-day cost and the price of what is due now, and that a fresh paid
  check is Kalraj's call in the app. It logs nothing and makes no document. A request the owner would make **to themselves** is never logged (workflow intake
  and the tool layer); a request that Does routes to someone else still is.
- **A document's PDF is a job** (`document_pdf`, `jobKinds.mjs registerDocumentJob`): `client_document` answers "queued as a PDF (job …)", the PDF maker's "busy"
  is waited for (like `report_pdf`), and the file arrives in the thread once. `.md` documents are still made at once.
- **"Did you really rebuilt the report?"** is answered about THAT claim (`claimKindOf`: rebuild, file, request, task): Yes with the stored state, or "No. I didn't
  rebuild the report. I sent the stored draft, built …, build N" (what I actually did, and what is stored now), never about an unrelated request.
- **Words:** one full stop and singular counts in the snapshot line; Search Console numbers are "Search Console average position", ranks are "Google" (the phone
  check), said in the prompt, the tool descriptions and a `howToSay` field on `rank_changes`, `all_clients_snapshot`, `tracked_keywords`, `rank_positions`.
  Test: `slack_fix1_check.mjs`.

### Bot v2, second live test (2026-11-16)

- **ALL means all.** "The Maps rankings of all the keywords", "I need all 44": `keyword_rank_list` (forced by `wantsAllRanks`) builds the COMPLETE list in code from
  `list_tracked_keywords`: one numbered line per tracked keyword (`Google map #4 · checked 14 Nov`, `not in the top 20`, `no map check yet`; or `Google #3`, the phone
  rank), a count line and one `Checked:` line last. The AI posts it as it is. Slack's chunking splits a long list into several messages (every row once). The bot never
  asks to narrow it down and never writes "others vary". Root cause of "only 4 rows": the read's answer is cut at 14,000 characters with a note saying "ask for a
  narrower read", and the AI wrote a summary from the cut text.
- **Printed twice, and the stray "Checked:".** The posted text is the AI's own final message; the code never concatenates a retry or a nudge into it, so the
  repeat was the model writing the block twice (the trace keeps only the first 200 characters, so it could not be checked after the fact). Now `withoutRepeats` prints a
  block that appears twice (the whole text repeated, or a 60+ character paragraph already above) once, and `withChecked` removes every `Checked:` the AI wrote,
  inline ones too, and adds the one real line at the end.
- **"What's missing for X?"** (`client_gaps`, forced by `wantsMissing`): read from the same stored checks as the Client page: `onboarding_status` items not done, the
  client record's own missing list, the Google listing link and access, the Business Profile checklist, keywords filed but not tracked, keywords with no target page.
  Each line says who acts (Kalraj connects Search Console and Analytics; spend needs his yes). "Nothing missing (checked <date>)" when there is none. After a client
  STATUS answer the tool hands the lines to the AI to end with (`endYourAnswerWith`). It only reports: it connects and switches nothing on.
  Test: `slack_fix2_check.mjs`.

### Bot v2, third live test (2026-11-16)

- **A rebuild ask rebuilds first.** `wantsReportRefresh` (slackTrace.mjs) catches refresh, refreshed, rebuild, rebuilt, re-run, update, fresh, in either order with
  report, draft or PDF ("send me the report 'Refreshed/Rebuilt' one"), but not questions about a past rebuild ("when was it rebuilt?") or "any update on the report?".
  It forces `refresh_report` as the first call; the answer says which case it was ("nothing in its data changed since <time>, so it's the same draft (built 67 times)" or
  "rebuilt just now: its data changed ... (it was ...)") and then the DRAFT PDF job of what the rebuild produced. Every phrasing takes this one path.
- **"Rebuilding the report…"** is the hold line of a rebuild (not "Pulling the report…").
- **Schedule line** of `rank_check_info`: grouped by count, "(its own)" left out: "Most keywords every 7 days; 12 every 14 days; 3 every 30 days."
  Test: `slack_fix3_check.mjs`.

### Bot v2, fourth live test (2026-11-16)

- **"Log <page> <work> today" is DONE work, not a request.** `log_done_work` (forced by `wantsLogDone`) writes a work item with status done on the client's Work Log
  (`slackWork.mjs createSlackWorkLog`: the same row builder, store and tracking-first lock as the app and MCP `create_work_item`): kind from the words, page = the URL,
  doneOn = today (Pacific, or a given past day), created by the asker (`slack:<id>`). The answer proves it (item id, client, page, date, "it shows in RankLens under
  <client> → Work Log"). The owner logs any kind for any client; a team member logs their own website/content work (Does notes) and Kalraj sees it in his morning queue;
  spend and approvals (link purchase, guest post, press, cloud links, citation campaigns, disavow) are never logged here; one short question when the kind or the page is
  unclear. The same words twice are one item (dedupe key). `log_request` is only for asking someone else, and never for the owner's own ask.
- **The 72-second timeout.** Not the client lookup (a domain matches in memory). `log_request` read the FULL client snapshot (13 reads: rankings, work, site plan, grids ...)
  just to list what is missing, then queued a snapshot PDF. It now reads only the client record, the setup checks and the Business Profile checklist.
- **The stray "I couldn't make the PDF" line.** It was the failure note of that snapshot PDF (a queued `document_pdf` job from the first, timed-out answer), posted into
  the thread while the second answer was being given. A logged request no longer attaches or queues a snapshot; "client snapshot" still asks for one.
  Test: `slack_fix4_check.mjs`.

## Intake, routing and missing details

A client action logs a Request and reads stored setup, LinkMap page notes and exact proposed
changes, issues, GBP checklist, rankings, map grid, last full month's report and work. It
attaches a client snapshot and names what is missing: a client record, website, GBP link,
GBP access, setup items, checklist gaps or unavailable stored reads. No paid fallback runs.

Routine website work routes to the person whose **Does** fits (for example Naveed). Content
and client handoffs use the same notes. SEO choices stay with Kalraj. Kalraj gets a DM copy
of routed requests. If that copy cannot be sent, the reply says so and asks the team to tag him.
“What's waiting for me?” lists requests made by or routed to the asker, plus matching tasks.

Requests keep `missing` and supplied details. The asker can provide a named missing item in
that request's thread. `request_info` stores their exact words for Kalraj to check; it never
changes client facts or asks for credentials. Requests and the MCP inbox show those details.
Once a day, after the first 24 hours, the bot rechecks missing items and reminds the asker in
that thread, at most five times. Closed requests, filled lists and supplied items stop reminders.

## Documents and report files

`client_document` attaches PDF by default, or `.md` when asked. Types: client snapshot; audit
summary (website and GBP, worst first); action plan and timeline; exact page task sheet for
Naveed; content brief; client update draft for Ali; free-form topic. Each is marked **DRAFT**
and copies its facts, numbers and source dates from stored tool results. Timelines use stored
due dates. Missing dates, instructions and source data are stated; new ones are not invented.

PDFs use the existing one-at-a-time Chrome path in `server/reportPdf.mjs`. A busy maker gets
“The PDF maker is busy, try again in a minute.” The documents do not load remote resources.

**Report PDFs are jobs (2026-11-13, `docs/JOBS.md`).** `report_pdf` answers at once with the hold line (`📄 Pulling the report…`), the report
and month, and `N ahead` when other PDFs are queued; the file is posted in the same thread when its job ends, even after a restart. The same ask
twice (or Slack re-sending an event) joins one job, and each thread that asked gets the file once. A failure or a time-out is one plain line from the
job row. **"stop that"** (or "cancel it") cancels the open jobs in the thread for the person who asked, or any for an owner, at the next step boundary;
it needs no AI. A restart re-queues a PDF job once and the thread is told. A message being answered is a job too (this replaced `slack_pending`).

`report_pdf` attaches an existing monthly report. No month means the last full month; “this
month” is always labelled as the month still running. Loose client names use one match
without asking, and list choices if several fit. Draft filenames begin `DRAFT-`, with a
warning not to send them to the client. **Send draft report PDFs to the team** can hold them
back and log an approval Request. Approved reports are attached as approved files.

**Owners and drafts (2026-11-13).** An owner (Kalraj, and Carlos when his Team role is owner) gets the
PDF wherever they ask, in a channel or a DM; an unapproved one is named `DRAFT-…` and its comment
says "DRAFT, not approved yet. Do not send to the client." No Request is logged when an owner asks.
The team gets one short line and one Request, never a duplicate.

**Client status is the source of truth.** `project.reportingClassification` (Client → Business →
Client status: Active SEO, Website only, Off-boarded, Paused, Sample) read through
`reportEligibility()` (`server/clientStatus.mjs`). The bot never picks a client that is not active
by itself: `report_pdf`, `reports_status`, watch alerts, digests, all-client `work_items` (a new
client nobody has decided about yet is still watched). It says how many were left out. A client
named on purpose that is left out gets one line ("407 Sunset Customs is off-boarded, so it has no
monthly report") and no Request. `list_clients` keeps every client, marked with its status.

**"Any N reports."** `report_pdf` with `count` and no client: active clients only, approved first
(at most 8). The owner gets drafts, marked DRAFT, to fill the rest; the team gets the approved ones
and is told how many are still drafts. Never a list of refusals. The same reply is never sent twice
in one thread: the second says what changed or what to do next.

“Refresh the SoFlo report” calls `refresh_report`: the app's free rebuild path, from stored
data, with proof of what changed (see Bot v2), followed by its DRAFT PDF job. A named month is used, otherwise the last full month.
Approved reports are refused both before the rebuild and by the app's locked-store path.

## Digests and alerts

The in-process minute sweep sends within each local 9 AM hour, once per local day:

- Team: tasks that fit Does (overdue first), routed requests and new requests since yesterday.
- Kalraj, 9 AM Pacific: requests, drafts to review, recent ranking/GBP/tracking alerts,
  team work marked done with proof links, and spend so far.
- Carlos, Monday 9 AM Pacific: the week's wins, drops, overdue work or no recorded progress,
  clients at risk and spend.

Team time zones are optional validated IANA names. Defaults: **Asia/Karachi** for Ali and
Naveed, **America/Los_Angeles** for others; daylight saving follows the named zone.

Every 15 minutes the bot reads stored data for alerts: money keywords reaching top 3 or the
map pack, leaving page 1, comparable grid top-3 share down at least 20 percentage points,
GBP changes, failed tracking, and daily spend at 80% of a limit. Grid comparisons keep the
same source family, center, device, size, spacing and zoom; imports stay separate. First
rank/grid observation is a baseline. Wins include a message draft Ali can review and send.
Each alert says who should look. Default channel: **#ranklens-alerts**; invite the bot first.
Settings → Slack bot has a switch for every digest and alert kind, plus the channel field.

Delivery keys are claimed in SQLite before Slack sends. This prevents duplicate delivery
after restarts, including uncertain network results. If a process or network failure happens
after the claim, that message is **not automatically sent again**: inspect Slack and the last
problem before resending by hand. This is an at-most-once send policy, not a guarantee that
Slack received every message. Alert history is saved for daily and weekly queues.

## Monthly cycle and approval

On the **1st in Pacific time**, each eligible active client's last full month is built through
the same free app function. Approved reports stay locked; excluded clients are skipped.
Successful builds are recorded per client/month, so a restart resumes remaining free builds.
Kalraj receives “N drafts ready” and per-report review links with **Approve report** buttons.
The button has a confirmation, an issued random identifier, and the reviewed draft's build
version. Changed drafts require review again. Only Kalraj's configured owner Slack id can
press it. That id is pinned from the Kalraj owner row in Team; Carlos and other owners cannot
approve. Removing the pinned person's owner role stops Slack approval. It fails closed if the
id is missing. Changing Kalraj's Slack account needs a reviewed update of that pinned setting.

`POST /api/slack/interactivity` checks Slack's signature over the raw form body, rejects stale
requests, acknowledges promptly and runs approval in-process. The app and Slack share
`reportService.approveMonthly`, including eligibility, invalid-measurement and lock checks.
Repeated presses do not approve twice. No model can call that function.

After a report becomes approved in the app or Slack, Ali gets the **approved PDF** and a
short client message draft by DM, once per approval. Ali sends it himself. Existing approvals
from before this version first starts are not resent. PDF failures before upload are retried.

## Team marks its own work done

“**done: exact task title or id, proof link**” can call `close_work`. Code checks the actual
Slack user, their Does notes, an exact task match, any named assignee and an explicit allowlist
of website/content kinds. The proof URL must appear in the asker's own current message.
Keywords, tracking, reporting, GBP and off-page kinds stay locked. No arbitrary field patch
is exposed. The existing work model sets the done date, stores the supplied proof link as
self-reported evidence, and records who closed it. Kalraj sees it in his next morning queue.

## Slack setup after PM deployment

1. Events → Subscribe to Bot Events: keep `app_mention` and `message.im`; add
   **`message.channels`** and **`message.groups`**. Events URL stays `/api/slack/events`.
2. Interactivity & Shortcuts → On; set the manifest host plus **`/api/slack/interactivity`**.
3. Bot scopes: `app_mentions:read`, `chat:write`, `im:history`, `im:read`, `im:write`,
   `users:read`, `channels:history`, `groups:history`, **`files:write`**. No new scope beyond
   that existing list is required. Reinstall after adding any missing scopes or changing the
   manifest's permissions, then verify the Events URL.
4. Invite @RankLens to the working channels, private channels and #ranklens-alerts. Check
   Team ids, roles and Does notes, especially Kalraj's owner row, Ali and Naveed. Set zones
   if the defaults do not fit. Review the digest and alert switches.

Slack references: [channel message events](https://docs.slack.dev/reference/events/message.channels/),
[signed requests](https://docs.slack.dev/authentication/verifying-requests-from-slack/).
The AI uses the existing [OpenAI tool-calling flow](https://developers.openai.com/api/docs/guides/function-calling).

## Checks

Run every `test/slack_*.mjs`, then `node test/healthz_up_check.mjs`,
`node test/offsite_server_check.mjs`, `node test/mcp_instructions_check.mjs`, and `npm run build`.
Slack/OpenAI/PDF tests use fakes and never buy data or call real Slack or OpenAI.
