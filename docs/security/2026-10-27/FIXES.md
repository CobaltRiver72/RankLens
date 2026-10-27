# Fixes for the 2026-10-27 audit

Branch `claude/security-fixes-b266d7`. Test: `node test/security_fixes_check.mjs` (one section per fix). The LinkMap-frozen read shapes and `server/backlinkStore*`, `server/vaultSplit.mjs` and the vault sync code are untouched.

| # | Finding | What changed | Where |
|---|---|---|---|
| 1 | **Medium.** `/r/<token>` read the vault twice per hit | The route no longer reads the vault per visitor. The service keeps a small copy (which clients exist and are not in the trash, their brand choice, the agencies) for 30 s; one read at most per period, shared by every concurrent visitor; a stale copy is served while ONE background refresh runs. A trashed client's link stops within 30 s, a restored one works again. At most 8 lookups at once, then 503 with `Retry-After`. The 60/min per-address limit stays. | `server/reportService.mjs` (`liveSnap`), `server/inFlight.mjs`, `server/index.mjs` |
| 2 | `//` path skipped the paid-job ceiling | The mount makes the path canonical once (WHATWG parse: dot segments, `%2e`, `\`; runs of `/` collapsed) and keys the spend guard AND the path the companion's router sees on it. `/api/companion//v1/jobs`, `/./v1/jobs`, `/x/../v1/jobs`, `/%2e/v1/jobs` all meet the same 429 as the plain path. `//x/v1/jobs` becomes `/x/v1/jobs`, which the companion 404s. | `server/companionMount.mjs` (`canonicalSub`) |
| 3 | Paid `confirm` was a flag the model sets | See "Confirm tokens" below. | `server/paidConfirm.mjs`, `mcp/paidConfirm.mjs`, `server/marketApi.mjs`, `server/aiApi.mjs`, `server/companionMount.mjs`, `server/serpJobs.mjs`, MCP tools |
| 4 | MCP placement tools used the global `fetch` | `record_live_version` and `verify_link_placement` use the server's `createGuardedFetch` (no loopback / LAN / link-local, the address judged on the connecting socket, every redirect hop re-checked). `checkPlacementDetailed` has no default fetch any more: a caller that forgets gets an unreachable page, not a request. | `mcp/placementFetch.mjs`, `src/lib/placement/checkPlacement.ts` |
| 5 | R2 manifest names joined to local paths | `server/restoreDrill.mjs`, `scripts/r2-restore.mjs`, `tools/backup-pull/pull.mjs` accept only plain file names (`[A-Za-z0-9][A-Za-z0-9._-]*`, equal to their basename), check the resolved path sits directly in the target folder, and accept only keys of the form `sets/<date>/<name>`. A hostile entry fails the restore test and is never downloaded. | `server/backupNames.mjs` |
| 6 | Login `next` open redirect | `safeNext` re-checks the NORMALISED result (`/.//evil`, `/a/..//evil`, `/%2e//evil`, backslash, tab). | `server/auth.mjs` |
| 7a | LinkMap result JSON depth | `checkPayload` refuses results nested over 32 levels (iterative check, 400); `guardPayload` stops at depth 64 and withholds the rest, so an already-stored one reads back (no 500). | `server/lmQueue.mjs`, `server/lmGuard.mjs` |
| 7b | LinkMap workspace tables uncapped | Per client: 500 open SERP requests, 2000 page patches, 500 revisions per item, 2000 open revisions. Past a cap: 409 `client-cap`. A repeated `patchId` is still a duplicate, not a refusal. | `server/lmWorkspaceStore.mjs` |
| 7c | CSV formulas | The spend-calls CSV uses `escapeCell` (quote prefix for `= + - @ tab CR`). The fleet-keywords CSV helpers get the tab/CR prefix too. No other CSV export lacked it. | `src/lib/spend/ledger.ts`, `mcp/tools/fleetKeywords.mjs` |
| 7d | Intake parsing quadratic | `parseNamedPrices` / `parseNamedWarranties` refuse answers over 8000 characters, trailing-run strips are loops, the qualifier match looks only at the last 40 characters, the warranty regex starts only at the beginning of a number. 40 000 characters: seconds → under a millisecond. | `src/lib/client/fillParse.ts` |
| 7e | Placement monitor and the trash | `targetsOf` skips trashed and deleted clients: no page fetch, no paid index query, no alert. Their state is dropped like a cancelled placement's, so a restored client is simply due again. | `server/placementMonitor.mjs` |
| 8 | Housekeeping | `.claude/settings.local.json` removed from the index (`git rm --cached`) and added to `.gitignore`. | |

## Confirm tokens (item 3)

Protocol (`server/paidConfirm.mjs`): a request that carries `x-ranklens-source: claude-mcp` (set by `mcp/vaultSource.mjs` on every request a tool makes) to a paid route does not run on a bare call.

- `x-ranklens-quote: 1` asks for a quote only. Nothing runs, even at a price of nothing. The answer has `quote.confirmToken`, the price and an expiry (15 min).
- The token is an HMAC (key derived from `RANKLENS_SESSION_SECRET`) over route + the parameters that matter + the price (millionths of a dollar) + the expiry. The paid call sends it back in `x-ranklens-confirm`.
- The server recomputes the price at that moment. Refused (409) when the token is for another route, client or list, forged, expired, or when the price has risen above the quote. A call with neither header gets 428 and the quote.
- A quote request does not use up the 10-a-minute spend bucket of its route (it spends nothing); only an MCP-tagged one gets that. A person in the app (no MCP tag) is not gated; scheduled runs are server-internal calls and never reach the gate. The daily ceilings stay behind it, unchanged.

Covered:

| Route | Price the token is bound to | MCP tool |
|---|---|---|
| `POST /api/market/serp-jobs/start` | checks bought × the depth's price (the list of entries is fingerprinted into the token) | `run_serp_check`, `qualify_keywords` |
| `POST /api/market/run` | the scheduler's preview (`costUsd`), client + `force` | `run_due_checks` |
| `POST /api/ai/tick` | the client's AI cycle cost, client | `ai_tick` |
| `POST /api/companion/v1/jobs` | DataForSEO dollars, or Ahrefs units, from `estimateCost`; free kinds are not gated | (the MCP only runs free kinds) |

The tools' dry run now asks the server for the quote and returns `confirmToken`; `confirm: true` without `confirmToken` is refused (the tool says so, and the server would anyway). `mcp/instructions.mjs` tells the model.

**Not yet token-bound** (they keep today's `confirm=1` flag, behind the daily ceilings): `market/gbp/run`, `market/area/pull`, `market/shots/set` and `shots/take`, `market/volumes/pull`, `market/grid/scan`, `market/find-listing`, `market/backlinks/pull` and `fetch`, `market/difficulty/pull`, `ai/run`, `ai/mentions`, `ai/pilot`, `ai/keywords/run`, `gbpx/pull` and `gbpx/switch`, `research/pull`. Each is the same four lines (`paid.gate(req, { route, params, priceUsd })` before the spend, `x-ranklens-quote` in the tool's preview), but each needs its own tool edit, so they are a follow-up round.

## `RANKLENS_TRUSTED_PROXIES`: how to check it, what it should be

Nothing here changes Hostinger. Today it is `0` (docs: `HANDOFF-2026-09-24`, `PAGE-AUDIT-2026-10-09` finding 5), so the app keys the login throttle, the `/r/` limit and the bad-bearer limit on the socket peer. If Hostinger's proxy is the peer, every visitor shares one bucket (5 wrong passwords lock every browser without an `rl_device` cookie, and the MCP, for 15 minutes; 61 requests a minute to `/r/anything` make every report link answer 429).

Check, without touching the live site's settings:

1. In hPanel, read the current `RANKLENS_TRUSTED_PROXIES` (expected `0`/unset).
2. Sign in once from your laptop. Open Settings → Sign-ins. `seenFrom` there is the LAST `X-Forwarded-For` hop (`server/signins.mjs`), else the socket peer. Compare it with your real public address (open any "what is my IP" page on the same laptop).
   - **Equal to your public IP** → one proxy in front appends your real address as the last hop. The right value is `1`.
   - **A different, non-private address, the same for a phone on cellular and the laptop** → the proxy shows its own address; the value is not safe to guess. Leave `0` and ask Hostinger how many proxies sit in front.
   - **A private or loopback address (10.x, 172.16-31.x, 127.0.0.1)** → no `X-Forwarded-For` reaches the app. Leave `0`.
3. If it was `1`: set it, redeploy, and sign in from the laptop and from a phone on cellular. Settings → Sign-ins should show two different real addresses. If both show the same address, set it back to `0`.

What value: **`1`**, only after step 2 shows your own public IP. Too HIGH is the dangerous direction (the app would read an entry the visitor typed, so the throttle can be dodged with a random header); too low only degrades to a shared bucket. Never set more than the proxies you have verified. The login lockout stays softened by the signed `rl_device` cookie either way.
