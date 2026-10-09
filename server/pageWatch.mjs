// ---------------------------------------------------------------------------
// The page watch (docs/DATA-PLAN.md §4): a title, meta description, H1, content, schema or link change made outside RankLens (by the
// client, a developer, WordPress) is still recorded, so the timeline never depends on someone remembering to write it down.
//
// Once a week, for free, ONE guarded fetch per tracked page — each client's target pages (the page a tracked keyword is meant to
// win) and its top pages (by Search Console clicks). Each read is kept for good (pageWatchStore.mjs); a difference between two
// good reads becomes a change with before → after, which the timeline shows as an event.
//
// POLITE, by construction:
//   - one request per page per week (a failed read is tried again after a day, twice, then it waits for the week);
//   - only the client's own site, never another host;
//   - a real browser's User-Agent, with the tool's name at the end;
//   - robots.txt is read (once per site per 12 hours) and obeyed: a disallowed page is not fetched and is recorded as blocked;
//   - at least a few seconds between two requests to the same site, and a small number of pages per tick;
//   - fetched through companion/net.mjs's safeFetch: no private addresses, one deadline, a byte ceiling.
// Free: nothing here calls a paid API. RANKLENS_PAGE_WATCH=0 turns the timer off.
// ---------------------------------------------------------------------------

import { safeFetch } from "../companion/net.mjs";
import { FIELD_KIND, diffFacts, extractPageFacts, notThePage, robotsAllows } from "./pageFacts.mjs";

export const WATCH_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 RankLens-PageWatch/1.0";
export const WEEK_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;
export const MAX_PAGES_PER_CLIENT = 40;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- which pages, and which of them are due ---------------------------------------------------------------------------------

const hostKey = (h) => String(h).toLowerCase().replace(/^www\./, "").replace(/\.$/, "");

/** A client's bare host from the fields the project has used for it (the same order as src/lib/projectDomain.ts). */
export function hostOfProject(p) {
  const norm = (v) => {
    if (!v) return undefined;
    let s = String(v).trim().toLowerCase();
    if (!s) return undefined;
    s = s.replace(/^sc-domain:/, "").replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^[^@/]*@/, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : undefined;
  };
  return norm(p?.domain) ?? norm(p?.client) ?? norm(p?.gscProperty) ?? norm(p?.business?.website);
}

/** A page address to watch: http(s), on the client's own site, without a fragment or tracking parameters; null otherwise. */
export function watchUrl(raw, host) {
  try {
    const s = String(raw ?? "").trim();
    if (!s) return null;
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : s.startsWith("/") ? `https://${host}${s}` : `https://${s}`);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (hostKey(u.hostname) !== hostKey(host)) return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid|msclkid)/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch {
    return null;
  }
}

