// ---------------------------------------------------------------------------
// The lifetime Google Analytics (GA4) store: every day of every connected client, kept once. $RANKLENS_STATE_DIR/ga4/ga4.sqlite.
//
// Modelled on the Search Console store (gscStore.mjs): one row per client per DAY per dimension values, a range is summed from its
// days when asked, never stored. A day is written by deleting that client's rows for it and inserting what Google returned, in one
// transaction, so re-fetching the last few (still-changing) days replaces them. Raw GA4 dimensions are stored (source, medium, page,
// device, city); channels are CLASSIFIED ON READ (src/lib/ga4/channels.ts) and leads are COMPUTED ON READ from the chosen lead events,
// so a better rule never needs a re-fetch and a changed lead definition changes every past number the same way.
//
// A day is the PROPERTY's day (its time zone), stored as days since 1970-01-01. Rows that differ only in a way the store drops (two
// landing pages that differ in a query string) are ADDED together, never replaced.
//
// Text that repeats (page keys, sources, mediums, event names, cities) is kept once in `dict`. Reads group on the integer ids and join
// the text last.
//
// node:sqlite, imported dynamically so an older runtime reports "unavailable" instead of stopping the app from booting.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { toDay, fromDay } from "./gscStore.mjs";
import { channelOf, CHANNELS, CHANNEL_LABELS } from "../src/lib/ga4/channels.ts";
import { hostOfKey, pathOfKey } from "../src/lib/ga4/pageKey.ts";
import { isLeadCandidate } from "../src/lib/ga4/leads.ts";

