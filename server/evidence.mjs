// Work done for a client, marked done by EVIDENCE (docs/REPORTS-PLAN.md §1, src/lib/report/evidence.ts). Every few hours (and on a button) it
// reads each client's tables and what RankLens has seen (the placement monitor's verified links, press copies that are live, the Google
// Business Profile change log and the owner's review replies), tests the redirects the owner asked it to prove, and writes ONLY what the
// evidence says: a new Work Log item, or an open one marked done with the day it was seen and what was seen. It costs nothing and
// sends nothing. RANKLENS_EVIDENCE=0 turns the timer off.

import { reconcileEvidence } from "../src/lib/report/evidence.ts";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { assertPublicUrl } from "./syndication.mjs";
import { safeFetch } from "../companion/net.mjs";
import { businessesFor } from "./gbpTracker.mjs";

const HOUR = 3_600_000;
const DAY = 86_400_000;

const clockOf = (now) => {
  const d = new Date(now);
  const day = d.toISOString().slice(0, 10);
  return { now, today: day, month: day.slice(0, 7) };
};

/**
 * The fetch the redirect test uses: the project's guarded one (companion/net.mjs). It judges the address at CONNECT time, on the very lookup it
 * connects with, so there is no gap between "is it public?" and the request (a global fetch looked the name up a second time).
 */
const guardedFetch = (url, o = {}) => safeFetch(url, { redirect: "manual", headers: o.headers, timeoutMs: 12_000 });

/**
 * Does `from` answer with a permanent redirect to `to`, and `to` with 200 (no chain)? One request each, never following; a private or
 * unresolvable host is refused before anything is sent.
 * @returns {Promise<{ ok: boolean, detail: string }>}
 */
export async function verifyRedirect(from, to, { fetchImpl = guardedFetch, guard = assertPublicUrl, timeoutMs = 12_000 } = {}) {
  const hit = async (url) => {
    await guard(url);
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { redirect: "manual", signal: c.signal, headers: { "user-agent": "RankLens-redirect-check/1" } });
      try {
        await (res.cancel ? res.cancel() : res.body?.cancel?.());
      } catch {
        /* nothing to read */
      }
      return { status: res.status, location: res.headers.get("location") };
    } finally {
      clearTimeout(t);
    }
  };
  try {
    const a = await hit(from);
    if (![301, 308].includes(a.status)) return { ok: false, detail: a.status === 302 || a.status === 303 || a.status === 307 ? `answers ${a.status} (a temporary redirect), not a permanent 301` : a.status === 200 ? "still answers 200: there is no redirect yet" : `answers ${a.status}, not a 301` };
    const dest = a.location ? new URL(a.location, from).toString() : "";
    if (canonicalUrlKey(dest) !== canonicalUrlKey(to)) return { ok: false, detail: `redirects to ${dest || "nowhere"}, not to the page it should` };
    const b = await hit(to);
    if (b.status === 200) return { ok: true, detail: "301 to the target, which answers 200" };
    if ([301, 302, 303, 307, 308].includes(b.status)) return { ok: false, detail: "the target redirects again: a chain" };
    return { ok: false, detail: `the target answers ${b.status}, not 200` };
  } catch (e) {
    const why = /ENOTFOUND|EAI_AGAIN/.test(String(e?.message)) ? "that address was not found" : /abort/i.test(String(e?.name) + String(e?.message)) ? "it took too long to answer" : String(e?.message || e).slice(0, 120);
    return { ok: false, detail: `could not be tested: ${why}` };
  }
}

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: any[], baseMtime: number): Promise<{ ok: boolean, status: number, body: any }> },
 *   store?: any,
 *   now?: () => number, fetchImpl?: typeof fetch, guard?: Function, log?: Console,
 * }} o
 */
export function createEvidence({ vault, store = null, now = Date.now, fetchImpl = guardedFetch, guard = assertPublicUrl, log = console }) {
  let timer = null;
  let running = null;
  const state = { lastRunAt: null, last: null, lastError: null };
  const NAMES = ["project", "workItem", "linkPlanItem", "prRelease", "syndication"];

  /** The client's own Google Business Profile as the tracker has it: its change-log events and the days the owner replied. */
  function gbpOf(project) {
    if (!store) return null;
    try {
      const events = store.events(project.id, { from: now() - 100 * DAY, limit: 2000 }).filter((e) => String(e.kind).startsWith("gbp_"));
      const you = businessesFor(store, project).businesses.find((b) => b.isYou)?.cid;
      const replies = you ? store.reviewsOf(project.id, you, { limit: 1000 }).filter((r) => r.ownerAnswer && r.ownerAt).map((r) => r.ownerAt) : [];
      if (!events.length && !replies.length) return null;
      return { events, replies };
    } catch {
      return null;
    }
  }

  async function runOnce({ clientId = null } = {}) {
    const out = { clients: 0, created: 0, marked: 0, redirectsTested: 0 };
    for (let attempt = 0; attempt < 3; attempt++) {
      const snap = await vault.read(NAMES);
      if (!snap) return { ...out, note: "no vault yet" };
      const t = snap.tables;
      const projects = (t.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && (!clientId || p.id === clientId));
      const ops = [];
      out.clients = projects.length;
      for (const p of projects) {
        const mine = (t.workItem || []).filter((w) => w && w.projectId === p.id);
        // Redirect checks: only items the owner asked to prove, not done yet. One request pair each, at most 20 a pass.
        const redirects = {};
        for (const w of mine.filter((x) => x.check?.kind === "redirect" && x.status !== "done" && x.status !== "dropped").slice(0, 20)) {
          const r = await verifyRedirect(w.check.from, w.check.to, { fetchImpl, guard });
          redirects[w.id] = { ok: r.ok, at: now(), detail: r.detail };
          out.redirectsTested++;
        }
        const { puts } = reconcileEvidence({
          projectId: p.id,
          work: mine,
          linkPlan: (t.linkPlanItem || []).filter((x) => x && x.projectId === p.id),
          prReleases: (t.prRelease || []).filter((x) => x && x.projectId === p.id),
          syndication: (t.syndication || []).filter((x) => x && x.projectId === p.id),
          gbp: gbpOf(p),
          redirects,
          clock: clockOf(now()),
        });
        const have = new Set(mine.map((w) => w.id));
        for (const row of puts) {
          ops.push({ op: have.has(row.id) ? "put" : "insert", table: "workItem", keyPath: "id", row });
          if (have.has(row.id)) out.marked++;
          else out.created++;
        }
      }
      if (!ops.length) return out;
      const r = await vault.patch(ops, snap.mtimeMs);
      if (r.ok) return out;
      if (r.status !== 412) throw new Error(`could not save the evidence: HTTP ${r.status}${r.body?.code ? ` (${r.body.code})` : ""}`);
      out.created = out.marked = out.redirectsTested = 0; // the vault moved: read it again
    }
    throw new Error("the vault kept changing: try again");
  }

  async function run(opts = {}) {
    if (running) return running;
    running = runOnce(opts)
      .then((r) => {
        state.lastRunAt = now();
        state.last = r;
        state.lastError = null;
        return r;
      })
      .catch((e) => {
        state.lastRunAt = now();
        state.lastError = String(e?.message || e);
        throw e;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  return {
    run,
    status: () => ({ on: !!timer, ...state }),
    start({ firstAfterMs = 3 * 60_000, everyMs = 6 * HOUR } = {}) {
      const go = () => void run().catch((e) => log.warn?.(`[evidence] ${e?.message || e}`));
      setTimeout(go, firstAfterMs).unref?.();
      timer = setInterval(go, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

