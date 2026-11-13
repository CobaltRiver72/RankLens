# Slack bot plan: take the team off Kalraj's plate (2026-11-13)

Kalraj: "think more scenarios ... how we can automate most of the tasks and help me focus on the SEO instead of focusing on team."

Today the bot answers questions, sends report PDFs, suggests tasks from each person's "Does", logs requests for Kalraj and tells the
asker when a request is done. Everything below builds on that. The team has no RankLens access; the bot is their window.

## Where Kalraj's time goes on the team (the problems to remove)

1. **Intake:** Ali passes on client news ("Executive ENM moves to Level 3 SEO, do the website and GMB audits, send a plan and timeline").
   Kalraj then has to gather the data, chase missing access and write the plan.
2. **Chasing info:** GMB access, logos, hours, socials, logins: missing pieces block work, and someone has to keep asking.
3. **Handoffs:** SEO decisions turn into website tasks for Naveed's team and content tasks for the writers; each needs exact
   instructions (which page, what change, which keyword).
4. **Status questions:** "where is X?", "what's done for Y?", "send me the report", "how is the client doing?"
5. **Monthly reports:** build, check, approve, then hand to Ali with a message for the client.
6. **Watching:** ranking drops, GBP changes, failed tracking, overdue work, spend.

## The scenarios, and what the bot does

### A. Smart intake (a request about a client)
Ali: "@RankLens Executive ENM is moving to Level 3 SEO, website and GMB audits please, plan + timeline."
- Logs the request (as today) and replies with **what RankLens already has**: setup status, website pages and issues, the GMB
  checklist and gaps, rankings, map grid, the last report.
- **Asks for what is missing**, by name: "Executive ENM is not in RankLens yet: send the website and the GMB link"; "GMB access is
  still needed (John)". It keeps that list on the request and reminds the asker until it is filled.
- Attaches a **client snapshot** document (see D) so Kalraj starts from a summary, not from zero.

### B. Route requests to the right person
- The bot reads each person's "Does". "Fix the title on SoFlo's homepage" goes to **Naveed** (Kalraj gets a copy); "which keywords
  for ENM?" stays with **Kalraj**. SEO decisions always stay with Kalraj.
- Each person can ask "@RankLens what's waiting for me?" and gets their own list.

### C. Daily digests, in each person's morning (time zones: Ali and Naveed are in Karachi)
- **Naveed / Ali / each team member, a DM at their 9 AM:** their top tasks today (matched by "Does", most overdue first), requests
  waiting on them, anything new since yesterday.
- **Kalraj, a DM at his 9 AM:** one queue: requests waiting for him, reports ready to approve, decisions only he can make, ranking
  drops and GBP changes worth a look, spend so far. Everything else is handled or routed.
- **Carlos, a weekly DM:** wins, drops, clients at risk (no progress, overdue work), spend.

### D. Documents on request (PDF or .md, in the thread)
- **Client snapshot:** everything RankLens knows about one client, one page.
- **Audit summary:** website and GMB issues, worst first (from stored LinkMap scans and the GMB checklist).
- **Action plan + timeline (DRAFT):** written from the data, for Kalraj to check before it goes anywhere.
- **Web task sheet for Naveed:** page by page, the exact change (title, meta, schema, content, links), from LinkMap's export.
- **Content brief for the writers:** keyword, target page, what to cover, competitors that rank.
- **Client update draft for Ali:** "what we did, what's next", in the client voice, to send himself.
- Anything else: "make a doc about X".

### E. Monthly report cycle, mostly automatic
- On the 1st (after the month closes) the bot builds every client's **draft** from stored data (free) and tells Kalraj "18 drafts
  ready". Kalraj approves in RankLens (or with an owner-only Approve button in Slack, see decisions).
- Once approved, the bot hands Ali the **approved PDF + a short client message**, per client. Ali sends them; the bot never sends
  anything to a client.
- "@RankLens refresh the SoFlo report" rebuilds that draft from the latest stored data at any time (free).

### F. Alerts in a channel (#ranklens-alerts or #seo-chat)
- A **win** worth telling the client (a money keyword reaches the top 3 / the map pack): posted with a ready-to-send line for Ali.
- A **drop** (a money keyword falls off page 1, a map grid gets much worse), a **GBP change** (name, category, hours, suspension),
  **tracking that failed**, **spend near the daily limit**. Each says who should look.

### G. Team closes its own work (needs Kalraj's yes)
- "@RankLens done: SoFlo homepage title updated, <link>" marks that task done **with the proof link** and tells Kalraj in his daily
  queue. Only tasks matching the person's "Does"; SEO data, keywords, tracking and reports stay locked.

## What never changes (guardrails)
- The bot **never spends money** on its own: no new scans, rank checks or paid reads. If fresh data would help, it asks Kalraj
  (cost first) and waits for his yes.
- It never approves or sends anything to a client, never connects Google, never deletes.
- Team members never get RankLens links; owners do.
- Every AI answer counts against the bot's daily ChatGPT limit (Settings → Daily limits).

## Phases (each one a Sonnet session; PM reviews, tests, deploys)
1. **Intake + documents + refresh** (A, B, D, "refresh the report"). Biggest relief right away.
2. **Digests + alerts** (C, F): daily DMs in each person's morning, Kalraj's one queue, the alerts channel.
3. **Monthly cycle + team closes its own work** (E, G), after Kalraj's decisions below.

## Decisions for Kalraj
1. May team members mark **their own** tasks done from Slack, with a proof link? (Default: yes, website/content tasks only.)
2. Route requests straight to Naveed or Ali when it is their kind of work, with Kalraj copied? (Default: yes.)
3. An **Approve** button in Slack for owners only (Kalraj, Carlos)? (Default: Kalraj only.)
4. Alerts in **#seo-chat** or a new **#ranklens-alerts**? (Default: a new channel, so #seo-chat stays for people.)
