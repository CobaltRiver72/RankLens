# RankLens Slack bot

The team tags **@RankLens** in Slack (or writes to it in a direct message) to ask for data. It answers from RankLens's own stored data. When
someone asks for a change or an action, **the bot does nothing**: it logs a **Request** for Kalraj and replies `Logged for Kalraj (#12)`.
When Kalraj marks the request done or declined (Requests screen, or Claude's `update_request`), the bot says so in the original thread.

## Where things are

| Piece | File |
|---|---|
| Public Slack endpoint `POST /api/slack/events`, signature check, retry/bot filtering, the AI loop, done/declined notices | `server/slackBot.mjs` |
| The AI's tools (reads, `report_pdf`, `log_request`) | `server/slackTools.mjs` |
| Requests, Team, settings, handled event ids (SQLite `STATE_DIR/slack/slack.sqlite`, in the daily off-server backup) | `server/slackStore.mjs` |
| Signed-in routes: `/api/slack/status`, `/api/slack/settings`, `/api/slack/team`, `/api/requests*` | `server/slackApi.mjs` |
| Requests screen (sidebar), Settings → Slack bot (setup steps, model, Team) | `src/views/Requests.tsx`, `src/components/SlackSettings.tsx` |
| MCP: `list_requests`, `update_request` | `mcp/tools/requests.mjs` |
| Slack app manifest | `docs/SLACK-APP-MANIFEST.yml` |

## Hard rules (in the code)

- **No spending, no writes.** The AI can only call the tools in `BOT_TOOLS` (`server/slackTools.mjs`): reads of the MCP's own functions, run
  in-process (`work_items` runs the MCP's `list_work_items`), plus `log_request`. A name not in that table is refused; the MCP's write and paid tools are not even kept in memory.
- **Daily AI limit.** Every OpenAI call is reserved against the spend guard's `openaiUsd` limit (Settings → Daily limits → "Slack bot (OpenAI
  answers)", default $3/day, `MAX_OPENAI_USD_PER_DAY`) *before* it is made, then settled from the token counts OpenAI returns. At the limit the
  bot answers politely and stops.
- **Secrets.** `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`, `OPENAI_API_KEY` are saved through the existing API-keys flow (browser only, masked,
  never returned, never logged).
- **Slack security.** Every request to `/api/slack/events` is verified against the signing secret over the raw body, with a 5-minute timestamp
  window. Retries (`X-Slack-Retry-Num`), bot messages and the bot's own messages are ignored; an event id is handled once.
- Only Kalraj changes a request's status (the app, or Claude through the MCP on his say-so). Nothing is deleted.

## Naming clients and months

- A client named loosely ("407", "nvs", a domain, part of the name) is matched in code (`matchClients`): exact, then the start of a word, then anywhere.
  One match is used with no question; two or more are listed to ask about; none lists the clients.
- "This month" is the current month so far. A stored monthly report covers a full month, so `monthly_report` with no month labels the last full month
  and points at the current month to date (`tracked_keywords`, `rank_positions`, `rank_changes`). A named month is answered for that month only.

## Tasks (`work_items`) and who does what

The bot reads the **real work items**, not just counts. `work_items` runs the MCP's own `list_work_items` (one client, or every client in turn), then
filters, sorts and caps the answer in `server/slackTools.mjs`. It is read-only; the MCP's write tools (`update_work_item`, `complete_work_item`, ...)
are not kept in memory and a name that is not in `BOT_TOOLS` is refused.

- **Each item:** client, title, kind, status (planned / in progress / done), priority, due day, overdue yes/no and by how many days, assignee (RankLens's
  `owner` field, empty on most work), done day (or done month when only the month is known), and the page or keyword it is about.
- **Filters:** one client (a loose name), all clients (leave the client out), `show` open (default) / overdue / done / all, `finished_in` (yyyy-mm, for "done this
  month"), `kind` (loose: "citations", "gbp post"), `assignee` (a first name or "@Naveed Ahmad" is enough; it only matches work that has an assignee), `search`
  (a word in the title, page or client name). Dropped items are never shown.
- **Order and cap:** open work is most overdue first, then soonest due, then high priority first. Done work is newest first. It shows 25 by default
  (`limit` 1 to 40) and says how many more there are (`more`); with all clients it adds a per-client count of open and overdue.
- **If nobody has an assignee** the result says so and the bot must not pretend anyone owns a task.

**Settings → Slack bot → Team** has an optional free-text **Does** per person ("link building, citations, GBP posts", up to 300 characters). It is saved in
a nullable `does` column on `slack_team` (added to older databases when the store opens, add-only). The bot is given every person's name, role and `does`
(never their Slack id) at each question, so a change is used at once. Add or update is the only way a person changes (the **Remove** button and
`DELETE /api/slack/team` are gone: nothing in RankLens is deleted). A `PUT` that leaves `does` out keeps what was there; an empty `does` clears it.

- **"What should Naveed work on today?"** (Slack arrives as `@Naveed Ahmad`; the bot matches it to the team list by name, a first name is enough.) With a
  `does`, it reads open work across all clients and picks the tasks that fit, most overdue first, with a few words on why. Without one, it says it has no
  notes on what that person does and suggests the most overdue tasks overall.
- **It only suggests.** Assigning, changing, moving or ticking off a task is a `log_request` for the owner, as for any change. There is no "mark done" from Slack.

## Slack scopes (bot token)

`app_mentions:read`, `chat:write`, `im:history`, `im:read`, `im:write`, `users:read`, `channels:history`, `groups:history`, `files:write`
(all in `docs/SLACK-APP-MANIFEST.yml`). `groups:history` is needed for **private channels** (for example #seo-chat): without it the bot cannot read
a thread's earlier messages there. `files:write` is needed to attach report PDFs. After adding a scope in the Slack app settings, reinstall the app.

## Report PDFs in the thread (`report_pdf`)

The team cannot open RankLens, so "send me the SoFlo Suds report" gets the **PDF as a file in the thread**.

- **What it does.** `report_pdf` (client, optional month; no month = the last full month) reads the stored monthly report, prints it with the same
  function as the app's `GET /api/reports/pdf` (`reportService.pdfFor`, in-process, no loopback), and attaches it in the same channel and thread
  with Slack's external upload flow (`files.getUploadURLExternal` → POST the bytes → `files.completeUploadExternal`). It never builds, rebuilds,
  approves or sends a report to a client.
- **Approved:** `SoFlo-Suds-October-2026-SEO-Report.pdf`, comment "SoFlo Suds, October 2026 report (approved)."
- **Draft:** `DRAFT-SoFlo-Suds-October-2026-SEO-Report.pdf`, comment "…This is a DRAFT, not approved by Kalraj yet. Don't send it to the client."
  Settings → Slack bot → **Send draft report PDFs to the team** (default on). Off: no draft is sent; the bot says the report is waiting for Kalraj's
  approval and logs a Request for him to approve it.
- **No report built for that month:** the bot says so and logs a Request for Kalraj to build it.
- **PDF maker busy** (one PDF at a time) or Chrome failed: "The PDF maker is busy, try again in a minute." The problem is kept in the bot's last
  problem (Settings → Slack bot), with no keys in it.
- **Needs the `files:write` bot scope** (in `docs/SLACK-APP-MANIFEST.yml`). An app installed before it was added must have the scope added in the Slack
  app settings and be **reinstalled**; until then the bot replies "I need the files:write permission. Kalraj: add it in the Slack app settings and
  reinstall."
- **No links into the app for the team.** For anyone who is not the owner (Team list role, or Kalraj by first name while no owner is set),
  `monthly_report` leaves out the RankLens link and the AI is told to offer the PDF instead. The owner still gets the link. An approved report's
  client-facing private page link (`/r/…`) is still shown; it does not need a sign-in.

## Model

OpenAI Chat Completions with tool calling. Default `gpt-4.1-mini`; change it in Settings → Slack bot (any model id; known prices in
`MODEL_PRICES`, an unknown model is priced high so the limit still holds).

## Tests

`node test/slack_bot_check.mjs` (fake Slack, fake OpenAI, real spend guard and store), `node test/slack_work_items_check.mjs` (work_items filters, sorting and cap; Team `does`, old databases upgraded, no DELETE; the team list the bot is given), `node test/slack_report_pdf_check.mjs` (report PDFs; a fake PDF maker, never Chrome), `node test/slack_store_check.mjs`.

## Next version: intake and documents

Client action requests now keep a named `missing` list. The stored snapshot covers setup,
LinkMap page cards, GBP checklist, rankings, map scans, last full month's report and work.
The bot attaches a draft snapshot on intake. Missing data is never fetched from a paid service.
A daily thread reminder stops when the list is filled, the request closes, or five reminders
have been sent. The reminder count and day survive restarts.

Routine requests route by the Team's Does notes; SEO decisions stay with Kalraj. Kalraj gets
a DM copy of each routed request. “What's waiting for me?” reads the asker's requests and work.

`client_document` attaches PDF (default) or `.md`: client snapshot, audit summary, draft action
plan and timeline, page task sheet, content brief, client update draft or a free-form topic.
Facts are rendered from stored tool results, with source dates. Missing dates stay unknown;
the bot does not invent deadlines. All documents are drafts for Kalraj. PDFs use the same
one-at-a-time Chrome path as reports and return a polite busy reply.

`refresh_report` rebuilds the named month's draft with the app's free build function, then
attaches a DRAFT PDF. No month means the last full month. Approved reports remain locked.

## Digests and alerts

The in-process minute sweep sends each person's DM during their local 9 AM hour. Team time
zones are optional, validated IANA names. Defaults: Asia/Karachi for Ali and Naveed;
America/Los_Angeles for others. Kalraj gets a daily review queue; Carlos gets a Monday
9 AM queue. Other members get tasks that fit Does, routed requests and new requests.

Stored-data alerts are checked every 15 minutes: money keywords crossing into the top 3 or
map pack, leaving page 1, comparable grid top-3 share falling by 20 percentage points,
dated GBP changes, failed tracking and any daily limit at 80%. Wins include words Ali can
review and send himself. The channel defaults to #ranklens-alerts; invite the bot there.
Each digest and alert kind has a switch in Settings → Slack bot.

SQLite keeps digest, alert and reminder delivery keys before each Slack send. This prevents
duplicates after restarts, including an uncertain network result. A send interrupted after
its key is claimed is not automatically repeated: inspect Slack and the last problem before
resending by hand. The bot does not claim exactly-once delivery across a network failure.
Alert history is kept for daily and weekly queues. First observation sets the rank/grid
baseline; new changes are compared only within the same source and grid settings.
