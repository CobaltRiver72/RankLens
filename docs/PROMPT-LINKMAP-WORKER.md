# Prompt: LinkMap side of the direct API (new session, LinkMap repo)

Paste everything below the line into a NEW Claude Code session opened in `~/Claude/VisualFly-LinkMap`.

---

You are building LinkMap's side of the direct connection between RankLens, LinkMap and Jev. Other Claude sessions
work in this repo too.
- Fetch and merge `origin/main` before every push.
- Keep the repo's rules in `CLAUDE.md`. One integrator at a time on `app.py` / `index.html`: check the progress
  log first.

## Read first
1. This repo's `CLAUDE.md`, `SEO-ENGINE-PLAN.md` and `docs/SEO-ENGINE-METHOD.md`, especially §6.5–6.6 (link
   weights) and §8.4–8.9 (PR, articles, links needed, competitor link plans).
2. **`~/Claude/RankLens/docs/LINKMAP-API-CONTRACT.md`: the contract you build against.** Run `git pull` in
   `~/Claude/RankLens` first. The RankLens session builds the server side of the same file. Never diverge from
   it in code. If it must change, change the file in the RankLens repo and tell me.

## Decisions already made (record them in SEO-ENGINE-PLAN.md §1)
- **Q5:** RankLens data reaches LinkMap through RankLens's direct read API with an integration token, not the
  MCP child.
- **Q13:** RankLens computes "links needed" (`/api/v1/clients/:id/what-it-takes`); LinkMap reads it and does not
  compute its own.
- **Jev is called only from LinkMap.**

## Build, in this order
1. **A RankLens API client.**
   - It uses `RANKLENS_URL` and a new `RANKLENS_TOKEN` (an integration token I create in RankLens → Imports → API
     connections), from LinkMap's own environment.
   - The token is never logged or put in git.
   - Swap the snapshot pull from the MCP child to the read API, with the same snapshot on disk, so the Keyword
     Map keeps working.
   - Keep the MCP-child path only as a fallback until the new one is proven.
2. **The queue worker.** While LinkMap runs:
   - claim jobs every ~60 s, heartbeat while working, then complete or fail (with `retryable`);
   - one job at a time per client;
   - a status line in LinkMap's UI;
   - an off switch (`LINKMAP_WORKER_ENABLED=0`).
3. **`score_placement` (draft and live).** Compute the factors of contract §5 with the method §6.5/§8.4 numbers:
   - neighborhood, anchor fit and block fit come from Jev (TypeSafe);
   - placement, rel and entity overlap are computed locally (the InfraNodus method run locally: the article's and
     the target page's entities);
   - assertion and independence by the rules.

   Then the value, ROI (value per $100 at the kit's price), verdict, reasons and suggestions, with
   `estimate: true`. Report every paid call's cost in `cost_usd`, inside LinkMap's own ceilings.
4. **`score_page`.** Entity gaps of the target page vs the top competitor pages (top pages only, per Q10) and the
   linking articles, turned into a change list with evidence.
5. **`compare_options`.** Score 2–3 vendor or article-type options for one planned link, ranked by ROI.

## Gates
- **Before any Jev-based verdict on a live client, Jev must have passed its SFSC re-test (P0).** Until then, post
  only the non-Jev factors, marked "Jev not run".
- No paid call without a ceiling. Page text leaves the Mac only on a priced, capped action.

## Done means
- Tests against a fake RankLens server: auth errors, lease expiry, retry and backoff, the result payload schema, no
  token in logs, and the privacy test still green.
- One end-to-end run against a throwaway RankLens server.
- Then I switch SFSC's "Send to LinkMap" on in RankLens.

Update the progress log and report to me in a few plain lines after each step.
