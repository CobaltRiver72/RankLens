# DataForSEO: what's possible for local SEO (research, 2026-10-06)

This is read from DataForSEO's docs, help center and pricing pages. No paid calls were made. Prices are list prices,
standard queue, USD. "Unconfirmed" means the docs didn't say clearly; test it in the **free sandbox**
(`https://sandbox.dataforseo.com/v3/`: same request and response shape, dummy data) before any paid check.

## 1. What we get wrong or leave on the table today

- **Location is a city name only.**
  - Organic accepts `location_coordinate = "lat,lng,radius"`, up to 7 decimals. The radius **really is in mm**:
    199–199,999 mm, i.e. 0.2 m to 200 m. It's an exact point, not an area.
  - Maps and Local Finder take `"lat,lng,zoom"` instead (Maps 3z–21z, default 17z; Local Finder 4z–18z).
  - `location_code` (free list: `GET /v3/serp/google/locations/us`) is the safe fallback to typed names.
- **The proof is thrown away.**
  - Every result has `check_url`: a Google URL with the same settings, to open in incognito and compare.
  - The task's `data` echoes the location, language, device and domain it was asked.
  - We should save all of it and flag mismatches.
- **Maps is billed per 100 results**, so depth 100 costs the same as depth 20 ($0.0006). We use depth 20 and get
  fewer competitors for the same price.
- **Maps `search_places`** (default true) "might interfere with local-intent queries". Test `false` on "near me"
  keywords.
- **Maps items already carry GBP data:**
  - `latitude`, `longitude`, `cid`, `place_id`;
  - `category`, `additional_categories`, `category_ids`;
  - `rating` + `votes_count` + `rating_distribution`, `total_photos`, `is_claimed`;
  - `work_hours`, `price_level`, `local_justifications`.

  We store only part of it. That's a free GBP comparison.
- **Organic advanced results also carry, for free:**
  - `local_pack` (with `cid`);
  - `local_services` (Local Services Ads);
  - `ai_overview` (with `references` = the sites it cites);
  - `people_also_ask`, `discussions_and_forums`, `google_reviews`.

  `load_async_ai_overview` (+$0.0006) loads AI Overviews that appear late.

## 2. Local search results (SERP API)

| Endpoint | What | Price |
|---|---|---|
| Organic `/serp/google/organic` | per SERP of 10 results; depth 20 = 2 SERPs | $0.0006 (priority $0.0012, live $0.002) |
| Maps `/serp/google/maps` | per 100 results; full GBP-ish fields per listing | $0.0006 |
| Local Finder `/serp/google/local_finder` | the "More places" list behind the 3-pack (ranks differ from Maps); fields like `local_pack`, match on `cid` | $0.0006 per 10 (whether 20 is 1 or 2 charges is unconfirmed) |
| AI Mode `/serp/google/ai_mode` | AI Mode answer + references | $0.0012 |
| Screenshot `/serp/screenshot` | image of a stored SERP (image URL lasts 1 day, so copy to R2) | $0.004 |
| Autocomplete | suggestions | $0.0006 |

**Geogrid:** DataForSEO's own how-to: one Maps task per grid point, posted 100 per POST. 7×7 = 49 × $0.0006 =
$0.029 per keyword per scan.

**Delivery:**
- Up to 100 tasks per POST; 2,000 calls a minute.
- `pingback_url` / `postback_url` instead of polling.
- Results are kept 30 days (HTML 7 days); re-fetching them is free.
- Standard takes ~5 min (up to 45); priority ~1 min.

## 3. Google Business Profile data (Business Data API)

