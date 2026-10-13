// ---------------------------------------------------------------------------
// The Planning workspace's routes (docs/LINKMAP-API-CONTRACT.md §15), beside the read API (v1Read.mjs) and built on its helpers:
//
// For LinkMap (bearer token):
//   GET  /api/v1/clients/:id/serp/search?q=&location=&device=   scope read     the newest stored check of any search, tracked or not (§15.1)
//   POST /api/v1/clients/:id/serp/requests                      scope results  { searches: [{ query, location?, device?, why, page? }] } (§15.1)
//   GET  /api/v1/clients/:id/serp/requests[?state=]             scope read     each request: asked | run | declined
//   POST /api/v1/clients/:id/placements/:itemId/revisions       scope results  an edited article, kept as a NEW revision (§15.3)
//   POST /api/v1/clients/:id/page-patches                       scope results  a page patch handed to the web team (§15.4)
//   GET  /api/v1/clients/:id/page-patches[?page=]               scope read     the patches, with the outcome once there is one
//
// For the app (signed in, /api/linkmap/…):
//   GET  /api/linkmap/serp-requests?client=                     the open requests and the recent ones
//   POST /api/linkmap/serp-requests/:id/decline?client=         the owner says no
//   GET  /api/linkmap/revisions?client=[&item=]                 the open revisions (one item's, with text)
//   POST /api/linkmap/revisions/:id/decision?client=            { state: accepted | dismissed, replaced? } after the owner used or dismissed it
//   GET  /api/linkmap/patches?client=[&page=]                   the patches handed over, newest first (the MCP reads them here)
//
// NOTHING HERE SPENDS. A request is a line on a list; the owner's "Run" is the app's own estimate → confirm → run path through the spend guard
// (SERP Explorer), never anything LinkMap or this file can start. Posts need the client's "Send to LinkMap" switch ON. Every text LinkMap wrote
// passes the hard-rule guard (lmGuard.mjs) when it is shown.
// ---------------------------------------------------------------------------

import { toSerpLocation } from "../src/lib/serp/location.ts";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { outcomeView } from "../mcp/tools/timeline.mjs";
import { guardPayload } from "./lmGuard.mjs";
import { readJsonBody } from "./v1Api.mjs";
import { pageOf } from "./v1Paging.mjs";
import { REQUESTS_PER_POST, iso } from "./lmWorkspaceStore.mjs";

const HOUR = 3_600_000;
/** A search checked this recently is not asked for again (the same rule as run_serp_check). */
const FRESH_MS = 12 * HOUR;
/** The vault's own checks are copied into the market store at most this often per client, when a read needs them. */
const MIRROR_EVERY_MS = 15_000;
const MISS_EVERY_MS = 2_000;
const OUTCOMES_PER_READ = 40;
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * @param {{
 *   base: ReturnType<typeof import("./v1Read.mjs").createV1Read>,
 *   store: any,
 *   ws: ReturnType<typeof import("./lmWorkspaceStore.mjs").createWorkspaceStore>,
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   sendJson: (res: any, code: number, body: object) => void,
 *   learn?: () => Promise<any>,
 *   now?: () => number,
 * }} o
 */
