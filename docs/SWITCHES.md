# RankLens switches: what's on, what costs money, how to turn it on (2026-10-08)

Every paid feature is **off per client** until you switch it on. Switching on shows the monthly cost and asks a second
click. Every paid call goes through the server's daily spend limits (`MAX_DATAFORSEO_USD_PER_DAY` and the AI
ceiling). Costs are list prices, standard queue, for a client with 16 tracked keywords.

**"Proven"** = it has run against the real API at least once. The others are built and tested on the sandbox or fakes;
their first real request runs the first time you switch them on, and costs cents.

| Feature | Where to switch it on | Cost per client / month | Proven |
|---|---|---|---|
| Google rank checks (daily, top 20) | Rank Tracker → schedule | ~$0.58 on one device; **Computer and phone is twice that** (a check on each; Maps and More businesses follow). Choose it per client in Tracking setup → "Check on", or per keyword in its Location box. Precision (71 keywords, weekly): $0.37 → $0.74 Google, $0.18 → $0.36 Maps | Yes. SFSC is on. |
| Exact shop pin for checks | Client → Location → Confirm pin | $0 | Location code yes; exact pin from SFSC's next daily run |
| Google Maps rank (daily) | Rank Tracker → schedule → "Google Maps rank" | ~$0.29 | Yes (same request as the map grid) |
| Map grid scan | Local → Map grid → "Scan now" (or weekly per keyword) | $0.03 (7×7) / $0.05 (9×9) a scan; weekly 7×7 ~$0.13 a keyword | Yes. SFSC 7×7 and 9×9 ran. |
| Competitor backlink pulls (monthly) | Backlinks → Compare → automatic pulls | up to ~$1.40 | Yes (manual pulls) |
| Business profiles (GBP) tracking | Competitors → Business profiles → GBP tracking | ~$0.40 for 6 businesses; up to 25 businesses (~$1.5) once map competitors are chosen: the switch shows the count and cost, and a second click agrees it | No |
| All shops nearby (monthly) | Competitors → All shops nearby | ~$0.05 | No |
| Keyword volumes + $ worth (monthly) | Rank Tracker → volumes | ~$0.06 per city | No |
| Keyword difficulty (a button, never scheduled) | Search Console keywords or Game Plan → "Get difficulty" (DataForSEO or Ahrefs; the price is on the button) | DataForSEO $0.012 a request of up to 1,000 keywords + $0.00012 a keyword (about $0.13 for 1,000); Ahrefs about 11 API units a keyword, at least 50 a request. A number is reused for 30 days. | No |
| More businesses rank | Rank Tracker → Local Finder | ~$0.30–0.60 | No |
| SERP screenshots | SERP detail (one) or the monthly set | $0.004 each | No |
| AI visibility "Core" (ChatGPT, Gemini, AI Overviews, AI Mode, Copilot; weekly) | AI Visibility → Settings | ~$1.30 | No |
| AI visibility: Claude and Perplexity | AI Visibility → Settings, after the price check | unknown until the 10-call price check (your yes) | No |
| AI: LLM Mentions monthly discovery | AI Visibility → Settings | ~$0.62 | No |
| AI: each keyword as typed (AI Mode, ChatGPT, Gemini, Copilot; Claude and Perplexity after their price check; weekly) | AI Visibility → Settings → "Ask each keyword of the AIs" | ~$0.4 for 16 keywords on the four cheap platforms; ~$3 with Claude and Perplexity (estimate) | No |
| Google's AI Overview on each keyword | nothing to switch: read from the daily Google check | +$0.0006 on each computer check of a keyword whose last computer check showed an AI box (or that has none stored yet): that check waits for the late-loading box and keeps its text. Phone checks and keywords with no box are unchanged | No |
| AI: sentiment | AI Visibility → Settings | a fraction of a cent per answer | No |
| Authority history (monthly): Domain Rating, traffic and referring domains of the client and its chosen competitors | Competitors → Authority over time → "Read these sites every month" | per site a month: Ahrefs 150 units (3 requests of 50); DataForSEO ~$0.17 for a first 24-month read and ~$0.15 a month after (Labs history has a $0.12 minimum). 10 sites ≈ 1,500 Ahrefs units, or ≈ $1.50 on DataForSEO, a month. A site's month is read once and never bought twice. | No |
| Keyword gap, top pages, broken backlinks | Competitors → Keyword gap / Top pages; Backlinks → Broken links. Each shows its price first and asks a second click; **nothing runs on a schedule** | gap: DataForSEO ~$0.036 a competitor (200 keywords) or Ahrefs ~4,200 units; top pages ~$0.018 a competitor; broken links ~$0.03 (200 rows) | No |
| Send to LinkMap | Link Plan → LinkMap panel | $0 in RankLens (LinkMap caps its own: $0.05 a job, $1 a day) | Yes. SFSC is on; Jev off. |
| DataForSEO spend ledger | nothing to switch: every paid call is written down automatically (Costs → DataForSEO spend) | $0 (the balance is read with DataForSEO's free `user_data` call, before and after each run and once an hour) | No: first real runs will show it |
| Accept LinkMap's spend reports (contract §17, PROPOSED) | Costs → DataForSEO spend → bottom of the page. **OFF until the LinkMap PM agrees.** | $0 | No |
| Monthly client reports | automatic (drafts on the 4th) → Reports → Approve | $0 | Built; the first drafts arrive on the next 4th |

**Free and always on:**
- Search Console sync (for connected clients).
- Backlink imports.
- The placement monitor's weekly re-checks. Its monthly "is it indexed" check is not free: about $0.002 per found link a month,
  on DataForSEO, through the daily limit.
- Decisions, the site plan cards and observations from LinkMap.
- The change log, Competitors, "What it takes", the Work Plan and the Link Plan.

**Jev in LinkMap's scores** is set in LinkMap, not here: `LINKMAP_WORKER_JEV` in LinkMap's service settings, about
$0.0002 a score. It's the LinkMap PM's call.

**Tokens and keys** (DataForSEO, Ahrefs, Semrush, integration tokens, TypeSafe) are entered by you. Rotate them all
once the project is finished, as planned.
