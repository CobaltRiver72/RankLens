# Rankings that match what a real local searcher sees (2026-11-03)

Goal: the position a client sees in RankLens (and in the monthly report) is the position a person in that shop's city sees on Google.
This page: what DataForSEO offers, what our stored data shows, the method I recommend for each kind of check, the test that
settles the open question, what was built, and the other DataForSEO features worth adding (each with its price).

Read from DataForSEO's documentation (links at the end), the free parts of our own stored data, and the code. **Nothing was bought.**

---

## 1. The short answer

1. **The method depends on the type of query, so the setting is per type** (per-client *Check location*): the client's **own-city**
   keywords default to **the city name**; its **"near me"** keywords **stay on the shop pin** (the pin is also what Maps, the Local Finder
   and the grid always use). Why near me stays: on 3 Nov a city-name check of a near-me keyword (Tint Pros Fresno, "office window tinting
   near me", location code 1013804) returned a Fresno 3-pack but organic results 1 to 18 from all over California (§4). The city-name
   default for near me is therefore **not** adopted; it is a hypothesis for the test to settle.
2. **The pin and the city name are closer than we assumed.** DataForSEO turns both into the same thing for Google: a spot and a
   10 km radius (§3). The 200 mm radius we send is not "an exact point"; Google is told "near here, within 10 km" either way. So a
   pin check was never more exact than a city check, only centred on the shop instead of on the middle of the city.
3. **The remaining question is a fact, not an opinion: for each type of query, which of pin / city name / ZIP gives results closest to a
   real searcher in that city.** My stored-data read cannot settle it (§4), and the three-way test from 30 Oct never came back. §6 is a small test that
   costs **$0.29** (or $0.14 without a repeat). Until its results are in, only own-city keywords change (pin → city name, for clients whose pin was confirmed); near-me keywords stay as they were; no client is moved to a ZIP.
4. Every check now records **what was sent** and **where DataForSEO says it ran**, and every screen and the monthly report say where it
   was made from ("Kissimmee, FL", "Shop pin", "ZIP 34741").

## 2. What each DataForSEO option does

All of this is for Google Organic (`/serp/google/organic/task_post`) unless it says otherwise.

| Option | What it does | Our use / advice |
|---|---|---|
| `location_name` | A place by name ("Kissimmee,Florida,United States"). DataForSEO looks it up in its own list. | Fallback only: a name can be spelled differently from the list. |
| `location_code` | The list's number for that place. Never ambiguous. The list is free: `GET /v3/serp/google/locations/us`. | **What the default city check sends** (the scheduler resolves the name to the code from the list, cached weekly). Brought to the browser's Check now only for ZIP checks so far; a name still goes as a name there. |
| ZIP / postal code | DataForSEO's help centre says coverage "reaches city and ZIP level in supported markets" and to use `location_code` for ZIPs. PM's note: 30004 GA → code 9010753. | The new *ZIP* mode. We find the code by looking for a list row that starts `34741,` (so any row name that starts with the ZIP works). **Not yet read from the live list: the first free step of the test (§6).** |
| `location_coordinate` | `"lat,lng,radius"`, up to 7 decimals, **radius in millimetres, 199 to 199,999** (0.2 m to 200 m). Example in the docs: `53.476225,-2.243572,200`. The docs do not say how the place is chosen. | What the *pin* mode sends. See §3: Google ends up with a 10 km radius anyway. |
| Zoom | Not an organic option. **Maps**: `lat,lng,zoom` with `3z–21z` (default `17z`); **Local Finder**: `4z–18z` (default `9z`). | We send 12z for Maps (the 14z lesson of 15 Oct stands). |
| `language_code` / `language_name` | The Google interface language. | `en`. |
| `device`, `os` | `desktop` or `mobile`. Desktop `windows` (default) or `macos`; mobile `android` (default) or `ios`. | Default devices. `os: ios` for phone checks is free and untested; not changed. |
| `se_domain` | Chosen automatically from location and language (`google.com` for the US). | Left automatic. The proof stores what it was. |
| `depth` | Results read, default 10, max 700; billed per 10. | Scheduled checks 20 to 50. |
| `priority` | `1` normal, `2` high (about 1 minute, costs double). Live endpoints answer at once ($0.002 a SERP). | Standard queue for everything scheduled. Priority only worth it for a person watching Check now. |
| `stop_crawl_on_match` / `max_crawl_pages` | Stop reading pages when a domain is found. (There is no field called `target`; this is the nearest.) | Would cut the cost of deep checks, but we then lose the competitors below the client. Not recommended. |
| `calculate_rectangles` | Adds pixel positions of each result (+$0.0006). | Not used. See §7. |
| `load_async_ai_overview` | Loads an AI Overview that appears late (+$0.0006, refunded when there is none). | Already on for computer checks of keywords that show an AI box. |
| `remove_from_url` | Strips parameters (e.g. `srsltid`) from result URLs. Free. | Worth adding (§7). |
| `check_url` (in the answer) | DataForSEO's Google link for the same search. | Stored on every check since 6 Oct. **Now decoded** (§3). |
| `location_code` in the answer | The docs say the `data` object "echoes" what was sent. | On coordinate tasks DataForSEO reports `2840` (the whole United States). It is the country the task belongs to, not a sign the check was national: the results are local (§3). |

Not found in DataForSEO's documentation: DMA regions and neighbourhoods as separate organic locations. The free list's
`location_type` column would say what it holds beyond countries, states and (per the help centre) ZIPs; that is the same free read as above.

## 3. What DataForSEO really tells Google (the part that was missing)

Every stored check carries `check_url`, DataForSEO's own Google link for that search. Its `uule` parameter is Google's encoded location, and it
decodes. Two stored checks of 407 Sunset Customs (Kissimmee, FL):

| Check | What we sent | What the check link says Google was given |
|---|---|---|
| "ceramic coating kissimmee", 28 Oct, from the shop pin | `28.2881951,-81.3550295,200` | latitude 28.28824, longitude -81.35436, **radius 10000** |
| "tint near me", 30 Oct, by the city name | `Kissimmee,Florida,United States` | latitude 28.28826, longitude -81.35427, **radius 10000** |

Two things follow:

- **Both arrive as a point and a 10,000 (m) radius.** The "exact point, 0.2 m" in `src/lib/serp/point.ts` was our reading of the radius
  unit; DataForSEO's own link shows Google gets 10 km. A city name is turned into the city's centre point, a pin is kept as the pin,
  both with 10 km. The pin we sent was `28.2881951,-81.3550295`; the link's point is about 65 m east of it (the other pin check of that
  day, 70 m away in another direction), so DataForSEO also moves a coordinate by tens of metres. The pin check's point and the
  city-name check's point are about 10 m apart: this shop sits at its city's centre, so **this client cannot tell the methods apart**.
  A client far from its city's centre can (the test uses such clients).
