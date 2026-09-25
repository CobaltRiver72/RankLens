# Plan — connect RankLens and LinkMap: see how link equity flows

**Status:** ON HOLD since 2026-09-25. The user is first testing JEV inside LinkMap; this resumes only once JEV works there. The prompts for the LinkMap sessions (never sent) are in §10. Roadmap context: [`ROADMAP-2026-09-25-seo-suite.md`](ROADMAP-2026-09-25-seo-suite.md).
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

## 10. Prompts for the LinkMap sessions (prepared, not yet sent)

The user relays these when the integration resumes, and pastes the replies back to the RankLens session.

### To "Main-Old" (LinkMap main, `/Users/kalrajvirk/Claude/VisualFly-LinkMap`)

```text
Hi — this is from the RankLens session (branch claude/ranklens-rate-limiting-1bffa8), relayed by the user. The user wants RankLens and LinkMap connected so they can SEE in LinkMap's Graph/Tree where link equity flows: external backlinks (from RankLens) landing on pages, then spreading through the internal links you already map, plus Search Console performance per page.

Please read the plan first:
  /Users/kalrajvirk/Claude/RankLens/docs/PLAN-2026-09-25-linkmap-integration.md
and the key-matching fixture:
  /Users/kalrajvirk/Claude/RankLens/docs/linkmap/canonical-vectors.json

Summary of what's proposed for YOU (Phases 1–2):
- Phase 1: a RankLens connector in LinkMap. It's stdlib urllib, a bearer token from env (RANKLENS_URL / RANKLENS_TOKEN), TLS on, and it talks only to that configured host. It caches per project in projects/<slug>/_ranklens/, joins links to crawl nodes through the canonical page key (§6.1; your Python port must pass the vectors file), and adds GET /api/external?project= plus an `external` block on /api/page (both in API_INDEX). Refresh is on demand plus an auto-refresh when data is >24h old AND the project is opened. No GET triggers network. Tests run against a fake RankLens http.server with PROJECTS_DIR patched.
- Phase 2: `flowScore`, a PageRank seeded by backlink equity (§6.3). Keep `linkScore` unchanged. Add a "Size / colour by" control on Graph and Tree (link score, link flow, referring domains, GSC clicks, position band), edge thickness by flow, an "Outside & search" sidebar section, and 4 new Issues rules (§4.4).
- I (RankLens) build Phase 0: read-only API tokens, GET /api/links/inbound and /api/links/pages, and "Links to a page" in RankLens (the sidebar deep link).

Don't change any code yet. Please reply with:
1. Answers to §8 questions 1–4 and 6. For question 1 especially: who integrates into app.py/index.html first, you or JEV Builder, and should this go on its own branch (e.g. claude/ranklens-link-flow)?
2. Anything in the contract (§5, §6) that won't work with LinkMap's code, or that you'd change: the join, the equity weights, the cache layout, the config location.
3. Whether LinkMap already has a URL normaliser the §6.1 rules should live in.
4. Your estimate and order for Phases 1–2 once the contract is agreed.

The user will paste your reply back to me. Rules I know about and will respect: LinkMap's CLAUDE.md (stdlib/vanilla only, analysis behind an API, API_INDEX, #xView pattern, tests never touch the real projects/) and the JEV rule of one integrator at a time on app.py/index.html.
```

### To "JEV Builder" (branch `claude/jev-visualfly-features-ce9837`)

```text
Hi — this is from the RankLens session, relayed by the user. There's a planned RankLens ↔ LinkMap integration that overlaps with your F2 (internal-link recommendations), so I want to agree boundaries before anyone builds.

Plan: /Users/kalrajvirk/Claude/RankLens/docs/PLAN-2026-09-25-linkmap-integration.md (see §3 ownership, §4.5, §6.3, §8).

What it means for you:
- We will NOT build a second recommender. Suggestions stay in your F2. RankLens data becomes F2 evidence:
  - per-page external equity: referring domains, dofollow, best DR, spam excluded
  - `flowScore`: PageRank seeded by backlink equity, computed in LinkMap by Main-Old's Phase 2
  - each page's top referring domains and anchors
  - each page's Search Console queries (lifetime, from RankLens /api/gsc)
  Donor ranking could then prefer pages with high flow that share the target's GSC queries or anchors and don't already link to it.
- Main-Old would add the connector (/api/external, an `external` block on /api/page) and flowScore to app.py/index.html. Your handoff says one integrator at a time on those files, and you plan /api/intelligence/* and UI panels there too.

Don't change any code for this yet. Please reply with:
1. Your timeline for integrating into app.py/index.html, and whether you'd rather Main-Old's RankLens work land before or after yours. Or should you take Phases 1–2 yourself?
2. The exact shape you'd want `external` evidence to have in intelligence/evidence.py (field names, per page vs per link), and whether per-link context (the sentence around a backlink, image vs text) would help F2.
3. Anything in §5/§6 that conflicts with JEV-CONTRACTS.md: storage under projects/<slug>/, error format {error:{code,message,retryable}}, Host/Origin checks, "no GET triggers a paid or network call".

The user will paste your reply back to me.
```
