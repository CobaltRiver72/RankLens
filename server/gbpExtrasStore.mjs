// ---------------------------------------------------------------------------
// The Business Profile extras' own store (Local → Spam listings, Reviews vs the top 3, Posts and photos, Profile gap, Other sites). It lives in
// the market store's SQLite file (the `db` it exposes), so the daily off-server backup carries it with no extra wiring. The reviews, posts and
// profile snapshots themselves stay in the market store's gbp_* tables (GBP tracking and these reads share them); this file holds only what is new:
//
//   gbpx_mark        "Not spam" marks, a LOG: the newest row per client and listing is the current state; nothing is ever deleted
//   gbpx_tick        the profile checklist's ticks, a log in the same way
//   gbpx_draft       reply drafts (state "wanted" = the owner asked, "drafted" = Claude or the owner wrote one): a log; nothing is ever posted
//   gbpx_switch      the two monthly switches (review race, posts and photos), OFF until turned on
//   gbpx_read        every paid read these features made: when, how much, what it cost (the response's own `cost`), and whether it was the first
//                    (the 12-month history, bought once per business)
//   gbpx_ext_review  the reviews Google shows from other sites (extended_reviews), kept once each
//   gbpx_site        a business website's page title, fetched free, for the keyword-stuffed-name check
//
// Nothing here makes a paid call.
// ---------------------------------------------------------------------------

const SCHEMA = `
CREATE TABLE IF NOT EXISTS gbpx_mark (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  state TEXT NOT NULL,
  name TEXT,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX IF NOT EXISTS gbpx_mark_c ON gbpx_mark (client, cid, id);
CREATE TABLE IF NOT EXISTS gbpx_tick (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  key TEXT NOT NULL,
  ticked INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX IF NOT EXISTS gbpx_tick_c ON gbpx_tick (client, key, id);
CREATE TABLE IF NOT EXISTS gbpx_draft (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  review_id TEXT NOT NULL,
  state TEXT NOT NULL,
  text TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX IF NOT EXISTS gbpx_draft_c ON gbpx_draft (client, review_id, id);
CREATE TABLE IF NOT EXISTS gbpx_switch (
  client TEXT NOT NULL,
  feature TEXT NOT NULL,
  on_ INTEGER NOT NULL DEFAULT 0,
  since INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (client, feature)
);
CREATE TABLE IF NOT EXISTS gbpx_read (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  feature TEXT NOT NULL,
  cid TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  depth INTEGER,
  usd REAL,
  first INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  note TEXT,
  trigger TEXT NOT NULL DEFAULT 'person'
);
CREATE INDEX IF NOT EXISTS gbpx_read_c ON gbpx_read (client, feature, cid, at);
CREATE TABLE IF NOT EXISTS gbpx_ext_review (
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  review_id TEXT NOT NULL,
  site TEXT NOT NULL,
  domain TEXT,
  rating REAL,
  at INTEGER,
  text TEXT,
  reviewer TEXT,
  has_reply INTEGER NOT NULL DEFAULT 0,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (client, cid, review_id)
);
CREATE TABLE IF NOT EXISTS gbpx_site (
  domain TEXT PRIMARY KEY,
  title TEXT,
  fetched_at INTEGER NOT NULL,
  error TEXT
);
`;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * @param {import("node:sqlite").DatabaseSync} db the market store's database
 * @param {{ now?: () => number }} [o]
 */
