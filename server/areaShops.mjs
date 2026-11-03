// ---------------------------------------------------------------------------
// Every shop in the area (docs/LOCAL-AND-AI-PLAN.md, phase L3, PAID, per client switch "All shops nearby", OFF).
//
// Once a month, for a client whose switch is ON and whose shop pin the user has CONFIRMED, search DataForSEO's Business Listings
// database for the categories its competitors are in, within 25 km of the shop (one live call: $0.012 plus $0.00036 a business
// returned, the busiest 150 at most). The most it can cost is reserved through the spend guard BEFORE the call. Each shop is kept
// with the date RankLens first saw it: a shop that was not in the FIRST pull and shows up later is "new", and one change-log event
// says so ("New tint shop listed 4 km away"). Nothing here runs for a client whose switch is off; nothing here deletes.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AREA_LIMIT, DEFAULT_PHRASES, EVERY_DAYS, areaCostFor, areaCostMax, areaCostPerMonth, baselinePullAt, isNewShop, kmFrom, newShopSummary, newlyInRange, normalizeArea, resolveCategories } from "../src/lib/area/area.ts";
import { confirmedHome } from "../src/lib/serp/point.ts";
import { runScope } from "./dfsClient.mjs";
import { clientCid } from "../src/lib/client/listingId.ts";

const DAY = 86_400_000;
/** The category list is cached this long (it is free, and rarely changes). */
const LIST_TTL = 7 * DAY;
const EVENT_KEYWORD = "nearby shops";
const MAX_EVENTS = 10;
const hash = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/**
 * @param {{
 *   store: any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   provider: { available?: () => boolean, categories(): Promise<{ id: string, name: string }[]>, search(o: object): Promise<{ total: number, shops: object[] }> },
 *   now?: () => number,
 * }} o
 */