export { toDay, fromDay };

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS dict (id INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS client (id INTEGER PRIMARY KEY, client TEXT NOT NULL UNIQUE, property_id TEXT, name TEXT, time_zone TEXT, currency TEXT,
  hosts_json TEXT, key_events_json TEXT, created_day INTEGER, tracked INTEGER NOT NULL DEFAULT 1, since INTEGER);
CREATE TABLE IF NOT EXISTS fetched (c INTEGER NOT NULL, day INTEGER NOT NULL, at INTEGER NOT NULL, final INTEGER NOT NULL, flags_json TEXT,
  PRIMARY KEY (c, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS d_traffic (c INTEGER NOT NULL, day INTEGER NOT NULL, page INTEGER NOT NULL, source INTEGER NOT NULL, medium INTEGER NOT NULL,
  device TEXT NOT NULL, sessions INTEGER NOT NULL, engaged INTEGER NOT NULL, eng_sec REAL NOT NULL, key_events INTEGER NOT NULL,
  PRIMARY KEY (c, day, page, source, medium, device)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS d_traffic_page ON d_traffic (c, page, day);
CREATE INDEX IF NOT EXISTS d_traffic_source ON d_traffic (c, source, day);
CREATE TABLE IF NOT EXISTS d_event (c INTEGER NOT NULL, day INTEGER NOT NULL, page INTEGER NOT NULL, source INTEGER NOT NULL, medium INTEGER NOT NULL,
  event INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (c, day, page, source, medium, event)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS d_event_event ON d_event (c, event, day);
CREATE TABLE IF NOT EXISTS d_city (c INTEGER NOT NULL, day INTEGER NOT NULL, city INTEGER NOT NULL, region INTEGER NOT NULL, country TEXT NOT NULL,
  source INTEGER NOT NULL, medium INTEGER NOT NULL, sessions INTEGER NOT NULL, engaged INTEGER NOT NULL, key_events INTEGER NOT NULL,
  PRIMARY KEY (c, day, city, region, country, source, medium)) WITHOUT ROWID;
-- Every host Google saw on the property, per day (the client's own, booking subdomains, staging, spam). hosts_seen is read from it.
CREATE TABLE IF NOT EXISTS d_host (c INTEGER NOT NULL, day INTEGER NOT NULL, host TEXT NOT NULL, sessions INTEGER NOT NULL, PRIMARY KEY (c, day, host)) WITHOUT ROWID;
CREATE VIEW IF NOT EXISTS hosts_seen AS SELECT c, host, MIN(day) AS first_day, MAX(day) AS last_day, SUM(sessions) AS sessions FROM d_host GROUP BY c, host;
CREATE TABLE IF NOT EXISTS quota (c INTEGER NOT NULL, day INTEGER NOT NULL, tokens_used INTEGER NOT NULL, tokens_left INTEGER NOT NULL, PRIMARY KEY (c, day)) WITHOUT ROWID;
-- What the last pass of each client did, kept across restarts (the Imports card and the alerts read it).
CREATE TABLE IF NOT EXISTS pass_state (c INTEGER PRIMARY KEY, at INTEGER NOT NULL, ok INTEGER NOT NULL, error TEXT, code TEXT, days_written INTEGER NOT NULL DEFAULT 0, quota_stop INTEGER NOT NULL DEFAULT 0, ok_at INTEGER);
-- Clients whose history was deleted on purpose with the client (its permanent purge). Background sync never picks one up again on its own.
CREATE TABLE IF NOT EXISTS deleted_client (client TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
`;

/**
 * Open (creating if needed) the store at `file`. `readOnly` is the read worker's; `housekeeping: false` is the write worker's.
 * Never throws: a store that cannot open means "no store", which the app already handles.
 * @returns {Promise<{ok:true, store:Ga4Store} | {ok:false, reason:string}>}
 */
export async function openGa4Store(file, opts = {}) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
  } catch (e) {
    return { ok: false, reason: `node:sqlite unavailable on Node ${process.version} (needs 22.13+): ${e?.message || e}` };
  }
  let db;
  try {
    if (opts.readOnly) {
      db = new DatabaseSync(file, { readOnly: true });
      return { ok: true, store: createStore(db, file, DatabaseSync) };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 15000");
    db.exec(SCHEMA);
  } catch (e) {
    try {
      db?.close();
    } catch {
      /* already unusable */
    }
    return { ok: false, reason: `could not open ${file}: ${e?.message || e}` };
  }
  return { ok: true, store: createStore(db, file, DatabaseSync) };
}

const int = (v) => Math.round(Number(v) || 0);
const flt = (v) => Number(v) || 0;

function createStore(db, file, DatabaseSync) {
  const stmt = new Map();
  const prep = (sql) => {
    let s = stmt.get(sql);
    if (!s) stmt.set(sql, (s = db.prepare(sql)));
    return s;
  };

  const clientId = (client, create = false) => {
    const row = prep("SELECT id FROM client WHERE client = ?").get(client);
    if (row) return row.id;
    if (!create) return null;
    return prep("INSERT INTO client(client, since) VALUES (?, ?) RETURNING id").get(client, Date.now()).id;
  };

  function dictId(text, cache) {
    const t = String(text ?? "");
    let id = cache.get(t);
    if (id === undefined) {
      id = prep("INSERT INTO dict(text) VALUES (?) ON CONFLICT(text) DO UPDATE SET text = excluded.text RETURNING id").get(t).id;
      cache.set(t, id);
    }
    return id;
  }
  const dictLookup = (text) => prep("SELECT id FROM dict WHERE text = ?").get(String(text))?.id ?? null;
  function textOf(ids) {
    const out = new Map();
    for (const id of new Set(ids)) out.set(id, prep("SELECT text FROM dict WHERE id = ?").get(id)?.text ?? "");
    return out;
  }

  // --- writes -----------------------------------------------------------------

  /** Create or update a client's row (property, time zone, hosts, key events). Marks it tracked unless it was deleted on purpose. */
  function upsertClient(client, info = {}) {
    const id = clientId(client, true);
    const set = [];
    const args = [];
    const put = (col, v) => {
      set.push(`${col} = ?`);
      args.push(v);
    };
    if (info.propertyId !== undefined) put("property_id", String(info.propertyId));
    if (info.name !== undefined) put("name", info.name);
    if (info.timeZone !== undefined) put("time_zone", info.timeZone);
    if (info.currency !== undefined) put("currency", info.currency);
    if (info.hosts !== undefined) put("hosts_json", JSON.stringify(info.hosts));
    if (info.keyEvents !== undefined) put("key_events_json", JSON.stringify(info.keyEvents));
    if (info.createdDay !== undefined) put("created_day", info.createdDay);
    if (info.tracked !== undefined) put("tracked", info.tracked ? 1 : 0);
    if (set.length) prep(`UPDATE client SET ${set.join(", ")} WHERE id = ?`).run(...args, id);
    return id;
  }

  /**
   * Replace every stored row for `client` on days [fromDayN, toDayN] with `rows`, and record those days as fetched. One transaction: a
   * reader never sees a day half-written, and a crash mid-write leaves the old days intact.
   * rows: { traffic: [{day, page, source, medium, device, sessions, engaged, engSec, keyEvents}], events: [{day, page, source, medium, event, count}],
   *         cities: [{day, city, region, country, source, medium, sessions, engaged, keyEvents}], hosts: [{day, host, sessions}] }
   * flags: { otherRow, sampled, thresholded } for the request these days came from, kept on each day. finalUpTo: the last final day.
   */
  function replaceDays(client, fromDayN, toDayN, rows, flags, finalUpTo) {
    const c = clientId(client, true);
    const cache = new Map();
    const now = Date.now();
    db.exec("BEGIN");
    try {
      for (const t of ["d_traffic", "d_event", "d_city", "d_host"]) prep(`DELETE FROM ${t} WHERE c = ? AND day BETWEEN ? AND ?`).run(c, fromDayN, toDayN);
      const add = (sql) => prep(sql);
      const traffic = add(
        "INSERT INTO d_traffic (c, day, page, source, medium, device, sessions, engaged, eng_sec, key_events) VALUES (?,?,?,?,?,?,?,?,?,?) " +
          "ON CONFLICT(c, day, page, source, medium, device) DO UPDATE SET sessions = sessions + excluded.sessions, engaged = engaged + excluded.engaged, eng_sec = eng_sec + excluded.eng_sec, key_events = key_events + excluded.key_events",
      );
      for (const r of rows.traffic ?? []) traffic.run(c, r.day, dictId(r.page, cache), dictId(r.source, cache), dictId(r.medium, cache), String(r.device || ""), int(r.sessions), int(r.engaged), flt(r.engSec), int(r.keyEvents));
      const event = add("INSERT INTO d_event (c, day, page, source, medium, event, count) VALUES (?,?,?,?,?,?,?) ON CONFLICT(c, day, page, source, medium, event) DO UPDATE SET count = count + excluded.count");
      for (const r of rows.events ?? []) event.run(c, r.day, dictId(r.page, cache), dictId(r.source, cache), dictId(r.medium, cache), dictId(r.event, cache), int(r.count));
      const city = add(
        "INSERT INTO d_city (c, day, city, region, country, source, medium, sessions, engaged, key_events) VALUES (?,?,?,?,?,?,?,?,?,?) " +
          "ON CONFLICT(c, day, city, region, country, source, medium) DO UPDATE SET sessions = sessions + excluded.sessions, engaged = engaged + excluded.engaged, key_events = key_events + excluded.key_events",
      );
      for (const r of rows.cities ?? []) city.run(c, r.day, dictId(r.city, cache), dictId(r.region, cache), String(r.country || ""), dictId(r.source, cache), dictId(r.medium, cache), int(r.sessions), int(r.engaged), int(r.keyEvents));
      const host = add("INSERT INTO d_host (c, day, host, sessions) VALUES (?,?,?,?) ON CONFLICT(c, day, host) DO UPDATE SET sessions = sessions + excluded.sessions");
      for (const r of rows.hosts ?? []) host.run(c, r.day, String(r.host).toLowerCase(), int(r.sessions));
      const flagsJson = flags && (flags.otherRow || flags.sampled || flags.thresholded) ? JSON.stringify({ otherRow: !!flags.otherRow, sampled: !!flags.sampled, thresholded: !!flags.thresholded }) : null;
      const mark = add("INSERT INTO fetched (c, day, at, final, flags_json) VALUES (?,?,?,?,?) ON CONFLICT(c, day) DO UPDATE SET at = excluded.at, final = excluded.final, flags_json = excluded.flags_json");
      for (let d = fromDayN; d <= toDayN; d++) mark.run(c, d, now, d <= finalUpTo ? 1 : 0, flagsJson);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  function recordQuota(client, day, used, left) {
    prep("INSERT INTO quota (c, day, tokens_used, tokens_left) VALUES (?,?,?,?) ON CONFLICT(c, day) DO UPDATE SET tokens_used = excluded.tokens_used, tokens_left = excluded.tokens_left").run(clientId(client, true), day, int(used), int(left));
  }

  /** The result of a client's last pass: { ok, error, code, daysWritten, quotaStop }. */
  function setPassState(client, s) {
    const c = clientId(client, true);
    const now = Date.now();
    prep(
      "INSERT INTO pass_state (c, at, ok, error, code, days_written, quota_stop, ok_at) VALUES (?,?,?,?,?,?,?,?) " +
        "ON CONFLICT(c) DO UPDATE SET at = excluded.at, ok = excluded.ok, error = excluded.error, code = excluded.code, days_written = excluded.days_written, quota_stop = excluded.quota_stop, ok_at = COALESCE(excluded.ok_at, ok_at)",
    ).run(c, now, s.ok ? 1 : 0, s.error ?? null, s.code ?? null, int(s.daysWritten), s.quotaStop ? 1 : 0, s.ok ? now : null);
  }

  /** Mark (or clear) a client whose history was deleted on purpose. Background sync leaves it alone while marked. */
  function setDeleted(client, on) {
    if (on) prep("INSERT INTO deleted_client (client, at) VALUES (?, ?) ON CONFLICT(client) DO UPDATE SET at = excluded.at").run(client, Date.now());
    else prep("DELETE FROM deleted_client WHERE client = ?").run(client);
  }
  const deletedClients = () => prep("SELECT client FROM deleted_client").all().map((r) => r.client);

  // --- reads ------------------------------------------------------------------

  /** Days of [fromDayN, toDayN] that still need fetching: never fetched, or not final. */
  function daysToFetch(client, fromDayN, toDayN) {
    const c = clientId(client);
    const done = new Set();
    if (c !== null) for (const r of prep("SELECT day FROM fetched WHERE c = ? AND final = 1 AND day BETWEEN ? AND ?").all(c, fromDayN, toDayN)) done.add(r.day);
    const out = [];
    for (let d = fromDayN; d <= toDayN; d++) if (!done.has(d)) out.push(d);
    return out;
  }

  /** The client's row, parsed: property, time zone, hosts, key events. Null when the store has never heard of it. */
  function info(client) {
    const r = prep("SELECT * FROM client WHERE client = ?").get(client);
    if (!r) return null;
    const parse = (s, d) => {
      try {
        return s ? JSON.parse(s) : d;
      } catch {
        return d;
      }
    };
    return {
      client: r.client,
      propertyId: r.property_id,
      name: r.name,
      timeZone: r.time_zone,
      currency: r.currency,
      hosts: parse(r.hosts_json, []),
      keyEvents: parse(r.key_events_json, []),
      createdDay: r.created_day === null ? null : fromDay(r.created_day),
      tracked: !!r.tracked,
      since: r.since,
    };
  }

  /** Every client the store holds, with its property (for the pass and the fleet reads). */
  const clients = () => prep("SELECT client FROM client ORDER BY client").all().map((r) => info(r.client));

  /** What is stored for a client: first/last day with visits, days held, last fetch, and the last pass. */
  function coverage(client) {
    const c = clientId(client);
    const empty = { firstDay: null, lastDay: null, fetchedFrom: null, fetchedThrough: null, daysFetched: 0, daysWithData: 0, daysFlagged: 0, lastFetchAt: null, finalThrough: null, lastPass: null, quota: null };
    if (c === null) return empty;
    const f = prep("SELECT COUNT(*) n, MAX(at) at, MIN(day) lo, MAX(day) hi, SUM(CASE WHEN flags_json IS NOT NULL THEN 1 ELSE 0 END) flagged FROM fetched WHERE c = ?").get(c);
    const d = prep("SELECT MIN(day) lo, MAX(day) hi, COUNT(DISTINCT day) n FROM d_traffic WHERE c = ? AND sessions > 0").get(c);
    const fin = prep("SELECT MAX(day) hi FROM fetched WHERE c = ? AND final = 1").get(c);
    const p = prep("SELECT at, ok, error, code, days_written, quota_stop, ok_at FROM pass_state WHERE c = ?").get(c);
    const q = prep("SELECT day, tokens_used, tokens_left FROM quota WHERE c = ? ORDER BY day DESC LIMIT 1").get(c);
    return {
      firstDay: d.lo === null ? null : fromDay(d.lo),
      lastDay: d.hi === null ? null : fromDay(d.hi),
      fetchedFrom: f.lo === null ? null : fromDay(f.lo),
      fetchedThrough: f.hi === null ? null : fromDay(f.hi),
      daysFetched: f.n,
      daysWithData: d.n,
      daysFlagged: f.flagged ?? 0,
      lastFetchAt: f.at ?? null,
      finalThrough: fin.hi === null || fin.hi === undefined ? null : fromDay(fin.hi),
      lastPass: p ? { at: p.at, ok: !!p.ok, error: p.error, code: p.code, daysWritten: p.days_written, quotaStop: !!p.quota_stop, lastOkAt: p.ok_at } : null,
      quota: q ? { day: fromDay(q.day), tokensUsed: q.tokens_used, tokensLeft: q.tokens_left } : null,
    };
  }

  /** Days in a range whose numbers are approximate, with why: [{ day, reasons: ["other-row"|"sampled"|"thresholded"] }]. */
  function approx(client, start, end) {
    const c = clientId(client);
    if (c === null) return [];
    return prep("SELECT day, flags_json FROM fetched WHERE c = ? AND day BETWEEN ? AND ? AND flags_json IS NOT NULL ORDER BY day").all(c, toDay(start), toDay(end)).map((r) => {
      const f = JSON.parse(r.flags_json);
      return { day: fromDay(r.day), reasons: [f.otherRow && "other-row", f.sampled && "sampled", f.thresholded && "thresholded"].filter(Boolean) };
    });
  }

  // Channel classification happens here, once per distinct source/medium pair.
  function classifier() {
    const cache = new Map();
    return (srcId, medId, names) => {
      const k = `${srcId}|${medId}`;
      let v = cache.get(k);
      if (v === undefined) cache.set(k, (v = channelOf({ source: names.get(srcId), medium: names.get(medId) })));
      return v;
    };
  }

  const leadIds = (leadEvents) => (leadEvents ?? []).map((e) => dictLookup(e)).filter((x) => x !== null);
  const inList = (n) => `(${Array(Math.max(1, n)).fill("?").join(",")})`;
  const zero = () => ({ sessions: 0, engaged: 0, engSeconds: 0, keyEvents: 0, leads: 0 });

  /**
   * The traffic rows of a range grouped by `keys` (any of "page", "day"), plus source and medium for the channel, with lead-event counts
   * on the same grain. Returns a Map(groupKey → totals), already filtered to `channel` when one is given.
   */
  function grouped(client, start, end, { by = "page", leadEvents, channel, pageId = null }) {
    const c = clientId(client);
    const out = new Map();
    if (c === null) return { groups: out, names: new Map() };
    const a = [c, toDay(start), toDay(end)];
    const col = by === "day" ? "day" : "page";
    const extra = pageId !== null ? " AND page = ?" : "";
    const ea = pageId !== null ? [...a, pageId] : a;
    const rows = prep(
      `SELECT ${col} AS g, source, medium, SUM(sessions) sessions, SUM(engaged) engaged, SUM(eng_sec) eng_sec, SUM(key_events) key_events FROM d_traffic WHERE c = ? AND day BETWEEN ? AND ?${extra} GROUP BY ${col}, source, medium`,
    ).all(...ea);
    const ids = leadIds(leadEvents);
    const lrows = ids.length
      ? prep(`SELECT ${col} AS g, source, medium, SUM(count) n FROM d_event WHERE c = ? AND day BETWEEN ? AND ?${extra} AND event IN ${inList(ids.length)} GROUP BY ${col}, source, medium`).all(...ea, ...ids)
      : [];
    const names = textOf([...rows.flatMap((r) => [r.source, r.medium]), ...lrows.flatMap((r) => [r.source, r.medium])]);
    const chan = classifier();
    const keep = (r) => !channel || channel === "all" || chan(r.source, r.medium, names) === channel;
    const slot = (g) => {
      let s = out.get(g);
      if (!s) out.set(g, (s = zero()));
      return s;
    };
    for (const r of rows) {
      if (!keep(r)) continue;
      const s = slot(r.g);
      s.sessions += r.sessions;
      s.engaged += r.engaged;
      s.engSeconds += r.eng_sec;
      s.keyEvents += r.key_events;
    }
    for (const r of lrows) if (keep(r)) slot(r.g).leads += r.n;
    return { groups: out, names, chan, rows, lrows };
  }

  /** Site totals for a range, optionally one channel. */
  function summary(client, start, end, o = {}) {
    const { groups } = grouped(client, start, end, { by: "day", leadEvents: o.leadEvents, channel: o.channel });
    const t = zero();
    let days = 0;
    for (const s of groups.values()) {
      t.sessions += s.sessions;
      t.engaged += s.engaged;
      t.engSeconds += s.engSeconds;
      t.keyEvents += s.keyEvents;
      t.leads += s.leads;
      if (s.sessions > 0) days++;
    }
    return { ...t, days };
  }

  /** Pages for a range (join key = host/path), with visits, stayed, key events, leads. order: "sessions" (default) or "leads". */
  function pages(client, start, end, o = {}) {
    const { groups, names } = grouped(client, start, end, { by: "page", leadEvents: o.leadEvents, channel: o.channel });
    const text = textOf([...groups.keys()]);
    void names;
    let rows = [...groups].map(([id, s]) => {
      const key = text.get(id) ?? "";
      return { page: key, host: hostOfKey(key), path: pathOfKey(key), ...s };
    });
    if (o.search) {
      const q = String(o.search).toLowerCase();
      rows = rows.filter((r) => r.page.includes(q));
    }
    const order = o.order === "leads" ? (a, b) => b.leads - a.leads || b.sessions - a.sessions : (a, b) => b.sessions - a.sessions || b.leads - a.leads;
    rows.sort(order);
    const total = rows.length;
    const offset = o.offset ?? 0;
    return { total, rows: rows.slice(offset, offset + (o.limit ?? 1000)) };
  }

  /** One page's totals (its join key), optionally one channel. Zeroes when the page has no stored visits. */
  function page(client, start, end, key, o = {}) {
    const id = dictLookup(key);
    if (id === null) return { page: key, ...zero(), days: 0 };
    const { groups } = grouped(client, start, end, { by: "page", leadEvents: o.leadEvents, channel: o.channel, pageId: id });
    return { page: key, ...(groups.get(id) ?? zero()) };
  }

  /** Every channel for a range: visits, stayed, key events and leads, in CHANNELS order, those with anything first-class. */
  function channels(client, start, end, o = {}) {
    const g = grouped(client, start, end, { by: "page", leadEvents: o.leadEvents });
    const out = new Map();
    const slot = (ch) => {
      let s = out.get(ch);
      if (!s) out.set(ch, (s = zero()));
      return s;
    };
    for (const r of g.rows ?? []) {
      const s = slot(g.chan(r.source, r.medium, g.names));
      s.sessions += r.sessions;
      s.engaged += r.engaged;
      s.engSeconds += r.eng_sec;
      s.keyEvents += r.key_events;
    }
    for (const r of g.lrows ?? []) slot(g.chan(r.source, r.medium, g.names)).leads += r.n;
    return CHANNELS.filter((ch) => out.has(ch)).map((ch) => ({ channel: ch, label: CHANNEL_LABELS[ch], ...out.get(ch) }));
  }

  /** The raw sources behind a channel (or every channel): source / medium / channel with visits and leads. For "who sent these visits". */
  function sources(client, start, end, o = {}) {
    const g = grouped(client, start, end, { by: "page", leadEvents: o.leadEvents });
    const map = new Map();
    const slot = (r) => {
      const k = `${r.source}|${r.medium}`;
      let s = map.get(k);
      if (!s) map.set(k, (s = { source: g.names.get(r.source), medium: g.names.get(r.medium), channel: g.chan(r.source, r.medium, g.names), ...zero() }));
      return s;
    };
    for (const r of g.rows ?? []) {
      const s = slot(r);
      s.sessions += r.sessions;
      s.engaged += r.engaged;
      s.engSeconds += r.eng_sec;
      s.keyEvents += r.key_events;
    }
    for (const r of g.lrows ?? []) slot(r).leads += r.n;
    let rows = [...map.values()];
    if (o.channel && o.channel !== "all") rows = rows.filter((r) => r.channel === o.channel);
    rows.sort((a, b) => b.sessions - a.sessions || b.leads - a.leads);
    return rows.slice(0, o.limit ?? 500);
  }

  /** Stored event counts for a range, by event name (key events and lead candidates only, which is all the fetch asks for). */
  function events(client, start, end, o = {}) {
    const c = clientId(client);
    if (c === null) return [];
    const extra = o.pageId != null ? " AND page = ?" : "";
    const rows = prep(`SELECT event, source, medium, SUM(count) n FROM d_event WHERE c = ? AND day BETWEEN ? AND ?${extra} GROUP BY event, source, medium`).all(c, toDay(start), toDay(end), ...(o.pageId != null ? [o.pageId] : []));
    const names = textOf(rows.flatMap((r) => [r.event, r.source, r.medium]));
    const chan = classifier();
    const out = new Map();
    for (const r of rows) {
      if (o.channel && o.channel !== "all" && chan(r.source, r.medium, names) !== o.channel) continue;
      const e = names.get(r.event);
      out.set(e, (out.get(e) ?? 0) + r.n);
    }
    return [...out].map(([event, count]) => ({ event, count })).sort((x, y) => y.count - x.count);
  }

  /** Events for one page's join key. */
  function pageEvents(client, start, end, key, o = {}) {
    const id = dictLookup(key);
    return id === null ? [] : events(client, start, end, { ...o, pageId: id });
  }

  /** Cities for a range: visits, stayed, key events. Leads here are GA4's key events (lead events are not stored by city). */
  function cities(client, start, end, o = {}) {
    const c = clientId(client);
    if (c === null) return { total: 0, rows: [] };
    const rows = prep("SELECT city, region, country, source, medium, SUM(sessions) sessions, SUM(engaged) engaged, SUM(key_events) key_events FROM d_city WHERE c = ? AND day BETWEEN ? AND ? GROUP BY city, region, country, source, medium").all(c, toDay(start), toDay(end));
    const names = textOf(rows.flatMap((r) => [r.city, r.region, r.source, r.medium]));
    const chan = classifier();
    const out = new Map();
    for (const r of rows) {
      if (o.channel && o.channel !== "all" && chan(r.source, r.medium, names) !== o.channel) continue;
      const city = names.get(r.city);
      if (!city || city === "(not set)") continue;
      const region = names.get(r.region);
      const k = `${city}|${region}|${r.country}`;
      let s = out.get(k);
      if (!s) out.set(k, (s = { city, region, country: r.country, sessions: 0, engaged: 0, keyEvents: 0 }));
      s.sessions += r.sessions;
      s.engaged += r.engaged;
      s.keyEvents += r.key_events;
    }
    const list = [...out.values()].sort((a, b) => b.sessions - a.sessions);
    return { total: list.length, rows: list.slice(o.offset ?? 0, (o.offset ?? 0) + (o.limit ?? 500)) };
  }

  const mondayOf = (iso) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  };

  /** Totals by day, week (Monday) or month, optionally one channel or one page. Periods with no visits are left out. */
  function series(client, start, end, o = {}) {
    const by = o.by === "week" || o.by === "month" ? o.by : "day";
    const pageId = o.page ? dictLookup(o.page) : null;
    if (o.page && pageId === null) return [];
    const { groups } = grouped(client, start, end, { by: "day", leadEvents: o.leadEvents, channel: o.channel, pageId });
    const out = new Map();
    for (const [day, s] of [...groups].sort((a, b) => a[0] - b[0])) {
      const iso = fromDay(day);
      const k = by === "day" ? iso : by === "week" ? mondayOf(iso) : iso.slice(0, 7);
      let p = out.get(k);
      if (!p) out.set(k, (p = { period: k, ...zero() }));
      p.sessions += s.sessions;
      p.engaged += s.engaged;
      p.engSeconds += s.engSeconds;
      p.keyEvents += s.keyEvents;
      p.leads += s.leads;
    }
    return [...out.values()];
  }

  /** The hosts Google saw: the client's own (ownHost) and the rest (booking subdomains, staging, spam). */
  function hosts(client, start, end, ownHosts = []) {
    const c = clientId(client);
    if (c === null) return [];
    const own = new Set(ownHosts.map((h) => String(h).toLowerCase().replace(/^www\./, "")));
    const rows = start && end
      ? prep("SELECT host, MIN(day) first_day, MAX(day) last_day, SUM(sessions) sessions FROM d_host WHERE c = ? AND day BETWEEN ? AND ? GROUP BY host ORDER BY sessions DESC").all(c, toDay(start), toDay(end))
      : prep("SELECT host, first_day, last_day, sessions FROM hosts_seen WHERE c = ? ORDER BY sessions DESC").all(c);
    return rows.map((r) => ({ host: r.host, firstDay: fromDay(r.first_day), lastDay: fromDay(r.last_day), sessions: r.sessions, ownHost: own.has(r.host.replace(/^www\./, "")) }));
  }

  /** Event names stored in the last `days` days with counts: what "What counts as a lead" lists (key events and candidates). */
  function eventNames(client, days = 90, asOf = null) {
    const c = clientId(client);
    if (c === null) return [];
    const hi = asOf ? toDay(asOf) : (prep("SELECT MAX(day) hi FROM d_event WHERE c = ?").get(c)?.hi ?? 0);
    const rows = prep("SELECT event, SUM(count) n FROM d_event WHERE c = ? AND day > ? GROUP BY event ORDER BY n DESC").all(c, hi - days);
    const names = textOf(rows.map((r) => r.event));
    return rows.map((r) => ({ event: names.get(r.event), count: r.n, candidate: isLeadCandidate(names.get(r.event)) }));
  }

  /** Daily visits and leads series for the alert rules: [{ day, sessions, leads }], oldest first. */
  function dailyForAlerts(client, fromIso, toIso, leadEvents) {
    const { groups } = grouped(client, fromIso, toIso, { by: "day", leadEvents });
    const s = new Map([...groups].map(([d, v]) => [d, v]));
    const out = [];
    for (let d = toDay(fromIso); d <= toDay(toIso); d++) out.push({ day: fromDay(d), sessions: s.get(d)?.sessions ?? 0, leads: s.get(d)?.leads ?? 0 });
    return out;
  }

  /**
   * GA-3: visits, stayed and GA4 key events by device (desktop, mobile, tablet), optionally one channel. Leads are GA4's key events here
   * (lead events are not stored by device), as for cities.
   */
  function devices(client, start, end, o = {}) {
    const c = clientId(client);
    if (c === null) return [];
    const rows = prep("SELECT device, source, medium, SUM(sessions) sessions, SUM(engaged) engaged, SUM(eng_sec) eng_sec, SUM(key_events) key_events FROM d_traffic WHERE c = ? AND day BETWEEN ? AND ? GROUP BY device, source, medium").all(c, toDay(start), toDay(end));
    const names = textOf(rows.flatMap((r) => [r.source, r.medium]));
    const chan = classifier();
    const out = new Map();
    for (const r of rows) {
      if (o.channel && o.channel !== "all" && chan(r.source, r.medium, names) !== o.channel) continue;
      const k = r.device || "(not set)";
      let s = out.get(k);
      if (!s) out.set(k, (s = { device: k, sessions: 0, engaged: 0, engSeconds: 0, keyEvents: 0 }));
      s.sessions += r.sessions;
      s.engaged += r.engaged;
      s.engSeconds += r.eng_sec;
      s.keyEvents += r.key_events;
    }
    return [...out.values()].sort((a, b) => b.sessions - a.sessions);
  }

  /**
   * GA-3: visits per source, medium and day for the given channels (default: other websites, social, other), with the channel. For "has this
   * linking site sent anyone since the link went live".
   */
  function sourceDays(client, start, end, o = {}) {
    const c = clientId(client);
    if (c === null) return [];
    const want = new Set(o.channels ?? ["referral", "social", "other"]);
    const rows = prep("SELECT source, medium, day, SUM(sessions) sessions, SUM(key_events) key_events FROM d_traffic WHERE c = ? AND day BETWEEN ? AND ? GROUP BY source, medium, day").all(c, toDay(start), toDay(end));
    const names = textOf(rows.flatMap((r) => [r.source, r.medium]));
    const chan = classifier();
    const out = [];
    for (const r of rows) {
      const channel = chan(r.source, r.medium, names);
      if (!want.has(channel) || r.sessions <= 0) continue;
      out.push({ source: names.get(r.source), medium: names.get(r.medium), channel, day: fromDay(r.day), sessions: r.sessions, keyEvents: r.key_events });
    }
    return out;
  }

  /** What each client's last quota was, for the status. */
  const passStates = () =>
    prep("SELECT cl.client, p.at, p.ok, p.error, p.code, p.days_written, p.quota_stop FROM pass_state p JOIN client cl ON cl.id = p.c").all();

  const sizeBytes = () => {
    try {
      return fs.statSync(file).size + (fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size : 0);
    } catch {
      return 0;
    }
  };

  /**
   * A verified copy of the store at `dest`: written under a temporary name and renamed only once it opens and checks out, so a process
   * killed mid-copy never leaves a half file under the real name.
   */
  function backupTo(dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.partial`;
    for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
    try {
      db.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
      const check = new DatabaseSync(tmp, { readOnly: true });
      try {
        const ok = check.prepare("PRAGMA quick_check").get();
        const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get();
        if (Object.values(ok ?? {})[0] !== "ok" || !tables?.n) throw new Error("the copy did not verify");
      } finally {
        check.close();
      }
      for (const f of [dest, `${dest}-journal`]) fs.rmSync(f, { force: true });
      fs.renameSync(tmp, dest);
    } catch (e) {
      for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
      throw e;
    }
  }

  return {
    file,
    sizeBytes,
    // writes
    upsertClient,
    replaceDays,
    recordQuota,
    setPassState,
    setDeleted,
    backupTo,
    // reads
    daysToFetch,
    info,
    clients,
    coverage,
    approx,
    summary,
    pages,
    page,
    channels,
    sources,
    events,
    pageEvents,
    cities,
    series,
    hosts,
    eventNames,
    dailyForAlerts,
    devices,
    sourceDays,
    passStates,
    deletedClients,
    close: () => db.close(),
  };
}

/** The store's read functions (what the read worker may call). */
export const GA4_READS = ["info", "clients", "coverage", "approx", "summary", "pages", "page", "channels", "sources", "events", "pageEvents", "cities", "series", "hosts", "eventNames", "dailyForAlerts", "devices", "sourceDays", "passStates", "daysToFetch", "deletedClients"];
/** The store's write functions (what the write worker may call). */
export const GA4_WRITES = ["upsertClient", "replaceDays", "recordQuota", "setPassState", "setDeleted"];
