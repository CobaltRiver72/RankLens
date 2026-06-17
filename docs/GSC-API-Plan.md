# Google Search Console API source ("get ALL the keywords")

Status: **BUILT** — needs your OAuth Client ID to go live (see "How to connect" below).

## How to connect (one-time, ~5 min)

You provide a public OAuth **Client ID**; RankLens stores it locally and uses an in-browser token (no secret, no backend).

1. Go to **console.cloud.google.com** → create/select a project.
2. **APIs & Services → Library** → enable **Google Search Console API**.
3. **APIs & Services → OAuth consent screen** → External → add yourself as a **Test user** (so it works without app verification).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID** → application type **Web application**.
5. Under **Authorized JavaScript origins** add `http://localhost:5173` (and your deployed origin, if any). *(No redirect URI needed — GIS uses the token flow.)*
6. Copy the **Client ID** (`…apps.googleusercontent.com`) → paste it into **Imports → Connect Google Search Console → OAuth Client ID → Save → Connect & authorize**.

Then pick a property, a date range, and coverage, and hit **Sync now**. Per page: open a page's detail drawer → **All keywords for this page (GSC API)** → set a range → Fetch (uncapped).

Notes: the GSC property must be **verified** for your Google account; access tokens last ~1h (re-consent per session, browser-only flow); data covers the last 16 months.

---

## Original plan / design notes

This is the v2 data source the app was architected for.

## 1. The problem (and why the API fixes it)

GSC's **UI and manual export cap the Queries table at 1,000 rows total** — across the *entire* site, every page combined. For a site that genuinely ranks for tens of thousands of queries, you see ~3–10% of them. You already spotted the tell: open a single page in GSC and it shows its *own* 1,000 queries — so the data exists, the **export is what's truncated**, not the underlying data.

The **Search Console API removes that cap**:

- `searchanalytics.query` returns up to **25,000 rows per request** and you **paginate** with `startRow` until exhausted — no 1,000 limit.
- You can request the **`query` + `page` dimensions together** (the join GSC's manual export never gives you). This both (a) populates real keyword↔page mapping and (b) dramatically increases total keyword coverage, because each page contributes its own long tail instead of competing for 1,000 global slots.

**Honest limits** (true even via the API): GSC omits/anonymizes very-low-volume queries (privacy), data is capped to the **last 16 months**, and there is light sampling on huge properties. So "all" means "everything GSC is willing to return" — which is **many ×** more than 1,000, but not literally every impression.

## 2. Coverage strategy

Three request shapes, in increasing completeness:

| Strategy | Request | What you get | Rows (typical site) |
|---|---|---|---|
| **A. All queries** | `dimensions=["query"]`, paginate | Every query GSC returns, site-wide (no 1,000 cap) | 5k–50k |
| **B. Query × Page** ⭐ | `dimensions=["query","page"]`, paginate | The keyword↔page join + maximum keyword coverage | 20k–500k |
| **C. Per-page top queries** | for each top page: `dimensions=["query"]` + filter `page = URL` | Guaranteed depth per page; bounded requests | sum of per-page top-N |

**Recommendation: B (query × page), paginated.** One coherent pull that fills our reserved `queryPageRow` table and makes the *inferred* keyword↔page panels become **real** automatically (the drawer already flips its badge from "inferred" → "from GSC" when `queryPageRow` exists). Use **C** as a fallback/refinement when B is too large or you want a deep per-URL drill-down (matches your "fetch keywords per URL" idea exactly — it's B sliced by page).

Also pull, in the same sync:
- `dimensions=["date"]` → true daily site totals (Chart equivalent) for KPI sparklines.
- `dimensions=["page"]`, `["country"]`, `["device"]`, `["searchAppearance"]` → the per-dimension tables (the latter two we'd add views for).
- Optional `dimensions=["date","query"]` for top-N queries → **real per-keyword daily trends** (the thing manual snapshots can only approximate).

## 3. Auth — stays local-first, no backend, no secret

Use **Google Identity Services (GIS) token client** in the browser:

```ts
const tokenClient = google.accounts.oauth2.initTokenClient({
  client_id: "<YOUR_PUBLIC_OAUTH_CLIENT_ID>",
  scope: "https://www.googleapis.com/auth/webmasters.readonly",
  callback: (resp) => { /* resp.access_token kept in memory */ },
});
tokenClient.requestAccessToken();
```

- **No client secret, no server.** The OAuth *client ID* is public/safe to ship. The access token is obtained in the browser and used directly against the API.
- **Privacy posture is preserved**: the only network calls are **your browser ↔ Google, for your own GSC data, with your own consent**. No third party, nothing sent to us — data still lives only on your device. (We'd update the "100% local" copy to "local-first; the optional GSC sync talks only to your own Google account.")
- **Trade-off (be aware):** the pure-browser flow gives a **short-lived (~1h) access token and no refresh token** → re-consent on each sync session. That's fine for a manual "Sync now." If you later want unattended/scheduled syncs with refresh tokens, that step (and only that step) needs a tiny backend doing the PKCE code exchange — optional, additive.

**One-time prerequisites you provide:**
1. A Google Cloud project with the **Search Console API enabled**.
2. An **OAuth client ID** (type: Web application), with authorized JS origin `http://localhost:5173` (and any deployed origin).
3. The GSC property must be **verified** for your Google account.

## 4. Data model — already compatible

No schema rewrite. The API source writes the **same tables** a file import does, under a `snapshot` with `sourceType: "api"`:

- `queryRow`, `pageRow`, `dateRow` — as today.
- `queryPageRow` — **finally populated** (B/C). Real keyword↔page everywhere.
- (new, if we add the breakdown views) `countryRow`, `deviceRow`, `searchAppearanceRow`.
- Optional `queryDailyRow {snapshotId, query, date, …}` for real per-keyword daily trends.

A "snapshot" for the API = one sync of a chosen date range. Re-syncing the same range replaces/updates it. Because everything flows into the existing tables, the **entire current UI (tables, presets, opportunity engine, drawer, game plan, export) works unchanged** — it just has far more, and richer, data.

## 5. API mechanics

- Endpoint: `POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query` (Bearer token).
- Properties: list via `GET .../sites`; handle both `sc-domain:example.com` (Domain property) and `https://example.com/` (URL-prefix).
- Body: `{ startDate, endDate, dimensions, rowLimit: 25000, startRow, type: "web", dataState: "all", dimensionFilterGroups? }`.
- **Pagination loop:** `startRow += 25000` until a page returns `< rowLimit` rows.
- Filters (Strategy C / page drill-down): `dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "equals", expression: URL }] }]`.
- Coerce: API returns CTR as a 0–1 ratio and 0-based position +1 already; clicks/impressions are numbers — simpler than CSV (no `%`/locale parsing).
- Quotas: generous (per-minute/per-day per project & per user); our paginated pulls stay well within. Add backoff on 429/5xx.
- **All fetching + writing runs in the existing Web Worker**, with the same progress bar — large pulls won't block the UI.

## 6. Architecture

Introduce a small **source abstraction** so files and API share one ingest path:

```
ingest(source) -> ParsedImport -> writeSnapshot()
  source = FileSource (today)  |  GscApiSource (new)
```

`GscApiSource` handles auth → property pick → date range → paginated fetches (worker) → maps rows to the same `ParsedImport` shape the worker already produces. `writeSnapshot()` is unchanged.

New UI: an **"Connect Google Search Console"** card in Imports → property dropdown, date-range picker (≤16 months), a coverage toggle (All queries / Query×Page / per-page depth), and **Sync now** with progress. A "Re-sync" on each API snapshot.

## 7. Implementation phases

1. **Auth + property list** — GIS token client, `sites.list`, store selected property on the project. (small)
2. **Single-dimension pulls** — `query`, `page`, `date` paginated → write an API snapshot. Proves the cap is gone. (medium)
3. **Query × Page** — the join → populate `queryPageRow`; drawer links become real automatically. (medium)
4. **Per-keyword daily trends** — `date`+`query` for top-N → real in-snapshot trend lines. (medium)
5. **Country/Device/Search-Appearance views** — store + add breakdown panels. (medium)
6. **Polish** — incremental re-sync, quota/backoff, token-expiry UX, "local-first" copy update. (small)

## 8. Risks / decisions to confirm

- **Anonymized long tail**: even the API won't return GSC's privacy-suppressed low-volume queries. Coverage jumps massively but isn't 100%.
- **Volume**: query×page over 16 months can be hundreds of thousands of rows. IndexedDB + our virtualized tables handle it; we'll chunk writes (already do) and may cap daily×query depth to top-N.
- **Token lifetime**: manual "Sync now" needs re-consent ~hourly (browser-only). Decide later if unattended sync (tiny backend) is worth it.
- **Privacy copy**: update the "100% local / no network" messaging to "local-first; optional GSC sync talks only to your own Google account."

## 9. What I need from you to start building

Greenlight + the three prerequisites in §3 (Cloud project, OAuth client ID, verified property). With those, Phase 1–3 (real, uncapped keywords + the keyword↔page join) is the highest-value first slice.
