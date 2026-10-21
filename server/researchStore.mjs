// ---------------------------------------------------------------------------
// The research store (docs/COMPETITOR-RESEARCH.md): what the four paid research reads brought back, every read dated and kept.
//
// It lives in the market store's own SQLite file (the `db` the market store exposes), so the daily off-server backup carries it with
// no extra wiring, like the competitor backlinks do. Nothing here is ever deleted: a newer read adds rows beside the older ones and
// "the latest read" is the newest per client, competitor and source. The history grows for good (docs/DATA-PLAN.md: keep a year at
// least).
//
//   research_read       one row per read of one site: feature, source, when, rows, what it cost (dollars or units), the request's shape
//   research_kw         keyword gap: a competitor's keywords of one read (position, volume, ranking page, what Labs says about the client)
//   research_page       top pages: a competitor's pages of one read (traffic, keywords, top keyword)
//   research_authority  Domain Rating and traffic, one row per site, source and MONTH; a site's month is read once and never bought again
//   research_broken     broken backlinks: dead pages with links to them, from one read
//   research_switch     the standing monthly switch (OFF until the owner turns it on)
//
// Nothing here makes a paid call.
// ---------------------------------------------------------------------------

const SCHEMA = `
CREATE TABLE IF NOT EXISTS research_read (
  id TEXT PRIMARY KEY,
  feature TEXT NOT NULL,
  client TEXT NOT NULL,
  domain TEXT NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL,
  period TEXT,
  rows INTEGER NOT NULL DEFAULT 0,
  usd REAL,
  units REAL,
  request TEXT,
  status TEXT NOT NULL DEFAULT 'ok',
  note TEXT,
  trigger TEXT NOT NULL DEFAULT 'person'
);
CREATE INDEX IF NOT EXISTS research_read_k ON research_read (feature, client, domain, source, at);
CREATE INDEX IF NOT EXISTS research_read_p ON research_read (feature, domain, source, period);
CREATE TABLE IF NOT EXISTS research_kw (
  read_id TEXT NOT NULL,
  client TEXT NOT NULL,
  domain TEXT NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  position INTEGER,
  url TEXT,
  volume INTEGER,
  traffic REAL,
  cpc REAL,
  client_position INTEGER,
  PRIMARY KEY (read_id, keyword)
);
CREATE INDEX IF NOT EXISTS research_kw_c ON research_kw (client, domain, source, at);
CREATE TABLE IF NOT EXISTS research_page (
  read_id TEXT NOT NULL,
  client TEXT NOT NULL,
  domain TEXT NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL,
  url TEXT NOT NULL,
  traffic REAL,
  keywords INTEGER,
  top_keyword TEXT,
  top_position INTEGER,
  top_volume INTEGER,
  value REAL,
  PRIMARY KEY (read_id, url)
);
CREATE INDEX IF NOT EXISTS research_page_c ON research_page (client, domain, source, at);
CREATE TABLE IF NOT EXISTS research_authority (
  domain TEXT NOT NULL,
  source TEXT NOT NULL,
  month TEXT NOT NULL,
  dr REAL,
  rank REAL,
  org_traffic REAL,
  org_keywords REAL,
  paid_traffic REAL,
  refdomains INTEGER,
  backlinks INTEGER,
  read_id TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (domain, source, month)
);
CREATE TABLE IF NOT EXISTS research_broken (
  read_id TEXT NOT NULL,
  client TEXT NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL,
  url_from TEXT NOT NULL,
  url_to TEXT NOT NULL,
  domain_from TEXT,
  status INTEGER,
  anchor TEXT,
  dr REAL,
  first_seen TEXT,
  last_seen TEXT,
  PRIMARY KEY (read_id, url_from, url_to)
);
CREATE INDEX IF NOT EXISTS research_broken_c ON research_broken (client, at);
CREATE TABLE IF NOT EXISTS research_switch (
  client TEXT NOT NULL,
  feature TEXT NOT NULL,
  on_ INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  since INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (client, feature)
);
`;

const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);

/**
 * @param {import("node:sqlite").DatabaseSync} db the market store's database
 * @param {{ now?: () => number }} [o]
 */
