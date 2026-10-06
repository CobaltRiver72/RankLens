// Turn a place name into a point ("Estero, FL" → 26.43,-81.81), for a keyword that is checked from another city's
// center (docs/LOCAL-AND-AI-PLAN.md, phase L0). OpenStreetMap's Nominatim: free, no key. Its usage rules are kept: one
// request a second at most, an identifying User-Agent, and results remembered so the same name is never asked twice.
// Nothing here spends money; nothing here is sent but the place name the user typed.

import { validPoint } from "../src/lib/serp/point.ts";

const BASE = "https://nominatim.openstreetmap.org/search";
const UA = "RankLens/1.0 (local SEO tool; one lookup per city the user picks)";
const MIN_GAP_MS = 1100;

/**
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, sleep?: (ms: number) => Promise<void> }} [o]
 */
export function createGeocoder({ fetchImpl = globalThis.fetch, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const memory = new Map();
  let last = 0;
  let chain = Promise.resolve();

  async function lookup(q) {
    const wait = last + MIN_GAP_MS - now();
    if (wait > 0) await sleep(wait);
    last = now();
    const url = `${BASE}?format=jsonv2&limit=3&countrycodes=us&addressdetails=0&q=${encodeURIComponent(q)}`;
    const res = await fetchImpl(url, { headers: { "user-agent": UA, accept: "application/json" } });
    if (!res.ok) throw new Error(`the map service answered HTTP ${res.status}`);
    const rows = await res.json();
    return (Array.isArray(rows) ? rows : [])
      .map((r) => {
        const p = validPoint(Number(r.lat), Number(r.lon));
        return p ? { ...p, label: String(r.display_name ?? q).split(",").slice(0, 3).join(",").trim() } : null;
      })
      .filter(Boolean);
  }

  return {
    /** Up to 3 matches for a place name, best first. Throws when the service is unreachable. */
    search(q) {
      const key = String(q ?? "").trim().toLowerCase().replace(/\s+/g, " ");
      if (key.length < 3 || key.length > 120) return Promise.resolve([]);
      if (memory.has(key)) return Promise.resolve(memory.get(key));
      const run = chain.then(() => lookup(key));
      chain = run.catch(() => {});
      return run.then((r) => {
        if (r.length) memory.set(key, r);
        return r;
      });
    },
  };
}
