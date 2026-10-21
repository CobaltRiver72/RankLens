# Competitor research: keyword gap, top pages, authority over time, broken backlinks

Approved 2026-10-21. Four paid reads from the Ahrefs and DataForSEO APIs (Semrush stays backlinks-only). Built on branch `claude/competitor-research`.

## The money rule

- Every read is paid. The price is shown first: in the app with `ConfirmCost` (`[ Read · about $0.12 ]` then `[ Yes, read ]`), in the MCP as a dry run that writes nothing and spends nothing (`confirm: true` runs it).
- `GET /api/research/plan` is the free price. `POST /api/research/pull` without `confirm=1` is the same dry run.
- With `confirm=1` each request is reserved through the server's daily spend ceiling (`MAX_DATAFORSEO_USD_PER_DAY`, `MAX_AHREFS_UNITS_PER_DAY`) before it is made. At the ceiling the read stops, keeps what it has and says so.
- DataForSEO: the answer's own `cost` is recorded on the read and the DataForSEO spend ledger sees the run (feature `competitor-research`). Ahrefs: units are read back from `subscription-info/limits-and-usage` before and after each site's read; any excess over what was reserved is booked to the ceiling.
- Nothing runs on a schedule unless the owner switches it on. The only schedule is the **monthly authority read** (off per client; its monthly cost shown before it is switched on).
- Never called for real from this machine (no keys): every request is built and tested against a mocked fetch.

## Where things are

| Piece | File |
|---|---|
| Prices (estimates) | `src/lib/research/prices.ts` |
| Keyword gap logic (pure) | `src/lib/research/gap.ts` |
| Broken links: slug suggestion (pure) | `src/lib/research/broken.ts` |
| Authority series, change, chart rows (pure) | `src/lib/research/authority.ts` |
| Store (tables in the market SQLite, dated, kept) | `server/researchStore.mjs` |
| The eight API calls | `server/researchProviders.mjs` |
| Plan, pull, read back | `server/research.mjs` |
| HTTP routes | `server/researchApi.mjs` (mounted in `server/index.mjs`, `/healthz` `up.research`) |
| Monthly authority pass | `server/researchScheduler.mjs` |

## Endpoints and prices

| Feature | DataForSEO | Ahrefs |
|---|---|---|
| Keyword gap | Labs `ranked_keywords/live` (top 20, by volume) or `domain_intersection/live` (they rank & you don't; both rank & you're past 10). $0.012 + $0.00012 a row | `site-explorer/organic-keywords` (best_position <= 20, by volume). 50 units a request minimum, about 21 a row |
| Top pages | Labs `relevant_pages/live`. $0.012 + $0.00012 a row. Names no top keyword: it is taken from the stored gap keywords that rank on that page | `site-explorer/top-pages` (url, sum_traffic, keywords, top_keyword...). about 21 units a row |
| Authority | Labs `historical_rank_overview/live` ($0.12 + $0.0012 a month) + Backlinks `history/live` (rank 0-100, referring domains; $0.024 + $0.000036 a row) | `domain-rating-history`, `metrics-history`, `refdomains-history`: three requests of 50 units minimum |
| Broken backlinks | Backlinks `backlinks/live` with `is_broken = true`, kept when the target answers 404 or 410. $0.024 + $0.000036 a row | `site-explorer/broken-backlinks` where `http_code_target` is 404 or 410. 6 units a row (`AHREFS_UNITS_PER_ROW`) |

A site's authority **month** is read once: a second read of the same site and source in the same month is refused before any request (a site shared by two clients is bought once).

## API

See the header of `server/researchApi.mjs`. Reads (`gap`, `pages`, `authority`, `broken`) are free and only show what is stored.

## Action queue

Broken backlinks land in Backlinks → Action queue as `kind: "reclaim"` items: the linking page, the dead URL (`targetUrlKey`), the page to redirect to (`redirectTo`) and a note. Nothing is deleted and nothing is redirected by RankLens.