export function createAreaTracker({ store, spend, provider, now = Date.now }) {
  /** The category ids a client's search uses: its own choice, else the ones found from the phrases. */
  async function categoriesFor(cfg) {
    if (cfg.categories?.length) return { ids: cfg.categories, names: cfg.categories };
    if (provider.available?.() === false) return { ids: [], names: [], note: "needs the DataForSEO key" };
    const found = resolveCategories(await provider.categories(), DEFAULT_PHRASES);
    return { ids: found.map((c) => c.id), names: found.map((c) => c.name) };
  }

  /** What a pull would be and cost: nothing is called that costs anything. */
  async function plan(project) {
    const cfg = normalizeArea(project.areaShops);
    const home = confirmedHome(project);
    const pulls = store.areaPulls(project.id, 1);
    let cats = { ids: [], names: [] };
    try {
      cats = await categoriesFor(cfg);
    } catch (e) {
      cats = { ids: [], names: [], note: String(e?.message || e) };
    }
    const last = pulls[0]?.at ?? null;
    return {
      cfg,
      home: home ? { lat: home.lat, lng: home.lng } : null,
      categories: cats,
      costMaxUsd: areaCostMax(AREA_LIMIT),
      costPerMonthUsd: areaCostPerMonth(AREA_LIMIT),
      lastPullAt: last,
      due: last == null || now() - last >= EVERY_DAYS * DAY - 3_600_000,
      blocked: !home ? { code: "no-pin", reason: "Confirm the shop's pin first (Client → Location): the search is centered on it." } : !cats.ids.length ? { code: "no-categories", reason: cats.note ? `No categories to search: ${cats.note}.` : "No matching categories were found in DataForSEO's list." } : null,
    };
  }

  // Clients with a pull in flight: a manual pull and the scheduler's (or two clicks) arriving together each paid for the same search.
  const pulling = new Set();

  /** One pull (the switch must be on). Reserves its most-it-can-cost first. Returns { ok, ... }. */
  async function pull(project, opts = {}) {
    if (pulling.has(project.id)) return { ok: true, skipped: "a pull for this client is already running" };
    pulling.add(project.id);
    try {
      return await pullOnce(project, opts);
    } finally {
      pulling.delete(project.id);
    }
  }

  async function pullOnce(project, { force = false } = {}) {
    if (!normalizeArea(project.areaShops).on) return { ok: false, code: "off", reason: "All shops nearby is off for this client." };
    if (provider.available?.() === false) return { ok: false, code: "no-key", reason: "No DataForSEO key on this server." };
    const pl = await plan(project);
    if (pl.blocked) return { ok: false, ...pl.blocked };
    if (!force && !pl.due) return { ok: true, skipped: "not due", lastPullAt: pl.lastPullAt };
    // A pull that FAILED stores nothing, so the client stayed due and was tried again at every pass (each try reserves its most-it-can-cost,
    // about $0.066, and a few stuck clients used up the day's shared ceiling). The failure is written down, and the next try waits a day.
    const failAt = store.gbpRuns(project.id)["-|area"]?.failAt ?? 0;
    if (!force && failAt && now() - failAt < DAY && failAt > (pl.lastPullAt ?? 0)) return { ok: true, skipped: "waiting after a failed pull", lastPullAt: pl.lastPullAt };
    if (provider.available?.() === false) return { ok: false, code: "no-key", reason: "No DataForSEO key on this server." };
    const verdict = await spend.reserve({ dataforseoUsd: pl.costMaxUsd });
    if (!verdict.ok) return { ok: false, code: "spend-ceiling", reason: verdict.reason || "the daily DataForSEO spend ceiling" };
    const at = now();
    // The baseline is the first pull that found shops (an empty first pull made every later shop "new"); the pulls before this one say how far out they looked.
    const prior = store.areaPulls(project.id, 500);
    const hadBefore = baselinePullAt(prior) != null;
    let r;
    try {
      r = await runScope({ client: project.id, feature: "shops-nearby", action: "Shops nearby pull", label: `Shops nearby: ${project.name ?? project.id}`.slice(0, 120), source: "schedule" }, () => provider.search({ categories: pl.categories.ids, lat: pl.home.lat, lng: pl.home.lng, radiusKm: pl.cfg.radiusKm, limit: AREA_LIMIT }));
    } catch (e) {
      store.markGbpRun(project.id, "-", "area", false, at, String(e?.message || e));
      return { ok: false, code: "failed", reason: String(e?.message || e), costUsd: pl.costMaxUsd };
    }
    store.markGbpRun(project.id, "-", "area", true, at);
    const costUsd = areaCostFor(r.shops.length);
    const fresh = store.putArea(project.id, at, r.shops, { total: r.total, cost: costUsd, radiusKm: pl.cfg.radiusKm, categories: pl.categories.names });
    // New since the first pull: one dated change-log event each (the first pull is the baseline, so it makes none).
    // A shop beyond everything the earlier pulls reached came into range when the radius was widened (25 → 50 km): it is not a shop that opened.
    const opened = hadBefore ? fresh.filter((s) => !newlyInRange({ firstSeen: at, km: kmFrom(pl.home, s) }, prior)) : [];
    let events = 0;
    if (opened.length) {
      const day = new Date(at).toISOString().slice(0, 10);
      events = store.addEvents(
        opened.slice(0, MAX_EVENTS).map((s) => ({ id: `area|${project.id}|${s.cid}|${hash(s.title)}`, project: project.id, keyword: EVENT_KEYWORD, kind: "area_new", severity: "info", at, day, who: s.title, summary: newShopSummary(s, kmFrom(pl.home, s)), detail: { cid: s.cid, category: s.category ?? null, km: kmFrom(pl.home, s) } })),
      );
    }
    return { ok: true, found: r.shops.length, total: r.total, new: opened.length, baseline: !hadBefore, events, costUsd };
  }

  return {
    plan,
    pull,
    /** The monthly pass over the clients whose switch is on. Adds `run.area`. */
    async run(tables, run, { projectId = null } = {}) {
      const projects = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && p.areaShops?.on && (!projectId || p.id === projectId));
      if (!projects.length) return;
      const out = { clients: 0, found: 0, new: 0, costUsd: 0 };
      for (const p of projects) {
        const r = await pull(p);
        if (r.skipped || r.code === "no-pin" || r.code === "no-categories") continue;
        out.clients++;
        if (r.ok) {
          out.found += r.found;
          out.new += r.new;
          out.costUsd = +(out.costUsd + r.costUsd).toFixed(6);
        } else {
          out.error = r.reason;
          if (r.code === "spend-ceiling" || r.code === "no-key") {
            out.stopped = r.reason;
            break;
          }
        }
      }
      if (out.clients) run.area = out;
      if (out.costUsd) run.costUsd = +((run.costUsd ?? 0) + out.costUsd).toFixed(6);
    },
  };
}