- The `location_code 2840` in the stored proof is just the country. The real proof is the point and radius, which the app now reads out of
  the link and stores with the check (`usedLocation.point`) and shows on the check's detail sheet.

## 4. What our stored data shows (and what it cannot)

Read free, through the app's own tools (no spend). Honest limits first: the read tools return one check at a time, the stored checks are not
the same keyword checked two ways, and most pin-checked keywords were never also checked by city name. So this is **evidence that the question
is open, not an answer.**

| Observation | Where | What it says |
|---|---|---|
| "ceramic coating near me" **from the pin** (28 Oct): all 10 organic results are Orlando / Kissimmee businesses or local Yelp pages; the local pack is Orlando-area shops. | 407 Sunset Customs | A pin check of a "near me" keyword can look fully local. |
| "office window tinting near me" **by the city name** (3 Nov 21:02 UTC, job `job_mw167x9t_mpb3pe`, `location_code 1013804`, computer, depth 20): the 3-pack is Fresno shops, but organic 1 to 18 are statewide (Modesto, Anaheim Yelp, Bakersfield, West Covina Yelp, Sonoma, Sacramento, Murrieta). | Tint Pros Fresno (the PM) | **The strongest evidence so far that a city-name check of a "near me" keyword is not local in organic.** Beside 407's pin check of "ceramic coating kissimmee" (28 Oct, organic all Kissimmee-local), it is why near me keeps the pin by default. Still two different keywords, clients and days: the test has to hold the keyword fixed. |
| "tint near me" **by the city name** (30 Oct): Yelp pages for Dothan AL, Troy AL, Madison AL, Rayne LA, a Cleveland OH shop, a Natomas CA shop, a Tulsa OK Facebook post. The local pack is Kissimmee shops. | 407 Sunset Customs | A **city-name** check of a "near me" keyword can be full of far-away results. So "use the city name" does not by itself remove far-away results; for this keyword the organic list is noisy and **the local pack is the local answer**. (Different keyword and day from the row above: not a controlled comparison.) |
| 24% of pin-checked "near me" results were far-away shops against 11% for city-name checks. | DaVinci Detail, stored-data comparison of 30 Oct (the PM's) | The only measured difference we have, and it points against the pin. One client, uncontrolled. |
| The 3-way test (pin vs ZIP vs city name) of 30 Oct was posted but never compared: `job_mvum91sj_3vjl98` (Precision, ZIP 30004), `job_mvumc8wz_hz9tnj` (DaVinci, ZIP 48036), `job_mvun2pwv_j548l9` (Tint Pros, city). | PM | DataForSEO keeps a posted task's answer 30 days and reading it again is free: **those answers are readable until about 29 Nov**, worth reading before buying anything (§6, step 0). |

## 5. Recommended method for each kind of check

| Check | Method | Why |
|---|---|---|
| Organic, the client's own city (e.g. "ceramic coating kissimmee") | **City name** (code), by default. ZIP or pin only if the test says so for that client. | The city is in the words of the query, so the query itself already places the search; no dependence on a pin someone must confirm. (To be confirmed by the test, §6.) |
| Organic, another city (e.g. "window tinting st cloud fl") | **That city's name**, always. | A pin in Kissimmee is the wrong place to ask about St. Cloud. Unchanged. |
| Organic, "near me" | **Shop pin** by default, until the test says otherwise (a city-name near-me check was statewide, §4). With no confirmed pin: the city name, and the row says so. ZIP is a candidate. Read the organic list together with the local pack. | A "near me" search has no city in the words, so the place has to come from the location we send; the pin is the only place that is the shop. |
| Organic, whole state or whole country | **Unchanged**: never moved. | Chosen on purpose. |
| Google Maps | **Pin**, zoom 12, depth 100, `search_places: false` for local-intent keywords (already a per-client switch). | Maps is a map: the point matters and zoom sets the window. |
| Local Finder | **Pin**, zoom 12 (valid 4z–18z). | Same. |
| Map grid | **Pin and points around it** (unchanged). | Grid points are coordinates by definition. |
| AI Overview | **Same place as the organic check** (it comes in the same task: `load_async_ai_overview`). ChatGPT/Gemini/Perplexity prompts take the city in the words. | The box is part of the SERP. |
| Phone | Same place as computer. | |
| Whole-state / national reads | Unchanged. | |

## 6. The test that settles it (not run; Kalraj's yes first)

**Step 0, free.** Read the three jobs from 30 Oct (ids in §4) and compare. DataForSEO keeps the answers 30 days and re-reading costs nothing.
Also read the free location list once (`GET /v3/serp/google/locations/us`) to confirm how ZIPs are named and that 30004 / 48036 / 34741 are in it.

**Step 1, paid.** 4 clients, 10 keywords each, 3 ways, computer, to the top 20, standard queue:

- Clients: **407 Sunset Customs** (Kissimmee FL, 34741), **Precision Auto Styling** (30004 GA), **DaVinci of Michigan** (48036 MI), **Tint Pros** (the one in the 30 Oct test). Chosen because their shops sit different distances from their city's centre and three of them were already in the 30 Oct test.
  Before the run: each needs its shop point and ZIP on record (a confirmed pin, or the listing's point).
- Keywords per client, by type, because the answer is per type: **4 own-city** searches (city in the words), **3 "near me"** (no city in the
  words), **2 other-city**, 1 broad. Taken from each client's tracked list, with the same keyword in all three ways. Include the exact
  keyword from 3 Nov ("office window tinting near me", Tint Pros Fresno) as one of its near-me cases, and 407's "ceramic coating near me" and
  "ceramic coating kissimmee" (a near-me and an own-city keyword of the same service).
- Three ways: **pin** (`checkLocation: "pin"`), **city name** (`"city"`), **ZIP** (`"zip"`). All three are one run each with
  `run_serp_check { checkLocation, recheck: true }`; nothing is saved to the client. Run the client's own setting (city) **last**, so
  its latest stored check is the normal one (each arm is a stored check; the change log will note the switches as "info").
- **Compare within each type** (own-city vs own-city, near me vs near me), never across types. Per keyword: (a) how many of the top 20 are far-away (the city named in the result is outside the client's metro), (b) how
  many of the top 10 agree with the other two, (c) where the client stands in each, (d) whether the local pack matches the Maps check
  from the same point, (e) repeat once to see the run-to-run noise: a difference smaller than the noise is not a difference.

**Cost** (DataForSEO list prices, standard queue: $0.0006 per 10 results; 20 results = 2 pages):

| | Checks | At depth 20 ($0.0012) | At depth 50 ($0.003, today's schedule default) |
|---|---|---|---|
| 4 clients × 10 keywords × 3 ways | 120 | **$0.144** | $0.36 |
| the same, run twice to measure noise (recommended) | 240 | **$0.288** | $0.72 |
| optional: Maps pin vs city name for the same 40 keywords | 80 | $0.048 ($0.0006 each) | |

**Total I'm asking for: $0.29** (depth 20, with the repeat). Nothing else is spent.

**How the result is used.** Per type, the method with the fewest far-away results, the best agreement with the Maps local pack, and that is stable
between the two runs becomes the default: `set_check_location { project, mode, nearMe }` (`mode` is the own-city type, `nearMe` the near-me type), or the
two choices on the Check location card in Client → Location. If the pin also beats the city name for own-city keywords at a client whose shop is far
from its city's centre, that client alone is set to the pin. Changing it starts a new baseline in the change log; stored checks are never changed.

## 6b. Test results so far (3 Nov, interim: one run, no repeat yet)

Run through the live tools (this branch is not deployed, so the arms are the live rules: **pin** = the client's confirmed pin, no location override;
**city name** = `location: "Fresno, CA"`; **ZIP** = `location: "93710,California,United States"`). All stored as normal checks (their `location`,
`checkedFrom` and `askedLocation` say which arm). Computer + phone, depth 20, standard queue. Spent about **$0.13 of the $1.00 cap**.
Only Tint Pros Fresno has all three arms so far.

**DataForSEO accepts the ZIP name `93710,California,United States`** (so the ZIP name format in §2 is confirmed for that ZIP).

Tint Pros Fresno: the client's organic position, and the 3-pack place, per arm (c = city name, p = shop pin, z = ZIP 93710; "-" = not in the top 20 read; pack "-" = not in the 3-pack):

| Keyword (type) | Device | City name | Shop pin | ZIP 93710 |
|---|---|---|---|---|
| ppf fresno (own city) | computer | 1 | 1 | 6 |
| | phone | 9 | 9 | 13 |
| paint protection film fresno (own city) | computer | 3 | 3 | 7 |
| | phone | 11 | 11 | 6 |
| ceramic coating fresno (own city) | computer | 16 | - | 6 |
| | phone | - | 6 | 6 |
| tint shop fresno (own city) | computer, pack | #1 | - | #1 |
| | phone, pack | #1 | #2 | #1 |
| ppf near me | computer / phone | - / 13 | - / - | - / - |
| ceramic coating near me | computer / phone | - / - | - / - | - / - |
| car tint near me | computer, pack | #3 | #2 | #1 |
| | phone: organic, pack | 1, #3 | -, - | -, #1 |
| tint shop near me | computer, pack | #3 | - | #2 |
| | phone: organic, pack | 5, #3 | 5, - | 5, #1 |

Search Console, 4 Oct to 3 Nov, all devices, average position: ppf fresno **17.0**, ceramic coating fresno **16.3**, ppf near me **18.8**, tint near me **4.5**.

What this much shows, and what it does not:

- **City name and pin agreed on every own-city "ppf fresno" and "paint protection film fresno" cell** (same position on both devices): for own-city keywords the two are interchangeable at this shop. The ZIP moved the same cells (desktop 1 to 6, 3 to 7), so the ZIP is a different place from both.
- **On near-me and pack results the three arms disagree** (the 3-pack place for "car tint near me" was #3 / #2 / #1 and, on a phone, present / absent / present). Whether that is the method or run-to-run noise cannot be told without the repeat run; **this is the number the repeat must give before anything is concluded.**
- Against Search Console, the city-name check is closest on "ceramic coating fresno" (desktop 16 against 16.3 in Search Console) and "ppf near me" (phone 13 against 18.8); no arm is close on "ppf fresno" (all arms 1 to 13 against 17). One shop, one run: not a winner yet.
- **Not done yet:** Kalraj's own searches (the Fresno set is stored: city 21:24 UTC, pin 21:28, ZIP 21:34, 8 keywords, both devices), the repeat an hour later, the 407 Sunset Customs and DaVinci of Michigan arms (their pin arms and 407's city arm are stored but each job is held open by one slow DataForSEO task, which blocks that client's next job), and the third client. No recommendation changes until those are in; the defaults in §5 stand.
- **AI Overview refund:** not tested (no `load_async_ai_overview` was added to these checks); the spend ledger can show it on the next check that asks for it.

## 6c. Scored against Kalraj's own searches (Fresno, 3 Nov ~2:30 PM PST, incognito, blue organic links only)

Ground truth, position of tintpros.net (desktop / phone): ppf fresno page 2 / page 2; ceramic coating fresno 7 / 7; paint protection film fresno page 2 / 13;
tint shop fresno 1 / 2; ppf near me 7 / 5; ceramic coating near me not found / not found; car tint near me 8 / 8; tint shop near me 7 / 5; ppf clovis 1 / 1.
Our checks ran 21:24 to 21:36 UTC (1:24 to 1:36 PM PST), within about an hour of his searches (his exact time was given loosely); one run of each arm in this section (the repeat is in §6d).

Per keyword, our position by arm, desktop / phone (`-` = not in the top ~19 read). "Right" = same position, or the same page when he saw page 2; "within 2" = off by one or two places.

| Keyword (he saw: desktop / phone) | City name | Shop pin | ZIP 93710 |
|---|---|---|---|
| ppf fresno (p2 / p2) | 1 / 9 | 1 / 9 | 6 / **13** |
| ceramic coating fresno (7 / 7) | 16 / - | - / 6 | 6 / 6 |
| paint protection film fresno (p2 / 13) | 3 / 11 | 3 / 11 | 7 / 6 |
| tint shop fresno (1 / 2) | - / - | - / - | - / - |
| ppf near me (7 / 5) | - / 13 | - / - | - / - |
| ceramic coating near me (none / none) | **right** / **right** | **right** / **right** | **right** / **right** |
| car tint near me (8 / 8) | - / 1 | - / - | - / - |
| tint shop near me (7 / 5) | - / **5** | - / **5** | - / **5** |
| ppf clovis (1 / 1), city name only | - / **1** | not run | not run |

(**Bold** = right. Within 2: ppf fresno phone 9 on city and pin; ceramic coating fresno phone 6 on pin and ZIP, desktop 6 on ZIP; paint protection film fresno phone 11 on city and pin.)

Tally over the 16 cells (8 keywords × computer and phone; "ppf clovis" left out because only the city name was run):

| Method | Right | Within 2 | Wrong |
|---|---|---|---|
| City name | 3 | 2 | 11 |
| Shop pin | 3 | 3 | 10 |
| ZIP 93710 | 4 | 2 | 10 |

**What this says, plainly:**

1. **The three methods are not meaningfully different here.** Right + within 2 is 5, 6 and 6 of 16. Two of the "right" cells are "not found" for "ceramic coating near me" (all three arms) and one is "tint shop near me" on the phone (all three arms). With no repeat run, a 1-cell difference is inside the noise. **This test cannot pick a method on position alone.**
2. **The big miss is shared by all three: the computer.** On a computer, every arm's organic list for "near me" keywords is a pile of Yelp pages for other cities (Sonoma, Long Beach, Las Vegas, Phoenix, El Paso, Tucson) and does not contain what Kalraj saw (ustint.com, primetint.info, julianswindowtinting.com, tintpros.net, autoenvy.com): **0 of 5 of his top domains in the arms' top 10** (pin and ZIP read; the city arm's list was overwritten before I could read it). He sees Fresno shops there; DataForSEO's computer check does not.
3. **On a phone the same keyword is local in every arm.** "tint shop near me" on a phone returned Fresno shops in the city-name, pin and ZIP arms, tintpros.net at **#5 in all three, exactly what Kalraj saw (#5)**, and the top 8 hold julianswindowtinting, tintmastersfresno, autoenvy, ustint, tintmyrideca, precisionwindowtintingco (those that Kalraj listed). So the "statewide near me" problem of 3 Nov is **a computer-check problem, not a city-versus-pin problem.**
4. **All three miss "tint shop fresno"** (he saw #1 and #2; every arm has no organic position but the client in the 3-pack at #1 or #2). Something Kalraj counts as blue organic is not counted as organic in DataForSEO's answer; worth reading that check's raw items.
5. **What each method sends Google (from the check links):** the city name and the pin both reach Google as a point and a 10 km radius (here the shop sits at the city's centre, so they are about 80 m apart: **at this shop, city name and pin are the same check, as at 407**); the ZIP arrives as a place name (`w+CAIQ…`), no radius, and gave different organic positions and a different 3-pack on several keywords (for example "car tint near me" pack #1 on the ZIP, #3 on the city name).
6. The 3-pack was not scored against Kalraj (he counted only blue links); it differs between arms and is better measured against the Maps check (not run here).

**Recommendation from this evidence (not applied; Kalraj's yes first):**

- **Do not change any client's own-city method on this test:** it shows no difference between the city name and the pin. The city name stays the own-city default (it needs no confirmed pin).
- **Near me: keep the pin as the default** (no arm beat it), **and read near-me results on a phone** or from the 3-pack and Maps; **do not report a computer organic position for a near-me keyword as what a person in the city sees** (0 of 5 domains matched). That is a report-wording rule worth adding.
- **ZIP:** a candidate only if a repeat run shows its small edge is not noise (4 right vs 3). It also changes the 3-pack more than the other two; test it against Maps before using it for anything.
- **Next, cheap and in this order:** (a) repeat the Fresno arms an hour on to measure noise ($0.06); (b) read the raw items of "tint shop fresno" computer to see why Kalraj's #1 is not in DataForSEO's organic; (c) a computer check with `os: macos` / a different `se_domain` is not needed: the gap is in what Google returns to DataForSEO's computer for near-me, so try one near-me keyword on the Live endpoint ($0.002) to see if the standard queue is the cause.
- The 407 and DaVinci of Michigan arms are stored (407 pin and city name, DaVinci pin) but unscored: no ground truth for them.

Spend: about **$0.13 of the $1.00**.

## 6d. Computer or phone: are computer rankings accurate enough to report? (3 Nov, runs 1 to 2 hours apart)

Tests run (all stored as normal checks, city-name arm unless said, depth 20, standard queue):
**(A)** "service + city" keywords that have Search Console impressions: 8 for Tint Pros Fresno, 6 for 407 Sunset Customs, 8 for Alta Mere Plano (AO Detail has no city keywords with volume, so it was dropped); each on computer and phone, twice, about an hour apart (22:00 and 23:00 UTC).
**(C)** the repeat of the earlier Fresno arms (city name, pin, ZIP; 8 keywords; computer and phone) 45 to 70 minutes after the first run.
**(B)** the Live endpoint check was **not run**: no tool here can start a Live check (the server's job route uses the standard queue only); it needs a small change on the server.
Spend: about **$0.29 of the $1.00** in all (this section $0.16).

**The ground truth problem.** Search Console's average position **by device for each query is not stored** (the store keeps device totals, and query totals, but not the two together), so a per-device comparison with Search Console is not possible from the stored data. It was scored against the all-device 28-day average, as a rough yardstick only (it is an average over days, countries and people; a position past 20 cannot be matched by a top-20 check, and a check that does not find the client was counted as 20). **To score each device properly, the Search Console sync must also keep query × device (a free Google API field).** This is the one build item this test points at.

Device mix in Search Console (6 Oct to 3 Nov): Tint Pros Fresno 57% phone / 43% computer (average position phone **18.6**, computer **31.2**); 407 Sunset 65% phone (phone **10.9**, computer **13.5**); Alta Mere Plano 40% phone (phone **25.8**, computer **21.6**).

**1. Run-to-run stability: the same check, about an hour apart, moves a lot on both devices.**
A cell is "stable" if the position moved 2 places or less, or both runs did not find the client; otherwise it moved (or came in or out of the top 20).

| | Computer | Phone |
|---|---|---|
| Fresno city keywords, run 1 to run 2 | 5 of 8 stable | 2 of 8 |
| 407 Sunset city keywords | 2 of 6 | 3 of 6 |
| Alta Mere Plano city keywords (one Plano computer cell was still out) | 4 of 7 | 4 of 8 |
| Fresno repeat of the 8 original keywords, city name | 5 of 8 | 6 of 8 |
| **City name, all of the above** | **16 of 29 (55%)** | **15 of 30 (50%)** |
| Fresno repeat, shop pin | 4 of 8 | 5 of 8 |
| Fresno repeat, ZIP 93710 (one computer cell was still out) | 3 of 7 | 1 of 8 |

So **about half the cells moved by more than 2 places or in or out of the top 20 within an hour, on a computer and on a phone alike.** Examples: "ceramic coating fresno" on a computer was 16, then not found, then 3, 6; "ppf fresno" 1, 4, 2 on a computer. The earlier 3-method comparison (§6b, §6c) was therefore mostly noise: **the same method repeated moved about as much as one method differed from another.** The ZIP was the least stable of the three (4 of 15 cells), the city name the most stable (31 of 59), the pin in between (9 of 16).

**2. Accuracy against Search Console's average (rough yardstick), two runs averaged per keyword.**

| | Computer | Phone |
|---|---|---|
| Within 3 places of the Search Console average | 8 of 22 (36%) | 8 of 22 (36%) |
| Median distance from it | **7.1 places** | **4.7 places** |
| Fresno / 407 / Plano median distance | 13.3 / 3.3 / 9.0 | 4.7 / 1.8 / 7.5 |
| Computer worse than phone, as Search Console's device totals say? | Fresno yes, 407 yes, Plano **no** | |
| One run only, median distance | 8.0 | 7.3 |

The phone is **closer, but not by much**, and the two devices are equally often within 3 places. Neither is accurate enough to report as one exact number.

**3. Near-me, computer vs phone** (from §6c, plus the repeat): on a phone every method returned Fresno shops for "tint shop near me" with the client at #5, the same as Kalraj saw; on a computer the first run was a pile of Yelp pages for other cities (0 of 5 of his domains), and the repeat run's computer check found tintpros.net at #5 (within 2 of his #7). **The phone is steady and local on near-me; the computer is erratic.**

**Recommendation for client reports (not applied; Kalraj's yes first):**

1. **Report the phone first**: it is where most of these clients' searches are (57 to 65% of impressions at two of the three), its near-me results are local, and it is no worse on stability or accuracy. Show the computer as the second line, not the headline.
2. **Never report one check as "the position".** Report the **middle (median) of the month's checks** and, beside it, Search Console's average position for that query. Half the cells move within an hour, so a single day's number can differ by 10 places from the truth.
3. **Near-me keywords: phone and the 3-pack only**; no computer organic position for them.
4. **Build:** keep Search Console **query × device** in the store (free), so each device can be scored against its own average and a report can show "Search Console says phone average 8.1" next to our check.
5. Do not change a client's own-city method on any of this: the city name was the most stable of the three methods tried.

### 6e. Second batch (the PM's jobs, 3 Nov ~23:05 UTC, one run): AO Detail, 808 Shine Auto Detail, Alta Mere Plano

One run each, city name, computer and phone, depth 20, scored against the **all-device** Search Console average (28 days to 3 Nov; the per-query device split is not stored). Only keywords with a Search Console average of 20 or better and the exact same query are scored (a GSC average past 20 cannot be matched by a top-20 check; "paint correction pennsauken" at 46.8 was left out). Not found = 20.

| Client / keyword | GSC avg | Computer | Phone |
|---|---|---|---|
| AO Detail: car detailing pennsauken nj | 1.9 | 1 | 1 |
| AO Detail: window tint pennsauken nj | 5.8 | - | - |
| AO Detail: window tinting pennsauken township | 13.9 | - | - |
| 808 Shine: auto detailing hilo | 4.6 | 6 | 7 |
| 808 Shine: car detailing hilo | 4.6 | 7 | - |
| 808 Shine: ceramic coating hilo | 3.9 | - | - |
| Alta Mere: best ceramic coating plano tx | 9.8 | 4 | 1 |
| Alta Mere: ceramic coating plano | 14.2 | 13 | 1 |
| Alta Mere: ceramic coating price plano tx | 7.3 | 9 | 5 |
| Alta Mere: ppf plano | 5.6 | 4 | 4 |
| Alta Mere: window tinting plano | 8.7 | 6 | - |
| **Within 3 places of GSC** | | **7 of 11** | **4 of 11** |
| **Median distance from GSC** | | **2.4 places** | **8.8 places** |

This batch favours the computer (the opposite of §6d), on 11 keywords and one run. Pooled with §6d (two-run averages, 22 keywords): **within 3 places 15 of 33 on a computer (45%), 12 of 33 on a phone (36%)**. So **neither device is consistently closer to Search Console**; the difference between devices is smaller than the run-to-run noise in §6d. The claim in §6d that the phone is "closer" does not hold up on this larger sample; the phone-first recommendation rests on where the searches are, near-me locality and no worse stability, not on accuracy. Keywords with no Search Console impressions or a different spelling (407's alignment, ceramic coating installation, paint protection kissimmee; 808's prices, shop, polishing, cost; Plano's car tint and paint protection film) were stored but could not be scored. The hour-later repeat of this batch is not run yet.

## 7. Other DataForSEO features worth adding, with their cost

| Feature | What it gives | Cost | Verdict |
|---|---|---|---|
| `remove_from_url: ["srsltid"]` | Result URLs without Google's tracking parameter (we see `?srsltid=…` in stored results): the same page stops looking like a different one in URL-swap and wrong-page flags. | **free** | Add. Small change in the request body. |
| Phone checks with `os: "ios"` | Phone results as an iPhone sees them (default is Android). | free | Test once on one client; not changed. |
| `calculate_rectangles` | How far down the page a result sits, in pixels: "position 3 but below the fold" is a different story for a client. | +$0.0006 a check; on 10 money keywords a week for 40 clients about **$1 a month** | Good for the report; worth a pilot on the money keywords only. |
| `load_async_ai_overview` | AI Overviews that load late. | +$0.0006 (refunded when none) | Already used for keywords that showed a box. |
| `people_also_ask_click_depth` | Answers inside "People also ask" boxes: content ideas. | $0.00015 per click | A content tool, not accuracy. Later. |
| Priority queue / live | Answer in about a minute / at once. | $0.0012 / $0.002 a SERP (double / more than triple) | For a person waiting on Check now only. |
| Screenshot of the stored SERP | Proof for the client. | $0.004 | Already built. |
| Business Data, Local Finder, Business Listings, LLM Scraper | See docs/DATAFORSEO-RESEARCH-2026-10-06.md (monthly cost for one client about $4 to $5 with everything). | per that page | Unchanged. |
| The free location list | Confirms every ZIP, city and (if any) neighbourhood / DMA row, and their parents. | free | Used by the ZIP mode; read once for the test. |

## 8. What was built (no spend)

- **Per-client Check location** (`project.checkLocation`), **per type of query**: `mode` for own-city keywords (default `city`) and `nearMe` for "near me"
  keywords (default `pin`), each `city`, `zip` or `pin`. One function decides, `organicPlace()` in
  `src/lib/serp/point.ts`, and is used by the schedule, Check now, Check again, the MCP's `run_serp_check` and `qualify_keywords`, and the
  recover tool. Maps, the Local Finder and the grid call `resolveCheckPoint(…, { surface: "maps" })` and keep the pin.
- **Where to flip a client:** Client → Location → *Check location*, or `set_check_location { project, mode, zip? }` (dry run first). Nothing is
  changed for any client today except the default: **clients with a confirmed pin whose own-city checks used the pin now use the city
  name** (the change log notes one "now checked from Kissimmee, FL (was Shop pin)" per keyword). "Near me" checks do not change.
- **The check row records what was sent and where DataForSEO says it ran:** `askedLocation` (code, name, ZIP, coordinate, and whether a ZIP the
  list lacked fell back to the city), `checkedFrom` (kind and words), `usedLocation.point` (the spot and radius Google was given, from the check link).
- **Every screen says where a check was made from:** the keyword chip ("Kissimmee, FL" / "ZIP 34741" / "Shop pin"), the check's detail sheet (with the
  spot and radius Google was given), the SERP Tracker row, `positions_table` (`checkFrom`, `checkFromWhy`), `serp_snapshot` (`checkedFrom`), and the monthly
  report's rankings section ("Google was asked from Kissimmee, FL"; a search made from somewhere else says so on its row).
- A ZIP DataForSEO's list does not have is asked by the city, the row says so (`fellBackFrom`), and nothing errors or is bought twice.
- A rule-4 "ran from another place than asked" check is not applied to ZIP checks (the answer may carry the city's code).
- Past stored checks are untouched: "city-center" (old) and "city-name" (new) read as the same origin, so no client gets a baseline restart just from the new default.
- Tests: `test/rank_accuracy_check.mjs` (new), and the pin tests in `local_accuracy_check`, `st_redesign_check`, `local_point_mcp_check` updated for the new default.

## 9. Not done / caveats

### To test later: ZIP (Kalraj, 3 Nov: "ZIP may be the better option")

Nothing is changed for any client. ZIP stays a mode a client can be set to (`set_check_location`, Client → Location), unused until this is run.

- **What to run** (all on Tint Pros Fresno first, the one with ground truth; then one more client with a shop away from its city's centre):
  1. **Repeat the three Fresno arms** (city name, pin, ZIP 93710), computer and phone, the same 8 keywords, depth 20, in the same order, at least an hour after the first run. Cost: 48 checks × $0.0012 = **$0.058**.
  2. **Maps from the pin for the same 8 keywords**, computer and phone: 16 × $0.0006 = **$0.010**. Used to judge each arm's 3-pack.
  3. **One Live near-me computer check** ("tint shop near me", Fresno, computer, ZIP and city name) to see whether the standard queue is why the computer's near-me organic list is Yelp pages: 2 × $0.002 = **$0.004**.
  4. Optional: the same ZIP check on the phone is already in step 1.
  Total about **$0.07** (held until Kalraj's yes; the $1.00 cap he set is far from reached: about $0.13 spent).
- **What would make ZIP win** (all three, not one):
  1. **Stability:** across the two runs, ZIP's top-10 domains and the client's position change no more than the city name's and the pin's do (same or fewer positions moved; the 3-pack's three shops the same in both runs).
  2. **3-pack match:** ZIP's 3-pack agrees with the Maps check from the pin at least as often as the others (the same shops in the same places, matched by Google listing id).
  3. **Ground truth:** it matches Kalraj's real searches at least as often as the others on the same keywords (on 3 Nov: 4 right and 2 within two places of 16, against 3 and 2 for the city name and 3 and 3 for the pin: a one-cell lead, not yet evidence).
  A keyword type (own-city or near me) is moved to ZIP only for the type where it wins; a client far from its city's centre is the best place to see a gap, since at a shop in the city's centre the city name and the pin are the same check.
- **Already seen for ZIP:** DataForSEO accepts the ZIP name (`93710,California,United States`); the ZIP goes to Google as a place name, not a point and radius, and it changed organic positions and the 3-pack on several Fresno keywords, so it is a different place from the city name, not a rounding of it.

### Other


- ZIP names are **assumed** to start with the ZIP ("34741,Florida,United States") and are looked up in the free list; until the list is read, a ZIP
  that is not found falls back to the city (and says so). Do not move a client to ZIP before step 0 of §6.
- The browser's Check now sends a plain city by name (no location list there); only ZIP checks use the list. The schedule and the MCP resolve the code.
- Other client types (e.g. the sample clients) have no postal code on record: ZIP mode then says "no ZIP code saved" and uses the city.

## Sources

- [Google Organic task_post: parameters](https://docs.dataforseo.com/v3/serp/google/organic/task_post/)
- [Google Maps task_post](https://docs.dataforseo.com/v3/serp/google/maps/task_post/)
- [Google Local Finder task_post](https://docs.dataforseo.com/v3/serp/google/local_finder/task_post/)
- [Google SERP locations list](https://docs.dataforseo.com/v3/serp/google/locations/)
- [Track local pack, Local Finder and Google Maps rankings with the API](https://dataforseo.com/help-center/track-local-pack-local-finder-and-google-maps-rankings-with-api)
- [Google Organic SERP API pricing](https://dataforseo.com/pricing/serp/google-organic-serp-api)
- docs/DATAFORSEO-RESEARCH-2026-10-06.md, docs/LOCAL-AND-AI-PLAN.md (phase L0)
