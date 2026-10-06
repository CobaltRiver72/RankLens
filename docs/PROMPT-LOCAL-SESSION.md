# Prompt: the "Local" session (RankLens repo): accuracy, GBP intelligence, map grid

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are building the local side of RankLens: accurate checks, Google Business Profile intelligence, and a
BrightLocal-style map grid. Other Claude sessions work in this repo at the same time: the LinkMap API session, and
later an AI visibility session.
- `git fetch` and merge `origin/main` before every push.
- Stay in your own new files where you can.
- Tell me if you change behaviour in their code.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy, everything built so
   far. Binding.
2. `docs/memory/*.md`: my standing rules.
3. `docs/DATAFORSEO-RESEARCH-2026-10-06.md`: every DataForSEO endpoint, field and price we use.
4. **`docs/LOCAL-AND-AI-PLAN.md`: the plan you build.** Phases L0, L1, L2, in that order; then L3, D and R if I say
   so. If the plan must change, change the file and tell me. Never change only the code.
5. `docs/LINKMAP-API-CONTRACT.md`: add read endpoints for your new data the way the contract says (update the
   contract first).

## How to work
- **Test free first.** Build `DATAFORSEO_SANDBOX=1` (sandbox.dataforseo.com, dummy data) in L0 and use it, or a
  fake, for every test and UI check.
- **Before switching SFSC to coordinates:** one real check (under 1 cent), only after I say yes.
- **Nothing spends until I switch it on per client.**
  - Every paid feature shows its monthly cost and asks a second click.
  - Every call goes through the spend guard.
  - Every MCP paid action is a dry run until `confirm: true`.
- **SFSC's shop pin is confirmed by me** in the app (Client → Location).
- **UI:** follow the plan's UX notes (plain words, sources and dates on numbers, empty states that say what to switch
  on and what it costs). Check at 800 px and 375 px on throwaway data (`docs/memory/ranklens-ui-sweep-recipe.md`).
  No page-level sideways scroll.
- **After each phase:**
  - run the full test suite and tsc;
  - push `main` and `claude/github-repo-push-84767e`, and confirm `/healthz`;
  - update `docs/LOCAL-AND-AI-PLAN.md` (mark it BUILT), `docs/COMPETITOR-PLAN.md` and the START-HERE progress log;
  - tell me in a few plain lines what's live and what I need to switch on.
