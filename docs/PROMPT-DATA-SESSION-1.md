# Prompt: Data session 1 (RankLens repo): Protect, Record, Learn

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are building the first half of RankLens's data plan: keep every client's data, back it all up for a year and more, record
every change made for a client, and measure what moved rankings. **Data session 2** works in this repo at the same time, on
baselines and reports.
- `git fetch` and merge `origin/main` before every push.
- Stay in your own files (list below). Tell me if you change behaviour in code session 2 owns.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy. Binding.
2. `docs/memory/*.md`: my standing rules (Hostinger gotchas, deploys, no unasked follow-ups).
3. **`docs/DATA-PLAN.md`: the plan.** You build **Phase 1 (§2, §3), then Phase 3 (§4, §5.6), then Phase 4 (§5.3–§5.5)**, in that
   order. If the plan must change, change the file and tell me. Never change only the code.
4. `docs/STORAGE-COMPARISON-2026-09-28.md`, `server/offsiteBackup.mjs`, `server/gscBackup.mjs`, `server/aiStore.mjs`
   (`trimMarkdown`), `server/vaultCore.mjs` (backups), `src/lib/work/results.ts` and `src/views/work/DidItWork.tsx`.

## Decisions already taken (2026-10-09)
- **R2 cap stays at 5 GB** for `ranklens-backups` (and 4 GB for `ranklens-files`) until I say otherwise. Make the cap a setting,
  never raise it yourself. The 10 GB free tier is account-wide.
- **The third copy on the Mac:** build the script and its launchd file plus install steps (`tools/backup-pull/`, a read-only R2
  token that I create), but **don't install it**. I'll do that on the Mac that runs the LinkMap worker.
- **Referring domains:** free sources only (Link Plan + backlink imports). No paid pull.
- **Start dates** belong to session 2: the project field is **`startedOn: "yyyy-mm-dd"`** on `project` (vault). Read it, never
  write it. Retention keeps the backup set of each client's `startedOn` day (or the nearest after it) forever.

## Your files (session 2 stays out of them)
`server/offsiteBackup.mjs`, the backup and timer wiring in `server/index.mjs` (session 2 also adds one timer there: merge
carefully), `server/aiStore.mjs` retention, new `server/restoreDrill.mjs`, new `server/pageWatch.mjs` (+ its store), new
`docs/RESTORE.md`, `tools/backup-pull/*`, the Backups card in Settings, `src/lib/work/*`, `src/views/work/*`, new
`src/views/timeline/*`, the "Log a change" button (a shared component), and the MCP tools for these (`mcp/tools/`, new files).

## Phase 1: Protect (first, alone, deploy before going on)
- Add `market.sqlite`, `ai.sqlite`, `places.sqlite` and the `ranklens-files` key list to the daily set.
  - Copy with SQLite's online backup, paced (the disk's 20 MB/s is shared with 3 websites).
  - Run `integrity_check` before upload.
- New retention: 7 daily, 5 weekly, 13 monthly, plus every January 1st set and each client's start set forever. The cap guard
  never removes a protected set: it stops and warns.
- AI answer text kept 13 months (not 4 rounds). Each client's first round keeps its full text forever.
- The first grid scan per keyword is marked as the baseline and never trimmed.
- Archive-before-purge to R2 (`archive/<client>/<date>.tar.gz`, kept 13 months).
- The monthly restore test (on the 2nd, paced, into a scratch folder: open, integrity_check, compare row counts, delete). A failure
  raises an alert.
- The Backups card in Settings: the last set, its size, what is kept, the last restore test, the R2 space used against the cap.
- The monthly size check: warn at 50 GB on the server or 80% of the cap.
- `docs/RESTORE.md`: bringing the whole server back from a set, step by step.
- Prove it live:
  - run a set now;
  - verify it (`POST /api/backup/offsite/verify?date=latest`);
  - run the restore test once;
  - show me the card.

## Phase 3: Record
- **Page watch:**
  - weekly and free: one guarded fetch per tracked page (target pages + top pages), using `companion/net.mjs`'s safe fetch;
  - it stores title, meta description, H1, word count, schema types, canonical and the internal links count;
  - a change becomes a timeline event with before → after.
  - Polite: one request per page per week, a real user agent, robots.txt respected.
- **"Log a change":** two clicks from any page, keyword or screen. What changed (title, meta, content, schema, internal links,
  GBP, technical, other), the page, the keywords and a note. It writes the existing `annotation` table (no new table for this).
- **The timeline chart** (§5.6): position / clicks / map coverage / AI named-in over time, with markers for every event (links
  live or lost, page-watch changes, work done, GBP changes, Google updates, logged changes) and the baseline line. Click a
  marker for what it was and its Did it work?.

## Phase 4: Learn
- **Did it work?** extended to:
  - daily rank positions;
  - the map grid;
  - AI Visibility.

  Keep the control (pages with no change), "too soon" and "too few to tell".
- **Links** (§5.4):
  - per target page: links live per month against its keywords' positions 30/60/90 days later;
  - across pages and clients: the 0 / 1–2 / 3–5 / 6+ dose table, split by link type and anchor type;
  - "too few to say" under 5.
- **The playbook table** (§5.5): in a pure module `src/lib/work/playbook.ts`, because session 2's Year in review and CEO report
  import it. Tell session 2 (through the plan file) when it's merged.

## How to work
- Nothing in this work spends money. Test on throwaway data (`test/lib/throwawayServer.mjs`), never the live vault.
- Hostinger rules:
  - root `package.json` deps only (`test/server_deps_check.mjs`);
  - no loopback self-calls (`server/inProcessFetch.mjs`);
  - optional parts start inside `optionalStart`.
- UI: plain words; every number shows its source and date; check at 800 px and 375 px; no page-level sideways scroll.
- After each phase:
  - run the full test suite and tsc;
  - push `main` and `claude/github-repo-push-84767e`, and confirm `/healthz` (`market: "on"`, every `up` flag);
  - mark the plan section BUILT and update the START-HERE log;
  - tell me in a few plain lines what's live and what I can now see. No "still open" lists.
