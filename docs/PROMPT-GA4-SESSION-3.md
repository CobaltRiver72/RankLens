# Prompt: GA-3 Channels and safety (Google Analytics in RankLens)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder. Start it only after the PM says GA-1 is
merged and live. GA-2 runs at the same time in other files.

---

You are adding the Google Analytics numbers that answer "which channel brings people": the Business Profile, AI assistants, backlinks
and bought links, cities, phone vs computer, plus the tracking health check. GA-1 built the store, the API and the shared rules;
**GA-2** works at the same time on Pages, the drawer, Today's Focus, Portfolio, Reports and change results.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md` and `docs/memory/*.md`. Binding.
2. **`docs/GA4-PLAN.md`**, all of it, and **its appendix (the API contract)**. You build F15–F20, your part of §8
   (`mcp/tools/ga4Channels.mjs`), §9, §12, §13 (your tests).
3. `docs/DESIGN-SYSTEM.md` and `test/ui_consistency_check.mjs`.
4. `src/lib/ga4/*` (`channelOf`, `pageJoinKey`, `useGa4`), then each screen you change: `src/views/competitors/BusinessProfiles.tsx`
   and `BusinessDrawer.tsx` (+ `src/lib/gbp/*`, which holds the profile's website link), `src/views/AiVisibility.tsx` + `src/views/ai/*`,
   `src/views/backlinks/Domains.tsx`, `PageLinks.tsx`, `columns.tsx`, `useFilledDomains.ts`, `src/lib/backlinks/urlKey.ts` (domain
   keys), `src/views/LinkPlan.tsx` + `src/views/linkplan/LinkResults.tsx`, `src/views/Locations.tsx` + `src/views/local/*`,
   `src/views/rank/TrackingSetup.tsx`.

## Rules
- Laptop: write code and tests; run only your own new test files, one at a time. No full suite, no tsc, no vite, no browser.
- Branch **`claude/ga4-channels`**. `git fetch` + merge `origin/main` before every push. Only your files (plan §11).
- **A client without Analytics looks exactly as it does today.** Columns and cards are absent, not empty.
- Channels come only from `channelOf` (never a local list of AI sites or profile words); numbers only from `numbers.ts`/`leads.ts`.
- A new read route goes in **`server/ga4ApiChannels.mjs`** (GA-1 created it as a mounted stub; you fill it) and into the appendix.
- The 14 LinkMap-frozen MCP tools are not touched. Nothing spends money: Analytics is free, and no paid call is added.

## Build, in this order (each one finished, with its test, before the next)
1. **Business Profile (F15):** in the client's own profile and its drawer, visits and leads from the profile link this period vs
   the one before. If the profile's website link has no UTM tag, a plain note with the exact link to use
   (`?utm_source=GBP&utm_medium=organic`), and the same list for all clients in the health check.
2. **AI Visibility (F16):** real visits and leads from each AI assistant beside the answer checks, and the pages they land on.
3. **Backlinks (F17):** a "Sent visitors" column in Domains and Links to a page (referral visits whose source host matches the
   linking site's domain key, `urlKey.ts` rules), and in Link Plan whether each live bought link sent anyone since it went live.
4. **Local (F18):** visits and leads by city beside the map grid and keywords by city; cities matched to the client's cities list.
5. **Phone vs computer (F19):** the device split of leads, and a one-line hint in Tracking setup when most leads come from phones but
   checks run on a computer (a hint, never a change).
6. **Tracking health (F20):** `src/components/Ga4Health.tsx` (GA-1 created it as a stub inside its Imports card; you fill it): tag seen in the last 2 days, key events set,
   lead events firing, hosts seen that aren't the client's, self-referrals, profile link tagged. Each check: OK or what to do.
7. **Claude's tools** `mcp/tools/ga4Channels.mjs` (plan §8), registered with one line in `mcp/server.mjs`.

## Bugs along the way
For every screen you touch, sweep it before and after: client switch mid-load, every period, no data, phone width, empty and error
states, a backlink domain that also appears as a referral with `www.` or `m.`, AI sources with `utm_source=chatgpt.com` on the link.
Write findings in plan §15; fix what's in your files; report the rest to me.

## Done means (report to the PM session "RankLens General Builder" with SendMessage, and push the branch)
- Branch and commits; each feature and the test that proves it; what you couldn't check here.
- Screens that need the PM's eye at 1280, 800 and 390 px.
- Bugs found and fixed, and bugs reported.
