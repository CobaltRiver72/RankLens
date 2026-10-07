# Review: site plan + observations (9161e27), reports R1–R5 (76206b0, bdee1e7, d719ebf, 1df638e), Web 2.0 (a250580), 2026-10-08

Nine real defects. #1–#2 can put redirect chains on a client site; #3–#5 can mark work done that isn't. No site plan
has been approved on a live client yet. **Fix them before the first one is.** Each fix comes with a test (none of
#1–#5 or #8 has one today).

## Site plan and observations

**1. HIGH: an approved 301 can still end up in a redirect chain across plans.**
- **Where:** `src/lib/siteplan/plan.ts:289, :362-369, :401-405`.
- **Why:** the cross-plan check only asks whether my target is removed elsewhere, never whether this page is the
  target of an approved 301.
- **Repro:** approve A→B in plan 1; plan 2 says B→C. B shows no warning and can be approved, and `redirectLines` /
  `toVerify` / the UI copy list output A→B and B→C.
- **Fix:**
  - build `incoming = Map<targetKey, approved | done | verified cards>`;
  - a removed page with approved incoming 301s gets a warning that **blocks approval**;
  - leave cards with warnings out of `redirectLines`, `toVerify` and `SitePlan.tsx:77`'s list.

**2. HIGH: the cross-plan chain check skips `inlinksToFix[].newTarget`.** `plan.ts:289`.
- **Why:** a link can be re-pointed to a page that another plan removes.
- **Fix:** run the same `actionOf` and incoming checks on every `newTarget`, with a blocking warning.

**3. MEDIUM-HIGH: a "verified" result from an earlier target still counts.** `server/sitePlan.mjs:81`,
`plan.ts:293`.
- **Why:** `verifications()` never compares the stored `target_key` with the card's current target, so after the
  target changes and the plan is re-approved, the old `ok` counts at once.
- **Fix:** use a stored verification only when `target_key === foldKey(card.target)` and `checked_at` is after the
  decision's `at`.

**4. MEDIUM: false "done" from a crawl before approval.** `server/observations.mjs:111-157`.
- **Why:** `crawledAt` is never compared with `approvedAt`.
- **Fix:** ignore `live` when `crawledAt < item.approvedAt`, with the reason in the reply.

**8. LOW-MEDIUM: observation checks are unrestricted.** `observations.mjs:141-145`.
- `c.check` is not limited to `CHECK_KINDS` and has no length cap.
- `observed` isn't run through the hard-rule guard, though `/api/linkmap/site-plan` sends it to the browser.
- **Fix:** require `CHECK_KINDS.includes(c.check)`, and run `ruleBrokenBy` on `observed` (drop it if it fails).

**9. LOW: a replayed `live` re-marks an item done after the owner reopened it.** `observations.mjs:155-157`.
- **Fix:** on a replay, re-mark only if the first write never landed (store a `marked` flag).

**Minor**
- `sitePlan.view` → `clickFacts` → `pagesReport` re-reads up to 4 × 50k GSC rows on every 30 s poll. Cache it on
  (client, `through`).
- `pageDetail`'s path needle is capped at 500 rows, so a hub page can drop out (`gscPages.mjs:82,86`).
- `server/evidence.mjs:26` checks the address, then calls a global fetch that looks it up again (a DNS gap). Use
  `companion/net.mjs` `safeFetch`.
- Crawl-done items have no `doneBy: "evidence"` / `proof: {source: "crawl"}`.
- `site-plan/verify` has no in-flight guard.

## Reports

**5. MEDIUM: false "done" and a false client line for Business Profile photos.** `src/lib/report/evidence.ts:185-195`
with `src/lib/gbp/tracking.ts:144`.
- **Why:** `gbp_photos` fires on `totalPhotos` going up, which includes customer uploads, so "Added N photos" can be
  untrue. `gbp_hours` has the same problem to a smaller degree: Google changes hours too.
- **Fix:** don't treat `gbp_photos` / `gbp_hours` as proof of done. Note them without marking done, unless there's
  owner-specific evidence.

**6. MEDIUM: "Next month" prints internal titles that skip the hard-rule check, onto the share page and stored
HTML.** `src/lib/report/monthly.ts:404, :528`.
- **Why:** `title: w.title` / `why: w.notes` are printed raw. Only "disavow" is filtered; the agency name isn't.
- **Fix:**
  - use `safeLine(w.clientLine || defaultLine(w), defaultLine(w))`;
  - add a final check in `build()`: `ruleBrokenBy` over the rendered HTML's visible text (`preparedBy` exempt), and
    refuse to save if it breaks.

**7. MEDIUM: approved reports aren't in the off-site backup.** `server/index.mjs:195-215`.
- **Why:** `STATE_DIR/reports/reports.sqlite` isn't in `offsite.sources`, and locked reports can't be rebuilt the
  same.
- **Fix:** add a `VACUUM INTO` copy of `reports.sqlite` to the daily R2 set.

**Minor**
- `reportService.defaultBuild` never calls `clearTableCache()`.
- `autoBuild` has no in-flight guard.

## Verified OK
- 422 validation (same payload), the approval flow (click / `acknowledgeRisk`), dedupe, and the verify-redirect
  trace (`safeFetch`, verdicts).
- GSC per-page coverage, folding and isolation.
- Observations: idempotency, `reverted` only warns, 409 when off.
- Reports: the lock, the share token (192-bit, revocable, noindex, approved only), and nothing ever sent.
- `sourceKind` matching, and `optionalStart` for all new parts.
