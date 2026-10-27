# Findings detail

Complete source path and local reproduction for each confirmed finding at medium or above, plus the spend-ceiling bypass (included because the owner asked specifically about unconfirmed spend). All reproductions ran only against a throwaway local server or harness on loopback inside `sandbox-exec` (no external network, scratch-only writes, empty environment), with dummy keys and dummy data. Evidence files are under `agents/<id>/artifacts/`.

---

## Public report link triggers two full-vault file reads per request

**Fingerprint:** `dos.public-report-link-full-vault-read` — **medium**

**Description.** GET /r/<token> needs no sign-in. For a valid approved-report token, the handler reads the vault's project table twice through the in-process vault, and each read loads the entire vault file into memory and scans it. Anyone holding a share link (the shop owner, staff, or anyone the link is forwarded to) can repeat it at 60 requests a minute per address with no concurrency limit, which multiplies the vault's size into process memory and event-loop time and can take the whole app down.

**Root cause.** A public, link-keyed route is served by code written for authenticated internal use: vault.read() maps to /__vault/tables, which does fh.readFile() on the whole vault file and tableSpans() over it on every call, with no memo, single-flight or concurrency bound. The route's only guard is a per-IP count of 60/min.

**Intended behaviour.** A report-link visitor should cost O(report size): a store lookup plus at most a small cached project-existence check, never a read proportional to all clients' data.

### Source trace
1. [entrypoint] `server/index.mjs:678` (handleRequestInner /r/<token>) — GET /r/<token> handled before the session gate; only guard is overLimit(ip:rshare, 60, 60s).
2. [propagation] `server/index.mjs:689` (handleRequestInner) — Calls reportsApi.shared(token); the cheap indexed byToken lookup is the only thing that rejects an unknown token.
3. [propagation] `server/reportService.mjs:562` (shared) — For a valid token, reads vault.read(['project']) to check the client is not trashed, then present() runs brandOf() which reads vault.read(['project','reportAgency']) again (line 64).
4. [propagation] `server/placementMonitor.mjs:220` (createInProcessVault.read) — Turns the read into an in-process GET /__vault/tables call straight to vault.handle, bypassing index.mjs's vault rate buckets.
5. [sink] `server/vaultCore.mjs:1283` (readTables) — fh.readFile() loads the entire vault file, then tablesBody -> tableSpans scans every byte synchronously to slice out a few tables.

### Evidence
- `server/vaultCore.mjs:1283` — const buf = await fh.readFile(): whole-file read per call, no cache keyed on mtime for table bytes (only table hashes are cached).
- `server/vaultPatch.mjs:200` — tablesBody runs tableSpans(buf) over the full buffer on the main thread before slicing.
- `server/index.mjs:681` — Only limiter on the route is per-IP request count; no in-flight cap. The auth-fail path never reaches the vault because byToken returns null first.
- `server/reportService.mjs:64` — Second whole-file read per hit via brandOf inside present().

### Principal and resource
A holder of one /r/<token> link, unauthenticated, repeating GET /r/<token>.

### Conditions and containment
- (authentication_level) Needs a valid approved-report share token (192-bit); no session. Lower-trust holders: the client's staff, anyone the link is forwarded to, a leaked link.
- (data_state) Impact scales with the vault file size (architecture notes about 500 MB in production, so about 1 GB read per hit, two sequential 500 MB buffers); the in-flight vault shrink reduces but does not remove the multiplier.
- (environmental_dependency) Peak memory depends on concurrent connections (no cap in source) against the host's memory limit (4 GB per owner notes), and on any CDN or platform concurrency limit in front, which are outside the repository.

### Local reproduction
Input(s):
- `GET /r/<valid 32-char token> with no cookie (modelled by svc.shared(token) against the real vault routes)`

Steps:
1. Create a dummy vault file of about 20 MB in a scratch directory with createVaultRoutes.
2. Create an in-memory report store with one approved report and its share token.
3. Wrap FileHandle.prototype.readFile to count bytes, call createReportService(...).shared(token) once for an unknown token and once for the valid token, in the offline sandbox.

**Observed output:** Independently reproduced in the offline sandbox (real createVaultRoutes + createInProcessVault + createReportService + in-memory report store, one approved report). Unknown token: 0 bytes read. Valid token: 2 whole-file reads, 29,235,722 bytes for a 14,617,861-byte vault (ratio 2.00), 96 ms. 20 concurrent calls: 40 reads, 584,714,440 bytes, 2.8 s total, RSS +388 MB. No HTTP, no real data.

