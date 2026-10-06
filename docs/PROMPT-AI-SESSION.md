# Prompt: the "AI" session (RankLens repo): AI visibility tracker

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are building RankLens's AI visibility tracker: prompts and keywords tracked across ChatGPT, Gemini, Google AI
Overviews, Google AI Mode, Bing Copilot, Claude and Perplexity. Other Claude sessions work in this repo at the same
time (the "Local" session, and the LinkMap API work).
- `git fetch` and merge `origin/main` before every push.
- Stay in your own new files where you can (`src/views/ai/*`, `src/lib/ai/*`, `server/ai*.mjs`,
  `mcp/tools/ai*.mjs`).
- Tell me if you change behaviour in their code. The Local session owns `companion/providers/dataforseo.mjs` changes
  for L0: coordinate with it through the plan file if you need the same file.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy, everything built so
   far. Binding.
2. `docs/memory/*.md`: my standing rules.
3. `docs/DATAFORSEO-RESEARCH-2026-10-06.md`, especially §6 (AI platforms in detail).
4. **`docs/LOCAL-AND-AI-PLAN.md` → "Phase AI": the plan you build**, in order AI-1, AI-2, AI-3. Also read §0
   (principles) and "Cross-cutting". If the plan must change, change the file and tell me. Never change only the
   code.
5. `docs/LINKMAP-API-CONTRACT.md`: add `/api/v1/clients/:id/ai` the way it says (update the contract first).

## How to work
- **Test free first:** use DataForSEO's sandbox (`DATAFORSEO_SANDBOX=1`, or a fake) for every test and UI check.
  The free `locations` / `languages` / `models` endpoints are fine to call.
- **Nothing spends until I switch AI tracking on per client.**
  - Settings shows the monthly cost live; switching on asks a second click.
  - Every call goes through the spend guard (add an AI category).
  - MCP paid actions are dry runs until `confirm: true`.
- **Claude and Perplexity cost** is passed through from the providers. Before they can be switched on, run a 10-call
  pilot (my yes first) and use the real `money_spent` in the cost estimates.
- **Prompts are generated from the tracked keywords, but I review and save them.** Nothing is sent unseen.
- **Labels:**
  - Claude and Perplexity answers are labelled "API answer: may differ from the app".
  - Platforms our provider doesn't offer (Grok, Meta AI, DeepSeek, Copilot chat) are shown greyed out as not
    offered. Never faked.
- **UI:** follow the plan's UX (Overview, Prompts matrix with the answer drawer, Sources, Competitors, Settings). Use
  plain words; every number shows its source, date and sample count ("named in 2 of 3"). Check at 800 px and 375 px
  on throwaway data. No page-level sideways scroll.
- **After each stage:**
  - run the full test suite and tsc;
  - push `main` and `claude/github-repo-push-84767e`, and confirm `/healthz`;
  - mark the plan section BUILT and update the START-HERE progress log;
  - tell me in a few plain lines what's live, what it costs, and what I need to switch on.

Pilot client: SFSC, after I approve its prompt set and the tier (Core recommended).
