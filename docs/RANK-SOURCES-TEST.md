# Rank sources test: which tool's Google rankings match reality? (2026-11-03)

Goal: for the keywords below, collect the client's Google position from EVERY source we have, compare each source with
Kalraj's real searches, and say which source to trust for client reports.

Sources: (1) Kalraj (ground truth, below); (2) DataForSEO (already stored in RankLens: SERP Explorer / MCP `list_serp_checks`,
`serp_snapshot`); (3) Google Search Console average position (RankLens MCP `search_keywords` / `gsc_history`, last 28 days; all
devices — the per-query device split is not stored); (4) Mangools SERPChecker (RankLens server route
`POST /api/research/mangools-serp?keyword=&location=&device=desktop|mobile&domain=`; uses Mangools plan lookups; note Mangools
hides some result URLs but keeps the title — match the client by domain OR by the business name in the title); (5) Semrush
(organic positions of the client's domain in the US database, and Position Tracking if a project exists — do not create
projects without Kalraj's yes); (6) Ahrefs (SERP overview / organic keywords of the client's domain; US country level, not
city — mark it as country-level).

Counting rule (Kalraj's): only blue organic links count; the client's WEBSITE position. Also record, separately, where the
client's own profiles rank (Facebook, Yelp, Instagram, Google listing links) — e.g. 'car tint plano': the website is not in
the top 10 but the client's Facebook page is ~#4–5 in both DataForSEO and Mangools.

## Ground truth A — Kalraj in Fresno, INCOGNITO, 3 Nov ~2:30 PM PST, client Tint Pros Fresno (tintpros.net)

| Keyword | Desktop | Phone |
|---|---|---|
| ppf fresno | page 2 | page 2 |
| ceramic coating fresno | 7 | 7 |
| paint protection film fresno | page 2 | 13 |
| tint shop fresno | 1 | 2 |
| ppf near me | 7 | 5 |
| ceramic coating near me | not found | not found |
| car tint near me | 8 | 8 |
| tint shop near me | 7 | 5 |
| ppf clovis | 1 | 1 |

## Ground truth B — Kalraj searching FROM FRESNO (normal Chrome, not incognito: may be personalised), desktop / phone

| Client (domain) | Keyword | Desktop | Phone |
|---|---|---|---|
| Alta Mere Plano (altamereplano.com) | best ceramic coating plano tx | 3 | 1 |
| | ceramic coating plano | 1 | 1 |
| | ceramic coating price plano tx | 17 | 14 |
| | paint protection film plano | page 2 | 11 |
| | ppf plano | 6 | 1 |
| | window tinting plano | 7 | 4 |
| | car tint plano | 4 | 3 |
| AO Detail (aodetail.com) | car detailing pennsauken nj | 2 | 2 |
| | paint correction pennsauken | 1 | 1 |
| | window tint pennsauken nj | 3 | 2 |
| | window tinting pennsauken township | 3 | 3 |
| 808 Shine Auto Detail (808shineautodetail.com) | ceramic coating cost hilo | page 2 (as written: "page 2 positions 9") | 4 |
| | auto detailing hilo | 9 | 9 |
| | car detailing hilo | 9 | 10 |
| | exterior detailing hilo | 11 | 14 |
| | ceramic coating shop hilo | 16 | 17 |
| | car paint polishing hilo | 8 | 18 |
| | ceramic coating hilo | page 2, #10 | 11 |
| | car detailing prices hilo | 13 | 16 |
| 407 Sunset Customs (407sunsetcustoms.com) | ceramic coating installation kissimmee | 4 | 2 |
| | paint protection kissimmee | 3 | 3 |
| | auto alignment kissimmee | 6 | 17 |
| | front end alignment kissimmee fl | 7 | 11 |

Incognito re-check (desktop, from Fresno): window tint pennsauken nj **3**; car tint plano **3**; ceramic coating hilo page 2 (#8 on page 2); paint protection kissimmee **3**.

Caveat: ground truth B was searched from Fresno, not from each client's city. Compare it with sources run FROM FRESNO
(DataForSEO and Mangools can both be told the location) as well as with in-city results, and say which matches.

## What already exists

- DataForSEO checks of all these keywords are stored (city name, computer + phone, 3 Nov), plus 'from Fresno' DataForSEO and
  Mangools checks of the 4 incognito keywords.
- Findings so far: 'window tint pennsauken nj' — Mangools has aodetail.com #2 (matches Kalraj's #3); DataForSEO has no
  aodetail.com in the top 20 (in-city or from Fresno). 'car tint plano' — DataForSEO and Mangools agree: website not in top 10,
  client's Facebook page ~#4–5, Yelp ~#8–10.
- Earlier finding: the same DataForSEO check repeated an hour apart moved >2 places about half the time (docs/RANK-ACCURACY.md).

## Output wanted

1. One table: every keyword × device, with Kalraj / DataForSEO (in city, from Fresno) / Mangools (in city, from Fresno) /
   GSC avg / Semrush / Ahrefs, and the client's profiles (Facebook/Yelp) when they rank.
2. A score per source: exact, within 2, wrong, missing (not found where Kalraj saw it top 10).
3. A plain recommendation: which source RankLens should use for reported rankings, and whether to show the client's profiles.
Keep spending small: Mangools lookups ~2 per keyword per location; Semrush/Ahrefs reads only; no new paid projects without a yes.
