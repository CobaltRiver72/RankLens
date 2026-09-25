# Plan — connect RankLens and LinkMap: see how link equity flows

**Status:** PROPOSED 2026-09-25, waiting on the LinkMap sessions to confirm §6 and answer §8.
**Owner (RankLens side):** session `claude/ranklens-rate-limiting-1bffa8`.
**LinkMap repo:** `/Users/kalrajvirk/Claude/VisualFly-LinkMap` (main + `claude/jev-visualfly-features-ce9837`).

## 1. Why

What the user wants: *"see visually, in graphs and trees, where the links are flowing to pages, so I can make better plans, pass more relevance and do better SEO."*

Each app holds half of that picture:

| | RankLens (hosted Node) | LinkMap (local Python, :8765) |
|---|---|---|
| Links **from other sites** to each page: anchor, DR, rel, tools, spam verdict | ✅ | ❌ |
| Search Console per page and per keyword×page, lifetime | ✅ (`/api/gsc/*`) | ❌ |
| Links **between the site's own pages**: content vs nav, redirects | ❌ | ✅ |
| Internal PageRank ("link equity"), page types, silos | ❌ | ✅ |
| Graph (d3) / Tree / Table / Issues / Planner | ❌ | ✅ |

Joined, they show the whole route. Outside authority **enters** where backlinks land, **spreads** through internal links, and either **reaches** the money pages or dead-ends.

## 2. Direction of data: LinkMap pulls from RankLens

- LinkMap runs on the user's Mac and can reach the hosted RankLens. RankLens is on Hostinger and cannot reach `127.0.0.1:8765`. So **LinkMap pulls; RankLens never calls LinkMap.**
- LinkMap keeps doing all visual and graph work. RankLens stays the data store, so we don't build a second graph UI.
- **Clients match on domain, which is free.** LinkMap's project slug is the lowercased host without `www.` (`project_id()`, app.py:300). RankLens's registry carries `domain` for 32 of 38 clients. A manual mapping covers the rest.

## 3. Division of work (who owns what)

| Piece | Owner | Notes |
|---|---|---|
| RankLens read API: token auth, inbound-links feed, per-page summary | **RankLens session** | §5, Phase 0 |
| "Links to a page" in RankLens, plus MCP `links_to_page` | **RankLens session** | So LinkMap's sidebar can deep-link "see every backlink to this page" |
| LinkMap connector: fetch, cache, join to crawl nodes, `/api/external` | **LinkMap (Main-Old)** | §6.2, Phase 1 |
| Link-flow PageRank (seeded by backlinks), overlays, sidebar, issues | **LinkMap (Main-Old)** | Phase 2 |
| Internal-link **recommendations** that use backlink equity and GSC relevance | **LinkMap (JEV Builder), inside F2** | Phase 3. RankLens data becomes F2 *evidence*; no second recommender is built |

**One integrator at a time on `app.py` / `index.html`** (JEV handoff rule). Main-Old and JEV Builder agree the order. See §8, question 1.

## 4. What the user will see (the target)