### Severity
- Likelihood (medium): Needs a valid share link, which clients and their staff hold by design, plus a modest number of concurrent requests; no special skill.
- Impact (medium): Whole-process memory spike and multi-second event-loop stalls (every client's data and the job queue share the process); recovery is a platform restart. Magnitude depends on the deployed vault size.
- Confidence (medium): Source path and per-hit double whole-file read independently reproduced (ratio 2.00, scales with vault size). Production vault size, host memory limit, CDN concurrency limits and proxy-IP bucketing are not observable offline; with RANKLENS_TRUSTED_PROXIES=0 all callers share one 60/min bucket, which caps sustained rate but not burst concurrency.

### Remediation
Do not read the vault on the public route. Keep the trashed/deleted flag in the report store (or a small memo of non-trashed client ids refreshed at most every 30-60 s, single-flight, keyed on vault mtime), pass the already-read project and reportAgency rows into present() so there is one read, and cap in-flight /r/ requests (for example 4) returning 503 beyond that.

`server/reportService.mjs`:
```js
// shared(): replace the two vault.read calls with a memoised, single-flight lookup, e.g. const live = await memo60s(() => vault.read(['project','reportAgency'])); reuse `live` for the project check and the brand, and add an in-flight counter in the /r/ handler that answers 503 above a small limit.
```

**Regression case:** a test that reproduces the observed output above must fail before the fix and pass after it.

---

## Scheme-relative path through /api/companion skips the daily paid-job spend ceiling

**Fingerprint:** `spend.companion-proxy-scheme-relative-path-skips-ceiling` — **low**

**Description.** companionMount.handle reserves the daily Ahrefs/DataForSEO ceiling only when the rewritten path string starts with '/v1/jobs'. companion/server.mjs then re-parses req.url with new URL(req.url,'http://localhost'), where a leading '//' makes the first segment a host, so POST /api/companion//x/v1/jobs is rewritten to '//x/v1/jobs', is not reserved or counted, yet is dispatched as POST /v1/jobs and starts a billable job. Only the per-IP 10/min job bucket (pathname.includes('/v1/jobs')) still applies.

**Root cause.** Two components canonicalise the path differently: the mount uses a prefix test on a raw string slice, the router uses WHATWG URL parsing in which a leading '//' is a network-path reference.

**Intended behaviour.** Every POST that the companion dispatches as /v1/jobs must first pass spend.reserve(estimateCost(body)); the ceiling is meant to be the per-day cap on provider spend.

### Source trace
1. [entrypoint] `server/index.mjs:776` (handleRequestInner) — Any session-authenticated path starting /api/companion/ (including a double slash) is forwarded to companion.handle with the raw pathname.
2. [propagation] `server/companionMount.mjs:279` (handle) — rewritten = pathname.slice('/api/companion'.length) + search yields '//x/v1/jobs'.
3. [propagation] `server/companionMount.mjs:282` (handle) — startsWith('/v1/jobs') is false, so readJson, estimateCost and spend.reserve are skipped; req.url is set to the rewritten string and the bearer token injected (lines 306-307).
4. [sink] `companion/server.mjs:753` (handle) — new URL('//x/v1/jobs','http://localhost').pathname is '/v1/jobs' (line 681), so the paid POST /v1/jobs branch runs and starts the provider job.

### Evidence
- `server/companionMount.mjs:282` — Guard keyed on the unparsed string prefix.
- `companion/server.mjs:681` — Router re-parses req.url with new URL, accepting scheme-relative targets.
- `server/index.mjs:777` — Only the per-IP job bucket (10/min, pathname.includes) remains; it is a rate limit, not a spend control.

### Principal and resource
A holder of the operator's authenticated session who requests the double-slash path.

### Conditions and containment
- (authentication_level) A valid rl_session cookie and a same-site request: the operator, a hijacked session, or script running in the operator's origin. No lower-trust principal was found that chooses this path; the SPA and MCP use fixed paths.
- (system_configuration) A provider key configured server-side or supplied in the body so the job does real work; the ceiling is the only per-day cap on these routes.

### Local reproduction
Input(s):
- `POST /api/companion//x/v1/jobs {"kind":"domain-traffic","provider":{"name":"ahrefs","apiKey":"dummy"},"items":[25 x {"id":..,"domain":..}]} with MAX_AHREFS_UNITS_PER_DAY=10`

Steps:
1. Run agents/v07-verify/artifacts/repro.mjs under the sandbox wrapper: it imports server/index.mjs in-process on loopback with a dummy password and no provider keys, logs in, posts the same body to /api/companion/v1/jobs and /api/companion//x/v1/jobs, and reads /api/spend after each.

**Observed output:** Normal path: 429 'daily Ahrefs ceiling reached (0/10 units used; this request needs 250)', spend 0/10. Double-slash path: 200 with a jobId and estimated units 250, and /api/spend still reports ahrefsUnits 0/10 (no reservation, no count).

### Severity
- Likelihood (low): Needs an authenticated same-site request that deliberately uses a malformed path; nothing in the app or MCP produces it.
- Impact (medium): Removes the only daily cap on paid Ahrefs/DataForSEO jobs for that session; bounded by the 10/min per-IP job bucket and the request body limit.
- Confidence (high): Independently reproduced against the real server code with a dummy ceiling (429 vs 200, spend unchanged); the divergence is visible in two source lines.

### Remediation
Canonicalise once in the mount with the same parser the router uses, reject anything whose canonical path differs from the plain single-slash slice, and key the spend guard on the canonical pathname (=== '/v1/jobs' or startsWith('/v1/jobs/')), not on the raw string.

`server/companionMount.mjs`:
```js
const sub = pathname.slice(PREFIX.length);
const canon = new URL(sub + (search || ""), "http://localhost");
if (sub.startsWith("//") || canon.pathname !== sub) { sendJson(res, 404, { error: "Not found", code: "not-found" }); return true; }
const rewritten = sub + (search || "");
if (req.method === "POST" && (canon.pathname === "/v1/jobs" || canon.pathname.startsWith("/v1/jobs/"))) { /* existing reserve block */ }
// add a regression test: POST /api/companion//x/v1/jobs over a tiny ceiling must be 404 or 429.
```

**Regression case:** a test that reproduces the observed output above must fail before the fix and pass after it.
