// Work done for a client, marked done by EVIDENCE (docs/REPORTS-PLAN.md §1, src/lib/report/evidence.ts). Every few hours (and on a button) it
// reads each client's tables and what RankLens has seen (the placement monitor's verified links, press copies that are live, the Google
// Business Profile change log and the owner's review replies), tests the redirects the owner asked it to prove, and writes ONLY what the
// evidence says: a new Work Log item, or an open one marked done with the day it was seen and what was seen. It costs nothing and
// sends nothing. RANKLENS_EVIDENCE=0 turns the timer off.

import { completionsFromActivity, completionsFromSavedRows } from "../src/lib/report/completionEvents.ts";
import { eligibleChecks } from "../src/lib/rank/checkEligibility.ts";
import { startedDay } from "../src/lib/report/startDate.ts";
import { reconcileEvidence } from "../src/lib/report/evidence.ts";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { assertPublicUrl } from "./syndication.mjs";
import { safeFetch } from "../companion/net.mjs";
import { businessesFor } from "./gbpTracker.mjs";

const HOUR = 3_600_000;
const DAY = 86_400_000;

const clockOf = (now, timeZone="America/Los_Angeles") => {
  const day = new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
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
export function createEvidence({ vault, store = null, activity = null, completionEvents = null, zone = () => "America/Los_Angeles", now = Date.now, fetchImpl = guardedFetch, guard = assertPublicUrl, log = console }) {
  let timer = null;
  const running = new Map();
  const state = { lastRunAt: null, last: null, lastError: null };
  const NAMES = ["project", "workItem", "linkPlanItem", "prRelease", "syndication", "trackedKeyword"];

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

  /** Every source is already stored. Its timestamp is the first usable result, never the switch-on date. */
  function storedCompletions(project, tracked, timeZone) {
    if(!store)return [];
    const out=[];
    const add=(source,at,id,line,stage="first-result",count,metadata={})=>{
      if(!Number.isFinite(at)||at<=0||at>now())return;
      out.push({id:`stored:${source}:${id}`,projectId:project.id,action:source,at,source:"stored-result",actor:"RankLens monitoring",ownership:"agency",stage,line,evidence:`market:${source}:${id}`,originalEventIds:[id],...metadata,...(count?{count}:{})});
    };
    const from=startedDay(project)?Date.parse(`${startedDay(project)}T00:00:00Z`):0;
    for(const kind of ["organic","maps"]){
      let rows=[];
      try{rows=eligibleChecks(store.checksBetween(project.id,{kind,from,to:now(),items:100,limit:20000}),project,tracked);}catch{}
      // checksBetween intentionally caps newest history. Query oldest evidence separately so a long history cannot invent a later "first".
      let first=rows.length<20000?rows[0]:null;
      if(store.db&&store.checkRow){
        let cursorAt=from-1,cursorId="";
        const oldest=store.db.prepare("SELECT id, checked_at FROM serp_check WHERE project=? AND kind=? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at BETWEEN ? AND ? AND (checked_at>? OR (checked_at=? AND id>?)) ORDER BY checked_at,id LIMIT 250");
        for(;;){const batch=oldest.all(project.id,kind,from,now(),cursorAt,cursorAt,cursorId);if(!batch.length){first=null;break;}let found=null;for(const saved of batch){const read=store.checkRow(saved.id,0);if(read&&eligibleChecks([read],project,tracked).length){found=read;break;}}if(found){first=found;break;}const last=batch[batch.length-1];cursorAt=last.checked_at;cursorId=last.id;if(batch.length<250){first=null;break;}}
      }
      if(first)add(kind,first.checkedAt,first.id??`${first.keyword}:${first.checkedAt}`,`Received the first usable ${kind==="organic"?"Google search":"Google map"} tracking result.`);
      const months=new Map();
      for(const r of rows){const month=clockOf(r.checkedAt,timeZone).month;const xs=months.get(month)??[];xs.push(r);months.set(month,xs);}
      for(const [month,xs]of months){const last=xs[xs.length-1];add(`${kind}-monitoring`,last.checkedAt,month,`Stored ${xs.length} ${kind==="organic"?"Google search":"Google map"} monitoring checks during the month.`,"monitoring",xs.length,{originalEventIds:xs.map(r=>r.id??`${r.keyword}:${r.checkedAt}`),targets:[...new Set(xs.map(r=>r.keyword))]});}
    }
    try{
      const scans=store.scansOf(project.id,{limit:20000}).filter(s=>s.status==="done"&&!s.error&&s.finishedAt&&s.finishedAt>=from&&s.finishedAt<=now()).sort((a,b)=>a.finishedAt-b.finishedAt);
      let first=scans.length<20000?scans[0]:null;
      if(store.db){const row=store.db.prepare("SELECT g.id,g.finished_at FROM grid_scan g WHERE g.client=? AND g.status='done' AND g.error IS NULL AND g.aside_at IS NULL AND g.finished_at BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM grid_point p WHERE p.scan_id=g.id) ORDER BY g.finished_at,g.id LIMIT 1").get(project.id,from,now());first=row?{id:row.id,finishedAt:row.finished_at}:null;}
      if(first)add("grid",first.finishedAt,first.id,"Received the first completed map-grid baseline.");
      const byMonth=new Map();for(const s of scans){const m=clockOf(s.finishedAt,timeZone).month;byMonth.set(m,[...(byMonth.get(m)??[]),s]);}
      for(const [m,xs]of byMonth){const last=xs[xs.length-1];add("grid-monitoring",last.finishedAt,m,`Stored ${xs.length} completed map-grid checks during the month.`,"monitoring",xs.length,{originalEventIds:xs.map(s=>s.id),targets:[...new Set(xs.map(s=>s.keyword))]});}
    }catch{}
    return out;
  }

  async function runOnce({ clientId = null, storedOnly = false } = {}) {
    const currentZone=typeof zone==="function"?await zone():zone;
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
        for (const w of mine.filter((x) => !storedOnly && x.check?.kind === "redirect" && x.status !== "done" && x.status !== "dropped").slice(0, 20)) {
          const r = await verifyRedirect(w.check.from, w.check.to, { fetchImpl, guard });
          redirects[w.id] = { ok: r.ok, at: now(), detail: r.detail };
          out.redirectsTested++;
        }
        const { puts } = reconcileEvidence({
          projectId: p.id,
          startedOn: startedDay(p) || null,
          timeZone:currentZone,
          completions:[...completionsFromSavedRows(p,t),...completionsFromActivity(p.id,activity?await activity.read({project:p.id,limit:20000,cap:20000}):[]),...storedCompletions(p,(t.trackedKeyword??[]).filter(k=>k.projectId===p.id),currentZone),...(completionEvents?await completionEvents(p):[])],
          work: mine,
          linkPlan: (t.linkPlanItem || []).filter((x) => x && x.projectId === p.id),
          prReleases: (t.prRelease || []).filter((x) => x && x.projectId === p.id),
          syndication: (t.syndication || []).filter((x) => x && x.projectId === p.id),
          gbp: gbpOf(p),
          redirects,
          clock: clockOf(now(),currentZone),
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
    const key=`${opts.clientId??"all"}|${!!opts.storedOnly}`;
    if (running.has(key)) return running.get(key);
    const task = runOnce(opts)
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
        running.delete(key);
      });
    running.set(key,task);
    return task;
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

