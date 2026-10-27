# Needs validation

Leads whose decisive fact is outside the repository. No severity, no confirmed-vulnerability claim. None of these checks sends audit traffic to the live site.

---

## Unauthenticated per-address buckets may collapse into one shared bucket behind Hostinger's proxy

**Fingerprint:** `availability.shared-peer-bucket-unauth-routes`

**Claim.** The login throttle, the /r/<token> limit (60 per minute, charged for hits and misses) and the bad-bearer limit are keyed by the socket peer because RANKLENS_TRUSTED_PROXIES defaults to 0. If Hostinger's proxy is the TCP peer, every internet visitor shares one bucket: five wrong passwords lock out every browser without a valid rl_device cookie and the MCP (signIn() sends no device cookie) for 15 minutes, and 61 requests a minute to /r/anything makes every report-link visitor get 429. The login lockout is a documented, accepted trade-off (clientIp.mjs, auth.mjs, docs/AUDIT-2026-09-24.md); the /r/ starvation is recorded in docs/PAGE-AUDIT-2026-10-09.md finding 5 as unfixed; the MCP lockout is mentioned only in the clientIp comment. Impact is availability only, and only if the peer is the proxy. No data or session is exposed.

**Claimed root cause.** Rate-limit identity is the socket peer (clientIp with trusted<=0), the deployed peer is not visible in source, and /r/ charges valid hits as well as misses before the token lookup, so one anonymous source can exhaust the shared per-key budget.

### Source trace
1. [entrypoint] `server/index.mjs:679` (GET /r/<token>) — overLimit(`${ip}:rshare`, 60, 60s) is charged before the token lookup, for hits and misses alike, with no authentication
2. [propagation] `server/clientIp.mjs:42` (clientIp) — with trusted<=0 returns req.socket.remoteAddress, whatever sits in front; index.mjs:486-488 sets TRUSTED_PROXIES from env, default 0
3. [propagation] `server/index.mjs:618` (POST /auth/login) — throttleKey is device:<signed id> only if a valid rl_device cookie is present, else the shared ip; reserveLoginAttempt allows 5 per 15 minutes per key
4. [sink] `mcp/vaultSource.mjs:129` (signIn) — MCP posts the password with no rl_device cookie, so it uses the shared ip bucket and receives 429/no Set-Cookie while an outsider has burned it

### Verified evidence
- `server/clientIp.mjs:35` — comment states that behind a proxy everyone shares one bucket and five bad passwords lock the door for all, accepted for a single-operator app
- `server/auth.mjs:194` — reserveLoginAttempt counts per key in memory, 5 per window; the device-cookie mitigation comment sits at auth.mjs:~113 and covers browsers only
- `server/v1Api.mjs:49` — contrast: the v1 limit is charged only on a 401, so valid tokens are not starved
- `docs/PAGE-AUDIT-2026-10-09.md:74` — prior internal audit already records the /r/ and login consequences as confirmed low-medium and unfixed, pending the proxy hop count

### Exact blockers
- The TCP peer address Hostinger's Node runner presents to the app (proxy address vs real client) is not in source
- The value of RANKLENS_TRUSTED_PROXIES in hPanel is not in source

### Resolution plan
- **Local (sandboxed fixture):** Unit-test clientIp(req, 0) with two requests that share socket.remoteAddress and differ in X-Forwarded-For: both return the same key. Then a loopback throwawayServer test that 61 GETs to /r/x make a 62nd valid-token request return 429, and that a cookie-less POST /auth/login burst of 6 returns the throttle page for a second cookie-less client from the same loopback peer. Neither changes the fix decision; the deployment fact decides exposure.
- **Owner-observed (deployment):** Owner reads RANKLENS_TRUSTED_PROXIES in hPanel. Note the Sign-ins log shows only the last X-Forwarded-For hop (seenFrom, signins.mjs:29), not the socket peer, so it cannot reveal the peer by itself. Non-destructive test by the owner on his own site: from a private window on his laptop (no rl_device cookie) enter a wrong password 5 times, then from a private window on his phone on cellular try once. A 'Too many attempts' page on the phone proves one shared bucket; a normal 'Wrong password' proves per-address buckets. His normal browsers keep working because they hold a device cookie. Do not probe the live site from outside.