/** The pages to watch for one client: target pages first, then top pages, de-duplicated, at most `max`. */
export function pagesToWatch({ host, targetPages = [], topPages = [], max = MAX_PAGES_PER_CLIENT }) {
  const seen = new Set();
  const out = [];
  for (const [source, list] of [["target", targetPages], ["top", topPages]]) {
    for (const raw of list) {
      const url = watchUrl(raw, host);
      const key = url?.replace(/\/+$/, "");
      if (!url || seen.has(key)) continue;
      seen.add(key);
      out.push({ url, source });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Is this page due for a fetch: never read, a week since the last try, or a failed try a day old (twice at most; a robots ban waits for the week). */
export function isDue(attempts, now, { force = false } = {}) {
  const last = attempts[0];
  if (!last) return true;
  const age = now - last.fetchedAt;
  if (force) return age >= 6 * 3600_000; // "check now" never means twice within hours
  if (age >= WEEK_MS - 3600_000) return true;
  const failed = (a) => !!a.error && !a.words;
  if (!failed(last) || /^blocked/.test(last.error ?? "")) return false;
  let inARow = 0;
  for (const a of attempts) {
    if (!failed(a)) break;
    inARow++;
  }
  return inARow <= 2 && age >= DAY_MS;
}

// --- fetching, politely -----------------------------------------------------------------------------------------------------

/** The default page fetcher: robots.txt first (cached 12 h per site), then the page. Returns { status, finalUrl, html, error, blocked }. */
export function createFetcher({ fetch = safeFetch, now = Date.now } = {}) {
  const robots = new Map(); // origin → { at, txt }
  async function robotsFor(origin) {
    const hit = robots.get(origin);
    if (hit && now() - hit.at < 12 * 3600_000) return hit.txt;
    let txt = "";
    try {
      const res = await fetch(`${origin}/robots.txt`, { headers: { "user-agent": WATCH_UA }, timeoutMs: 10_000, maxBytes: 500 * 1024 });
      if (res.ok) txt = await res.text({ maxBytes: 500 * 1024, truncate: true });
      else res.cancel?.();
    } catch {
      txt = ""; // no usable robots.txt is not a ban
    }
    robots.set(origin, { at: now(), txt });
    return txt;
  }
  return async function fetchPage(url) {
    const u = new URL(url);
    const txt = await robotsFor(u.origin);
    if (!robotsAllows(txt, `${u.pathname}${u.search}`)) return { status: null, blocked: true, error: "blocked by robots.txt" };
    try {
      const res = await fetch(url, { headers: { "user-agent": WATCH_UA, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "accept-language": "en-US,en;q=0.9" }, timeoutMs: 20_000, maxBytes: MAX_HTML_BYTES });
      const type = String(res.headers.get("content-type") ?? "");
      if (!res.ok) {
        res.cancel?.();
        return { status: res.status, finalUrl: res.url, error: `HTTP ${res.status}` };
      }
      if (type && !/html|xml/i.test(type)) {
        res.cancel?.();
        return { status: res.status, finalUrl: res.url, error: `not a web page (${type.split(";")[0]})` };
      }
      return { status: res.status, finalUrl: res.url, html: await res.text({ maxBytes: MAX_HTML_BYTES, truncate: true }) };
    } catch (e) {
      return { status: null, error: String(e?.message || e).slice(0, 200) };
    }
  };
}

/** A page address as its path and query, for a line of text. */
const pathOf = (u) => {
  try {
    const p = new URL(u);
    return `${p.pathname}${p.search}`;
  } catch {
    return String(u);
  }
};
/** The same without a trailing slash, to tell a redirect to another page from a slash being added. */
const samePath = (a, b) => pathOf(a).replace(/\/+(?=\?|$)/, "") === pathOf(b).replace(/\/+(?=\?|$)/, "");

// --- the watch ----------------------------------------------------------------------------------------------------------------

/**
 * @param {{
 *   store: ReturnType<typeof import("./pageWatchStore.mjs").openPageWatchStore> extends Promise<infer R> ? (R extends { store: infer S } ? S : never) : never,
 *   projects: () => Promise<Array<{ id: string, name?: string, host: string, targetPages: string[], topPages: () => Promise<string[]> }>>,
 *   fetchPage?: (url: string) => Promise<{ status: number|null, finalUrl?: string, html?: string, error?: string, blocked?: boolean }>,
 *   gapMs?: number, perTick?: number, now?: () => number, log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createPageWatch({ store, projects, fetchPage = createFetcher(), gapMs = 3000, perTick = 30, now = Date.now, log = console }) {
  let running = null;
  const state = { lastRun: null, lastError: null };
  const lastAtHost = new Map();

  async function gate(host) {
    const wait = (lastAtHost.get(host) ?? 0) + gapMs - now();
    if (wait > 0) await sleep(wait);
    lastAtHost.set(host, now());
  }

  /** One page: fetch, store, find the changes. */
  async function watchOne(client, host, page, t) {
    await gate(host);
    const got = await fetchPage(page.url);
    const at = now();
    const prev = store.lastGood(client, page.url);
    if (!got.html) {
      const snap = store.addSnapshot({ client, url: page.url, fetchedAt: at, status: got.status, finalUrl: got.finalUrl ?? null, error: got.error ?? "no answer", source: page.source });
      const changes = [];
      // A page that answered 404/410 twice in a row, after having been read, is gone: one change, once.
      if (prev && (got.status === 404 || got.status === 410)) {
        const earlier = store.recentAttempts(client, page.url, 2)[1];
        const after = store.changes(client, { from: prev.fetchedAt, to: at + 1, url: page.url }).some((c) => c.field === "gone");
        if (earlier && (earlier.status === 404 || earlier.status === 410) && !after) changes.push({ id: `pw|${client}|${page.url}|gone|${day(at)}`, client, url: page.url, at, field: "gone", kind: FIELD_KIND.gone, before: "live", after: `HTTP ${got.status}`, summary: `Page is gone on ${pathOf(page.url)}: HTTP ${got.status} on two reads in a row`, snapshotId: snap.id });
      }
      if (changes.length) t.changes += store.addChanges(changes);
      t.failed++;
      return;
    }
    const finalUrl = got.finalUrl ?? page.url;
    const facts = extractPageFacts(got.html, finalUrl);
    // A challenge, an error or a maintenance page is a failed read, not a new version of the page (pageFacts.mjs notThePage). A page
    // that really lost its words is seen again next week: a second read like this one, compared with it, is then the change.
    const prevAttempt = store.recentAttempts(client, page.url, 1)[0];
    const lastWasThin = prevAttempt && /almost all the words went/.test(prevAttempt.error ?? "");
    const odd = notThePage(facts, prev);
    if (odd && !(lastWasThin && /almost all the words went/.test(odd))) {
      store.addSnapshot({ client, url: page.url, fetchedAt: at, status: got.status, finalUrl, error: odd, source: page.source });
      t.failed++;
      return;
    }
    const snap = store.addSnapshot({ client, url: page.url, fetchedAt: at, status: got.status, finalUrl, facts, baseline: !prev, source: page.source });
    t.read++;
    if (!prev) return; // the first good read is the baseline: nothing changed yet
    const where = pathOf(page.url);
    const found = diffFacts(prev, facts, where);
    // The page now redirects somewhere it did not before (or no longer does).
    const was = prev.finalUrl || page.url;
    if (!samePath(was, finalUrl)) found.push({ field: "redirect", before: pathOf(was), after: pathOf(finalUrl), summary: samePath(finalUrl, page.url) ? `Page no longer redirects on ${where} (it was going to ${pathOf(was)})` : `Page now redirects on ${where}: to ${pathOf(finalUrl)}` });
    const changes = found.map((c) => ({ id: `pw|${client}|${page.url}|${c.field}|${day(at)}`, client, url: page.url, at, field: c.field, kind: FIELD_KIND[c.field] ?? "other", before: c.before, after: c.after, summary: c.summary, snapshotId: snap.id }));
    if (changes.length) {
      t.changes += store.addChanges(changes);
      log.log(`[page-watch] ${changes.length} change(s) on ${page.url}: ${changes.map((c) => c.field).join(", ")}`);
    }
  }
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);

  async function run({ client = null, force = false } = {}) {
    const t = { at: now(), pagesDue: 0, read: 0, failed: 0, changes: 0, skipped: 0 };
    try {
      const list = (await projects()).filter((p) => !client || p.id === client);
      const due = [];
      for (const p of list) {
        let top = [];
        try {
          top = await p.topPages();
        } catch {
          top = [];
        }
        for (const page of pagesToWatch({ host: p.host, targetPages: p.targetPages, topPages: top })) {
          const attempts = store.recentAttempts(p.id, page.url, 3);
          if (isDue(attempts, now(), { force })) due.push({ client: p.id, host: p.host, page, last: attempts[0]?.fetchedAt ?? 0 });
        }
      }
      due.sort((a, b) => a.last - b.last);
      t.pagesDue = due.length;
      const batch = force ? due : due.slice(0, perTick);
      t.skipped = due.length - batch.length;
      for (const d of batch) {
        try {
          await watchOne(d.client, d.host, d.page, t);
        } catch (e) {
          t.failed++;
          log.warn?.(`[page-watch] ${d.page.url}: ${e?.message || e}`);
        }
      }
      state.lastError = null;
    } catch (e) {
      t.error = String(e?.message || e);
      state.lastError = { at: now(), message: t.error };
      log.warn?.(`[page-watch] ${t.error}`);
    }
    state.lastRun = t;
    return t;
  }

  return {
    /** Run now (the timer's tick, or "check now" for one client). One at a time. */
    runOnce(opts) {
      running ??= run(opts).finally(() => {
        running = null;
      });
      return running;
    },
    running: () => !!running,
    status: () => ({ running: !!running, ...state, store: store.stats() }),
    start({ firstAfterMs = 6 * 60_000, everyMs = 10 * 60_000 } = {}) {
      const tick = () => void this.runOnce().catch((e) => log.warn?.(`[page-watch] ${e?.message || e}`));
      setTimeout(tick, firstAfterMs).unref?.();
      setInterval(tick, everyMs).unref?.();
    },
  };
}

// --- the app's routes -------------------------------------------------------------------------------------------------------------

/** GET /api/watch/changes|pages|status, POST /api/watch/run. @returns {(req, res, url: URL) => Promise<boolean>} */
export function createPageWatchApi({ watch, store, sendJson }) {
  return async function handle(req, res, url) {
    const q = (k) => url.searchParams.get(k);
    if (req.method === "GET" && url.pathname === "/api/watch/status") return sendJson(res, 200, { ok: true, ...watch.status() }), true;
    if (req.method === "GET" && url.pathname === "/api/watch/changes") {
      const client = q("client");
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required" }), true;
      const from = Number(q("from")) || 0;
      const to = Number(q("to")) || Date.now() + 1;
      return sendJson(res, 200, { ok: true, changes: store.changes(client, { from, to, url: q("url") || null, limit: Math.min(2000, Number(q("limit")) || 500) }) }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/watch/pages") {
      const client = q("client");
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required" }), true;
      return sendJson(res, 200, { ok: true, pages: store.pages(client) }), true;
    }
    if (req.method === "POST" && url.pathname === "/api/watch/run") {
      const client = q("client");
      if (!client || q("confirm") !== "run") return sendJson(res, 400, { ok: false, code: "confirm-required", message: "Needs client and confirm=run." }), true;
      if (watch.running()) return sendJson(res, 409, { ok: false, code: "already-running" }), true;
      void watch.runOnce({ client, force: true });
      return sendJson(res, 202, { ok: true, started: true }), true;
    }
    return false;
  };
}
