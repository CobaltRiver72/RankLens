# Review: the LinkMap API build (fe00c68, 92e4897, 1dee98d, 8309ce1), 2026-10-06

This is an independent read against `docs/LINKMAP-API-CONTRACT.md`. Tokens, auth, scopes, the atomic claim, the
one-transaction complete and the "Send to LinkMap" switch gating all held up. There are 7 defects to fix, most
severe first. Add a test for each fix.

1. **`/links` and `/what-it-takes` 500 under normal use and burn the shared vault rate limits** (medium-high).
   - **Where:** `server/index.mjs:650` (`mountV1Read` → `setTransport` makes a loopback HTTP call with a minted cookie)
     and `server/v1Read.mjs:100-111, 412-437`.
   - **Why:** each `readTables` costs one `/__vault/meta` + one `/__vault/tables` request, both counted in the per-IP
     `vmeta`/`vtables` buckets (120 a minute). About 60 `/links` calls or about 25 `what-it-takes` calls a minute
     trip them. The 429 then surfaces as 500 `server-error`.
   - **Risk:** if Hostinger's proxy connects from 127.0.0.1 with `RANKLENS_TRUSTED_PROXIES=0`, every client shares
     the bucket, so the operator's browser and the MCP get 429s too.
   - **Fix:** serve these reads in-process (through `vault.handle`, the way `createInProcessVault` does), or mark
     internal calls with a per-boot secret header that skips the per-IP buckets. Either way, map a 429 from below to
     429 with `Retry-After`. Add a load test.
2. **A stale score is shown as current after an A→B→A edit** (medium). `server/lmQueue.mjs:222-225`.
   - **Why:** `enqueue` returns any existing job with the same dedupe key before cancelling older queued jobs. After
     v1 is scored, an edit to v2 queues a job; reverting to v1 matches v1's done job, so nothing is cancelled and v2
     is scored and shown for the v1 article.
   - **Fix:** on a dedupe hit, still cancel the subject's other queued jobs. If the hit was itself cancelled, re-queue
     it.
   - Results should carry the scored content hash, so the UI can tell a stale score. `test/lm_queue_check.mjs:51`
     asserts the old behaviour: change it.
3. **Results that pass validation can crash the Link Plan or the kit sheet** (medium).
   `server/lmQueue.mjs:123-145` (`checkPayload`) and `src/components/LinkmapScore.tsx:38, 46, 75, 183-185, 247-249`.
   - **What's unchecked:** `checkPayload` doesn't check `roi.valuePer100Usd`, `factors.*.score`, `suggestions[].why`,
     `changes[].type` or `changes[].evidence`.
   - **Example:** a string `valuePer100Usd` hits `.toFixed` on every Link Plan row and takes down the whole view.
   - **Fix:** validate types (numbers, strings, string arrays) and also coerce defensively in the UI.
4. **Some LinkMap text is displayed without the agency-name/disavow guard** (low-medium). `server/lmGuard.mjs:41-57`.
   - **What's unguarded:**
     - `guardPayload` checks values, not object **keys**, and factor names are displayed raw;
     - the job `error` text (`LinkmapPanel.tsx:161`, `LinkmapScore.tsx:158/192/235`, the MCP `job().error`);
     - `linkmapVersion` (`LinkmapScore.tsx:116`).
   - **Fix:** guard keys too, and run `ruleBroken` on `error` and `linkmapVersion` in `rowOut` and the result output
     (contract §7: any LinkMap text is guarded before display).
5. **Two tokens with the same name can act on each other's jobs** (low).
   - **Where:** `server/lmApi.mjs:76`, `server/lmQueue.mjs:206`, `server/integrationTokens.mjs:67-77`.
   - **Why:** without `lease`, ownership falls back to `worker === token.name`, and names aren't unique.
   - **Fix:** store and match the token **id** (keep the name for display), or require `lease`.
6. **A malformed percent-encoding in the path gives a 500 and a stack trace** (low). `server/v1Api.mjs:61`.
   `decodeURIComponent` throws. Map it to 400 `bad-request`.
7. **`score_page` matches pages by exact address** (low). `server/lmQueue.mjs:100`.
   - **Why:** the subject key uses the raw `pageUrl`, while the dedupe key uses the canonical key. Trailing-slash or
     `www` variants don't replace the queued job, and lookups miss results.
   - **Fix:** use `canonicalUrlKey` in `subjectKeyOf`.

## Test gaps to close with the fixes
- the A→B→A dedupe;
- a load test of `/links` and `what-it-takes` against the internal-request rate limits;
- malformed-but-accepted payloads rendered in the UI;
- the guard on keys, `error` and `linkmapVersion`;
- same-name tokens with no lease;
- a bad path encoding;
- `score_page` URL variants.

## Notes for the LinkMap worker (contract §4/§5)
- Always send `lease` on heartbeat, complete and fail.
- Send numbers as numbers, and `evidence` / `reasons` as string arrays.
- Use the factor names exactly as in the contract.
- Include a hash of the scored content in the result once RankLens adds that field.
