import { PUBLICATION_STATE_VERSION, publicationStateOfRow, publicationStatusLabel } from "../src/lib/pr/syndicationRows.ts";
import { pointsToOf } from "../src/lib/linkplan/gbpListing.ts";
import { eligibleLatest } from "./eligibleLatest.mjs";
// ---------------------------------------------------------------------------
// The read API (docs/LINKMAP-API-CONTRACT.md §3 and §7): everything LinkMap needs to read, scope `read`.
//
//   GET /api/v1/clients
//   GET /api/v1/clients/:id/pages[?url=]          GET /api/v1/clients/:id/keywords
//   GET /api/v1/clients/:id/links[?page=&includeSpam=1]
//   GET /api/v1/clients/:id/placements[?status=&since=&itemId=]   (itemId: one Link Plan item with its article, §15.2)
//   GET /api/v1/clients/:id/prs                   GET /api/v1/clients/:id/serp[?keyword=&kind=&from=&to=]
//   GET /api/v1/clients/:id/competitors           GET /api/v1/clients/:id/what-it-takes?keyword=
//   GET /api/v1/clients/:id/gbp                   GET /api/v1/clients/:id/gbp/changes[?from=&to=]
//   GET /api/v1/clients/:id/grid[?keyword=]       GET /api/v1/clients/:id/area[?newOnly=1]
//   GET /api/v1/clients/:id/volumes
//   GET /api/v1/clients/:id/gsc/pages             GET /api/v1/clients/:id/gsc/page?url=      (Search Console per page, §10.1)
//
// NOTHING HERE SPENDS and nothing writes. Rows come from the vault's tables in-process (a few tables, byte-sliced, never the
// whole vault) and from the market store. The two reads that need the app's own reconciliation and spam rules (links and
// what-it-takes) call THE SAME functions the MCP tools use (mcp/anchors.mjs, mcp/tools/competitorBacklinks.mjs), through an
// in-process transport, so the numbers cannot differ from what the app and Claude show. RankLens is the one place that
// computes "links needed"; LinkMap reads it.
//
// Every response: { ok, schemaVersion: 1, client: {id, name, domain}, asOf, ... }. Lists are paged (cursor, limit ≤ 1000).
// Article and version text are capped at 200 KB each, with a `truncated` flag. Spam-quarantined referring domains are left
// out unless includeSpam=1. Errors carry no client data.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { positionOf } from "../src/lib/rank/competitors.ts";
import { guardPayload } from "./lmGuard.mjs";
import { buildCompetitorView, mapsPositionOf } from "../src/lib/market/competitorsView.ts";
import { canonicalUrlKey, lenientUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { linksWithQuarantine, anchorClassifier } from "../mcp/anchors.mjs";
import { backlinkRev } from "../mcp/linkRows.mjs";
import { computeWhatItTakes } from "../mcp/tools/competitorBacklinks.mjs";
import { __splitByProject } from "../mcp/vaultSource.mjs";
import { gbpCompare } from "./gbpTracker.mjs";
import { scanSummary } from "./gridScanner.mjs";
import { gridFamily, importLabel } from "../src/lib/grid/import.ts";
import { areaView } from "./areaShops.mjs";
import { areaLabel, worthPerMonth } from "../src/lib/volumes/volumes.ts";
import { clientMetrics, deltaOf } from "../src/lib/grid/metrics.ts";
import { gridConfigOut } from "../src/lib/grid/schedule.ts";
import { confirmedHome } from "../src/lib/serp/point.ts";
import { clearTableCache, readTables } from "../mcp/vaultWrite.mjs";
import { coverageOf, pageDetail, pagesReport } from "./gscPages.mjs";
import { foldKey } from "../src/lib/gsc/pageWindows.ts";
import { web2Kind } from "../src/lib/backlinks/web2Hosts.ts";
import { pageOf } from "./v1Paging.mjs";
import { noResultsPageText } from "../src/lib/grid/noResults.ts";

const SCHEMA_VERSION = 1;
const TEXT_CAP = 200 * 1024;

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** The shop pin as the API shows it: whether the USER confirmed it is part of the answer (checks run from it only then). */
const homePointOut = (h) => ({
  lat: h.lat,
  lng: h.lng,
  ...(h.title ? { title: h.title } : {}),
  ...(h.address ? { address: h.address } : {}),
  ...(h.cid ? { cid: h.cid } : {}),
  ...(h.placeId ? { placeId: h.placeId } : {}),
  source: h.source === "gbp" ? "gbp" : "manual",
  confirmed: !!h.confirmedAt,
  ...(h.confirmedAt ? { confirmedAt: iso(h.confirmedAt) } : {}),
});

/** Cap text at 200 KB (bytes), saying so. */
export function capText(text) {
  const t = String(text ?? "");
  if (Buffer.byteLength(t) <= TEXT_CAP) return { text: t, truncated: false };
  let cut = t.slice(0, TEXT_CAP);
  while (Buffer.byteLength(cut) > TEXT_CAP) cut = cut.slice(0, -1024);
  return { text: cut, truncated: true };
}

/** A page of a list (server/v1Paging.mjs): `cursor` is an opaque offset. */
export { pageOf };

const urlKeyOf = (u) => (u ? canonicalUrlKey(u) : null);
const sameKey = (a, b) => {
  if (!a || !b) return false;
  const ka = canonicalUrlKey(a);
  const kb = canonicalUrlKey(b);
  if (ka && ka === kb) return true;
  const la = lenientUrlKey(a);
  return !!la && la === lenientUrlKey(b);
};

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null> },
 *   store: any,
 *   sendJson: (res: any, code: number, body: object) => void,
 *   now?: () => number,
 * }} o
 */