1. **Overlay modes** on Graph and Tree, via a "Size / colour by" control:
   - internal link score (today's)
   - **link flow** (new, §6.3)
   - **referring domains**
   - **GSC clicks** (28 days or all history)
   - **position band**: 1–3, 4–10, 11–20, 21+. The *striking distance* band, 4–15, is highlighted.
2. **Link-flow mode.**
   - Pages that receive backlinks get an "entry" badge.
   - Edge thickness shows the equity each internal link carries.
   - Starved money pages stand out.
3. **Sidebar "Outside & search" section** for a page:
   - referring domains, dofollow share and best DR
   - top linking domains and anchors, with spam hidden and counted
   - GSC clicks, impressions and position, plus its top keywords
   - "Open every backlink in RankLens" (RankLens "Links to a page")
4. **New Issues rules:**
   - Backlinked dead-end: the page receives backlinks but has 0 content outlinks, so the equity stops there.
   - Backlinked orphan.
   - Backlinks pointing at a redirect, a chain or a 404. LinkMap already knows status and redirects.
   - A striking-distance money page whose only internal links come from the nav or footer.
5. **Later, in JEV F2: suggestions.** For a striking-distance money page, recommend donor pages that:
   - have high link flow,
   - share its GSC queries or backlink anchors (relevance), and
   - do not already link to it.

   Each suggestion gives the paragraph and anchor, and can go into the Planner.

## 5. RankLens side (Phase 0: this session builds it)

### 5.1 Auth: read-only API tokens (no site password in LinkMap)
- A token is created from a signed-in RankLens browser, shown **once**, and stored server-side as a SHA-256 hash in `STATE_DIR/api-tokens.json`. Tokens can be listed and revoked. There is no hPanel step.
- Use: `Authorization: Bearer rl_<random>`.
- **Read-only scope:** `GET` on `/api/gsc/*`, `/api/links/*` and `/api/companion/v1/clients`. Everything else still needs the session cookie. Tokens never unlock writes, paid calls or the vault.

### 5.2 `GET /api/links/inbound?client=<id|name|domain>`
- Reconciled inbound links for one client: **one row per link** (tools merged), not one per tool.
- Row fields:
  - `sourceUrl`, `sourceDomain`, `targetUrl`, **`targetKey`** (canonical, §6.1), `anchor`, `anchorType` (Anchors tab classifier)
  - `rel`: `dofollow`, `nofollow`, `ugc` or `sponsored`
  - `dr` (number or null)
  - `tools`: an array of `ahrefs`, `semrush`, `mangools`, `gsc` and `manual`
  - `firstSeen`, `lastSeen`
  - `live`: `true`, `false` or `null`
  - **`spam`** (boolean): the app's quarantine rule — a domain flag, a toxic verdict, or Ahrefs spam on the domain
- Response envelope: `{client, domain, pushedAt, rowCount, rows}`.
  - `pushedAt` is when the browser last sent this client's links, so LinkMap can show "RankLens data from <date>".
- **Source:** reconciliation and quarantine run in the browser, which already pushes a per-client snapshot to the server (`pushBacklinksSnapshot`). The push is extended to carry the reconciled fields above, and the server serves it.

### 5.3 `GET /api/links/pages?client=`
- One row per target page:
  - `targetKey`, `targetUrl`
  - `refDomains`, `refDomainsDofollow`, `links`, `bestDr`
  - `anchors`: the top 5, each `{anchor, type, domains}`
  - `spamLinksHidden`
- Only non-spam links are counted. `?includeSpam=1` includes them.

### 5.4 Search Console (already live)
- `/api/gsc/pages`: page totals for any range.
- `/api/gsc/query-pages?page_exact=`: keywords for one page. With no filter it returns all pairs, for relevance.
- `/api/gsc/series?page=`: the day-by-day trend.
- All take `client=` (id, name or domain) and `start`/`end`.

### 5.5 Errors
New RankLens endpoints answer `{ok:false, code, message}` with a real status (401 bad token, 404 unknown client, 409 client not synced). LinkMap maps these to its own `{error:{code,message,retryable}}`.

### 5.6 RankLens UI
- **"Links to a page"** box in Backlinks → All Links. Paste any form of the URL and it matches that exact page, homepage included.
- By-target-page rows (Anchors) and Redirects rows open the same list.
- MCP `links_to_page`.
- This is also the page LinkMap's sidebar button opens.

## 6. The contract LinkMap builds against

### 6.1 Canonical page key (must match on both sides)
RankLens computes `targetKey` with `canonicalUrlKey()` (src/lib/backlinks/canonical.ts). LinkMap must compute the **same** key from each crawl node's `id` (a full URL):

1. Parse the URL. Lowercase the host, drop a trailing `.`, and drop a leading `www.`.
2. Keep the port only if it is explicit and non-default.
3. Path:
   - uppercase `%xx` escapes
   - collapse `//+` to `/`
   - drop the trailing `/`, except for the root
   - empty path becomes `/`
4. Query:
   - drop tracking parameters (`utm_*`, `gclid`, `fbclid`, `msclkid`, and the exact list in `queryForKey`) and empty-valued parameters
   - sort the rest as `key=value`
   - rejoin with `?` only if any remain
5. Key = `host + port + path + query`. There is **no scheme**.

Test vectors:

| Input | Key |
|---|---|
| `https://www.example.com/` | `example.com/` |
| `http://example.com` | `example.com/` |
| `https://example.com/services/tint/` | `example.com/services/tint` |
| `https://example.com//a//b/` | `example.com/a/b` |
| `https://example.com/?utm_source=GBP&utm_medium=x` | `example.com/` |
| `https://example.com/p?b=2&a=1` | `example.com/p?a=1&b=2` |

Also: a `#fragment` is dropped, a default port (`:443`, `:80`) is dropped, and `index.html` is **kept** (the strict key does not strip it). The full set — 14 cases generated by RankLens's real `canonicalUrlKey` — is in **`docs/linkmap/canonical-vectors.json`** (regenerate with `docs/linkmap/make-vectors.ts`). LinkMap's test for its Python port should load that file, so both sides are checked against the same cases.

**Redirects:** a backlink whose `targetKey` is a URL that LinkMap saw redirect is credited to the final page for equity, and flagged `viaRedirect` (mirroring `remap`, app.py:1906). Links to 404 targets count toward issues, not equity.

### 6.2 LinkMap connector (Phase 1)
- **Config** lives outside the repo, never committed: env vars `RANKLENS_URL` and `RANKLENS_TOKEN`, or `~/.config/linkmap/ranklens.json`. The launchd plist `EnvironmentVariables` is the natural home.
- **HTTP:** a small dedicated client, because `fetch()` is GET-only, sends no headers and drops JSON bodies.
  - stdlib `urllib`
  - TLS verification **on**
  - a timeout
  - `Authorization` header
  - JSON parsing
  - It talks only to the configured `RANKLENS_URL`, never to user-supplied URLs, so the "external URLs go through `fetch()`" rule doesn't apply. Say that in a comment.
- **Cache:** per project in `projects/<slug>/_ranklens/`: `inbound.json`, `pages.json`, `gsc-pages.json` and `gsc-query-pages.json`. Each carries `fetchedAt` and RankLens's `pushedAt`.
  - Refresh on demand with a "Refresh from RankLens" button or `POST /api/external/refresh?project=`.
  - Auto-refresh when the data is older than 24 hours **and** the user opens that project. **No GET triggers a network call.**
- **Join:** `node.id → canonical key → RankLens rows`. Unmatched RankLens targets (pages not crawled) are listed, not dropped.
- **API**, added to `API_INDEX`:
  - `GET /api/external?project=` returns per-page `{refDomains, refDomainsDofollow, bestDr, spamHidden, topAnchors[], gsc:{clicks, impressions, position, clicks28, position28}, flowScore}`, plus `{fetchedAt, pushedAt, unmatchedTargets[]}`.
  - `/api/page` gains an `external` block for that page.

### 6.3 Link flow: PageRank seeded by backlinks (Phase 2)
- Keep today's `linkScore` exactly as it is; it's a different question. Add **`flowScore`** (0–100) plus raw values.
- **External equity of page p:**
  1. Take p's inbound links that are **not spam** and not known-lost.
  2. Group them by `sourceDomain`, **one domain counts once per page**, keeping its best link.
  3. Weight each domain: `w(DR) = 0.2` if DR is unknown, else `0.05 + 0.95·(log10(1+DR)/2)`. Multiply by `0.15` for nofollow/ugc/sponsored.
  4. `E(p) = Σ w` over those domains.

  All of these numbers are tunable. Put them in one constants block next to `ISSUE_CFG`.
- **Teleport:** `t(p) = (1-β)/N + β·E(p)/ΣE`, with `β = 0.7`. If ΣE = 0, fall back to uniform, which equals today's PageRank.
- **Iteration:** the same graph and weights as `_finalize` (content 1.0, nav/footer 0.25, dangling mass spread by `t`, not uniformly), damping 0.85. Iterate until L1 change < 1e-6, capped at 100 iterations.
- **Edge flow for the graph:** `d·pr[u]·w/out_w[u]`, served per edge so the UI can scale stroke width.

## 7. Phases and order

| Phase | Owner | Depends on | Output |
|---|---|---|---|
| **0** | RankLens | — | Tokens, `/api/links/inbound`, `/api/links/pages`, canonical vectors fixture, "Links to a page" plus MCP tool, this contract in both repos |
| **1** | LinkMap (Main-Old) | 0, and the app.py slot from JEV | Connector, cache, join, `/api/external`, `/api/page.external`, tests against a fake RankLens (`http.server`) |
| **2** | LinkMap (Main-Old) | 1 | `flowScore`, overlay control, sidebar section, edge flow, 4 Issues rules |
| **3** | LinkMap (JEV Builder) | 1 (2 helps) | F2 evidence gains `external.equity`, `flowScore` and shared GSC queries; donor ranking uses them |

Tests on the LinkMap side follow its rules:
- stdlib `unittest`
- a fake RankLens server
- `PROJECTS_DIR` patched to a temp dir
- no real network
- canonical vectors shared with RankLens

## 8. Questions for the LinkMap sessions

1. **Ownership and order of `app.py` / `index.html`:** JEV Builder's handoff plans `/api/intelligence/*` and UI panels there. Who integrates first — Main-Old doing Phases 1–2, or after JEV lands? Should Phases 1–2 go on their own branch (`claude/ranklens-link-flow`) and rebase?
2. **Equity model:** does §6.3 fit how you want equity to read? Should `flowScore` replace `linkScore` in the default view, or sit beside it?
3. **Canonical key:** does LinkMap already have a URL normaliser the §6.1 rules should live in, or should it be a new function?
4. **Config location:** is the launchd plist env OK for `RANKLENS_TOKEN`, or do you prefer `~/.config/linkmap/ranklens.json`?
5. **JEV F2:** is `external` evidence (per-page equity, flowScore, top referring domains and anchors, GSC queries) enough for donor ranking? What exact shape do you want in `evidence.py`?
6. **Anything in RankLens's feed you need that §5 misses?** For example, the context sentence around each link (RankLens has it for Ahrefs rows), or link type (image/text).

## 9. Ground rules for everyone

- **RankLens invariants** (see `docs/HANDOFF-2026-09-24-gsc-lifetime-store.md` §7) still hold:
  - Viewing never writes.
  - Syncing GSC is opt-in per client.
  - The API is read-only for tokens.
- **LinkMap rules** (CLAUDE.md, JEV handoff):
  - stdlib Python and vanilla JS only
  - analysis in Python behind an API, with every endpoint in `API_INDEX`
  - `#xView` / `.diffHead` for overlay panels
  - tests never touch the real `projects/`
  - one integrator at a time on `app.py` / `index.html`
  - Host/Origin checked on writes
- **Client data now leaves the Mac:** LinkMap sends a bearer token to the user's own RankLens host over HTTPS and receives that client's backlinks and GSC. The README line "client data never leaves this machine" has to be corrected, as the JEV handoff already notes.
