# Review: AI visibility AI-1 (71d53e1, acaa23d) and the map grid L2 (dc8aa26), 2026-10-07

Nine real defects. #1 and #2 can spend money on their own; #3–#5 make AI mention numbers wrong. Neither money path
is live today: no client has the weekly grid or AI tracking on. **Fix them before either is switched on**, each with
a test.

## For the AI session (Session 1)

**2. Queued AI runs are posted after the switch goes off** (money, high). `server/aiScheduler.mjs:140-181`.
- **Why:** `post()` sends everything in `store.queued(1000)` without re-checking the client. Runs left queued (the
  ceiling stopped a tick, or there was no key) are bought later, even after the switch is off or the client is
  trashed.
- **Fix:** in `post()`, keep only runs whose project is not trashed, has `aiTracking.on`, and whose `cycleAt` is the
  current cycle. Mark the rest errored ("switched off").

**3. Domains match inside other domains** (high). `src/lib/ai/identity.ts:123-124, :150`.
- **Why:** "notsfsc.com" and "sfsc.com.au" count as `sfsc.com`.
- **Fix:** match on domain boundaries, e.g. `(?<![a-z0-9.-])(?:www\.)?<d>(?![a-z0-9-]|\.[a-z])`.

**4. The client's name inside a competitor's name counts for the client** (high). `identity.ts:130-135, :172-176`.
- **Why:** with "Detail Pros" vs "Naples Detail Pros", the rival's mention is credited to the client.
- **Fix:** match exact names first, then the longest name. Blank out spans already matched by longer competitor names.

**5. Name variants shrink to generic words or brands** (medium-high). `identity.ts:78-90`.
- **Examples:** "Ceramic Pro Naples" → "ceramic pro" (a national brand); "Auto Detailing Naples FL" → "auto detailing".
- **Fix:** drop variants made only of generic or city words, and keep the full name always.

**6. ChatGPT `search_results` count as citations** (medium). `src/lib/ai/parse.ts:67`.
- **Fix:** store them separately. Only `sources` and links in the answer set `cited`.

**8b. `set_ai_prompts` widens prompts and understates cost** (medium-low). `mcp/tools/ai.mjs:98`.
- **Why:** rows are rebuilt without their old `platforms` / `keyword`. "Spends nothing" is false when tracking is on.
- **Fix:** build `{...old, ...new}`, and show the added monthly cost in the dry run when tracking is on.

**9 (AI)**
- Daily and manual answers are never trimmed (`aiStore.mjs:252-256`).
- AI runs use an unconfirmed pin, unrounded (`aiScheduler.mjs:65,69`; `aiProviders.mjs:56,60,64`): use
  `confirmedHome()` and the `organicCoordinate` / `mapsCoordinate` helpers.
- "Run now" for a subset is stored as manual, so the cycle buys the same runs again.

## For the local session (Session 3)

**1. A failed weekly grid scan is re-bought every 15 minutes** (money, high).
- **Where:** `server/marketStore.mjs` `lastScans()` (`status IN ('done','partial','running')`) and
  `server/gridScanner.mjs:183-186`.
- **Why:** failed scans aren't "last scanned", so each scheduler pass starts a new $0.029 scan, up to 6 a pass:
  about $17/day, which starves the rank checks of the daily ceiling.
- **Fix:** count `failed` for the weekly rule, and back off (wait a day, stop after 2 failures in a row).

**7. The grid start-up isn't in `optionalStart`** (medium). `server/index.mjs:758-760`.
- **Why:** a throw there skips the rank scheduler and `marketApi`, the same failure as 2026-10-06.
- **Fix:** wrap it, and pass `grid: null` on failure.

**8a. Grid cost can rise without a confirm** (medium-low). `mcp/tools/grid.mjs:160`.
- **Why:** `spendsMore` compares keyword counts only, so swapping keywords or growing size 7→9 saves without
  `confirm`. The UI's size select saves directly while weekly is on.
- **Fix:** require confirm when the new monthly cost is higher, or any keyword is new. Same in the UI.

**9 (grid)**
- Two scans of the same keyword can start at once (`gridScanner.mjs:132-138`): add to `busy` before
  `spend.reserve`.
- `MapGrid.tsx` draws old scans with today's size and spacing: use `detail.scan.size` / `spacingMiles`.
- Competitor ranks can be off by one (`rankIn` on a de-duplicated list vs `rankGroup`; `ownKey` at
  `MapGrid.tsx:221`).

## Verified correct
- Prices in the catalog, and reserving through the spend guard before each POST.
- Bounded retries apart from #1.
- The sandbox switch, and dry runs before `confirm`.
- Request field formats; grid geometry and metrics.
- Per-client scoping behind auth; bulk data in SQLite; `server_deps_check` passes.
