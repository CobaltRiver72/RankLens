// Preloaded into a throwaway server (NODE_OPTIONS=--import this file): every request to DataForSEO or Ahrefs is answered HERE, in the documented
// shapes, with made-up data, and written to the file named by RESEARCH_FAKE_LOG (one JSON line each: method, url, body), so a test can say what was
// asked, and that a dry run asked nothing. Nothing leaves the machine and nothing can be bought. Any other request goes through unchanged.
import fs from "node:fs";

const real = globalThis.fetch;
const LOG = process.env.RESEARCH_FAKE_LOG;
let units = 1000;
const log = (o) => LOG && fs.appendFileSync(LOG, JSON.stringify(o) + "\n");
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const dfs = (cost, result) => reply({ status_code: 20000, tasks: [{ status_code: 20000, status_message: "Ok.", cost, result: [result] }] });
const monthsBack = (n) => Array.from({ length: n }, (_, k) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - (n - 1 - k));
  return d.toISOString().slice(0, 10);
});

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const isDfs = url.startsWith("https://api.dataforseo.com/");
  const isAhrefs = url.startsWith("https://api.ahrefs.com/");
  if (!isDfs && !isAhrefs) return real(input, init);
  const method = String(init?.method ?? "GET").toUpperCase();
  let body = null;
  try {
    body = init?.body ? JSON.parse(init.body)[0] : null;
  } catch {}
  log({ method, url, body });
  if (isDfs) {
    if (url.includes("/appendix/user_data")) return reply({ tasks: [{ result: [{ money: { balance: 40 } }] }] });
    if (url.includes("/ranked_keywords/live")) {
      const t = body.target;
      return dfs(0.0132, { total_count: 2, items: [
        { keyword_data: { keyword: `ceramic coating near me`, keyword_info: { search_volume: 5400, cpc: 4.1 } }, ranked_serp_element: { serp_item: { rank_group: 2, url: `https://${t}/ceramic-coating/`, etv: 300 } } },
        { keyword_data: { keyword: `car wrap naples`, keyword_info: { search_volume: 700, cpc: 2 } }, ranked_serp_element: { serp_item: { rank_group: 7, url: `https://${t}/wraps/`, etv: 20 } } },
      ] });
    }
    if (url.includes("/backlinks/backlinks/live")) {
      return dfs(0.0242, { total_count: 4, items: [
        { url_from: "https://naples-blog.invalid/best-shops", url_to: `https://${body.target}/ceramic-coating-naples-fl/`, url_to_status_code: 404, anchor: "ceramic coating in Naples", domain_from: "naples-blog.invalid", first_seen: "2025-03-01 00:00:00 +00:00" },
        { url_from: "https://local-news.invalid/story", url_to: `https://${body.target}/ceramic-coating-naples-fl/`, url_to_status_code: 404, anchor: "Research Detailer", domain_from: "local-news.invalid", first_seen: "2025-05-01 00:00:00 +00:00" },
        { url_from: "https://dir.invalid/listing", url_to: `https://${body.target}/old-unknown-page/`, url_to_status_code: 410, anchor: "click here", domain_from: "dir.invalid", first_seen: "2024-01-01 00:00:00 +00:00" },
        { url_from: "https://flaky.invalid/x", url_to: `https://${body.target}/flaky/`, url_to_status_code: 503, anchor: "x", domain_from: "flaky.invalid", first_seen: "2025-01-01 00:00:00 +00:00" },
      ] });
    }
    return reply({ status_code: 40400, status_message: "Not found in the fake." }, 404);
  }
  // Ahrefs
  if (url.includes("/subscription-info/limits-and-usage")) return reply({ limits_and_usage: { units_usage_api_key: units, units_limit_api_key: 100000 } });
  units += 50; // every site-explorer request is charged its minimum
  const dates = monthsBack(3);
  if (url.includes("/top-pages")) return reply({ pages: [{ url: "https://rival-one.invalid/ceramic-coating/", sum_traffic: 640, keywords: 95, top_keyword: "ceramic coating near me", top_keyword_best_position: 2, top_keyword_volume: 5400, value: 120000 }, { url: "https://rival-one.invalid/blog/ppf-cost/", sum_traffic: 210, keywords: 30, top_keyword: "ppf cost", top_keyword_best_position: 5, top_keyword_volume: 1000, value: 20000 }] });
  if (url.includes("/domain-rating-history")) return reply({ domain_ratings: dates.map((date, i) => ({ date, domain_rating: 20 + i })) });
  if (url.includes("/metrics-history")) return reply({ metrics: dates.map((date, i) => ({ date, org_traffic: 300 + i * 10, paid_traffic: 0, org_cost: 0, paid_cost: 0 })) });
  if (url.includes("/refdomains-history")) return reply({ refdomains: dates.map((date, i) => ({ date, refdomains: 50 + i })) });
  return reply({ error: "Not found in the fake." }, 404);
};