| Endpoint | What | Price |
|---|---|---|
| `my_business_info` (task / live) | full profile: categories, attributes (available/unavailable), hours, `rating_distribution`, `place_topics` (review keywords with counts), `popular_times`, `total_photos`, `is_claimed`, services with prices, description, `check_url` | $0.0015 (live $0.0054) |
| `my_business_updates` (task) | GBP posts: text, date, images, links | $0.0015 + $0.00075 per 10 |
| `reviews` (task only) | `sort_by=newest`; text, rating, timestamp, reviewer, **`owner_answer` + `owner_timestamp`**, `review_highlights` | $0.00075 per 10 reviews |
| `extended_reviews` | Google + reviews Google shows from Yelp/Trustpilot/Tripadvisor | $0.0015 per 20 (by cid) |
| `questions_and_answers` | **dead:** Google removed Q&A from Maps (Nov–Dec 2025) | (don't build) |
| Business Listings `search` (live) | database of Google businesses; filter by categories, `location_coordinate` "lat,lng,**km**", rating, is_claimed; `first_seen` = new shops | $0.012 per call + $0.00036 per business |
| Business Listings `categories_aggregation` | top categories, attributes and review topics in an area | same |
| Business Listings `categories` | the category list | free |

**Notes:**
- Identify a business by `cid` / `place_id`; we already get them from Maps.
- Trustpilot and Tripadvisor have their own endpoints. There is no Yelp endpoint.
- The Social Media API was retired (2026-09-16).
- There is no sentiment endpoint: use `place_topics`, `review_highlights`, or our own LLM over the review text.

## 4. Keywords, AI answers, everything else

**Keywords Data**
- Google Ads `search_volume`: **city-level volume works** (look up the city code free in `/keywords_data/google_ads/locations/us`).
  - Up to 1,000 keywords per task, $0.06 per task (standard, 1–3 h).
  - Small cities can be null; fall back to the state.
  - `location_coordinate` gives country data, not a radius.
- `keywords_for_site` / `keywords_for_keywords`: keyword discovery ($0.06).
- `ad_traffic_by_keywords`: clicks × CPC = a dollar value per ranking ($0.06).
- Google Trends: US subregions = states ($0.0027).

**Labs**
- **US-wide only (country is the only location)**, refreshed weekly.
- Good for keyword discovery, competitor keyword footprints (`ranked_keywords`, `domain_intersection`) and
  `serp_competitors`. **Never local rank truth.**
- $0.012 + $0.00012 per row.

**AI Optimization**
- **LLM Scraper:** ChatGPT / Gemini / Perplexity real consumer answers with citations and brand entities.
  - $0.0012 per prompt.
  - Country only, so put the city in the prompt ("best ceramic coating in Naples FL").
- **LLM Responses:** model APIs with `web_search_city` (ChatGPT confirmed); $0.0006 + the model's token cost.
- **LLM Mentions:** a database; **$100/month subscription**; thin for small local shops. Skip for now.

**Backlinks extras (on the plan we already pay for)**
- `domain_intersection`: a link gap across up to 20 competitors in one call.
- `bulk_ranks` / `bulk_spam_score`: up to 1,000 domains per call.
- `timeseries_new_lost_summary`: new and lost links over time.

**Content Analysis** `search`
- Brand mentions across the web, with sentiment. $0.024 + $0.000036 per row.
- It doesn't say whether a mention links: diff it against our backlinks to find unlinked mentions.

**On-Page**
- `instant_pages` / `content_parsing`: page checks and parsed content. $0.00015–0.005 per page.

**General**
- Pay as you go; $50 minimum top-up.
- Free endpoints: every locations/languages list, and `/appendix/user_data` (balance and limits).

## 5. Ideas, with monthly cost for one client (16 keywords)

| # | Idea | Built on | ≈ per month |
|---|---|---|---|
| 1 | Exact-point checks + saved proof (`check_url`, echo) + mismatch = suspect | organic/maps `location_coordinate` | $0 extra |
| 2 | Maps depth 20 → 100 (more competitors, same price) | maps | $0 extra |
| 3 | **Local grid heatmap** (BrightLocal-style): rank per point, average rank, share of top 3, who owns each area | maps × grid points | 7×7 weekly ≈ $2.00; 5×5 weekly ≈ $1.00; daily ≈ $14 |
| 4 | GBP gap vs map competitors: categories, reviews, rating spread, photos, claimed, hours | maps items (already paid) | $0 |
| 5 | GBP change log (daily diff of client + top competitors' profiles), feeding the SERP change log | `my_business_info` | ≈ $0.27 |
| 6 | Review velocity + owner response rate and speed; "unanswered reviews" list | `reviews` newest | ≈ $0.05 |
| 7 | Competitor GBP post cadence | `my_business_updates` | ≈ $0.06 |
| 8 | Every competing shop in a radius + new shops alert | Business Listings | ≈ $0.05 monthly |
| 9 | Review topics → page content and GBP services | `place_topics`, review text | ≈ $0.25 once |
| 10 | Local Finder rank (a separate ranking from Maps and the pack) | local_finder | ≈ $0.30–0.60 |
| 11 | AI Overview presence and citations per keyword | organic `ai_overview` (+async) | ≈ $0.29 |
| 12 | AI answer visibility (ChatGPT / Gemini / Perplexity, city in prompt) | LLM Scraper, 20 prompts × 3, weekly | ≈ $0.30 |
| 13 | Local Services Ads watch | organic `local_services` | $0 |
| 14 | City-level search volume to weight keywords; $ value of a ranking | Google Ads search_volume, ad_traffic | ≈ $0.25 |
| 15 | Link gap in one call; authority strip for competitors | Backlinks `domain_intersection`, bulk_ranks | ≈ $0.07 |
| 16 | Unlinked brand mentions for outreach | Content Analysis | ≈ $0.03 |
| 17 | Screenshots of the SERP for client reports (archived to R2) | screenshot | ≈ $0.06 |

All of it for one client costs about **$4–5 a month** (most of it the weekly grid), so about **$160–200 a month for
40 clients**. Today's daily organic + maps checks run about $1.15 per client.

## 6. AI platforms in detail (deep read, 2026-10-06)

**LLM Scraper: the real consumer app** (ChatGPT, Gemini only)
- `keyword` up to 2,000 characters. Location and language required: country-level lists (Gemini 213 entries).
  **Gemini also takes `location_coordinate` "lat,lng,radius(mm)"**; ChatGPT doesn't.
- **ChatGPT:**
  - `force_web_search` (citations still not guaranteed), `expand_citations`;
  - returns `model`, `check_url`, `markdown`, `chat_gpt_local_businesses` (address, phone, rating), `sources[]`,
    `search_results[]`, `fan_out_queries`, `brand_entities`.
- **Gemini:** returns markdown and sources only.
- Price: $0.0012 standard, $0.0024 priority, $0.004 live. 100 tasks per POST.

**LLM Responses: the official model APIs** (ChatGPT, Claude, Gemini, Perplexity)
- `user_prompt` up to 500 characters, `model_name`, `max_output_tokens`, `temperature`, `system_message`.
- **Location:**
  - `web_search_city` on **ChatGPT and Claude only**;
  - Perplexity has the country only;
  - Gemini has no location.
- Returns text, `annotations` (citations), `fan_out_queries`, tokens, `money_spent`.
- **Price:**
  - live: $0.0006 + the provider's tokens and web-search fee;
  - standard: $0.0002 + a $0.01 prepay, refunded the difference, up to 72 h.
- Claude models include Haiku 4.5, Sonnet 5, Opus 5 (free `models` list). Perplexity: sonar, sonar-pro.
- 30 concurrent live tasks per platform.

**LLM Mentions: a database**
- Google AI Overviews (~359M prompts) and ChatGPT (~27.6M, US/English only). Country-level, monthly history from
  August 2025.
- `search_mentions` by domain or keyword (scope: answer / sources / brand entities / fan-out); `top_mentioned_domains`
  and `top_mentioned_pages` (where AI's citations come from).
- **Pay-as-you-go since 2026-07-01** (the $100/month commitment was removed): $0.1 per request + $0.001 per row.

**AI Keyword Data:** "AI search volume" from People Also Ask stats, country only. $0.01 per task + $0.0001 per keyword.

**AI in the SERP API**
- **Google AI Overview:** the `ai_overview` item (references: source, domain, url). `load_async_ai_overview` adds one
  base price.
- **Google AI Mode:** `/serp/google/ai_mode`, keyword up to 700 characters, coordinate + zoom, references.
  $0.0012 standard.
- **Bing Copilot search summary:** the `ai_overview` item on Bing organic. $0.0006.

**Not offered:** Grok, Meta AI, DeepSeek, Copilot chat, a Claude consumer scrape, a Perplexity consumer scrape.

**Variance:** "the same prompt run twice rarely returns the same answer" (DataForSEO help center). There's no
sampling guidance, so we use 3 samples on the LLMs.

**Sandbox:** the AI overview page says free sandbox testing is available. Per-endpoint coverage is unconfirmed. The
`locations`, `languages` and `models` endpoints are free anyway.