export function createV1Read({ vault, store, sendJson, now = Date.now, gsc = () => null }) {
  // Reads are repeated in bursts (LinkMap pulls a client's pages, links, keywords, what-it-takes one after another), and each used to read the vault file
  // again and rebuild the client's links. Both are kept for as long as nothing changed: the tables by the vault's version (its mtime, one stat), a client's
  // exp / links / classifier by that and the backlink store's counter for the client (every import, spam mark, verdict or metric check moves one of the two).
  // Bounded: a few small tables, and the data of the last few clients only (a big client's links are tens of MB).
  const TABLE_KEEP = 6;
  const CLIENT_KEEP = 3;
  const tableMemo = new Map(); // names → { v, tables }
  const clientMemo = new Map(); // `${projectId}|${kind}` → { v, value, at }
  const vaultVersion = async () => (typeof vault.mtime === "function" ? vault.mtime().catch(() => null) : null);

  async function tablesOf(names) {
    const v = await vaultVersion();
    const key = [...names].sort().join(",");
    const hit = v != null ? tableMemo.get(key) : null;
    if (hit && hit.v === v) {
      tableMemo.delete(key);
      tableMemo.set(key, hit);
      return hit.tables;
    }
    const snap = await vault.read(names);
    if (!snap) throw fail(503, "no-vault", "The vault has no data yet.");
    if (v != null && snap.mtimeMs === v) {
      tableMemo.set(key, { v, tables: snap.tables });
      while (tableMemo.size > TABLE_KEEP) tableMemo.delete(tableMemo.keys().next().value);
    }
    return snap.tables;
  }

  /** A client's computed thing, reused while the vault and the client's backlink rows have not changed. `ttlMs`: also expires (data from other stores). */
  async function memoClient(p, kind, fn, { ttlMs = Infinity } = {}) {
    const [vv, rev] = await Promise.all([vaultVersion(), backlinkRev(p.id).catch(() => null)]);
    if (vv == null || rev == null) return fn();
    const v = `${vv}|${rev}`;
    const key = `${p.id}|${kind}`;
    const hit = clientMemo.get(key);
    // (An exp whose backlink rows were released from memory to make room for other clients is read again, not reused.)
    if (hit && hit.v === v && Date.now() - hit.at < ttlMs && !hit.value?.__rowEntry?.released) {
      clientMemo.delete(key);
      clientMemo.set(key, hit);
      return hit.value;
    }
    const value = await fn();
    // Only if nothing moved while it was being computed.
    const [vv2, rev2] = await Promise.all([vaultVersion(), backlinkRev(p.id).catch(() => null)]);
    if (`${vv2}|${rev2}` === v) {
      clientMemo.set(key, { v, value, at: Date.now() });
      const clients = [...new Set([...clientMemo.keys()].map((k) => k.split("|")[0]))];
      // keys are in use order: drop the oldest clients' entries beyond CLIENT_KEEP
      const newest = [...new Set([...clientMemo.keys()].reverse().map((k) => k.split("|")[0]))].slice(0, CLIENT_KEEP);
      if (clients.length > CLIENT_KEEP) for (const k of [...clientMemo.keys()]) if (!newest.includes(k.split("|")[0])) clientMemo.delete(k);
    }
    return value;
  }
  async function projectOf(id) {
    const t = await tablesOf(["project"]);
    const p = (t.project || []).find((x) => x && (x.id === id || x.apiClientId === id) && !x.trashedAt && !x.deletedAt);
    if (!p) throw fail(404, "not-found", "No such client.");
    return p;
  }
  const envelope = (p) => ({ ok: true, schemaVersion: SCHEMA_VERSION, client: { id: p.id, name: p.name, domain: projectDomain(p) ?? null }, asOf: iso(now()) });
  const forClient = (rows, p) => (rows || []).filter((r) => r && r.projectId === p.id);

  /** The MCP's export shape for ONE client, from just the tables the link reading needs. The backlink rows come from the backlink store, per client, when a link read asks (mcp/linkRows.mjs). */
  const expFor = (p) => memoClient(p, "exp", () => buildExp(p));
  /** The client's links with the app's quarantine marked (mcp/anchors.mjs): the expensive part of every links read. */
  const linksFor = (p) => memoClient(p, "links", async () => linksWithQuarantine(await expFor(p)));
  /** The anchor classifier for the client; it reads Search Console, so it is also kept only 10 minutes. */
  const classifierFor = (p) => memoClient(p, "classifier", async () => anchorClassifier(await expFor(p)), { ttlMs: 10 * 60_000 });
  async function buildExp(p) {
    const names = ["backlinkImport", "verificationResult", "linkVerdict", "backlinkMeta"];
    const { tables } = await readTables(["project", ...names]);
    const split = __splitByProject({
      project: [p],
      backlinkImport: forClient(tables.backlinkImport, p),
      verificationResult: forClient(tables.verificationResult, p),
      linkVerdict: forClient(tables.linkVerdict, p),
      backlinkMeta: (tables.backlinkMeta || []).filter((m) => m?.id === p.id),
    });
    return split[0];
  }

  /** A refusal from the rate limiter below (a 429 from the vault or the market routes) is passed on as 429 with Retry-After, never a 500. */
  const passRateLimit = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      if (/HTTP 429/.test(String(e?.message))) throw Object.assign(fail(429, "rate-limited", "The server is busy: try again shortly."), { retryAfter: Math.min(120, Math.max(1, Math.ceil(Number(e?.detail?.retryAfterS ?? e?.retryAfterS) || 30))) });
      throw e;
    }
  };

  /**
   * What the vault and the link tables say about pages: each page's non-spam backlinks (referring domains, dofollow, best DR; spam counted apart),
   * keyed by the page's folded key. `hasData` is false when the client has no backlink data at all: then the counts are unknown, not zero.
   */
  async function backlinkFacts(p, keys) {
    const want = new Set(keys);
    const out = new Map([...want].map((k) => [k, { hasData: false, domains: new Set(), dofollowDomains: new Set(), links: 0, dofollowLinks: 0, bestDr: null, spamDomains: new Set(), spamLinks: 0 }]));
    try {
      const { links, hasData } = await passRateLimit(async () => linksFor(p));
      for (const f of out.values()) f.hasData = !!hasData;
      for (const l of links) {
        const k = l.targetUrlKey ? foldKey(`https://${l.targetUrlKey}`) : null;
        const f = k && out.get(k);
        if (!f) continue;
        if (l.quarantined) {
          f.spamLinks++;
          f.spamDomains.add(l.sourceDomainKey);
          continue;
        }
        const follow = !l.nofollow && !l.ugc && !l.sponsored;
        f.links++;
        f.domains.add(l.sourceDomainKey);
        if (follow) {
          f.dofollowLinks++;
          f.dofollowDomains.add(l.sourceDomainKey);
        }
        if (typeof l.domainRating === "number" && (f.bestDr == null || l.domainRating > f.bestDr)) f.bestDr = l.domainRating;
      }
    } finally {
      clearTableCache();
    }
    return new Map([...out].map(([k, f]) => [k, { hasData: f.hasData, referringDomains: f.domains.size, dofollowDomains: f.dofollowDomains.size, links: f.links, dofollowLinks: f.dofollowLinks, bestDr: f.bestDr, spamLeftOut: { domains: f.spamDomains.size, links: f.spamLinks } }]));
  }

  /** The Search Console numbers for a client's usable history, or the plain reason there are none (409 not-ready). */
  function usableGsc(p) {
    const c = coverageOf(gsc(), p, iso(now()).slice(0, 10));
    if (!c.ok) throw fail(409, "not-ready", c.reason);
    return c;
  }

  const R = [];
  const route = (path, handler, scope = "read") => R.push({ method: "GET", path, scope, handler });

  // --- /clients ----------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients$/, async ({ res, url }) => {
    const t = await tablesOf(["project"]);
    const rows = (t.project || [])
      .filter((p) => p && !p.trashedAt && !p.deletedAt)
      .map((p) => ({
        id: p.id,
        name: p.name,
        domain: projectDomain(p) ?? null,
        ...(p.gscProperty ? { gscProperty: p.gscProperty } : {}),
        ...(p.homePoint ? { homePoint: homePointOut(p.homePoint) } : {}),
        // Where the client's own-city and "near me" Google checks are made from (a field added 2026-11-03; absent = the city name).
        checkLocation: { mode: p.checkLocation?.mode ?? "city", nearMe: p.checkLocation?.nearMe ?? "pin", ...(p.checkLocation?.zip ? { zip: p.checkLocation.zip } : {}) },
        schedules: {
          rank: p.rankSchedule?.cadence ?? "off",
          maps: !!p.mapsSchedule?.on,
          competitorPulls: p.competitorPulls?.cadence ?? "off",
          sendToLinkmap: !!p.linkmapSync?.on,
        },
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ok: true, schemaVersion: SCHEMA_VERSION, asOf: iso(now()), items: pg.items, nextCursor: pg.nextCursor });
  });

  // --- /pages ------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/pages$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const t = await tablesOf(["sitePage", "servicePage", "trackedKeyword"]);
    const services = forClient(t.servicePage, p);
    const keywords = forClient(t.trackedKeyword, p).filter((k) => k.status === "active");
    const serviceByKey = new Map(services.filter((s) => s.url).map((s) => [urlKeyOf(s.url) ?? s.urlKey, s]));
    const pageRow = (s) => {
      const key = s.urlKey ?? urlKeyOf(s.url);
      const svc = serviceByKey.get(key);
      return {
        url: s.url,
        pageKey: key,
        kind: s.kind ?? null,
        kindConfirmed: !!s.kindConfirmed,
        lastmod: s.lastmod ?? null,
        service: svc ? { name: svc.name, keywords: svc.keywords ?? [] } : null,
        keywords: keywords.filter((k) => k.pageUrl && sameKey(k.pageUrl, s.url)).map((k) => ({ query: k.query, tier: k.tier ?? null, location: k.location ?? null })),
      };
    };
    const want = url.searchParams.get("url");
    if (want) {
      const hit = forClient(t.sitePage, p).find((s) => sameKey(s.url, want));
      if (!hit) throw fail(404, "not-found", "That page is not in the client's page inventory.");
      return sendJson(res, 200, { ...envelope(p), item: pageRow(hit) });
    }
    const rows = forClient(t.sitePage, p).sort((a, b) => String(a.url).localeCompare(String(b.url))).map(pageRow);
    const pg = pageOf(rows, url);
    sendJson(res, 200, {
      ...envelope(p),
      items: pg.items,
      nextCursor: pg.nextCursor,
      // Contract §16: `core` (the owner's tick) and `mainKeyword` (the service's money keyword, a tracked keyword's query, or null).
      services: services.map((s) => ({ id: s.id, name: s.name, url: s.url ?? null, keywords: s.keywords ?? [], brands: s.brands ?? [], core: !!s.core, mainKeyword: s.mainKeyword ?? null })),
    });
  });

  // --- /keywords ---------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/keywords$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const t = await tablesOf(["trackedKeyword"]);
    const own = projectDomain(p);
    const org = store ? eligibleLatest(store, p, (await tablesOf(["trackedKeyword"])).trackedKeyword.filter((k) => k.projectId === p.id), { items: 100 }) : [];
    const maps = store ? eligibleLatest(store, p, (await tablesOf(["trackedKeyword"])).trackedKeyword.filter((k) => k.projectId === p.id), { items: 100, kind: "maps" }) : [];
    const pick = (list, q) => list.filter((c) => c.keyword === rosterKey(q)).sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null;
    const rows = forClient(t.trackedKeyword, p)
      .filter((k) => k.status === "active")
      .sort((a, b) => a.query.localeCompare(b.query))
      .map((k) => {
        const o = pick(org, k.query);
        const m = pick(maps, k.query);
        return {
          query: k.query,
          tier: k.tier ?? null,
          targetPage: k.pageUrl ?? null,
          location: k.location ?? null,
          // LinkMap reads this (contract §18): one device or null as ever; a keyword on both shows its first (the computer) and lists `devices`.
          device: k.device === "both" ? "desktop" : k.device ?? null,
          ...(k.device === "both" ? { devices: ["desktop", "mobile"] } : {}),
          competitors: (k.competitors ?? []).map((c) => c.domain),
          // The map-pack businesses the owner chose to compare the client's Google Business Profile with (contract §14; gbp/gap reads them).
          mapCompetitors: (k.mapCompetitors ?? []).map((c) => ({ cid: c.cid, name: c.name, domain: c.domain ?? null })),
          checkFrom: k.checkFrom ?? null,
          ...(o?.checkedFrom ? { checkedFrom: o.checkedFrom } : {}),
          organic: o ? { position: own ? positionOf(o.items, own) : null, checkedAt: iso(o.checkedAt), depth: o.depth } : null,
          maps: m ? { position: own ? mapsPositionOf(m.items, own, [p.name]) : null, checkedAt: iso(m.checkedAt) } : null,
        };
      });
    const pg = pageOf(rows, url);
    // The names are Google's words about a business: through the hard-rule guard like every LinkMap-visible text.
    sendJson(res, 200, { ...envelope(p), ...guardPayload({ items: pg.items }).payload, nextCursor: pg.nextCursor });
  });

  // --- /links ------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/links$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    try {
      const { links, hasData } = await passRateLimit(async () => linksFor(p));
      const page = url.searchParams.get("page");
      const includeSpam = url.searchParams.get("includeSpam") === "1";
      const pageKey = page ? (page.includes("/") && !/^https?:/i.test(page) ? page : urlKeyOf(page) ?? page) : null;
      let rows = links.filter((l) => includeSpam || !l.quarantined);
      if (pageKey) {
        const lenient = lenientUrlKey(/^https?:/i.test(page) ? page : `https://${page}`);
        rows = rows.filter((l) => l.targetUrlKey === pageKey || (lenient && lenientUrlKey(`https://${l.targetUrlKey ?? ""}`) === lenient));
      }
      rows = rows.sort((a, b) => String(a.sourceDomainKey).localeCompare(String(b.sourceDomainKey)) || String(a.sourceUrlKey).localeCompare(String(b.sourceUrlKey)));
      const pg = pageOf(rows, url);
      sendJson(res, 200, {
        ...envelope(p),
        hasData,
        page: pageKey,
        includeSpam,
        total: pg.total,
        items: pg.items.map((l) => {
          const src = l.displayUrl || l.sourceUrlKey || "";
          const knownSource = /[/?]/.test(src.replace(/^https?:\/\//i, "").replace(/\/$/, ""));
          return {
            // A Search Console "top linking sites" row knows only the domain: say so instead of inventing a URL.
            sourceUrl: knownSource ? src : null,
            sourceDomain: l.sourceDomainKey,
            targetPage: l.targetUrlKey ?? null,
            anchor: l.anchor ?? "",
            rel: l.sponsored ? "sponsored" : l.ugc ? "ugc" : l.nofollow ? "nofollow" : "dofollow",
            dr: l.domainRating ?? null,
            firstSeen: l.firstSeen ?? null,
            lastSeen: l.lastSeen ?? null,
            linkLive: l.linkLive ?? null,
            tools: [l.gsc ? "gsc" : null, l.inAhrefs ? "ahrefs" : null, l.inSemrush ? "semrush" : null, l.inMangools ? "mangools" : null, l.inDataforseo ? "dataforseo" : null].filter(Boolean),
            spam: l.quarantined ? { quarantined: true, reason: l.quarantineReason } : { quarantined: false },
            // A user subdomain of a blog-hosting platform: a label for LinkMap, never a spam flag (nothing is quarantined or counted differently).
            sourceKind: web2Kind(knownSource ? src : l.sourceDomainKey),
          };
        }),
        nextCursor: pg.nextCursor,
      });
    } finally {
      clearTableCache();
    }
  });

  // --- /placements -------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/placements$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const t = await tablesOf(["linkPlanItem", "placementKit", "placementVersion", "authorProfile"]);
    const items = forClient(t.linkPlanItem, p);
    const kits = new Map(forClient(t.placementKit, p).map((k) => [k.linkPlanItemId, k]));
    const authors = new Map(forClient(t.authorProfile, p).map((a) => [a.id, a]));
    const liveByItem = new Map();
    for (const v of forClient(t.placementVersion, p)) {
      if (v.kind !== "live") continue;
      const cur = liveByItem.get(v.linkPlanItemId);
      if (!cur || v.capturedAt > cur.capturedAt) liveByItem.set(v.linkPlanItemId, v);
    }
    const status = url.searchParams.get("status");
    const since = url.searchParams.get("since");
    const sinceMs = since ? Date.parse(since) : null;
    if (since && !Number.isFinite(sinceMs)) throw fail(400, "bad-request", "since must be a date");
    const itemId = url.searchParams.get("itemId");
    const shape = (it) => {
      const kit = kits.get(it.id);
      const art = capText(kit?.copyText ?? "");
      const live = liveByItem.get(it.id);
      const liveCopy = live ? capText(live.copyText) : null;
      const ctx = live?.linkContext;
      const author = kit?.authorProfileId ? authors.get(kit.authorProfileId) : null;
      return {
        itemId: it.id,
        status: it.status,
        month: it.month,
        // FIX 16 (added field): website | listing | both. For `listing` targetPage is the client's Google listing address, not a page of its site.
        pointsTo: pointsToOf(it),
        targetPage: it.targetPage,
        anchor: it.anchorText ?? kit?.link?.anchorText ?? null,
        anchorType: it.anchorType,
        // Where on the page the link is planned to sit (contract §15.2): article | sidebar | footer | author-bio | other, or null when not decided.
        plannedPlacement: it.plannedPlacement ?? null,
        vendorDomain: it.vendorDomain ?? null,
        priceUsd: it.currency && it.currency !== "USD" ? null : (it.price ?? null),
        ...(it.currency && it.currency !== "USD" ? { price: it.price ?? null, currency: it.currency } : {}),
        fees: it.fees ?? null,
        paidAt: it.paidAt ?? null,
        rel: it.lastCheck?.rel ?? null,
        liveUrl: it.liveUrl ?? null,
        indexed: it.indexed?.status ?? null,
        verifiedAt: iso(it.verifiedAt),
        lostAt: iso(it.lostAt),
        liveAt: it.liveAt ?? null,
        kit: kit ? { id: kit.id, title: kit.title, status: kit.status, wordCount: kit.wordCount, author: author ? { name: author.name } : null, byline: kit.byline ?? null, link: { anchorText: kit.link?.anchorText ?? null, targetUrl: kit.link?.targetUrl ?? null, paragraph: kit.link?.paragraph ?? null, sentence: kit.link?.sentence ?? null } } : null,
        articleText: kit ? art.text : null,
        articleSha: kit ? sha256(kit.copyText ?? "") : null,
        truncated: !!kit && art.truncated,
        liveVersion: live
          ? {
              capturedAt: iso(live.capturedAt),
              href: ctx?.href ?? null,
              anchor: ctx?.anchor ?? null,
              rel: ctx?.rel ?? it.lastCheck?.rel ?? null,
              block: ctx?.sentence ?? null,
              // The monitor does not record where on the page the link sits (body / sidebar / footer): null until it does.
              placement: null,
              copyText: liveCopy.text,
              truncated: liveCopy.truncated,
            }
          : null,
      };
    };
    let rows = items.filter((i) => (!status || i.status === status) && (!sinceMs || (i.updatedAt ?? i.createdAt ?? 0) >= sinceMs) && (!itemId || i.id === itemId));
    rows = rows.sort((a, b) => (b.month || "").localeCompare(a.month || "") || String(a.id).localeCompare(String(b.id)));
    if (itemId && !rows.length) throw fail(404, "not-found", "No such Link Plan item for this client.");
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ...envelope(p), items: pg.items.map(shape), nextCursor: pg.nextCursor });
  });

  // --- /prs --------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/prs$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const t = await tablesOf(["prRelease", "syndication"]);
    const synd = forClient(t.syndication, p);
    const rows = forClient(t.prRelease, p)
      .sort((a, b) => (b.month || "").localeCompare(a.month || "") || (b.version ?? 0) - (a.version ?? 0))
      .map((r) => {
        const body = capText(r.body);
        return {
          id: r.id,
          month: r.month,
          version: r.version,
          status: r.status,
          approved: ["approved", "sent", "published"].includes(r.status),
          approvedAt: iso(r.approvedAt),
          headline: r.headline,
          subheadline: r.subheadline ?? null,
          dateline: r.dateline ?? null,
          body: body.text,
          truncated: body.truncated,
          links: r.links ?? [],
          facts: r.factCheck ? { result: r.factCheck.result, checkedAt: iso(r.factCheck.checkedAt), items: r.factCheck.facts.map((f) => ({ fact: f.fact, pass: f.pass, evidenceUrl: f.evidenceUrl ?? null })) } : null,
          syndication: synd
            .filter((s) => s.prReleaseId === r.id)
            .map((s) => ({ url: s.url, domain: s.domain, publicationState: publicationStateOfRow(s).state, checkerState: publicationStateOfRow(s).checkerState, publicationLabel: publicationStatusLabel(publicationStateOfRow(s)), controlStatusCode: s.controlTest?.statusCode ?? null, lastReadableStatusCode: s.statusCode ?? null, liveReason: publicationStateOfRow(s).liveReason ?? null, statusCode: s.lastCheckerAttempt ? s.lastCheckerAttempt.statusCode : s.statusCode ?? null, linkPresent: s.linkPresent ?? null, rel: s.rel ?? null, anchor: s.anchor ?? null, target: s.target ?? null, verifiable: s.verifiable ?? null, networkGroup: s.networkGroup ?? null, indexed: s.indexed?.status ?? null, lostAt: iso(s.lostAt) })),
        };
      });
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ...envelope(p), publicationStateVersion: PUBLICATION_STATE_VERSION, items: pg.items, nextCursor: pg.nextCursor });
  });

  // --- /serp -------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/serp$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const kind = url.searchParams.get("kind") === "maps" ? "maps" : "organic";
    const from = url.searchParams.get("from") ? Date.parse(url.searchParams.get("from")) : now() - 30 * 86_400_000;
    const to = url.searchParams.get("to") ? Date.parse(`${url.searchParams.get("to")}T23:59:59Z`.replace(/ZT.*/, "Z")) : now();
    if (!Number.isFinite(from) || !Number.isFinite(to)) throw fail(400, "bad-request", "from and to must be dates (yyyy-mm-dd)");
    const keyword = url.searchParams.get("keyword");
    // With a keyword: every check, the set-aside (suspect) ones flagged. Without: the good ones only.
    const checks = keyword ? store.history(p.id, keyword, { from, to, kind, items: 100, limit: 2000 }) : store.checksBetween(p.id, { from, to, kind, items: 100, limit: 5000 });
    const rows = [...checks].sort((a, b) => b.checkedAt - a.checkedAt).map((c) => ({
      id: c.id,
      keyword: c.keyword,
      location: c.location,
      device: c.device,
      depth: c.depth,
      checkedAt: iso(c.checkedAt),
      source: c.source ?? null,
      ...(c.suspect ? { suspect: true, suspectReason: c.suspect, rechecked: !!c.rechecked } : {}),
      // A check set aside by a person, Claude or the broken-check detector is kept and said so (a field added, none changed; only seen when asked for).
      ...(c.asideAt != null ? { setAside: true, asideAt: iso(c.asideAt), asideReason: c.asideReason ?? null, asideBy: c.asideBy ?? null } : {}),
      ...(c.note ? { note: c.note } : {}),
      ...(c.checkUrl ? { checkUrl: c.checkUrl } : {}),
      ...(c.checkedFrom ? { checkedFrom: c.checkedFrom } : {}),
      ...(c.askedLocation ? { askedLocation: c.askedLocation } : {}),
      ...(c.usedLocation ? { usedLocation: c.usedLocation } : {}),
      ...(c.resultsCount != null ? { resultsCount: c.resultsCount } : {}),
      ...(c.seDomain ? { seDomain: c.seDomain } : {}),
      items: c.items,
    }));
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ...envelope(p), kind, items: pg.items, nextCursor: pg.nextCursor, ...(keyword ? {} : { note: "Without a keyword only good checks are listed; pass a keyword to see set-aside (suspect) checks flagged." }) });
  });

  // --- /record (contract §19.1, 2026-10-22): the client's own facts LinkMap fills its client facts from ----------------------
  // Only what LinkMap's facts need: address, website, the saved Business Profile categories, the cities served and the Local places, and
  // the chosen competitors with the best name RankLens holds for each (never invented: null when none). No owner, phone or hours.
  route(/^\/api\/v1\/clients\/([^/]+)\/record$/, async ({ res, params }) => {
    const p = await projectOf(params[0]);
    const b = p.business ?? {};
    const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
    const host = (d) => String(d ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "");
    const domains = [...new Set((p.competitorDomains ?? []).map(host).filter(Boolean))];
    // Names from what RankLens already holds, best first: the map competitors chosen on the client's keywords, then the Business
    // profiles comparison (the businesses on the map next to the client).
    const names = new Map();
    const t = await tablesOf(["trackedKeyword"]);
    for (const k of forClient(t.trackedKeyword, p)) for (const c of k.mapCompetitors ?? []) if (c?.domain && c?.name && !names.has(host(c.domain))) names.set(host(c.domain), String(c.name));
    if (store) {
      try {
        for (const r of gbpCompare(store, p, now()).table.rows ?? []) if (r?.domain && r?.name && !r.isYou && !names.has(host(r.domain))) names.set(host(r.domain), String(r.name));
      } catch {
        /* no profile comparison stored: names stay as they are */
      }
    }
    sendJson(res, 200, {
      ...envelope(p),
      business: {
        streetAddress: str(b.streetAddress),
        addressLocality: str(b.addressLocality),
        addressRegion: str(b.addressRegion),
        postalCode: str(b.postalCode),
        addressCountry: str(b.addressCountry),
        website: str(b.website),
        gbpName: str(b.gmbName),
        gbpPrimaryCategory: str(b.gbpPrimaryCategory),
        gbpDescription: str(b.gbpDescription),
        gbpAdditionalCategories: (b.gbpAdditionalCategories ?? []).map(str).filter(Boolean),
      },
      cities: (p.cities ?? []).map(str).filter(Boolean),
      localPlaces: (p.localPlaces ?? []).filter((x) => x && str(x.name)).map((x) => ({ name: str(x.name), region: str(x.region), source: x.source ?? null })),
      competitors: domains.map((d) => ({ domain: d, name: names.get(d) ?? null, chosen: true })),
      competitorNames: (p.competitorNames ?? []).map(str).filter(Boolean),
      competitorDomains: domains,
      updatedAt: iso(p.updatedAt),
    });
  });

  // --- /gbp (phase L1): the Business profiles comparison and its changes -------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/gbp$/, async ({ res, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const g = gbpCompare(store, p, now());
    const row = (r) => ({
      cid: r.cid, name: r.name, domain: r.domain, ...(r.address ? { address: r.address } : {}), isYou: r.isYou,
      ...(r.primaryCategory ? { primaryCategory: r.primaryCategory } : {}), categories: r.categories,
      ...(r.rating != null ? { rating: r.rating } : {}), ...(r.reviews != null ? { reviews: r.reviews } : {}), ...(r.photos != null ? { photos: r.photos } : {}),
      ...(r.claimed != null ? { claimed: r.claimed } : {}), ...(r.hoursPerWeek != null ? { hoursPerWeek: r.hoursPerWeek, openDays: r.openDays } : {}),
      mapKeywords: r.mapKeywords, bestMaps: r.bestMaps, source: r.source, ...(r.asOf ? { asOf: r.asOf } : {}),
      ...(r.reviews30 != null ? { reviews30: r.reviews30, reviews90: r.reviews90, replyRate: r.replyRate, medianReplyHours: r.medianReplyHours, unanswered: r.unanswered } : {}),
      ...(r.posts30 != null ? { posts30: r.posts30, lastPostAt: iso(r.lastPostAt) } : {}),
      ...(r.topics?.length ? { topics: r.topics } : {}),
      // From the daily profile snapshot, when it was read (contract §19.2, 2026-10-22): additive.
      ...(r.services ? { services: r.services } : {}),
      ...(r.attributes ? { attributes: r.attributes } : {}),
      ...(r.unavailableAttributes ? { unavailableAttributes: r.unavailableAttributes } : {}),
    });
    sendJson(res, 200, { ...envelope(p), tracking: g.tracking, checkedAt: iso(g.table.checkedAt), hasPaid: g.table.hasPaid, rows: g.table.rows.map(row), fixes: g.fixes });
  });
  route(/^\/api\/v1\/clients\/([^/]+)\/gbp\/changes$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const from = url.searchParams.get("from") ? Date.parse(url.searchParams.get("from")) : now() - 90 * 86_400_000;
    const to = url.searchParams.get("to") ? Date.parse(`${url.searchParams.get("to")}T23:59:59Z`) : now();
    if (!Number.isFinite(from) || !Number.isFinite(to)) throw fail(400, "bad-request", "from and to must be dates (yyyy-mm-dd)");
    const rows = store.events(p.id, { from, to }).filter((e) => String(e.kind).startsWith("gbp_")).map((e) => ({ id: e.id, at: iso(e.at), day: e.day, kind: e.kind, severity: e.severity, who: e.who ?? null, summary: e.summary }));
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ...envelope(p), items: pg.items, nextCursor: pg.nextCursor });
  });

  // --- /grid (phase L2): the local map grid scans and who owns the map -------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/grid$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const keyword = url.searchParams.get("keyword");
    const all = store.scansOf(p.id, { keyword });
    const done = (x) => x.status === "done" || x.status === "partial";
    const rows = all.map((sc) => {
      const m = sc.status === "running" ? null : clientMetrics(store.scanPoints(sc.id).points);
      // The same grid only (center, size, spacing, device): points are matched by row and column (as on the Local page, marketApi.mjs).
      const before = all.find((x) => x.keyword === sc.keyword && x.startedAt < sc.startedAt && done(x) && gridFamily(x.source) === gridFamily(sc.source) && x.size === sc.size && x.spacingMiles === sc.spacingMiles && (x.zoom ?? 0) === (sc.zoom ?? 0) && x.device === sc.device && Math.abs(x.center.lat - sc.center.lat) < 1e-5 && Math.abs(x.center.lng - sc.center.lng) < 1e-5);
      const bm = before && m ? clientMetrics(store.scanPoints(before.id).points) : null;
      const d = m && bm ? deltaOf(bm, m) : null;
      return { id: sc.id, keyword: sc.keyword, startedAt: iso(sc.startedAt), finishedAt: iso(sc.finishedAt), status: sc.status, ...(sc.progress ? { progress: { pointsAnswered: sc.progress.answered, pointsFailed: sc.progress.failed, pointsInGrid: sc.progress.total, elapsedSeconds: Math.round(sc.progress.elapsedMs / 1000) } } : {}), size: sc.size, spacingMiles: sc.spacingMiles, zoom: sc.zoom, costUsd: sc.costUsd, ...(sc.imported ? { source: sc.source, label: importLabel(sc), ...(sc.printedAverageRank != null ? { printedAverageRank: sc.printedAverageRank } : {}) } : {}), metrics: m, ...(sc.noResults ? { noResults: true, noResultsText: noResultsPageText(sc.startedAt) } : {}), ...(d ? { change: { shareTop3: d.shareTop3, avgTotalRank: d.avgTotalRank } } : {}) };
    });
    // With a keyword, the newest finished scan also carries its points and who owns the map.
    const newest = keyword ? all.find(done) : null;
    if (newest && rows.length) {
      const sum = scanSummary(store, newest, { leaders: 10 });
      const r = rows.find((x) => x.id === newest.id);
      r.points = sum.points.filter((x) => !x.suspect).map((x) => ({ row: x.row, col: x.col, lat: x.lat, lng: x.lng, rank: x.rank }));
      r.leaders = (sum.leaders ?? []).map((l) => ({ name: l.name, domain: l.domain, cid: l.key, shareTop3: l.shareTop3, avgTotalRank: l.avgTotalRank, foundAt: l.foundAt }));
    }
    const home = confirmedHome(p);
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ...envelope(p), home: p.homePoint ? { lat: p.homePoint.lat, lng: p.homePoint.lng, confirmed: !!home } : null, config: gridConfigOut(p.mapGrid), items: pg.items, nextCursor: pg.nextCursor });
  });

  // --- /area (phase L3): every shop around the client -------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/area$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const v = areaView(store, p, now());
    const rows = (url.searchParams.get("newOnly") === "1" ? v.rows.filter((r) => r.isNew) : v.rows).map((r) => ({
      cid: r.cid, title: r.title, ...(r.category ? { category: r.category } : {}), categories: r.categories, ...(r.rating != null ? { rating: r.rating } : {}), ...(r.reviews != null ? { reviews: r.reviews } : {}),
      ...(r.claimed != null ? { claimed: r.claimed } : {}), domain: r.domain, ...(r.address ? { address: r.address } : {}), km: r.km, mapKeywords: r.mapKeywords, bestMaps: r.bestMaps, isNew: r.isNew, watched: r.watched, firstSeen: iso(r.firstSeen), lastSeen: iso(r.lastSeen),
    }));
    const pg = pageOf(rows, url);
    sendJson(res, 200, { ...envelope(p), tracking: { on: !!p.areaShops?.on, radiusKm: p.areaShops?.radiusKm ?? 25 }, lastPullAt: iso(v.pulls[0]?.at), firstPullAt: iso(v.firstPullAt), items: pg.items, nextCursor: pg.nextCursor });
  });

  // --- /volumes (phase D): searches a month per keyword in its city, and what #1 is worth (an estimate) -------------
  route(/^\/api\/v1\/clients\/([^/]+)\/volumes$/, async ({ res, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const rows = store.volumesOf(p.id).sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1) || a.keyword.localeCompare(b.keyword));
    sendJson(res, 200, {
      ...envelope(p),
      tracking: { on: !!p.keywordVolumes?.on },
      lastAt: iso(rows.reduce((m, v) => Math.max(m, v.fetchedAt), 0) || null),
      items: rows.map((v) => ({ keyword: v.keyword, place: v.place || null, searchesPerMonth: v.volume, cpc: v.cpc, area: areaLabel(v.locationName), areaLevel: v.level, worthPerMonthAtRank1: worthPerMonth(v.volume, v.cpc), fetchedAt: iso(v.fetchedAt) })),
    });
  });

  // --- /competitors ------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/competitors$/, async ({ res, params }) => {
    const p = await projectOf(params[0]);
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const org = eligibleLatest(store, p, (await tablesOf(["trackedKeyword"])).trackedKeyword.filter((k) => k.projectId === p.id), { items: 100 });
    const maps = eligibleLatest(store, p, (await tablesOf(["trackedKeyword"])).trackedKeyword.filter((k) => k.projectId === p.id), { items: 100, kind: "maps" });
    const view = buildCompetitorView({ organic: org, maps, ownDomain: projectDomain(p), ownNames: [p.name] });
    const linkByDomain = new Map(store.competitorSummaries(p.id).map((s) => [s.competitor, s]));
    const shape = (r) => {
      const l = r.domain ? linkByDomain.get(r.domain) : null;
      return {
        name: r.name,
        domain: r.domain,
        where: r.where,
        directory: r.directory,
        bestOrganic: r.bestOrganic,
        bestMaps: r.bestMaps,
        keywords: r.keywords.map((k) => ({ keyword: k.keyword, organic: k.organic, maps: k.maps })),
        ...(r.matchedBy ? { matchedBy: r.matchedBy } : {}),
        links: l ? { referringDomains: l.referringDomains, links: l.links, dofollowShare: l.dofollowShare, imports: l.imports.map((i) => ({ tool: i.tool, report: i.report, rows: i.rows, asOf: i.asOf })) } : null,
      };
    };
    sendJson(res, 200, {
      ...envelope(p),
      mapPackTracked: view.hasMaps,
      you: view.own,
      both: view.both.map(shape),
      organicOnly: view.organicOnly.map(shape),
      mapsOnly: view.mapsOnly.map(shape),
    });
  });

  // --- /what-it-takes ----------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/what-it-takes$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const keyword = url.searchParams.get("keyword");
    if (!keyword) throw fail(400, "bad-request", "keyword is required");
    try {
      const h = {
        resolveExp: async () => expFor(p),
        quarantinedLinks: () => linksFor(p),
        anchorClassifier: () => classifierFor(p),
      };
      let result;
      try {
        result = await passRateLimit(() => computeWhatItTakes(h, p.id, keyword));
      } catch (e) {
        // The MCP tool's own refusals (no competitors chosen, no check yet) are plain statements, not server errors.
        const m = String(e?.message || e);
        if (/is not tracked|No competitors chosen|has no Google check/.test(m)) throw fail(404, "not-ready", m.replace(/: (suggest_competitors|run_serp_check).*$/, ""));
        throw e;
      }
      // The result has its own `client` (the client's site measured against the competitors), so it sits under `result`
      // and the envelope's `client` stays {id, name, domain} like everywhere else.
      const { project: _name, ...rest } = result;
      sendJson(res, 200, { ...envelope(p), result: rest });
    } finally {
      clearTableCache();
    }
  });

  // --- /gsc/pages and /gsc/page (the site plan, contract §10.1) ------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/gsc\/pages$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const c = usableGsc(p);
    const t = await tablesOf(["sitePage"]);
    const rep = await pagesReport(gsc(), c, forClient(t.sitePage, p).map((s) => s.url).filter(Boolean));
    const pg = pageOf(rep.items, url);
    sendJson(res, 200, { ...envelope(p), coverage: rep.coverage, total: pg.total, ...(rep.truncated ? { truncated: true } : {}), items: pg.items.map((i) => ({ url: i.url, urlKey: i.urlKey, inInventory: i.inInventory, variants: i.variants, windows: i.windows })), nextCursor: pg.nextCursor });
  });

  route(/^\/api\/v1\/clients\/([^/]+)\/gsc\/page$/, async ({ res, url, params }) => {
    const p = await projectOf(params[0]);
    const want = url.searchParams.get("url");
    if (!want || !foldKey(want)) throw fail(400, "bad-request", "url must be a page address");
    const c = usableGsc(p);
    const detail = await pageDetail(gsc(), c, want);
    const t = await tablesOf(["sitePage", "redirectResult"]);
    const key = detail.urlKey;
    const inv = forClient(t.sitePage, p).find((s) => foldKey(s.url) === key);
    if (!detail.variants.length && !inv) throw fail(404, "not-found", "That page has no Search Console rows and is not in the client's page inventory.");
    const facts = (await backlinkFacts(p, [key])).get(key);
    const redirectsIn = (t.redirectResult || [])
      .filter((r) => r?.finalUrl && foldKey(r.finalUrl) === key && foldKey(r.url) !== key && (r.chain?.[0]?.status ?? 0) >= 300 && (r.chain?.[0]?.status ?? 0) < 400)
      .map((r) => r.url)
      .slice(0, 50);
    sendJson(res, 200, {
      ...envelope(p),
      coverage: detail.coverage,
      page: { url: detail.variants[0] ?? inv?.url ?? want, urlKey: key, variants: detail.variants.slice(1) },
      windows: detail.windows,
      ...(detail.variantsMayBeIncomplete ? { variantsMayBeIncomplete: true } : {}),
      backlinks: facts,
      redirectsIn,
      // The page inventory is read from the site's sitemap.
      inSitemap: !!inv,
      kind: inv?.kind ?? null,
    });
  });

  return { routes: R, passRateLimit, backlinkFacts, usableGsc, projectOf, envelope, expFor, linksFor, classifierFor, tablesOf, forClient };
}
