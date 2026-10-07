// ---------------------------------------------------------------------------
// The site plan on the server (docs/LINKMAP-API-CONTRACT.md §10): the newest plans LinkMap posted, turned into one card per page with where each
// stands, RankLens's own red check, and the redirect verification.
//
//   view(project)     the cards, the redirect lines, what is queued
//   verify(project)   a free plain-HTTP trace of every approved 301 (the same tracer the redirect checker uses), stored, so a card can say "verified"
//
// Reads the vault's lmDecision and workItem rows (the owner's answers are small vault rows the app and the MCP write), the queue's results, and
// RankLens's own Search Console and link data (the red check never trusts LinkMap's numbers alone). Writes ONLY the verification results, in
// the market store's database. Never edits a site; never deletes anything.
// ---------------------------------------------------------------------------

import { projectDomain } from "../src/lib/projectDomain.ts";
import { foldKey } from "../src/lib/gsc/pageWindows.ts";
import { planCards, redirectLines, toVerify, verifyRedirect } from "../src/lib/siteplan/plan.ts";
import { clickFacts, coverageOf } from "./gscPages.mjs";
import { guardResult } from "./lmGuard.mjs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sp_verify (
  client TEXT NOT NULL,
  url_key TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  detail TEXT,
  final_url TEXT,
  final_status INTEGER,
  target_key TEXT,
  PRIMARY KEY (client, url_key)
);
`;
const MAX_VERIFY = 100;

/**
 * @param {{
 *   queue: any,
 *   db: import("node:sqlite").DatabaseSync,
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   facts?: { usableGsc?: (p: object) => any, gsc?: () => any, backlinkFacts?: (p: object, keys: string[]) => Promise<Map<string, any>> },
 *   trace?: (items: { id: string, pageUrl: string }[]) => Promise<object[]>,
 *   now?: () => number,
 * }} o
 */
export function createSitePlan({ queue, db, vault, obs = null, facts = {}, trace = defaultTrace, now = Date.now }) {
  db.exec(SCHEMA);
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };

  // The click numbers come from reading up to four windows of every page the store has: kept per client until the store has a newer day, so the
  // 30-second refresh of an open screen doesn't read them again.
  const clicksCache = new Map();
  /** RankLens's own numbers for these pages (Search Console clicks, non-spam referring domains); unknowns stay unknown. */
  async function pageFacts(project, keys) {
    let gscReady = false;
    let clicks = new Map();
    try {
      const gsc = facts.gsc?.();
      const c = coverageOf(gsc, project, new Date(now()).toISOString().slice(0, 10));
      if (c.ok) {
        const cached = clicksCache.get(project.id);
        if (cached && cached.through === c.through && cached.to === c.range.to) clicks = cached.clicks;
        else {
          clicks = await clickFacts(gsc, c);
          clicksCache.set(project.id, { through: c.through, to: c.range.to, clicks });
        }
        gscReady = true;
      }
    } catch {
      /* not ready: the cards say they can't tell */
    }
    let bl = new Map();
    try {
      bl = facts.backlinkFacts ? await facts.backlinkFacts(project, keys) : new Map();
    } catch {
      /* unknown */
    }
    return new Map(
      keys.map((k) => {
        const b = bl.get(k);
        return [k, { gscReady, clicks12m: gscReady ? (clicks.get(k)?.clicks12m ?? 0) : null, clicksLifetime: gscReady ? (clicks.get(k)?.clicksLifetime ?? 0) : null, referringDomains: b?.hasData ? b.referringDomains : null }];
      }),
    );
  }

  const verifications = (client) => new Map(prep("SELECT * FROM sp_verify WHERE client = ?").all(String(client)).map((r) => [r.url_key, { verdict: r.verdict, checkedAt: r.checked_at, detail: r.detail ?? "", ...(r.final_url ? { finalUrl: r.final_url } : {}), ...(r.final_status != null ? { finalStatus: r.final_status } : {}), ...(r.target_key ? { targetKey: r.target_key } : {}) }]));

  async function view(project, { facts: withFacts = true } = {}) {
    const snap = await vault.read(["lmDecision", "workItem"]);
    const mine = (rows) => (rows || []).filter((r) => r && r.projectId === project.id);
    const results = queue.latestResults(project.id, "site_plan").map((r) => guardResult(r));
    const keys = [];
    for (const r of results) for (const p of Array.isArray(r.payload?.pages) ? r.payload.pages : []) if (p?.url && foldKey(p.url)) keys.push(foldKey(p.url));
    const facts_ = keys.length && withFacts ? await pageFacts(project, [...new Set(keys)]) : new Map();
    const seenByCrawl = obs ? obs.latestByItem(project.id) : new Map();
    const cards = planCards(project.id, results, { facts: facts_, rows: mine(snap?.tables.lmDecision), work: mine(snap?.tables.workItem), verifications: verifications(project.id) }).map((c) => {
      const l = c.workItemId ? seenByCrawl.get(c.workItemId) : null;
      // What LinkMap's last crawl saw (contract §11): kept and shown; a revert is a warning, never an undo.
      return l ? { ...c, observation: { state: l.latest.state, crawledAt: l.latest.crawledAt, snapshotId: l.latest.snapshotId, engine: l.latest.engine, checks: l.latest.checks, warning: l.warning } } : c;
    });
    const pending = queue.pendingSubjects(project.id).filter((x) => x.subjectKey.startsWith("site_plan|"));
    return {
      cards,
      redirectLines: redirectLines(cards),
      plans: results.map((r) => ({ subjectKey: r.subjectKey, scoredAt: r.scoredAt, linkmapVersion: r.linkmapVersion, pages: Array.isArray(r.payload?.pages) ? r.payload.pages.length : 0, estimate: r.payload?.estimate !== false })),
      pending,
      ...(results.some((r) => r.withheld?.length) ? { withheld: true } : {}),
    };
  }

  /** Trace every approved 301 now (free, plain HTTP, own domain only) and store what each says. */
  const verifying = new Set();
  async function verify(project) {
    // One trace run per client at a time: a second press while one is running is told so, not run in parallel.
    if (verifying.has(project.id)) throw Object.assign(new Error("Redirects are already being checked for this client. Wait for it to finish."), { status: 409, code: "already-running" });
    verifying.add(project.id);
    try {
      return await verifyNow(project);
    } finally {
      verifying.delete(project.id);
    }
  }
  async function verifyNow(project) {
    const { cards } = await view(project);
    const own = projectDomain(project);
    const todo = toVerify(cards).filter((c) => foldKey(c.url) && c.target).slice(0, MAX_VERIFY);
    const items = todo.filter((c) => {
      try {
        return new URL(c.url).hostname.toLowerCase().replace(/^www\./, "") === own;
      } catch {
        return false;
      }
    });
    if (!items.length) return { checked: 0, results: [] };
    const traced = await trace(items.map((c) => ({ id: c.urlKey, pageUrl: c.url })));
    const byId = new Map(traced.map((t) => [String(t.id), t]));
    const up = prep("INSERT INTO sp_verify (client, url_key, checked_at, verdict, detail, final_url, final_status, target_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(client, url_key) DO UPDATE SET checked_at = excluded.checked_at, verdict = excluded.verdict, detail = excluded.detail, final_url = excluded.final_url, final_status = excluded.final_status, target_key = excluded.target_key");
    const results = [];
    const t = now();
    for (const c of items) {
      const tr = byId.get(c.urlKey) ?? { error: "no answer" };
      const v = verifyRedirect(tr, c.target, t);
      up.run(String(project.id), c.urlKey, t, v.verdict, v.detail.slice(0, 300), v.finalUrl ?? null, v.finalStatus ?? null, foldKey(c.target));
      results.push({ url: c.url, target: c.target, ...v });
    }
    return { checked: results.length, results };
  }

  return { view, verify, pageFacts };
}

/** The redirect checker's own tracer (companion/checks.mjs): plain HTTP, no key, nothing to pay. */
async function defaultTrace(items) {
  const { traceRedirects } = await import("../companion/checks.mjs");
  const out = [];
  await traceRedirects(items, { concurrency: 4, perHostDelayMs: 300, timeoutMs: 15_000, maxHops: 6 }, (r) => out.push(r));
  return out;
}
