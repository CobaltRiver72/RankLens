# Prompt: recommended competitors per service (session "COMP-REC")

## What Kalraj wants
Kalraj picks competitors the way an SEO does: the businesses that **keep showing up across a service's important keywords**,
wherever a customer looks (Google results, the 3-pack, Google Maps, the map grid, AI answers). Not a fixed "top 5 per
keyword". There may be 3, there may be 10. He can't compare every keyword × place by hand. RankLens holds all of it, so it
should **recommend**, with the reasons. He makes the final choice; nothing is chosen for him.

## Where to start
Repo: `/Users/kalrajvirk/Claude/RankLens`. Pull `main` first. Read:
- `docs/DESIGN-SYSTEM.md`;
- the Competitors and Market sections of `docs/RANKLENS-BLUEPRINT.md`.

Code that already exists, to build on rather than redo:
- `src/lib/market/competitorMap.ts`: one entity per business (domain + map listing + AI name merged), its footprint per service
  × place, and its `threat`.
- `src/lib/market/entities.ts`, `src/lib/market/markets.ts` (service rules), `src/lib/rank/keywordService.ts` (a keyword's
  service, main keyword ★).
- Directory / social detection: `src/lib/serp/pageType.ts`.
- `src/views/competitors/CompetitorList.tsx` (the Keywords count, Choose).
- MCP `suggest_competitors` (per keyword today).

The PM is **"RankLens General Builder"**: report to it with SendMessage.

## 1. The recommendation (pure: `src/lib/market/recommend.ts`)
For each of the client's services (and "all services"), score every competitor entity from the data RankLens already stores. No
new paid calls.

**Recurrence per place.** For each place, the share of the service's tracked keywords where the business appears:
- **Google results:** in the top 10 of the latest good SERP check.
- **3-pack:** in it.
- **Google Maps:** in the top 10 of the latest Google Maps check.
- **Map grid:** in the top 3 at ≥ 20% of the latest scan's points. Imported BrightLocal scans count here too once they exist,
  labelled.
- **AI:** named in the AI answers for the service's questions and keywords.

**Weights.**
- **Keywords:** each keyword counts by its importance:
  - main keyword ★ ×3, money ×2, high priority ×1.5, otherwise 1;
  - times its search volume when known, damped (log). Volume is optional.
- **Places:** Google results 1.0, 3-pack 1.0, Google Maps 0.8, map grid 0.8, AI 0.6. Keep them as constants that are easy to
  change.

**Score.** Weighted recurrence across places, plus a smaller bonus where the business **ranks above the client** on those
keywords (it's in the way), plus a little for consistency (it holds its place across checks, not one lucky day).

**Left out or marked.**
- Directories and social sites (Yelp, Facebook, Angi…) are left out by default.
- National brands with a local page (Tint World, Ceramic Pro, Sun Stoppers) are **marked**, not dropped. He may still want them.
- The client itself is left out.

**The cut.** No fixed N. Recommend the businesses above a clear gap in the scores: a natural break, at least 3, at most 12 per
service. Show the next few as "also seen".

**Reasons, in plain words, on every recommendation.** For example: "In Google's top 10 for 7 of 9 Window tinting keywords
(★ 3 of 3), in the 3-pack on 5, ahead of you on 4, named by AI in 3 of 16 answers".

**Already chosen** competitors are marked (and say if one has dropped off the data). A chosen one that no longer recurs is
flagged "seldom seen now".

## 2. Where it shows
- **Competitors page:** a **Recommended** view per service (service chips at the top, from the client's services).
  - **Each row:** the business (domain and/or Google listing), the score as a small bar, the place chips (Google · 3-pack ·
    Maps · Grid · AI with counts), the reasons line, and **Choose** for its organic site or its Google listing. Choose is the
    existing action: it adds to the client's list and to the keywords it ranks on.
  - **Choose all recommended** for that service: two clicks, free, and it lists who will be added first.
- **SERP Tracker keyword panel → Competitors tab:** "Recommended for <service>" uses the same list.
- **MCP:** `recommend_competitors` (project, service?, place?), read-only, with the reasons. `suggest_competitors` stays as it is.

## Rules
- **Read-only:** nothing is chosen automatically. No paid calls.
- Follow the design guide; the shared parts are the PM's.
- Tests for the pure part:
  - recurrence counting;
  - the keyword and place weights;
  - the gap cut (3 to 12);
  - directories left out and brands marked;
  - reasons text;
  - chosen and "seldom seen now".
- **Do not run** the full test suite, tsc, a dev server or a browser; the PM does that.
- Push branch `claude/comp-recommend` (never `main`). When done, SendMessage the PM: the branch, the scoring constants, and an
  example of NVS's Window tinting recommendations as the code would produce them, if you can read the live data through the MCP.