---

## Anyone can lock the owner (and the MCP) out of new sign-ins if the app sees every visitor as one address

**Fingerprint:** `dos.login-shared-throttle-bucket-lockout`

**Claim.** POST /auth/login keys its 5-attempts-per-15-minutes throttle on the signed rl_device cookie when present, else on the socket peer address. With RANKLENS_TRUSTED_PROXIES at its default 0 and the app behind a reverse proxy that presents one peer address, every unauthenticated visitor shares one key. Five wrong passwords from a stranger make the next 15 minutes of login attempts return 429 for any client without a device cookie (new browser, private window, the MCP server, which logs in by password with no device cookie). Repeating every 15 minutes sustains it. Browsers holding a device cookie and already-issued 30-day session cookies are unaffected, so the effect is a denial of new sign-ins only, not data access. Developer-accepted trade-off against brute force, documented in server/clientIp.mjs and docs/AUDIT-2026-09-24.md. Local run (loopback, one peer) reproduced 429 for a correct password without cookie and 302 with a device cookie.

**Claimed root cause.** The login throttle key falls back to the socket peer address, which behind a reverse proxy is the proxy; RANKLENS_TRUSTED_PROXIES stays 0 because the hosting hop count is unverified, so unauthenticated strangers and the operator share one bucket.

### Source trace
1. [entrypoint] `server/index.mjs:613` (POST /auth/login) — Unauthenticated request; throttle key chosen at line 618 from the signed device cookie or the client IP (line 581).
2. [propagation] `server/clientIp.mjs:40` (clientIp) — With trusted<=0 the function returns the socket peer (line 42), which is the proxy when one sits in front.
3. [sink] `server/auth.mjs:194` (reserveLoginAttempt) — Spends one of five attempts for the shared key before the password is checked, so a stranger consumes the owner's attempts.

### Verified evidence
- `server/index.mjs:618` — throttleKey = device ? device:<id> : ip. Only browsers with a signed device cookie escape the shared bucket.
- `mcp/vaultSource.mjs:130` — MCP signIn posts the password with no device cookie, so it uses the shared bucket (cookie jar cached after success, line 273).
- `server/signins.mjs:28` — The Sign-ins log address is the last X-Forwarded-For hop (socket peer only as fallback), display only. It is NOT the value the throttle keys on, so it cannot show whether the throttle sees one shared peer.
- `docs/AUDIT-2026-09-24.md:57` — Earlier audit recorded the shared-bucket lockout and the device-cookie mitigation.
- `docs/HANDOFF-2026-09-24-gsc-lifetime-store.md:140` — States that behind Hostinger's proxy every client shares one bucket and 5 bad passwords lock everyone out, but the hop count is unverified (line 187).

### Exact blockers
- Whether the hosting proxy presents every visitor to the app as one socket address is a hosting fact not in the repository.
- The deployed value of RANKLENS_TRUSTED_PROXIES is not in the repository (docs say it stayed 0 because the hop count is unverified).

