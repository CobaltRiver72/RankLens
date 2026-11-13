# Prompt for ChatGPT / Codex: build the Slack bot plan (2026-11-13)

Paste everything below the line into Codex, in the RankLens repository.

---

You are building the next version of RankLens's Slack bot (@RankLens). Read these first, fully:
`docs/SLACK-BOT-PLAN.md` (the plan and the decisions: all defaults are accepted), `docs/SLACK-BOT.md`, `server/slackBot.mjs`,
`server/slackTools.mjs`, `server/slackStore.mjs`, `server/slackApi.mjs`, `server/slackLove.mjs`, `src/components/SlackSettings.tsx`,
and the `test/slack_*.mjs` tests.

## Who the users are
- Kalraj (owner, all SEO), Carlos (owner, CEO: sales, approvals), Ali Asghar (manager: clients, team; Karachi time),
  Naveed Ahmad (website team lead; Karachi time). Their roles and "Does" are in Settings → Slack bot → Team (`slack_team`).
- The team has NO access to the RankLens app: Slack is their only window. Goal: Kalraj focuses on SEO, not on the team.

## Hard rules (break none of them)
1. Work in your **own git worktree and branch**. **Never push `main` or `claude/github-repo-push-84767e`, never deploy.** Push only
   your branch. The PM (Claude) reviews, merges, tests and deploys.
2. **No spending without Kalraj's yes.** The bot never starts paid work (rank checks, map grid scans, GBP / AI reads, DataForSEO,
   Ahrefs, Semrush, Mangools). It uses stored data only. If fresh data would help, it says what it would cost and logs a Request for
   Kalraj. The bot's own OpenAI calls stay under the existing daily limit (`openaiUsd`) and are recorded (`slack_ai_usage`).
3. **Nothing goes to a client.** The bot never approves a report, never sends anything to a client, never connects Google or GA4.
4. **No delete features anywhere** (no delete routes, buttons or tools).
5. MCP read tools: **add fields only**, never rename or remove one (LinkMap reads them).
6. Never print, log or return keys or tokens.
7. Team members never get RankLens links; owners do (existing `isOwner` logic).
8. Plain, short words in every message: the team are not developers.
9. Hostinger: no HTTP calls from the server to itself (call functions in-process), root dependencies only, the build is `vite build`.
10. Tests use fake Slack and fake OpenAI (see `test/slack_*`). Never call real Slack, OpenAI or paid APIs in tests.

## Build, in this order (one commit per phase, tests passing at each)

### Phase 0: small fixes seen live
- **Thread follow-ups without a tag:** in a channel thread where @RankLens has already replied, answer a follow-up even when it does not
  tag @RankLens (subscribe to `message.channels` and `message.groups`; answer only threads the bot is already in; ignore bots, edits
  and other threads). Update `docs/SLACK-APP-MANIFEST.yml` (bot events) and say in your report what Kalraj must add in the Slack app.
- `server/slackLove.mjs`: "Hi, Buddy, Good Morning" must get the sweet reply (a comma after hi/hey; pet names before or after).
- The AI's own greetings call the owner "Sir" when the asker is an owner (as the sweet replies do).

### Phase 1: intake, routing, documents, refresh (plan sections A, B, D)
- **Smart intake (A):** a request about a client gets: the logged Request (as today), a short reply with what RankLens already holds
  for that client (setup status, website issues from stored LinkMap scans, the GBP checklist and gaps, rankings, map grid, the last
  report), and a named list of what is missing (client not in RankLens, website, GBP link, GBP access, etc.). Store the missing list
  on the request; remind the asker in the thread once a day (max 5 times) until it is filled or the request is closed.
- **Routing (B):** a request is "for" the person whose "Does" fits (website work → Naveed); SEO decisions always stay with Kalraj.
  Kalraj is copied on every routed request. "@RankLens what's waiting for me?" lists the asker's own requests and tasks.
- **Documents (D):** a tool that makes a document from RankLens data and attaches it in the thread as **PDF** (reuse the headless
  Chrome path in `server/reportPdf.mjs`, one at a time, polite reply when busy) or **.md** (when asked). Types: client snapshot,
  audit summary (website + GBP, worst first), action plan + timeline (marked DRAFT for Kalraj), web task sheet for Naveed (page by
  page, exact change), content brief for writers, client update draft for Ali, and free-form "make a doc about X". Every number comes
  from a tool result; nothing invented; each doc says which data and dates it used.
- **Refresh a report:** "@RankLens refresh the SoFlo report" rebuilds that month's **draft** from stored data (the same free build
  as the app's Rebuild draft; never touches an approved report), then sends the PDF marked DRAFT.

### Phase 2: digests and alerts (plan sections C, F)
- An in-process scheduler (survives restarts: store what was sent in `slack.sqlite`, never send twice).
- **Morning DM to each team member at 9 AM in their time zone** (add an optional time zone per person in the Team card; Karachi for
  Ali and Naveed): their top tasks today, requests waiting on them, anything new.
- **Kalraj's 9 AM Pacific DM:** one queue: requests waiting for him, reports ready to approve, ranking drops and GBP changes worth a
  look, failed tracking, spend so far.
- **Carlos, Monday 9 AM Pacific:** wins, drops, clients at risk (overdue work, no progress), spend.
- **Alerts channel** (a setting; default `#ranklens-alerts`): wins (a money keyword reaches the top 3 or the map pack, with a
  ready-to-send line for Ali), drops (a money keyword leaves page 1, a map grid much worse), GBP changes, failed tracking, spend near
  the daily limit. Each says who should look. Read stored data only. Settings → Slack bot gets switches for each digest and alert.

### Phase 3: monthly cycle and closing own work (plan sections E, G)
- **Monthly cycle:** on the 1st (Pacific) build every active client's draft for the month that closed (free, stored data), then tell
  Kalraj "N drafts ready". When a report becomes approved (in the app, or by the button below), DM Ali the approved PDF plus a short
  client message draft, per client. The bot never sends anything to a client.
- **Approve button for Kalraj only:** Slack interactivity (signed requests, a new route; add `interactivity` to the manifest). Only
  Kalraj's Slack id may press it; it approves through the same path as the app; anyone else gets "only Kalraj can approve".
- **Team closes its own work:** "@RankLens done: <task>, <proof link>" marks a work item done with the proof link, only when the task
  matches the person's "Does" and is website or content work. SEO data, keywords, tracking and reports stay locked. Kalraj sees it in
  his morning queue.

## Tests and report
- Extend or add `test/slack_*.mjs` for every phase: intake reply and missing list, reminders capped, routing, documents (fake PDF
  maker), refresh (never touches approved), digests at the right local hour and never twice after a restart, alerts from stored data
  only, monthly cycle, approve button (Kalraj only, signature checked), closing own work (allowed vs refused), thread follow-ups.
- Run every `test/slack_*` test, `test/healthz_up_check.mjs`, `test/offsite_server_check.mjs`, `test/mcp_instructions_check.mjs`,
  and `npm run build`. All must pass.
- Update `docs/SLACK-BOT.md`, `docs/SLACK-APP-MANIFEST.yml` and the Slack section of `docs/RANKLENS-BLUEPRINT.md`.
- Push your branch and report: branch and commits per phase, what changed, the exact test commands and their output, **what Kalraj
  must change in the Slack app settings** (events, interactivity, scopes, reinstall), and anything you were unsure about.
