// Preloaded into a throwaway server (NODE_OPTIONS=--import this file): every request to DataForSEO is answered HERE, in the documented Business Data
// shapes, with made-up data, and written to the file named by GBPX_FAKE_LOG (one JSON line each: method, url, body), so a test can say what was asked
// and that a dry run asked nothing. Nothing leaves the machine and nothing can be bought. Any other request goes through unchanged.
import fs from "node:fs";

const real = globalThis.fetch;
const LOG = process.env.GBPX_FAKE_LOG;
const log = (o) => LOG && fs.appendFileSync(LOG, JSON.stringify(o) + "\n");
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const COST = { extended_reviews: 0.003, my_business_info: 0.0015, reviews: 0.0225, my_business_updates: 0.00375 };
const ITEMS = {
  extended_reviews: (cid) => [
    { type: "google_extended_reviews_search", review_id: `${cid}-y1`, source: { title: "Yelp", domain: "www.yelp.com" }, rating: { value: 5 }, timestamp: "2026-09-01 12:00:00 +00:00", review_text: "Great", profile_name: "Y" },
    { type: "google_extended_reviews_search", review_id: `${cid}-y2`, source: { title: "Yelp", domain: "www.yelp.com" }, rating: { value: 3 }, timestamp: "2026-08-01 12:00:00 +00:00", review_text: "Fine", profile_name: "Z" },
    { type: "google_extended_reviews_search", review_id: `${cid}-g1`, source: { title: "Google", domain: "google.com" }, rating: { value: 5 }, timestamp: "2026-09-20 12:00:00 +00:00", review_text: "G", profile_name: "G" },
  ],
  my_business_info: (cid) => [{ type: "google_business_info", cid, title: `Shop ${cid}`, category: "Auto detailing service", additional_categories: ["Car wash"], total_photos: 90, description: "x".repeat(300), rating: { value: 4.8, votes_count: 120 } }],
  reviews: (cid) => [{ type: "google_reviews_search", review_id: `${cid}-r1`, rating: { value: 5 }, review_text: "Clear bra in Estero", timestamp: "2026-10-10 10:00:00 +00:00", profile_name: "A" }],
  my_business_updates: (cid) => [{ type: "google_business_update", post_text: "Hello", timestamp: "2026-10-12 09:00:00 +00:00", post_id: `${cid}-p1` }],
};
const cidOf = new Map();

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.startsWith("https://api.dataforseo.com/")) return real(input, init);
  const method = String(init?.method ?? "GET").toUpperCase();
  let body = null;
  try {
    body = init?.body ? JSON.parse(init.body) : null;
  } catch {}
  log({ method, url, body });
  if (url.includes("/appendix/user_data")) return reply({ tasks: [{ result: [{ money: { balance: 40 } }] }] });
  const post = /\/business_data\/google\/(\w+)\/task_post$/.exec(url);
  if (post) {
    const fam = post[1];
    return reply({ status_code: 20000, tasks: body.map((t, i) => { const id = `${fam}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`; cidOf.set(id, String(t.cid ?? String(t.keyword).replace("cid:", ""))); return { id, status_code: 20100, cost: COST[fam] ?? 0.001 }; }) });
  }
  const get = /\/business_data\/google\/(\w+)\/task_get\/(.+)$/.exec(url);
  if (get) return reply({ status_code: 20000, tasks: [{ id: get[2], status_code: 20000, cost: 0, result: [{ items: ITEMS[get[1]]?.(cidOf.get(get[2]) ?? "x") ?? [] }] }] });
  return reply({ status_code: 40400, status_message: "Not found in the fake." }, 404);
};