/** The shops of a client's newest pull with how far they are, whether they rank in the map pack, whether they are new, and whether they are watched. */
export function areaView(store, project, at = Date.now()) {
  const home = project.homePoint && Number.isFinite(project.homePoint.lat) ? { lat: project.homePoint.lat, lng: project.homePoint.lng } : null;
  // Every pull (not only the newest 12 the screen lists): which shops were new, and which only came into range, reads all of them.
  const allPulls = store.areaPulls(project.id, 500);
  const firstPullAt = baselinePullAt(allPulls) ?? store.firstAreaPull(project.id);
  const inPack = new Map(); // cid → { n, best }
  for (const c of store.latest(project.id, { items: 100, kind: "maps" })) {
    for (const it of c.items) {
      if (it.type !== "maps" || !it.cid || it.rankGroup == null || it.rankGroup > 10) continue;
      const e = inPack.get(it.cid) ?? { n: 0, best: null };
      e.n++;
      e.best = e.best == null ? it.rankGroup : Math.min(e.best, it.rankGroup);
      inPack.set(it.cid, e);
    }
  }
  const watched = new Set((project.competitorDomains ?? []).map((d) => String(d).toLowerCase()));
  const own = clientCid(project);
  const rows = store
    .areaShops(project.id)
    .filter((s) => s.cid !== own)
    .map((s) => ({ ...s, km: kmFrom(home, s), mapKeywords: inPack.get(s.cid)?.n ?? 0, bestMaps: inPack.get(s.cid)?.best ?? null, watched: !!s.domain && watched.has(s.domain) }))
    // New: first seen after the baseline pull, and not only because the radius was widened (the screen's rule, now also the log's, the count's and Claude's).
    .map((s) => ({ ...s, isNew: isNewShop(s, firstPullAt, at) && !newlyInRange(s, allPulls) }))
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.mapKeywords - a.mapKeywords || (b.reviews ?? 0) - (a.reviews ?? 0));
  return { rows, firstPullAt, pulls: store.areaPulls(project.id, 12), home };
}

/** DataForSEO's Business Listings calls as the tracker uses them. The login is read at call time; the category list is cached for a week. */
export function dataforseoArea(env = process.env) {
  const file = path.join(env.RANKLENS_STATE_DIR || path.join(os.homedir(), "ranklens-data"), "dataforseo", "listing-categories.json");
  const creds = () => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    return { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD };
  };
  return {
    available: () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
    async categories() {
      try {
        const c = JSON.parse(await fs.readFile(file, "utf8"));
        if (Array.isArray(c?.list) && c.list.length && Date.now() - c.at < LIST_TTL) return c.list;
      } catch {
        /* none yet */
      }
      const m = await import("../companion/providers/dataforseo.mjs");
      const list = await m.listingsCategories(creds());
      if (list.length) {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, JSON.stringify({ at: Date.now(), list }), "utf8").catch(() => {});
      }
      return list;
    },
    async search(o) {
      const m = await import("../companion/providers/dataforseo.mjs");
      return m.listingsSearch({ ...creds(), ...o });
    },
  };
}
