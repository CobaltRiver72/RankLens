// Serper.dev index-check provider.
//
// One POST to https://google.serper.dev/search per item with a `site:<url>`
// query; a page is "indexed" when an organic result link normalizes to it.
// Every field access is guarded against the response shape.

import { normalizeUrl } from "../checks.mjs";

const ENDPOINT = "https://google.serper.dev/search";

function errResult(item, error) {
  return {
    id: item.id,
    pageUrl: item.pageUrl,
    checkedAt: Date.now(),
    status: "error",
    queriesUsed: 1,
    error: String(error),
  };
}

async function searchOne(item, apiKey, location, language, signal) {
  const body = { q: "site:" + String(item.pageUrl) };
  if (location) body.location = location;
  if (language) body.hl = language;

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "X-API-KEY": apiKey, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  let json = null;
  try {
    json = await res.json();
  } catch {
    /* handled below */
  }
  if (!res.ok) {
    const msg = json?.message || `HTTP ${res.status}`;
    throw new Error(`Serper search failed: ${msg}`);
  }

  const organic = Array.isArray(json?.organic) ? json.organic : [];
  const key = normalizeUrl(item.pageUrl);
  let matched;
  for (const r of organic) {
    const url = r?.link || r?.url;
    if (!url) continue;
    if (key && normalizeUrl(url) === key) {
      matched = url;
      break;
    }
  }

  const out = {
    id: item.id,
    pageUrl: item.pageUrl,
    checkedAt: Date.now(),
    status: matched ? "indexed" : "not_found",
    queriesUsed: 1,
  };
  if (matched) out.matchedUrl = matched;
  return out;
}

/**
 * @param {{id:string,pageUrl:string}[]} items
 * @param {{apiKey?:string,location?:string,language?:string}} opts
 * @param {(r:object)=>void} [onResult] called as each result is produced
 * @returns {Promise<object[]>} IndexCheckResult[]
 */
export async function indexCheck(items, opts = {}, onResult) {
  const { apiKey, location, language, signal } = opts;
  if (!apiKey) {
    throw new Error("Serper requires an apiKey.");
  }
  const results = [];
  for (const item of items) {
    if (signal?.aborted) break;
    let r;
    try {
      r = await searchOne(item, apiKey, location, language, signal);
    } catch (e) {
      r = errResult(item, e?.message || e);
    }
    results.push(r);
    if (onResult) onResult(r);
  }
  return results;
}
