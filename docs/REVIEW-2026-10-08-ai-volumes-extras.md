# Review: AI-2 / AI-3 (7ed3a88, 3221354, 202a7b6), Phase D volumes (f258008), Phase R extras (7d503d9), 2026-10-08

Twelve real defects. #1–#3 are paid retry loops or after-switch-off spending, the same class as the grid bug. Each was
reproduced with a fake DataForSEO. **None spends today: every switch is off.** Fix before any is switched on, each
with a test. All of AI-1's review fixes (3221354) are verified complete.

## For the AI session (AI-2 / AI-3)

**1. HIGH: a failed LLM Mentions pull is re-sent every 5 minutes.** `server/aiScheduler.mjs:221-264`.
- **Why:** if the request throws (unconfirmed format, no balance), nothing is stored, `lastMentionPull()` stays null,
  and every tick reserves up to $0.62 and retries.
- **Repro:** 6 ticks gave 6 requests and $2.28 reserved, so the $5/day AI ceiling is gone in about 40 minutes, daily.
- **Fix:** record failed attempts, wait a day after a failure, and stop after 2 in a row.

**4. MEDIUM: a failed sentiment call is retried every tick.** `aiScheduler.mjs:273-291`.
- **Why:** it reserves up to $0.08, errors, and the rows stay null.
- **Fix:** store "unclear" with an attempt count, or skip a day after a failure.

**8. MEDIUM: the report says the client isn't on sites where it may be listed.** `src/lib/report/monthly.ts:519`.
- **Why:** "Sites the AIs lean on where {client} isn't yet" uses `!clientCited`, which only covers the client's own
  domain.
- **Fix:** title it "Sites the AIs cite most", or pass in the listed set the app computes.

**10. MEDIUM: alerts and numbers jump while a cycle is half read.** `src/lib/ai/metrics.ts:67-72`.
- **Why:** `latestCycle` picks the newest cycle with any finished run, which gives "No longer named (was 3/3, now 0/1)"
  in Today's Focus, the Portfolio column and `/api/v1/.../ai`.
- **Fix:** use the newest cycle with nothing still queued or posted, or compare only cells with all their samples.

**11. LOW: monthly discovery ($0.62/mo) saves with one click while tracking is off.** `src/views/ai/Settings.tsx:54`.
- `spendsMore` requires `tracking.on`. The MCP already asks for confirm. Require the second click here too.

**12. LOW (AI)**
- "Run now" for a subset plans only the empty slots of the current cycle: it sends 0 runs after a cycle while the dry
  run shows the full cost.
- The price pilot can be confirmed again while the first one's answers are pending (a second ~$0.19). Add an
  in-flight guard.
- Sentiment parsing takes the first matching word ("neutral to positive" is stored as positive). Require exactly one of
  the three words.
- `aiProviders.dfsBase` accepts any `DATAFORSEO_BASE_URL`. Accept localhost only, as the companion does.

## For the local session (D / R)

**2. HIGH: a failed keyword-volume POST is re-sent every 15 minutes.** `server/volumes.mjs:72-79, :161-172`.
- **Why:** when `provider.post` throws (402, rejection, network), no `kw_task` row is written, so `due` stays true and
  each rank tick reserves $0.06 per place and posts again.
- **Repro:** 4 posts in one hour.
- **Fix:** store the failed post as a `failed` task, so the existing wait-a-day and stop-after-2 rule applies.

**3. HIGH: county and state fallbacks are bought after the switch goes off, or for a trashed client.**
`volumes.mjs:131-142`.
- **Why:** `collect()` calls `postGroups()` for the next area up without checking `keywordVolumes.on` or trash.
- **Fix:** post fallbacks only for clients still on and not trashed; otherwise store "no data".

**5. MEDIUM: keywords break Google Ads' limits.** `companion/providers/dataforseo.mjs:1029`.
- **Over 80 characters:** these are cut short, never match the tracked keyword, and are re-asked at county and state
  level.
- **Over 10 words:** not filtered, so one long phrase can fail the whole task.
- **Rejected tasks:** `volumesPost` accepts task ids from tasks rejected with `status_code >= 40000`.
- **Fix:** leave out keywords over 80 characters or 10 words (listed as "too long"), and treat `status_code !== 20100`
  as an error.

**6. MEDIUM: one keyword in two cities overwrites itself.** `server/marketStore.mjs:224`.
- **Why:** `kw_volume` has the primary key `(client, keyword)`, so "ppf" in Naples and in Fort Myers keeps only one
  number. `TrackedPanel.tsx:414` matches on keyword only.
- **Fix:** make the key `(client, keyword, place)` and match on place too.

**7. MEDIUM: the Local Finder rank never uses the cid.** `src/lib/market/competitorsView.ts:100-115`.
- **Fix:** match on `homePoint.cid` first, as `isOwnListing` does in `gbp/compare.ts`.

**9. MEDIUM: an unreadable Local Services Ads box becomes "1 competitor runs ads".**
`companion/providers/dataforseo.mjs:425`.
- **Why:** with no inner list, `[box]` becomes one advertiser row.
- **Fix:** mark it as a placeholder; `lsaOf` says "advertisers were not listed".

**12. LOW (local)**
- The Local Finder zoom has no 4z minimum.
- A Local Finder check that errors (including a timed-out standard task that was already paid) isn't counted as
  checked and is re-posted every 15 minutes. Count it with a backoff, as maps checks do.

## Verified OK
- Prices, and reserving through the spend guard before each post. MCP paid tools are dry runs until confirm.
- Screenshots (refuse before spend, deduped, copied to the file store, task id kept on both queues).
- Fallback labels, "no data" never shown as 0, and worth labelled as an estimate.
- Share of voice per run; `/ai` matches contract §9; Link Plan dedupe.
- SQLite storage, `optionalStart`, the deps check, and report sections skipped cleanly.