export function createResearchStore(db, { now = Date.now } = {}) {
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
  let seq = 0;
  const newId = (feature) => `rs_${feature}_${now()}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  /** Write the read itself (one site, one feature). Returns its id. `period` is the month an authority read is for. */
  function addRead({ feature, client, domain, source, rows = 0, usd = null, units = null, request = null, status = "ok", note = null, trigger = "person", period = null, at = now() }) {
    const id = newId(feature);
    prep("INSERT INTO research_read (id, feature, client, domain, source, at, period, rows, usd, units, request, status, note, trigger) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, feature, client, domain, source, at, period, rows, usd, units, request ? JSON.stringify(request) : null, status, note, trigger);
    return { id, at };
  }
  const setReadRows = (id, rows) => void prep("UPDATE research_read SET rows = ? WHERE id = ?").run(rows, id);

  /** Reads of one feature, newest first (what the pages show as "last read"). */
  function reads({ feature, client, domain, source, limit = 200 } = {}) {
    const where = [];
    const args = [];
    if (feature) (where.push("feature = ?"), args.push(feature));
    if (client) (where.push("client = ?"), args.push(client));
    if (domain) (where.push("domain = ?"), args.push(domain));
    if (source) (where.push("source = ?"), args.push(source));
    return prep(`SELECT * FROM research_read ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY at DESC LIMIT ${Math.max(1, Math.min(2000, limit | 0))}`)
      .all(...args)
      .map(readOut);
  }
  const readOut = (r) => ({ id: r.id, feature: r.feature, client: r.client, domain: r.domain, source: r.source, at: r.at, period: r.period, rows: r.rows, usd: r.usd, units: r.units, status: r.status, note: r.note, trigger: r.trigger });
  /** The newest ok read per domain and source of one feature for a client. */
  function latestReads(feature, client) {
    return prep("SELECT r.* FROM research_read r WHERE r.feature = ? AND r.client = ? AND r.status = 'ok' AND r.at = (SELECT MAX(at) FROM research_read x WHERE x.feature = r.feature AND x.client = r.client AND x.domain = r.domain AND x.source = r.source AND x.status = 'ok') ORDER BY r.domain, r.source")
      .all(feature, client)
      .map(readOut);
  }

  // --- keyword gap ------------------------------------------------------------------------------------------------------------
  function addKeywords(read, rows) {
    const ins = prep("INSERT OR REPLACE INTO research_kw (read_id, client, domain, source, at, keyword, position, url, volume, traffic, cpc, client_position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    let n = 0;
    tx(() => {
      for (const r of rows) {
        const kw = String(r.keyword ?? "").trim().toLowerCase().replace(/\s+/g, " ");
        if (!kw) continue;
        ins.run(read.id, read.client, read.domain, read.source, read.at, kw, num(r.position), r.url ?? null, num(r.volume), num(r.traffic), num(r.cpc), num(r.clientPosition));
        n++;
      }
    });
    setReadRows(read.id, n);
    return n;
  }
  /** Each competitor's keywords of its newest read (per source), merged: one entry per keyword and competitor. */
  function gapRows(client, { source = null } = {}) {
    const latest = latestReads("gap", client).filter((r) => !source || r.source === source);
    const out = [];
    for (const r of latest) {
      for (const k of prep("SELECT * FROM research_kw WHERE read_id = ?").all(r.id)) out.push({ domain: k.domain, source: k.source, at: k.at, keyword: k.keyword, position: k.position, url: k.url, volume: k.volume, traffic: k.traffic, cpc: k.cpc, clientPosition: k.client_position });
    }
    return { reads: latest, rows: out };
  }

  // --- top pages -------------------------------------------------------------------------------------------------------------
  function addPages(read, rows) {
    const ins = prep("INSERT OR REPLACE INTO research_page (read_id, client, domain, source, at, url, traffic, keywords, top_keyword, top_position, top_volume, value) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    let n = 0;
    tx(() => {
      for (const r of rows) {
        if (!r.url) continue;
        ins.run(read.id, read.client, read.domain, read.source, read.at, String(r.url), num(r.traffic), num(r.keywords), r.topKeyword ? String(r.topKeyword).toLowerCase() : null, num(r.topPosition), num(r.topVolume), num(r.value));
        n++;
      }
    });
    setReadRows(read.id, n);
    return n;
  }
  function pageRows(client, { source = null } = {}) {
    const latest = latestReads("pages", client).filter((r) => !source || r.source === source);
    const out = [];
    for (const r of latest) {
      for (const k of prep("SELECT * FROM research_page WHERE read_id = ? ORDER BY traffic DESC").all(r.id)) out.push({ domain: k.domain, source: k.source, at: k.at, url: k.url, traffic: k.traffic, keywords: k.keywords, topKeyword: k.top_keyword, topPosition: k.top_position, topVolume: k.top_volume, value: k.value });
    }
    return { reads: latest, rows: out };
  }

  // --- authority over time ----------------------------------------------------------------------------------------------------
  /** Months stored for a site and source, and the newest month. Used to read only what is missing. */
  function authorityMonths(domain, source) {
    return prep("SELECT month FROM research_authority WHERE domain = ? AND source = ? ORDER BY month").all(domain, source).map((r) => r.month);
  }
  /** A site's authority read of THIS month already exists (any client: a site's month is bought once). */
  function authorityReadFor(domain, source, month) {
    const r = prep("SELECT * FROM research_read WHERE feature = 'authority' AND domain = ? AND source = ? AND period = ? AND status = 'ok' ORDER BY at DESC LIMIT 1").get(domain, source, month);
    return r ? readOut(r) : null;
  }
  function addAuthority(read, points) {
    const ins = prep("INSERT INTO research_authority (domain, source, month, dr, rank, org_traffic, org_keywords, paid_traffic, refdomains, backlinks, read_id, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(domain, source, month) DO UPDATE SET dr = COALESCE(excluded.dr, dr), rank = COALESCE(excluded.rank, rank), org_traffic = COALESCE(excluded.org_traffic, org_traffic), org_keywords = COALESCE(excluded.org_keywords, org_keywords), paid_traffic = COALESCE(excluded.paid_traffic, paid_traffic), refdomains = COALESCE(excluded.refdomains, refdomains), backlinks = COALESCE(excluded.backlinks, backlinks), read_id = excluded.read_id, at = excluded.at");
    let n = 0;
    tx(() => {
      for (const p of points) {
        if (!/^\d{4}-\d{2}$/.test(String(p.month))) continue;
        ins.run(read.domain, read.source, p.month, num(p.dr), num(p.rank), num(p.orgTraffic), num(p.orgKeywords), num(p.paidTraffic), num(p.refdomains), num(p.backlinks), read.id, read.at);
        n++;
      }
    });
    setReadRows(read.id, n);
    return n;
  }
  /** Every month stored for these sites, oldest first, both sources. */
  function authoritySeries(domains) {
    const out = [];
    for (const d of domains) {
      for (const r of prep("SELECT * FROM research_authority WHERE domain = ? ORDER BY month").all(d)) out.push({ domain: r.domain, source: r.source, month: r.month, dr: r.dr, rank: r.rank, orgTraffic: r.org_traffic, orgKeywords: r.org_keywords, paidTraffic: r.paid_traffic, refdomains: r.refdomains, backlinks: r.backlinks, at: r.at });
    }
    return out;
  }

  // --- broken backlinks -------------------------------------------------------------------------------------------------------
  function addBroken(read, rows) {
    const ins = prep("INSERT OR REPLACE INTO research_broken (read_id, client, source, at, url_from, url_to, domain_from, status, anchor, dr, first_seen, last_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    let n = 0;
    tx(() => {
      for (const r of rows) {
        if (!r.urlFrom || !r.urlTo) continue;
        ins.run(read.id, read.client, read.source, read.at, String(r.urlFrom), String(r.urlTo), r.domainFrom ?? null, num(r.status), r.anchor ?? "", num(r.dr), r.firstSeen ?? null, r.lastSeen ?? null);
        n++;
      }
    });
    setReadRows(read.id, n);
    return n;
  }
  /** The newest broken-backlinks read of a client (per source), its rows. */
  function brokenRows(client, { source = null } = {}) {
    const latest = prep("SELECT * FROM research_read WHERE feature = 'broken' AND client = ? AND status = 'ok' ORDER BY at DESC").all(client).map(readOut).filter((r) => !source || r.source === source);
    const first = latest[0];
    if (!first) return { read: null, rows: [] };
    const rows = prep("SELECT * FROM research_broken WHERE read_id = ? ORDER BY dr DESC, url_to").all(first.id).map((k) => ({ urlFrom: k.url_from, urlTo: k.url_to, domainFrom: k.domain_from, status: k.status, anchor: k.anchor, dr: k.dr, firstSeen: k.first_seen, lastSeen: k.last_seen, source: k.source, at: k.at }));
    return { read: first, rows };
  }

  // --- the monthly switch ------------------------------------------------------------------------------------------------------
  function getSwitch(client, feature) {
    const r = prep("SELECT * FROM research_switch WHERE client = ? AND feature = ?").get(client, feature);
    return r ? { client, feature, on: !!r.on_, source: r.source, since: r.since, updatedAt: r.updated_at } : { client, feature, on: false, source: null, since: null, updatedAt: null };
  }
  function setSwitch(client, feature, { on, source = null }) {
    const cur = getSwitch(client, feature);
    const t = now();
    prep("INSERT INTO research_switch (client, feature, on_, source, since, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(client, feature) DO UPDATE SET on_ = excluded.on_, source = COALESCE(excluded.source, source), since = excluded.since, updated_at = excluded.updated_at").run(client, feature, on ? 1 : 0, source, on ? (cur.on ? cur.since : t) : cur.since, t);
    return getSwitch(client, feature);
  }
  const switchesOn = (feature) => prep("SELECT client, feature, source, since FROM research_switch WHERE feature = ? AND on_ = 1").all(feature);

  /** What the store holds, for the status line and the tests. */
  function stats() {
    const c = (t) => prep(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return { reads: c("research_read"), keywords: c("research_kw"), pages: c("research_page"), authority: c("research_authority"), broken: c("research_broken") };
  }

  return { addRead, reads, latestReads, addKeywords, gapRows, addPages, pageRows, authorityMonths, authorityReadFor, addAuthority, authoritySeries, addBroken, brokenRows, getSwitch, setSwitch, switchesOn, stats, monthOf };
}

function num(v) {
  const n = typeof v === "number" ? v : v == null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}