### Resolution plan
- **Local (sandboxed fixture):** Done by the verifier in the sandbox (in-process server, RANKLENS_TRUSTED_PROXIES=0, all requests from one loopback peer): owner login 302; 5 wrong passwords without a cookie gave 401 x5; the correct password without a cookie gave 429; the correct password with the rl_device cookie gave 302. This confirms code behaviour only given a shared peer. Evidence: agents/v06-verify/artifacts/harness2.mjs and output.txt.
- **Owner-observed (deployment):** Owner check, non-destructive, no audit traffic to the live site: (1) in hPanel read the deployed RANKLENS_TRUSTED_PROXIES (expected 0). (2) Establish the socket-peer behaviour from hosting facts, not from the app's Sign-ins list: that list shows the last X-Forwarded-For hop (the real visitor address) and will look healthy even when the throttle sees one proxy peer. Ask Hostinger support or read their Node.js app docs/access logs for how many reverse-proxy hops sit in front and whether the app's socket peer is a fixed internal address shared by all visitors. (3) If a shared peer is confirmed, set RANKLENS_TRUSTED_PROXIES to the verified hop count after confirming with a real request's X-Forwarded-For that the entry at that position from the right is the true client address. Do not test by sending wrong passwords to the live site.

---

## Map tooltips render third-party Google Maps business names as HTML

**Fingerprint:** `xss.leaflet-tooltip-innerhtml-third-party-names`

**Claim.** PinMap passes each marker label string to Leaflet bindTooltip (PinMap.tsx lines 96 and 108). Leaflet 1.9.4 DivOverlay._updateContent assigns string content with node.innerHTML. Labels carry third-party Google Maps text: area-shop titles, the #1 business at a grid point, and listing-candidate titles; no sanitising was found upstream. A business name containing markup would be parsed as HTML in the operator's page when the tooltip opens. The CSP (default-src 'self', no script override, img-src limited to self/data/OSM/R2) should stop script and inline handlers, so the credible effect is HTML/style injection and UI or link spoofing (style-src allows inline), low severity. Whether real Google names can carry '<' or '>' is a provider fact outside source, and no DOM was available to observe rendering.

**Claimed root cause.** Third-party text is passed to a Leaflet API that interprets strings as HTML, with no escaping of the label before bindTooltip.

### Source trace
1. [entrypoint] `src/views/competitors/AreaShops.tsx:267` (markers map) — Marker label is built from s.title, the Google Maps business name from the area-shops pull.
2. [propagation] `src/views/local/gridParts.tsx:57` (gridMarkers) — Dot tooltip label includes the #1 business title for a grid point (detail.businesses[...].title).
3. [propagation] `src/components/PinMap.tsx:96` (draw) — Label is passed unescaped to dm.bindTooltip(m.label) (line 108 does the same for pins). The dot text is escaped locally but the tooltip is not.
4. [sink] `node_modules/leaflet/dist/leaflet-src.esm.js:10028` (DivOverlay._updateContent) — A string content is assigned with node.innerHTML = content.

### Verified evidence
- `src/components/PinMap.tsx:88` — The sibling divIcon html escapes m.text with a local esc(), showing the author knew the HTML path, but m.label is not escaped.
- `server/csp.mjs:45` — Strongest control: default-src 'self' with no script-src override, so inline handlers and script injected via innerHTML do not run. img-src is limited to self, data, OSM and R2.
- `src/views/client/Location.tsx:103` — A third variant: listing candidates' l.title go to the same tooltip.
- `server/csp.mjs:48` — img-src limits image loads to self, data:, OSM tiles and the R2 origin, so an <img onerror> variant cannot reach other hosts.

### Exact blockers
- No DOM implementation or browser is available in the sandbox, so rendering of an injected tooltip cannot be observed locally.
- Whether Google Maps (via the DataForSEO pull) preserves markup characters in business names is a provider fact outside source and cannot be checked offline.

### Resolution plan
- **Local (sandboxed fixture):** In a local browser against a throwaway vault, give an area-shop or grid #1 business a dummy title such as <b style="position:fixed;inset:0;background:red">x</b> and hover its marker. Check that the markup renders and that an <img onerror> variant is blocked by the CSP meta. Fix: bindTooltip(Object.assign(document.createElement('span'), {textContent: m.label})).
- **Owner-observed (deployment):** Owner check: search the area-shops or grid data for any stored business title containing '<' or '>' as the stored data shows.