export function createGbpExtrasStore(db, { now = Date.now } = {}) {
  db.exec(SCHEMA);
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const tx = (fn) => {
    db.exec("BEGIN");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* nothing */
      }
      throw e;
    }
  };

  // --- "Not spam" marks ---------------------------------------------------------------------------------------------------------
  /** Mark a listing "not spam" (state "not_spam") or take the mark off (state "cleared"): a new row each time, none ever removed. */
  function setMark({ client, cid, state, name = null, note = null, by = "person", at = now() }) {
    if (!["not_spam", "cleared"].includes(state)) throw Object.assign(new Error('state must be "not_spam" or "cleared"'), { status: 400 });
    prep("INSERT INTO gbpx_mark (client, cid, state, name, note, at, by) VALUES (?,?,?,?,?,?,?)").run(String(client), String(cid), state, name, note ? String(note).slice(0, 500) : null, Math.floor(at), by);
    return marksOf(client).get(String(cid)) ?? null;
  }
  /** The listings of a client currently marked not spam: cid → { at, note, name, by }. */
  function marksOf(client) {
    const out = new Map();
    for (const r of prep("SELECT * FROM gbpx_mark m WHERE client = ? AND id = (SELECT MAX(id) FROM gbpx_mark x WHERE x.client = m.client AND x.cid = m.cid)").all(String(client))) {
      if (r.state === "not_spam") out.set(r.cid, { at: r.at, note: r.note, name: r.name, by: r.by });
    }
    return out;
  }
  const markLog = (client, limit = 200) => prep("SELECT cid, state, name, note, at, by FROM gbpx_mark WHERE client = ? ORDER BY id DESC LIMIT ?").all(String(client), limit);

  // --- checklist ticks ----------------------------------------------------------------------------------------------------------
  function setTick({ client, key, ticked, by = "person", at = now() }) {
    prep("INSERT INTO gbpx_tick (client, key, ticked, at, by) VALUES (?,?,?,?,?)").run(String(client), String(key).slice(0, 200), ticked ? 1 : 0, Math.floor(at), by);
    return { key, ticked: !!ticked, at };
  }
  /** The current tick of every line of a client: [{ key, ticked, at }] (the newest row per key). */
  const ticksOf = (client) =>
    prep("SELECT key, ticked, at FROM gbpx_tick t WHERE client = ? AND id = (SELECT MAX(id) FROM gbpx_tick x WHERE x.client = t.client AND x.key = t.key)")
      .all(String(client))
      .map((r) => ({ key: r.key, ticked: !!r.ticked, at: r.at }));

  // --- reply drafts -------------------------------------------------------------------------------------------------------------
  /** `state` "wanted": the owner asked for a draft. "drafted": text is the draft. A new row each time; nothing is posted anywhere. */
  function setDraft({ client, cid, reviewId, state, text = null, by = "person", at = now() }) {
    if (!["wanted", "drafted"].includes(state)) throw Object.assign(new Error('state must be "wanted" or "drafted"'), { status: 400 });
    if (state === "drafted" && !String(text ?? "").trim()) throw Object.assign(new Error("a draft needs text"), { status: 400 });
    prep("INSERT INTO gbpx_draft (client, cid, review_id, state, text, at, by) VALUES (?,?,?,?,?,?,?)").run(String(client), String(cid), String(reviewId), state, text == null ? null : String(text).slice(0, 4000), Math.floor(at), by);
    return draftsOf(client).get(String(reviewId)) ?? null;
  }
  /** The current state of each review's draft: reviewId → { state, text, at, by } (the newest "drafted" text is kept when a later "wanted" asks again). */
  function draftsOf(client) {
    const out = new Map();
    for (const r of prep("SELECT * FROM gbpx_draft WHERE client = ? ORDER BY id").all(String(client))) {
      const cur = out.get(r.review_id);
      if (r.state === "drafted") out.set(r.review_id, { cid: r.cid, state: "drafted", text: r.text, at: r.at, by: r.by });
      else if (!cur) out.set(r.review_id, { cid: r.cid, state: "wanted", text: null, at: r.at, by: r.by });
    }
    return out;
  }

  // --- the monthly switches -----------------------------------------------------------------------------------------------------
  function getSwitch(client, feature) {
    const r = prep("SELECT * FROM gbpx_switch WHERE client = ? AND feature = ?").get(String(client), feature);
    return r ? { client, feature, on: !!r.on_, since: r.since, updatedAt: r.updated_at } : { client, feature, on: false, since: null, updatedAt: null };
  }
  function setSwitch(client, feature, { on }) {
    const cur = getSwitch(client, feature);
    const t = now();
    prep("INSERT INTO gbpx_switch (client, feature, on_, since, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(client, feature) DO UPDATE SET on_ = excluded.on_, since = excluded.since, updated_at = excluded.updated_at").run(String(client), feature, on ? 1 : 0, on ? (cur.on ? cur.since : t) : cur.since, t);
    return getSwitch(client, feature);
  }
  const switchesOn = (feature) => prep("SELECT client, feature, since FROM gbpx_switch WHERE feature = ? AND on_ = 1").all(feature);

  // --- paid reads ----------------------------------------------------------------------------------------------------------------
  function addRead({ client, feature, cid, kind, depth = null, usd = null, first = false, status = "ok", note = null, trigger = "person", at = now() }) {
    prep("INSERT INTO gbpx_read (client, feature, cid, kind, at, depth, usd, first, status, note, trigger) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(String(client), feature, String(cid), kind, Math.floor(at), depth, num(usd), first ? 1 : 0, status, note ? String(note).slice(0, 300) : null, trigger);
  }
  const readOut = (r) => ({ client: r.client, feature: r.feature, cid: r.cid, kind: r.kind, at: r.at, depth: r.depth, usd: r.usd, first: !!r.first, status: r.status, note: r.note, trigger: r.trigger });
  /** The newest ok read (and the newest failed one) of a feature for a client: { okAt, failAt }. A feature-wide mark: `cid` "*" rows are the pass itself. */
  function lastRuns(client, feature) {
    const ok = prep("SELECT MAX(at) AS at FROM gbpx_read WHERE client = ? AND feature = ? AND status = 'ok'").get(String(client), feature)?.at ?? null;
    const fail = prep("SELECT MAX(at) AS at FROM gbpx_read WHERE client = ? AND feature = ? AND status = 'failed'").get(String(client), feature)?.at ?? null;
    return { okAt: ok, failAt: fail };
  }
  /**
   * The newest WHOLE-PASS result of a feature for a client: { okAt, failAt } from the `cid` "*" pass rows only. This is what "is this month's pass due"
   * reads. lastRuns counts every business's ok row, so a pass whose profile batch worked and whose posts batch failed (or stopped at the ceiling, or in
   * which only some businesses answered) looked finished and was not tried again for 29 days. A client with no pass row at all (reads made before the
   * pass was written down) falls back to lastRuns, as before.
   */
  function lastPass(client, feature) {
    const at = (status) => prep("SELECT MAX(at) AS at FROM gbpx_read WHERE client = ? AND feature = ? AND cid = '*' AND kind = 'pass' AND status = ?").get(String(client), feature, status)?.at ?? null;
    const okAt = at("ok");
    const failAt = at("failed");
    if (okAt == null && failAt == null) return lastRuns(client, feature);
    // How many passes failed since the last good one (a business that never answers must not be bought every day for ever).
    const failedInARow = Number(prep("SELECT COUNT(*) AS n FROM gbpx_read WHERE client = ? AND feature = ? AND cid = '*' AND kind = 'pass' AND status = 'failed' AND at > ?").get(String(client), feature, okAt ?? 0)?.n ?? 0);
    return { okAt, failAt, failedInARow };
  }
  /** Businesses whose 12-month history of this feature was already bought: a Set of cids. */
  const backfilled = (client, feature, kind) => new Set(prep("SELECT DISTINCT cid FROM gbpx_read WHERE client = ? AND feature = ? AND kind = ? AND first = 1 AND status = 'ok'").all(String(client), feature, kind).map((r) => r.cid));
  const readsOf = (client, feature = null, limit = 100) => prep("SELECT * FROM gbpx_read WHERE client = ? AND (? IS NULL OR feature = ?) ORDER BY id DESC LIMIT ?").all(String(client), feature, feature, limit).map(readOut);
  /** What a client's paid reads of these features cost in a month (yyyy-mm), from the responses' own costs. */
  const spentIn = (client, month) => prep("SELECT ROUND(COALESCE(SUM(usd), 0), 6) AS usd FROM gbpx_read WHERE client = ? AND status = 'ok' AND strftime('%Y-%m', at / 1000, 'unixepoch') = ?").get(String(client), month)?.usd ?? 0;

  // --- reviews from other sites --------------------------------------------------------------------------------------------------
  function addExtReviews(client, cid, rows, at = now()) {
    const ins = prep("INSERT INTO gbpx_ext_review (client, cid, review_id, site, domain, rating, at, text, reviewer, has_reply, read_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(client, cid, review_id) DO UPDATE SET site = excluded.site, domain = excluded.domain, rating = excluded.rating, at = excluded.at, text = excluded.text, reviewer = excluded.reviewer, has_reply = excluded.has_reply, read_at = excluded.read_at");
    let n = 0;
    tx(() => {
      for (const r of rows) {
        if (!r?.reviewId || !r.site) continue;
        ins.run(String(client), String(cid), String(r.reviewId), String(r.site).slice(0, 80), r.domain ?? null, num(r.rating), num(r.at), r.text ? String(r.text).slice(0, 600) : null, r.reviewer ?? null, r.hasReply ? 1 : 0, Math.floor(at));
        n++;
      }
    });
    return n;
  }
  const extReviewsOf = (client, cid) =>
    prep("SELECT * FROM gbpx_ext_review WHERE client = ? AND cid = ? ORDER BY COALESCE(at, 0) DESC").all(String(client), String(cid)).map((r) => ({ reviewId: r.review_id, site: r.site, domain: r.domain, rating: r.rating, at: r.at, text: r.text, reviewer: r.reviewer, hasReply: !!r.has_reply, readAt: r.read_at }));
  /** When each business's other-site reviews were last read: cid → ms. */
  const extReadAt = (client) => Object.fromEntries(prep("SELECT cid, MAX(at) AS at FROM gbpx_read WHERE client = ? AND feature = 'other-sites' AND status = 'ok' GROUP BY cid").all(String(client)).map((r) => [r.cid, r.at]));

  // --- website titles ------------------------------------------------------------------------------------------------------------
  const getSiteTitle = (domain) => {
    const r = prep("SELECT domain, title, fetched_at, error FROM gbpx_site WHERE domain = ?").get(String(domain));
    return r ? { domain: r.domain, title: r.title, fetchedAt: r.fetched_at, error: r.error } : null;
  };
  const putSiteTitle = (domain, title, error = null, at = now()) => void prep("INSERT OR REPLACE INTO gbpx_site (domain, title, fetched_at, error) VALUES (?,?,?,?)").run(String(domain), title ? String(title).slice(0, 300) : null, Math.floor(at), error ? String(error).slice(0, 200) : null);

  const stats = () => {
    const c = (t) => prep(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return { marks: c("gbpx_mark"), ticks: c("gbpx_tick"), drafts: c("gbpx_draft"), reads: c("gbpx_read"), otherSiteReviews: c("gbpx_ext_review"), siteTitles: c("gbpx_site") };
  };

  return { setMark, marksOf, markLog, setTick, ticksOf, setDraft, draftsOf, getSwitch, setSwitch, switchesOn, addRead, lastRuns, lastPass, backfilled, readsOf, spentIn, addExtReviews, extReviewsOf, extReadAt, getSiteTitle, putSiteTitle, stats };
}
