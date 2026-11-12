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
  in-process, plus `log_request`. A name not in that table is refused; the MCP's write and paid tools are not even kept in memory.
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

`node test/slack_bot_check.mjs` (fake Slack, fake OpenAI, real spend guard and store), `node test/slack_report_pdf_check.mjs` (report PDFs; a fake PDF maker, never Chrome), `node test/slack_store_check.mjs`.
