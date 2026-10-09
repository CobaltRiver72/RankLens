# Prompt: LinkMap session: send the issue engine's findings to RankLens (contract §12)

Paste everything below the line into a Claude Code session opened in the VisualFly-LinkMap folder (or give it to the LinkMap PM).

---

You are adding one thing to LinkMap's RankLens worker: after each usable crawl, post the issue engine's findings to RankLens, so they
land in RankLens's Issues register (kept a year and more, in the monthly reports, checked against what Google did after a fix).

- **Read first:** RankLens's `docs/LINKMAP-API-CONTRACT.md` §12 (the contract; it's a proposal from the RankLens PM: if anything in
  it doesn't fit LinkMap, change it in that file, mark what changed, and tell me), then §11 (observations: the same worker, the same
  "a bad scan never undoes work" rules).
- **What to send:**
  - `compute_issues(...)` (`app.py`) for the crawl, as `groups`: every rule including the empty ones (`count: 0`);
  - `items` capped at 200 per group;
  - `detail` and `label` capped at 300 characters;
  - never page text (leave out `text`);
  - items the owner dismissed in LinkMap left out and counted in `dismissed`.
- **Where:**
  - the worker that already posts observations (`seo/worker.py`, `seo/rlapi.py`);
  - after the crawl finishes, never during it;
  - only from a usable crawl;
  - `complete: false` when the crawl was capped or cut short;
  - only while the client's "Send to LinkMap" is on (RankLens answers 409 otherwise: log it and move on);
  - retried on failure;
  - the same token and scopes as now.
- **Read back:** `GET /api/v1/clients/:id/findings`. Optional: show "set aside in RankLens" beside a finding. Never change LinkMap's own
  acks from it.
- **Keep the laptop light:** don't run a full test suite, a dev server or a browser. Write the code and its tests, commit, and push
  to the branch **`ranklens-findings`**.
- End with a short report I can paste to the RankLens PM: what you built, the commit, and anything in §12 you changed.
