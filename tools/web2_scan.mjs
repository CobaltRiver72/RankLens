#!/usr/bin/env node
// Find blog-hosting platforms that are not yet on the Web 2.0 list (src/lib/backlinks/web2Hosts.ts).
//
// Reads every client's links through the read API and groups the linking pages by their host's base domain. A base domain with MANY distinct user
// subdomains (acme.example.com, bob.example.com, ...) and mostly generic anchors ("click here", a bare address) is a blog host. Prints them, with a
// few sample addresses, so a person can look and decide. It changes nothing and spends nothing; adding a host is a one-line edit to the list.
//
//   RANKLENS_URL=https://your-ranklens RANKLENS_TOKEN=<a token with the read scope> node tools/web2_scan.mjs [--min-subdomains 5] [--all]
//
// The token is yours (Imports → API connections → Integration tokens); this script only sends it to RANKLENS_URL.
import { WEB2_HOSTS, hostOfLink, web2Kind } from "../src/lib/backlinks/web2Hosts.ts";

const base = (process.env.RANKLENS_URL || "").replace(/\/+$/, "");
const token = process.env.RANKLENS_TOKEN || "";
const args = process.argv.slice(2);
const min = Number(args[args.indexOf("--min-subdomains") + 1]) || 5;
const showAll = args.includes("--all");
if (!base || !token) {
  console.error("Set RANKLENS_URL and RANKLENS_TOKEN (a read-scope integration token).");
  process.exit(2);
}

const GENERIC = /^(?:|here|click here|click|link|website|web site|site|visit|visit site|visit website|read more|more|learn more|source|this|this site|this link|page|home|homepage|check it out|go|url|https?:\/\/\S+|(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?)$/i;
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu"]);

/** The base domain of a host: last two labels, or three under co.uk / com.au style endings. */
function baseOf(host) {
  const l = host.split(".");
  if (l.length >= 3 && SECOND_LEVEL.has(l[l.length - 2]) && l[l.length - 1].length === 2) return l.slice(-3).join(".");
  return l.slice(-2).join(".");
}

async function get(path) {
  const r = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body?.ok) throw new Error(`${path}: HTTP ${r.status}${body?.message ? ` ${body.message}` : ""}`);
  return body;
}

const stats = new Map();
const clients = (await get("/api/v1/clients?limit=1000")).items;
for (const c of clients) {
  let cursor = null;
  do {
    const page = await get(`/api/v1/clients/${encodeURIComponent(c.id)}/links?includeSpam=1&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    for (const l of page.items) {
      const host = hostOfLink(l.sourceUrl ?? l.sourceDomain);
      if (!host) continue;
      const b = baseOf(host);
      const sub = host.slice(0, host.length - b.length - 1).replace(/^www\.?/, "");
      let s = stats.get(b);
      if (!s) stats.set(b, (s = { base: b, subs: new Set(), links: 0, generic: 0, clients: new Set(), sample: [] }));
      s.links++;
      s.clients.add(c.id);
      if (sub) s.subs.add(sub.split(".").pop());
      if (GENERIC.test(String(l.anchor ?? "").trim())) s.generic++;
      if (sub && s.sample.length < 3 && l.sourceUrl) s.sample.push(l.sourceUrl);
    }
    cursor = page.nextCursor;
  } while (cursor);
}

const rows = [...stats.values()]
  .filter((s) => s.subs.size >= (showAll ? 1 : min))
  .map((s) => ({ ...s, listed: WEB2_HOSTS.includes(s.base) || web2Kind(`x.${s.base}`) === "web2", genericShare: s.links ? s.generic / s.links : 0 }))
  .sort((a, b) => b.subs.size - a.subs.size);
console.log(`${clients.length} clients read. Base domains with at least ${showAll ? 1 : min} distinct user subdomains:\n`);
for (const r of rows) {
  console.log(`${r.listed ? "[listed]    " : "[CANDIDATE] "}${r.base}  subdomains ${r.subs.size}  links ${r.links}  clients ${r.clients.size}  generic anchors ${Math.round(r.genericShare * 100)}%`);
  for (const u of r.sample) console.log(`              ${u}`);
}
console.log(`\nAdd a real blog host to WEB2_HOSTS in src/lib/backlinks/web2Hosts.ts. Look at the samples first: a news site or a directory with many sections is not a blog host.`);