export function createLmWorkspace({ base, store, ws, vault, sendJson, learn = async () => null, now = Date.now }) {
  const switchedOn = (p) => !!p.linkmapSync?.on;
  const needStore = () => {
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
  };
  const needOn = (p, what) => {
    if (!switchedOn(p)) throw fail(409, "switch-off", `Send to LinkMap is off for this client: ${what} aren't taken.`);
  };
  /** DataForSEO's name for a place as stored on a check ("Naples, FL" → "Naples,Florida,United States"); a place it can't read stays as typed. */
  const placeOf = (loc) => (loc && String(loc).trim() ? (toSerpLocation(String(loc))?.locationName ?? String(loc).trim()) : null);
  const deviceOf = (d) => {
    if (d === undefined || d === null || d === "") return null;
    if (d !== "desktop" && d !== "mobile") throw fail(400, "bad-request", "device must be desktop or mobile");
    return d;
  };

  // The browser keeps the owner's own checks in the vault, and the scheduler copies them into the market store once an hour: a read that
  // wants the newest one asks for the copy now (idempotent: a check already there is left alone).
  const lastMirror = new Map();
  async function mirrorChecks(p, { miss = false } = {}) {
    if (!store) return false;
    const t = now();
    // A search not found yet may be a check the owner ran a moment ago: then the copy waits only MISS_EVERY_MS, not the full 15 s.
    if (t - (lastMirror.get(p.id) ?? 0) < (miss ? MISS_EVERY_MS : MIRROR_EVERY_MS)) return false;
    lastMirror.set(p.id, t);
    try {
      const snap = await vault.read(["serpCheck"]);
      for (const c of snap?.tables.serpCheck ?? []) {
        if (!c?.id || c.projectId !== p.id || String(c.id).startsWith("sched|") || c.error) continue;
        if (store.addCheck(c, undefined, c.suspect ? { suspect: c.suspect } : {})) continue;
        if (c.suspect) store.markSuspect(c.id, c.suspect);
      }
    } catch {
      /* the vault is unreadable for now: the market store's own checks answer */
    }
    return true;
  }

  const newest = (p, search) => store.newestCheck(p.id, search.query, { location: placeOf(search.location), device: search.device ?? null });

  /** An `asked` request whose search has since been checked (by the owner, a schedule or Claude) is `run`. */
  async function reconcile(p) {
    if (!store) return;
    const open = ws.requestsOf(p.id, { state: "asked" });
    if (!open.length) return;
    await mirrorChecks(p);
    for (const r of open) {
      const c = newest(p, r);
      if (c && c.checkedAt >= Date.parse(r.askedAt)) ws.decideRequest(p.id, r.id, "run", c.id);
    }
  }

  const R = [];
  const route = (method, path, scope, handler) => R.push({ method, path, scope, handler });

  // --- §15.1 the check of any search ----------------------------------------------------------------------------------------------
  route("GET", /^\/api\/v1\/clients\/([^/]+)\/serp\/search$/, "read", async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    needStore();
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q) throw fail(400, "bad-request", "q is required");
    if (q.length > 200) throw fail(400, "bad-request", "q is over 200 characters");
    const device = deviceOf(url.searchParams.get("device"));
    await mirrorChecks(p);
    let c = newest(p, { query: q, location: url.searchParams.get("location"), device });
    if (!c && (await mirrorChecks(p, { miss: true }))) c = newest(p, { query: q, location: url.searchParams.get("location"), device });
    if (!c) throw fail(404, "not-checked", "That search has not been checked. Ask for it with POST serp/requests; the owner runs it.");
    const items = c.items ?? [];
    const organic = items
      .filter((it) => it.type === "organic" && it.rankGroup != null && it.rankGroup <= 10)
      .sort((a, b) => a.rankGroup - b.rankGroup)
      .map((it) => ({ position: it.rankGroup, url: it.url ?? null, domain: it.domain ?? null, title: it.title ?? null }));
    const questions = items.find((it) => it.type === "people_also_ask")?.questions ?? null;
    const snip = items.find((it) => it.type === "featured_snippet");
    const pack = items.filter((it) => it.type === "local_pack").sort((a, b) => a.rankGroup - b.rankGroup);
    // A check made before RankLens kept People Also Ask has the box in its item types but no questions: unknown (null), never "none".
    const askedBefore = !questions && (c.itemTypes ?? []).includes("people_also_ask");
    const data = {
      query: q,
      keyword: c.keyword,
      location: c.location,
      device: c.device,
      checkedAt: iso(c.checkedAt),
      depth: c.depth,
      organic,
      peopleAlsoAsk: askedBefore ? null : (questions ?? []),
      featuredSnippet: snip ? { url: snip.url ?? null, title: snip.title ?? null, text: snip.description ?? null } : null,
      mapPack: pack.length ? pack.map((it) => ({ position: it.rankGroup, name: it.title ?? null, cid: it.cid ?? null, domain: it.domain ?? null })) : null,
      ...(askedBefore ? { note: "This check was stored before RankLens kept People Also Ask, so its questions are unknown (null); a new check has them." } : {}),
    };
    // What Google showed is Google's words: through the hard-rule guard like every LinkMap-visible text.
    sendJson(res, 200, { ...base.envelope(p), ...guardPayload(data).payload });
  });

  // --- §15.1 requests ---------------------------------------------------------------------------------------------------------------
  route("POST", /^\/api\/v1\/clients\/([^/]+)\/serp\/requests$/, "results", async ({ req, res, params }) => {
    const p = await base.projectOf(params[0]);
    needStore();
    needOn(p, "requests for checks");
    const b = await readJsonBody(req, 200_000);
    if (!Array.isArray(b.searches) || !b.searches.length) throw fail(400, "bad-request", "searches must be a list of { query, location?, device?, why, page? }");
    if (b.searches.length > REQUESTS_PER_POST) throw fail(400, "bad-request", `at most ${REQUESTS_PER_POST} searches in one post`);
    const text = (v, name, max, required) => {
      if (v === undefined || v === null || v === "") {
        if (required) throw fail(400, "bad-request", `${name} is required`);
        return null;
      }
      if (typeof v !== "string" || v.trim().length > max) throw fail(400, "bad-request", `${name} must be text of at most ${max} characters`);
      return v.trim();
    };
    const searches = b.searches.map((s, i) => {
      if (!s || typeof s !== "object") throw fail(400, "bad-request", `searches[${i}] must be an object`);
      return { query: text(s.query, `searches[${i}].query`, 200, true), location: text(s.location, `searches[${i}].location`, 200), device: deviceOf(s.device) ?? "desktop", why: text(s.why, `searches[${i}].why`, 500, true), page: text(s.page, `searches[${i}].page`, 2000) };
    });
    await mirrorChecks(p);
    const out = ws.addRequests(p.id, searches, {
      fresh: (s) => {
        const c = newest(p, s);
        return !!c && now() - c.checkedAt < FRESH_MS;
      },
    });
    sendJson(res, 200, { ...base.envelope(p), kept: guardPayload(out.kept).payload, skipped: out.skipped, open: ws.requestsOf(p.id, { state: "asked" }).length });
  });

  route("GET", /^\/api\/v1\/clients\/([^/]+)\/serp\/requests$/, "read", async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    const state = url.searchParams.get("state");
    if (state && !["asked", "run", "declined"].includes(state)) throw fail(400, "bad-request", "state must be asked, run or declined");
    await reconcile(p);
    const pg = pageOf(ws.requestsOf(p.id, { state }), url);
    sendJson(res, 200, { ...base.envelope(p), ...guardPayload({ items: pg.items }).payload, total: pg.total, nextCursor: pg.nextCursor });
  });

  // --- §15.3 an edited article ------------------------------------------------------------------------------------------------------
  route("POST", /^\/api\/v1\/clients\/([^/]+)\/placements\/([^/]+)\/revisions$/, "results", async ({ req, res, params }) => {
    const p = await base.projectOf(params[0]);
    needOn(p, "edited articles");
    const item = base.forClient((await base.tablesOf(["linkPlanItem"])).linkPlanItem, p).find((i) => i.id === params[1]);
    if (!item) throw fail(404, "not-found", "No such Link Plan item for this client.");
    const b = await readJsonBody(req, 160_000);
    const out = ws.addRevision(p.id, item.id, b);
    sendJson(res, 200, { ...base.envelope(p), itemId: item.id, id: out.id, duplicate: out.duplicate, state: "open" });
  });

  // --- §15.4 page patches -----------------------------------------------------------------------------------------------------------
  route("POST", /^\/api\/v1\/clients\/([^/]+)\/page-patches$/, "results", async ({ req, res, params }) => {
    const p = await base.projectOf(params[0]);
    needOn(p, "page patches");
    const b = await readJsonBody(req, 300_000);
    const out = ws.addPatch(p.id, b);
    sendJson(res, 200, { ...base.envelope(p), patchId: b.patchId, id: out.id, duplicate: out.duplicate });
  });

  route("GET", /^\/api\/v1\/clients\/([^/]+)\/page-patches$/, "read", async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    const page = url.searchParams.get("page");
    const pageKey = page && (/^https?:\/\//i.test(page) || page.includes(".")) ? canonicalUrlKey(/^https?:\/\//i.test(page) ? page : `https://${page}`) : null;
    if (page && !pageKey) throw fail(400, "bad-request", "page must be a page address");
    const rows = ws.patchesOf(p.id, { pageKey }).reverse();
    const pg = pageOf(rows, url);
    // The outcome of each patch as "Did it work?" reads it for a finished change on that page (change_outcome's computation, the same
    // words as work-results): null until there is a reading. At most the newest 40 on this read.
    let events = null;
    const l = await learn().catch(() => null);
    if (l) events = await l.events(p.id, {}).catch(() => null);
    const items = [];
    for (const [i, x] of pg.items.entries()) {
      let outcome = null;
      if (l && events && i < OUTCOMES_PER_READ) {
        const o = await l.outcome(p.id, { scope: { kind: "page", value: x.page }, day: String(x.handedOverAt).slice(0, 10), exceptEventId: `pp|${x.patchId}`, eventsOut: events }).catch(() => null);
        if (o) {
          const v = outcomeView(o);
          if (v.results.some((r) => r.verdict !== "no-history")) outcome = { ...v, label: "indicative-not-proof" };
        }
      }
      items.push({ ...x, outcome });
    }
    sendJson(res, 200, { ...base.envelope(p), page: pageKey, ...guardPayload({ items }).payload, total: pg.total, nextCursor: pg.nextCursor });
  });

  // --- for the app ------------------------------------------------------------------------------------------------------------------
  async function handleApp(req, res, url) {
    const path = url.pathname;
    const isMine = path === "/api/linkmap/serp-requests" || path === "/api/linkmap/revisions" || path === "/api/linkmap/patches" || /^\/api\/linkmap\/(serp-requests\/[^/]+\/decline|revisions\/[^/]+\/decision)$/.test(path);
    if (!isMine) return false;
    try {
      const client = url.searchParams.get("client");
      if (!client) throw fail(400, "client-required", "?client=<project id> is required");
      const p = await base.projectOf(client);
      if (req.method === "GET" && path === "/api/linkmap/serp-requests") {
        await reconcile(p);
        const all = ws.requestsOf(p.id);
        return sendJson(res, 200, { ok: true, on: switchedOn(p), open: guardPayload(all.filter((r) => r.state === "asked")).payload, recent: guardPayload(all.filter((r) => r.state !== "asked").reverse().slice(0, 20)).payload }), true;
      }
      let m = /^\/api\/linkmap\/serp-requests\/([^/]+)\/decline$/.exec(path);
      if (req.method === "POST" && m) {
        if (!ws.decideRequest(p.id, m[1], "declined")) throw fail(409, "bad-state", "That request is not open.");
        return sendJson(res, 200, { ok: true }), true;
      }
      if (req.method === "GET" && path === "/api/linkmap/revisions") {
        const item = url.searchParams.get("item");
        const rows = item ? ws.revisionsOf(p.id, item) : ws.openRevisions(p.id);
        return sendJson(res, 200, { ok: true, revisions: guardPayload(rows).payload }), true;
      }
      if (req.method === "GET" && path === "/api/linkmap/patches") {
        const page = url.searchParams.get("page");
        const pageKey = page ? canonicalUrlKey(/^https?:\/\//i.test(page) ? page : `https://${page}`) : null;
        return sendJson(res, 200, { ok: true, patches: guardPayload(ws.patchesOf(p.id, { pageKey }).reverse().slice(0, 200)).payload }), true;
      }
      m = /^\/api\/linkmap\/revisions\/([^/]+)\/decision$/.exec(path);
      if (req.method === "POST" && m) {
        const b = await readJsonBody(req, 400_000);
        if (!["accepted", "dismissed"].includes(b?.state)) throw fail(400, "bad-request", "state must be accepted or dismissed");
        const replaced = b.state === "accepted" ? { title: String(b.replaced?.title ?? "").slice(0, 300), text: String(b.replaced?.text ?? "").slice(0, 200_000) } : null;
        if (!ws.decideRevision(p.id, m[1], b.state, replaced)) throw fail(409, "bad-state", "That revision is not open.");
        return sendJson(res, 200, { ok: true }), true;
      }
      return sendJson(res, 405, { ok: false, code: "bad-method" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      sendJson(res, status, { ok: false, code: e?.code ?? "linkmap", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }

  return { v1Routes: R, handleApp, reconcile };
}

