# Review: the fixes (4079a2c), Decisions (e02cda7, 07c1a52) and the CSP meta tag (7b8e38f), 2026-10-06

All 7 findings of `REVIEW-2026-10-06-linkmap-api.md` are fixed. Five new defects to fix, most severe first, each with
a test.

1. **The 5-minute scan cancels a user's "Score again"** (medium; came from the finding 2 fix).
   - **Where:** `server/lmQueue.mjs:297-304`.
   - **Why:** the scan rebuilds jobs for every record changed since the switch went on, so an unchanged kit hits its
     old finished job's dedupe key, and the hit cancels every other queued job for the subject, including the manual
     priority-2 job.
   - **Fix:** on a dedupe hit, cancel only queued jobs whose content differs (`AND content_hash IS NOT ?` with the
     hit's hash).
   - **Test:** a manual job survives a re-scan of unchanged content.
2. **The CSP meta tag blocks kit images and author headshots live** (medium). `server/csp.mjs:25`.
   - **Why:** `<img src="/api/files/<sha>">` (`KitPanel.tsx:253`, `KitAuthors.tsx:65,134`) answers 302 to an R2 signed
     URL (`https://<acct>.r2.cloudflarestorage.com`). The browser checks redirects against CSP, and `img-src` doesn't
     allow it.
   - **Fix:** add the R2 host (`https://*.r2.cloudflarestorage.com`, or the exact endpoint from env) to `img-src`, or
     stream through the app.
   - **Check:** an uploaded image renders on the live site.
3. **Apply can write a withheld notice, an unguarded anchor or another site's URL** (low-medium).
   - **Where:** `src/lib/linkmap/decisions.ts:95-106`, `decisionsApp.ts:89`, `mcp/tools/linkmapDecisions.mjs:139`.
   - **What goes wrong:**
     - A guarded `apply[].value` becomes the "[withheld: …]" notice, and `applyOf` accepts it as anchor text.
     - With no kit, the anchor goes straight onto the Link Plan item, unchecked (vaultGuards checks items only when
       they're ordered).
     - `targetPage` only has to look like a URL, so a rival's domain is accepted.
   - **Fix:**
     - drop values starting with `[withheld`;
     - test anchors against `AGENCY_RE` / `DISAVOW_RE`;
     - accept `targetPage` only on the client's domain, and resolve a bare `/path` to that domain.
4. **"Unknown" staleness counts as current** (low-medium). `decisions.ts:150` (`stale = r.stale === true`).
   - **Why:** `stale` is null whenever there's no stored hash (pre-4079a2c results, drafts with no kit, manual page
     scores for untracked keywords), so those can be applied after the record changed.
   - **Fix:** Apply only when `r.stale === false`. Add to Work Plan may stay allowed.
5. **The MCP is looser than the app** (low). `mcp/tools/linkmapDecisions.mjs:92, :124`.
   - **Why:** the app refuses Apply and Add once a decision row exists; the MCP refuses only dismissed ones.
   - **Fix:** refuse `applied` as well, and make `canApply` require `state === "pending"`.

**Nit:** `server/v1Read.mjs:132` always sends `Retry-After: 30`. Pass the vault's `e.retryAfterS`.
