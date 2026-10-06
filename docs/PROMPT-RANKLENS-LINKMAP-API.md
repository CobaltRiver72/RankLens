# Prompt: RankLens side of the direct API (new session, RankLens repo)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are building the RankLens side of the direct connection between RankLens, LinkMap and Jev. Another Claude
session is working in this same repo at the same time (the Competitors page / SERP change log work).
- `git fetch` and merge `origin/main` before every push.
- Stay in your own new files where you can.
- Tell me if anything you change alters behaviour in their code.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy, everything built so
   far. Its rules are binding.
2. `docs/memory/*.md`: my standing rules.
3. **`docs/LINKMAP-API-CONTRACT.md`: the spec you build.** The LinkMap session builds its worker against the same
   file. If you need to change the contract, change the file and tell me. Never change only the code.

## Build (contract §2–§5), in this order, each one tested and pushed before the next
1. **Integration tokens (§2).**
   - Hashed storage in `STATE_DIR/secrets/integration-tokens.json`, following `server/apiKeys.mjs`.
   - Create and revoke only from the browser (`sec-fetch-site: same-origin`).
   - Scopes `read`, `jobs`, `results`. Bearer auth on `/api/v1/*` only. 120 requests a minute per token.
   - UI: Imports → API connections → "Integration tokens": name it, tick scopes, copy once, revoke.
2. **Read API (§3).** Reuse the functions behind the MCP tools; don't fork the logic.
   - `/api/v1/clients/:id/what-it-takes` returns RankLens's own result. **RankLens is the one place that computes
     "links needed".**
   - Placements include the kit's article text and the monitor's live version (the link's block, rel, placement).
   - Paged, capped, spam left out by default. Nothing spends.
3. **Job queue (§4).**
   - The `lm_job` table in server SQLite, never the vault.
   - claim / heartbeat / complete / fail, with leases, backoff, dedupe, and cancel-the-older-on-same-subject.
   - Enqueue triggers: a kit article/anchor saved, a link verified live or its live version changed, a target page
     set or changed, and the manual buttons.
   - A per-client "Send to LinkMap" switch, OFF for every client. Nothing is queued while it's off.
   - A queue panel (queued / running / done / failed, retry, cancel).
4. **Results (§5).**
   - The `lm_result` table, written in the same transaction as complete.
   - Shown in the kit sheet ("LinkMap score": value, ROI, factors, reasons, suggestions, "Score again"), as a
     value / ROI column in the Link Plan, and as "Page changes" for a keyword's target page in Rank Tracker.
   - Copy suggestions pass `server/vaultGuards.mjs` before display.
   - Label everything "estimate" while `estimate: true`.
5. **MCP tools** `request_linkmap_score` and `linkmap_results`, reading the same tables. Regenerate
   `docs/MCP-TOOLS.md`.

## Done means
- Tests for: tokens, scopes, 401/403/429, the lease-expiry race, dedupe/cancel, complete-in-one-transaction, the
  switch OFF meaning nothing is queued, and every read endpoint against a throwaway seeded server.
- The full suite and tsc pass. The UI is checked at 800 px and 375 px on throwaway data.
- Pushed to `main` AND `claude/github-repo-push-84767e`, and `/healthz` confirmed.
- `docs/COMPETITOR-PLAN.md` and the START-HERE progress log are updated.
- Nothing is switched on for a real client. I switch SFSC on after the end-to-end test with LinkMap.

Report to me in a few plain lines when each step is live.
