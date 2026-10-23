// A fake DataForSEO for the onboarding acceptance check: Google rank checks (organic and Maps, including the grid's per-point checks),
// Business Data (profile, reviews, posts) and Google Ads search volumes, in the documented shapes, plus the AI answers of
// test/lib/fakeDataforseo.mjs. Every post is counted with what it cost and when, so a test can prove nothing was bought before a yes.
import { startFakeDataforseo } from "./fakeDataforseo.mjs";

const hash = (s) => [...String(s)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
const ok = (extra = {}) => ({ status_code: 20000, status_message: "Ok.", ...extra });

/** What a rank check costs on the standard queue, as the app's own price table says ($0.0006 per 10 results). */
const SERP_COST = (depth) => +(0.0006 * Math.ceil((depth || 20) / 10)).toFixed(4);

/**
 * @param {{ domain: string, name: string, found?: (keyword: string, device: string) => number | null }} o
 * `found` says where the client ranks for a keyword on a device (null = not in the results): the test decides who passes the live check.
 */
export async function startPipelineFake(o) {
  const tasks = new Map();
  const spend = { posts: [], usd: 0, byKind: {}, unknown: [] };
  let seq = 0;
  const post = (kind, body, cost) => {
    const id = `t${++seq}-${kind}`;
    tasks.set(id, { kind, body });
    spend.posts.push({ seq, kind, id, cost, keyword: body.keyword, at: Date.now() });
    spend.usd = +(spend.usd + cost).toFixed(6);
    spend.byKind[kind] = +((spend.byKind[kind] ?? 0) + cost).toFixed(6);
    return { id, status_code: 20100, status_message: "Task Created.", cost, data: body };
  };
  const biz = (n) => ({ type: "maps_search", rank_group: n, rank_absolute: n, title: `Rival ${n}`, domain: `rival${n}.example`, url: `https://rival${n}.example/`, cid: `90000${n}`, place_id: `pl${n}`, latitude: 34.02 + n / 1000, longitude: -84.36, address: `${n} Main St`, category: "Car detailing service", phone: `+1404555010${n}`, rating: { value: 4.5, votes_count: 20 + n }, is_claimed: true, total_photos: 10 });
  const own = (n) => ({ type: "maps_search", rank_group: n, rank_absolute: n, title: o.name, domain: o.domain, url: `https://${o.domain}/`, cid: "800001", place_id: "plown", latitude: 34.0233, longitude: -84.3617, address: "1 Shop Rd, Roswell, GA", category: "Car detailing service", phone: "+14045550100", rating: { value: 4.8, votes_count: 41 }, is_claimed: true, total_photos: 30 });

  const extra = (req, url, buf) => {
    const p = url.pathname;
    let body = [];
    try {
      body = buf.length ? JSON.parse(buf.toString()) : [];
    } catch {
      body = [];
    }
    // --- rank checks: organic, maps -----------------------------------------------------------------------------------------------------
    const isAiOverview = Array.isArray(body) && body.some((b) => b?.load_async_ai_overview);
    let m = /^\/v3\/serp\/google\/(organic|maps|local_finder)\/task_post$/.exec(p);
    if (req.method === "POST" && m && !isAiOverview) {
      const family = m[1];
      return { body: ok({ tasks: body.map((b) => post(family, b, family === "organic" ? SERP_COST(b.depth) : 0.0006)) }) };
    }
    m = /^\/v3\/serp\/google\/(organic|maps|local_finder)\/task_get\/advanced\/(.+)$/.exec(p);
    if (req.method === "GET" && m && tasks.has(m[2])) {
      const t = tasks.get(m[2]);
      const kw = String(t.body.keyword ?? "");
      const device = t.body.device === "mobile" ? "mobile" : "desktop";
      let items;
      if (t.kind === "organic") {
        const rank = o.found ? o.found(kw, device) : null;
        items = [{ type: "organic", rank_group: 1, rank_absolute: 1, domain: "yelp.com", url: "https://yelp.com/x", title: "Yelp" }];
        for (let i = 2; i <= Math.min(Number(t.body.depth) || 20, 60); i++) items.push({ type: "organic", rank_group: i, rank_absolute: i, domain: `rival${i}.example`, url: `https://rival${i}.example/`, title: `Rival ${i}` });
        if (rank) items.splice(rank - 1, 1, { type: "organic", rank_group: rank, rank_absolute: rank, domain: o.domain, url: `https://${o.domain}/service-areas/`, title: o.name });
        items = items.map((it, i) => ({ ...it, rank_group: i + 1, rank_absolute: i + 1 }));
        items.push({ type: "local_pack", rank_group: 1, title: "Rival 1", domain: "rival1.example" }, { type: "local_pack", rank_group: 2, title: o.name, domain: o.domain });
      } else {
        // The map pack's top 10 (and every grid point): the client is among them for most keywords; "ppf" ones have only a few businesses (thin).
        const thin = /^ppf alpharetta/i.test(kw);
        const n = thin ? 3 : 20;
        items = Array.from({ length: n }, (_, i) => biz(i + 1));
        if (!thin) items.splice(2, 0, own(3));
        items = items.map((it, i) => ({ ...it, rank_group: i + 1, rank_absolute: i + 1 }));
      }
      return { body: ok({ tasks: [{ id: m[2], status_code: 20000, status_message: "Ok.", result: [{ keyword: kw, se_results_count: 200000, check_url: `https://www.google.com/search?q=${encodeURIComponent(kw)}`, items }], data: t.body }] }) };
    }
    // --- Business Data ------------------------------------------------------------------------------------------------------------------
    m = /^\/v3\/business_data\/google\/(my_business_info|reviews|my_business_updates|extended_reviews)\/task_post$/.exec(p);
    if (req.method === "POST" && m) return { body: ok({ tasks: body.map((b) => post(`biz-${m[1]}`, b, m[1] === "my_business_info" ? 0.0015 : 0.0015)) }) };
    m = /^\/v3\/business_data\/google\/(my_business_info|reviews|my_business_updates|extended_reviews)\/task_get\/(.+)$/.exec(p);
    if (req.method === "GET" && m && tasks.has(m[2])) {
      const t = tasks.get(m[2]);
      const cid = String(t.body.keyword ?? "").replace(/^cid:/, "");
      let items;
      if (m[1] === "my_business_info") items = [{ type: "google_business_info", cid, title: cid === "800001" ? o.name : `Rival ${cid}`, category: "Car detailing service", additional_categories: ["Window tinting service"], rating: { value: 4.7, votes_count: 33 }, total_photos: 25, is_claimed: true, phone: "+14045550100", url: `https://${o.domain}/`, address: "1 Shop Rd", description: "Tint and coatings." }];
      else if (m[1] === "reviews") items = [{ type: "google_reviews_search", review_id: `r-${cid}-1`, rating: { value: 5 }, review_text: "Great job.", timestamp: "2026-10-01 12:00:00 +00:00", profile_name: "A Customer", owner_answer: "Thank you!" }];
      else if (m[1] === "my_business_updates") items = [{ type: "google_business_update", post_id: `p-${cid}-1`, post_text: "New film in.", timestamp: "2026-10-02 12:00:00 +00:00", url: "https://example/p" }];
      else items = [];
      return { body: ok({ tasks: [{ id: m[2], status_code: 20000, status_message: "Ok.", result: [{ items }] }] }) };
    }
    // --- Google Ads volumes -------------------------------------------------------------------------------------------------------------
    if (req.method === "POST" && p === "/v3/keywords_data/google_ads/search_volume/task_post") return { body: ok({ tasks: body.map((b) => post("volumes", b, 0.06)) }) };
    m = /^\/v3\/keywords_data\/google_ads\/search_volume\/task_get\/(.+)$/.exec(p);
    if (req.method === "GET" && m && tasks.has(m[1])) {
      const t = tasks.get(m[1]);
      const kws = Array.isArray(t.body.keywords) ? t.body.keywords : [];
      return { body: ok({ tasks: [{ id: m[1], status_code: 20000, status_message: "Ok.", result: kws.map((k) => ({ keyword: k, search_volume: 50 + (hash(k) % 900), cpc: 3.2, competition: "MEDIUM", low_top_of_page_bid: 1.1, high_top_of_page_bid: 5.2, monthly_searches: [] })) }] }) };
    }
    if (req.method === "GET" && p === "/v3/keywords_data/google_ads/locations/us")
      return { body: ok({ tasks: [{ status_code: 20000, result: [{ location_code: 2840, location_name: "United States", location_type: "Country" }, { location_code: 21138, location_name: "Georgia,United States", location_code_parent: 2840, location_type: "State" }, ...["Alpharetta", "Roswell", "Canton"].map((c, i) => ({ location_code: 1015000 + i, location_name: `${c},Georgia,United States`, location_code_parent: 21138, location_type: "City" }))] }] }) };
    if (req.method === "GET" && p === "/v3/serp/google/locations/us") return { body: ok({ tasks: [{ status_code: 20000, result: [] }] }) };
    if (req.method === "POST" && p === "/v3/serp/screenshot") return { body: ok({ tasks: [{ status_code: 20000, result: [{ items: [] }] }] }) };
    // Anything else that is not the AI tracker's: remember it, so a missing stand-in shows up in the test, not as a silent failure.
    if (!/\/ai_optimization\/|\/serp\/google\/organic\/|\/serp\/bing\/|\/serp\/google\/ai_mode\/|\/llm_responses\/|\/llm_mentions\//.test(p)) {
      spend.unknown.push(`${req.method} ${p}`);
      return { code: 404, body: { status_code: 40400, status_message: "not found" } };
    }
    return null;
  };

  const fake = await startFakeDataforseo({ extra });
  return {
    ...fake,
    spend,
    /** Every dollar the fake took: the rank/maps/biz/volume posts, plus the AI tracker's. */
    totalUsd: () => +(spend.usd + fake.log.spentUsd).toFixed(6),
    postsAfter: (seq) => spend.posts.filter((x) => x.seq > seq).length,
    lastSeq: () => seq,
  };
}
