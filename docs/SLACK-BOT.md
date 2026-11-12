# RankLens Slack bot

The team tags **@RankLens** in Slack (or writes to it in a direct message) to ask for data. It answers from RankLens's own stored data. When
someone asks for a change or an action, **the bot does nothing**: it logs a **Request** for Kalraj and replies `Logged for Kalraj (#12)`.
When Kalraj marks the request done or declined (Requests screen, or Claude's `update_request`), the bot says so in the original thread.

## Where things are

| Piece | File |
|---|---|
| Public Slack endpoint `POST /api/slack/events`, signature check, retry/bot filtering, the AI loop, done/declined notices | `server/slackBot.mjs` |
| The AI's tools (reads only + `log_request`) | `server/slackTools.mjs` |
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

## Model

OpenAI Chat Completions with tool calling. Default `gpt-4.1-mini`; change it in Settings → Slack bot (any model id; known prices in
`MODEL_PRICES`, an unknown model is priced high so the limit still holds).

## Tests

`node test/slack_bot_check.mjs` (fake Slack, fake OpenAI, real spend guard and store), `node test/slack_store_check.mjs`.
