// ---------------------------------------------------------------------------
// What the timeline chart and "Did it work?" read, from the stores on this server (docs/DATA-PLAN.md §5.1, §5.6): one client's events
// (everything done and everything seen to change), and the outcome series — clicks, Search Console position, the daily rank
// position of its keywords, map coverage from the grid scans, and how often AI names it — each as plain {day, value} points.
//
// Read-only and in-process: the vault through the in-process reader, the Search Console store, the market store, the AI store. It
// never fetches anything and never spends. Each number says where it comes from (`source`).
// ---------------------------------------------------------------------------

import { buildEvents, eventScope, eventsAround, inScope, scopeContext } from "../src/lib/timeline/events.ts";
import { AFTER_WINDOWS, BEFORE_DAYS, MIN_READINGS, NOT_IN_GOOGLE, NOT_IN_MAPS, SETTLED_LAG_DAYS, countWindow, positionWindow, summarize } from "../src/lib/work/beforeAfter.ts";
import { mapsIdentity } from "../src/lib/rank/mapsPosition.ts";
import { mapsPositionOf } from "../src/lib/market/competitorsView.ts";
import { issueTimelineEvents } from "../src/lib/issues/timeline.ts";
import { RULES, addDays, meanSeries, outcomeOf } from "../src/lib/work/outcomes.ts";
import { buildUnits, doseTable, pageView } from "../src/lib/links/dose.ts";
import { PLAYBOOK_NOTE, patternsFor, tallyPlaybook } from "../src/lib/work/playbookTable.ts";
import { allGoogleUpdates } from "../src/lib/placement/googleUpdates.ts";
import { pageKey } from "../src/lib/rank/trackedPositions.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { clientMetrics } from "../src/lib/grid/metrics.ts";
import { clientIdentity, isBrandPrompt } from "../src/lib/ai/identity.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { guardPayload } from "./lmGuard.mjs";
import { startedDay } from "../src/lib/report/startDate.ts";

const DAY = 86_400_000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (d) => Date.parse(`${d}T00:00:00Z`);
const endOfDay = (d) => Date.parse(`${d}T23:59:59.999Z`);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const round1 = (n) => Math.round(n * 10) / 10;
/** Search Console keeps a query lower-cased and single-spaced. */
const gscQuery = (q) => String(q).trim().replace(/\s+/g, " ").toLowerCase();

export const METRICS = {
  clicks: { label: "Clicks", unit: "clicks a day", better: "higher", source: "Google Search Console (the lifetime store on this server)" },
  "gsc-position": { label: "Position in Google", unit: "average position", better: "lower", source: "Google Search Console, average position a day" },
  rank: { label: "Rank checks", unit: "position (21 = not in the top 20)", better: "lower", source: "daily Google rank checks from the shop's pin (the market store)" },
  coverage: { label: "Map coverage", unit: "% of the grid in the top 3", better: "higher", source: "Google Maps grid scans from the shop's pin (the market store)" },
  ai: { label: "AI named-in", unit: "% of AI answers naming the client", better: "higher", source: "AI Visibility runs (the AI store), brand checks left out" },
};

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   market: any | null,
 *   ai?: any | null,
 *   watch?: any | null,
 *   gsc?: { read(fn: string, ...args: any[]): Promise<any>, tracked(site: string): boolean } | null,
 *   now?: () => number,
 * }} o
 */
export function createLearnData(deps) {
  const { vault, now = Date.now } = deps;
  // The stores are read through `deps` each time: one that was still starting when this was made is there on the next read.
  const m = () => deps.market ?? null;
  const aiS = () => deps.ai ?? null;
  const w = () => deps.watch ?? null;
  // The issue history (historyStore.mjs): "issue found" and "issue fixed" markers (docs/ISSUES-HISTORY-PLAN.md §4).
  const hist = () => deps.history ?? null;
  // The page patches LinkMap handed over (server/lmWorkspaceStore.mjs, contract §15.4): each is a dated change on its page.
  const patchStore = () => deps.patches ?? null;
  const g = () => deps.gsc ?? null;
  const cache = new Map();
  /** Vault tables, kept 15 seconds (one screen asks for several things at once). */
  async function tables(names) {
    const key = [...names].sort().join(",");
    const hit = cache.get(key);
    if (hit && now() - hit.at < 15_000) return hit.tables;
    const snap = await vault.read(names);
    const t = snap?.tables ?? {};
    cache.set(key, { at: now(), tables: t });
    return t;
  }

  async function projectOf(clientId) {
    const t = await tables(["project"]);
    return (t.project ?? []).find((p) => p && p.id === clientId && !p.trashedAt && !p.deletedAt) ?? null;
  }
  const trackedOf = async (clientId) => ((await tables(["trackedKeyword"])).trackedKeyword ?? []).filter((k) => k && k.projectId === clientId && k.status !== "retired");

  /** The tracked keywords a scope is about: the keyword; the page's keywords; or all of them. */
  function keywordsOf(scope, tracked) {
    if (scope.kind === "keywords") {
      const want = new Set((scope.values ?? []).map((v) => rosterKey(v)));
      return tracked.filter((k) => want.has(rosterKey(k.query)));
    }
    if (scope.kind === "keyword") return tracked.filter((k) => rosterKey(k.query) === rosterKey(scope.value));
    if (scope.kind === "page") return tracked.filter((k) => k.pageUrl && pageKey(k.pageUrl) === pageKey(scope.value));
    return tracked;
  }

  // --- events ---------------------------------------------------------------------------------------------------------------------

  /** Everything dated on one client, from `from` to `to` (yyyy-mm-dd): the chart's markers. */
  async function events(clientId, { from = "0000-01-01", to = "9999-12-31" } = {}) {
    const p = await projectOf(clientId);
    if (!p) return null;
    const t = await tables(["trackedKeyword", "annotation", "workItem", "linkPlanItem", "googleUpdate", "issue"]);
    const fromMs = from === "0000-01-01" ? 0 : startOfDay(from);
    const toMs = to === "9999-12-31" ? now() + DAY : endOfDay(to);
    const pageChanges = w() ? w().changes(clientId, { from: fromMs, to: toMs, limit: 2000 }) : [];
    const gbpEvents = m() ? m().events(clientId, { from: fromMs, to: toMs, limit: 5000, kindPrefix: "gbp_" }) : [];
    // LinkMap's words (a summary, what changed) are shown on the timeline: through the hard-rule guard first.
    let patches = [];
    try {
      patches = patchStore() ? guardPayload(patchStore().patchesOf(clientId)).payload : [];
    } catch {
      patches = [];
    }
    const all = buildEvents({
      projectId: clientId,
      patches,
      annotations: t.annotation ?? [],
      workItems: t.workItem ?? [],
      linkItems: t.linkPlanItem ?? [],
      googleUpdates: allGoogleUpdates(t.googleUpdate ?? []),
      pageChanges,
      gbpEvents,
    });
    // Issues found and fixed (their fixed day comes from the history, or the issue's own fixedOn). An issue set to won't fix shows
    // only where it was found.
    const myIssues = (t.issue ?? []).filter((i) => i && i.projectId === clientId);
    if (myIssues.length) {
      let history = [];
      try {
        history = hist() ? hist().events(clientId) : [];
      } catch {
        history = [];
      }
      for (const e of issueTimelineEvents(myIssues, history)) all.push(e);
      all.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
    }
    const shown = all.filter((e) => e.day >= from && e.day <= to);
    const tracked = (t.trackedKeyword ?? []).filter((k) => k && k.projectId === clientId);
    return {
      events: shown,
      startedOn: startedDay(p) || null,
      keywordPages: [...scopeContext(tracked).keywordPage].map(([keyword, page]) => ({ keyword, page })),
    };
  }

  // --- series ---------------------------------------------------------------------------------------------------------------------

  /** Positions are capped here: a check deeper than the top 20 must not make a page look better or worse than one checked at 20. */
  const NOT_IN_TOP = NOT_IN_GOOGLE;
  const rankMemo = new Map();
  /**
   * One tracked keyword's daily position (the day's last check) per device, its whole history, read once and kept ten minutes: the playbook
   * and the link table read the same keywords again and again, and reading every check per event blocked the server for seconds.
   * @returns {Map<"desktop"|"mobile", Map<string, number>>}
   */
  function rankDaysByDevice(clientId, domain, k) {
    // Checks are stored under DataForSEO's spelling of the place ("Naples,Florida,United States"), not the keyword's ("Naples, FL"):
    // asking with the keyword's own spelling found no check at all, and every rank line, outcome and dose table came out empty.
    const loc = k.location ? (toSerpLocation(k.location)?.locationName ?? k.location) : null;
    const key = `${clientId}|${domain}|${rosterKey(k.query)}|${loc ?? ""}`;
    const hit = rankMemo.get(key);
    if (hit && now() - hit.at < 10 * 60_000) return hit.byDevice;
    const checks = m().positions(clientId, k.query, [domain], { from: 0, to: now() + DAY, ...(loc ? { location: loc } : {}) });
    // Not in the results read = just past the top 20, whatever the check's depth: a fall out of the top 20 still counts as a fall.
    const byDevice = new Map();
    for (const c of checks) {
      const dev = c.device === "mobile" ? "mobile" : "desktop";
      const p = c.positions[domain];
      if (!byDevice.has(dev)) byDevice.set(dev, new Map());
      byDevice.get(dev).set(dayOf(c.checkedAt), p == null ? NOT_IN_TOP : Math.min(p, NOT_IN_TOP));
    }
    if (rankMemo.size > 5000) rankMemo.clear();
    rankMemo.set(key, { at: now(), byDevice });
    return byDevice;
  }
  /**
   * The ONE daily line a keyword's rank is drawn and judged from: the device the keyword is set to; with none set, the device with the
   * most days (the computer on a tie). Never both mixed into one line: a computer check and a phone check of one day are two readings.
   */
  function rankDays(clientId, domain, k) {
    const by = rankDaysByDevice(clientId, domain, k);
    // "both" (two checks a day, one per device) is no single device: it reads like none set.
    if (k.device === "desktop" || k.device === "mobile") return by.get(k.device) ?? new Map();
    const d = by.get("desktop");
    const mo = by.get("mobile");
    if (d && mo) return mo.size > d.size ? mo : d;
    return d ?? mo ?? new Map();
  }

  const points = (map) => [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, v]) => ({ day, value: v.n ? round1(v.sum / v.n) : null, n: v.n }));
  const add = (map, day, value) => {
    const v = map.get(day) ?? { sum: 0, n: 0 };
    v.sum += value;
    v.n += 1;
    map.set(day, v);
  };

  /**
   * One metric's daily points for a scope, from `from` to `to` (yyyy-mm-dd).
   * @returns {Promise<{ metric: string, scope: object, points: {day: string, value: number|null, n: number}[], note?: string, ...METRICS[string] } | null>}
   */
  async function series(clientId, metric, scope, { from, to }) {
    const def = METRICS[metric];
    if (!def) return null;
    const p = await projectOf(clientId);
    if (!p) return null;
    const head = { metric, scope, ...def };
    const map = new Map();

    if (metric === "clicks" || metric === "gsc-position") {
      if (!g() || !p.gscProperty || !g().tracked(p.gscProperty)) return { ...head, points: [], note: "Search Console is not connected and synced for this client." };
      // Several keywords: each one's days, added up (the position is each day's mean over the keywords that had impressions).
      if (scope.kind === "keywords") {
        const sums = new Map();
        for (const v of scope.values ?? []) {
          for (const r of (await g().read("series", p.gscProperty, from, to, { query: gscQuery(v) })) ?? []) {
            if (metric === "clicks") sums.set(r.date, (sums.get(r.date) ?? 0) + r.clicks);
            else if (r.impressions > 0 && r.position != null) add(map, r.date, r.position);
          }
        }
        for (const [d, v] of sums) map.set(d, { sum: v, n: 1 });
        return { ...head, points: points(map), keywords: (scope.values ?? []).length };
      }
      const filter = scope.kind === "page" ? { page: scope.value } : scope.kind === "keyword" ? { query: gscQuery(scope.value) } : {};
      let rows = (await g().read("series", p.gscProperty, from, to, filter)) ?? [];
      // A page is stored under one spelling of its address: try the common ones until one has rows.
      if (scope.kind === "page" && !rows.length) {
        for (const alt of pageSpellings(scope.value)) {
          rows = (await g().read("series", p.gscProperty, from, to, { page: alt })) ?? [];
          if (rows.length) break;
        }
      }
      for (const r of rows) {
        if (metric === "clicks") add(map, r.date, r.clicks);
        else if (r.impressions > 0 && r.position != null) add(map, r.date, r.position);
      }
      return { ...head, points: points(map) };
    }

    if (metric === "rank") {
      const domain = projectDomain(p);
      if (!m() || !domain) return { ...head, points: [], note: "No rank checks stored for this client." };
      const kws = keywordsOf(scope, await trackedOf(clientId));
      for (const k of kws) {
        for (const [day, v] of rankDays(clientId, domain, k)) if (day >= from && day <= to) add(map, day, v);
      }
      return { ...head, points: points(map), keywords: kws.length };
    }

    if (metric === "coverage") {
      if (!m()) return { ...head, points: [], note: "No map scans stored for this client." };
      const kws = keywordsOf(scope, await trackedOf(clientId));
      for (const k of kws) {
        for (const sc of m().scansOf(clientId, { keyword: k.query, limit: 400 })) {
          if (sc.status !== "done" && sc.status !== "partial") continue;
          const day = dayOf(sc.startedAt);
          if (day < from || day > to) continue;
          const cm = clientMetrics(m().scanPoints(sc.id).points);
          if (cm.shareTop3 != null) add(map, day, cm.shareTop3);
        }
      }
      return { ...head, points: points(map), keywords: kws.length };
    }

    // ai: the client's, not a page's or a keyword's: AI answers are asked about the business and its services.
    if (!aiS()) return { ...head, points: [], note: "AI Visibility is not on for this client." };
    const c = clientIdentity({ name: p.name, domain: projectDomain(p), aliases: p.aiAliases?.client });
    const brand = new Set((p.aiPrompts ?? []).filter((x) => isBrandPrompt(x, c)).map((x) => x.id));
    const rows = aiS().rows(clientId, { from: startOfDay(from), to: endOfDay(to) }).filter((r) => r.kind === "cycle" && !brand.has(r.promptId) && !r.cyclePending);
    const cycles = new Map();
    for (const r of rows) {
      const v = cycles.get(r.cycleAt) ?? { hits: 0, of: 0 };
      v.of += 1;
      if (r.mentioned) v.hits += 1;
      cycles.set(r.cycleAt, v);
    }
    for (const [at, v] of cycles) add(map, dayOf(at), Math.round((v.hits / v.of) * 100));
    return { ...head, points: points(map), note: scope.kind === "site" ? undefined : "AI answers are about the whole business, so this is the client's line." };
  }

  // --- outcomes: did a change move the daily ranks, the map grid, AI Visibility? (docs/DATA-PLAN.md §5.3) -------------------------------

  const toPts = (s) => (s?.points ?? []).map((p) => ({ day: p.day, value: p.value }));
  /** An event bears on a keyword's page only if it is about that page or names the keyword; a Google update touches everyone and is no "change". */
  const touches = (e, kw, ctx) => (e.subject.kind !== "site" || (e.keywords?.length ?? 0) > 0) && inScope(e, { kind: "keyword", value: kw }, ctx);

  /**
   * The outcome of one change (an event on this client) on each measure.
   * @param {string} clientId
   * @param {{ scope: { kind: "site" } | { kind: "page"|"keyword", value: string }, day: string, measures?: string[], exceptEventId?: string, exceptEventIds?: string[] }} o
   *   exceptEventIds: the other events measured as the same change (one edit seen as several fields), left out of the overlaps too.
   */
  async function outcome(clientId, { scope, day, measures = ["rank", "coverage", "ai"], exceptEventId, exceptEventIds = [], eventsOut = null } = {}) {
    const p = await projectOf(clientId);
    if (!p || !DAY_RE.test(day ?? "")) return null;
    const today = dayOf(now());
    const from = addDays(day, -91);
    const to = addDays(day, 91) < today ? addDays(day, 91) : today;
    const tracked = await trackedOf(clientId);
    const subject = keywordsOf(scope, tracked);
    const ev0 = eventsOut ?? (await events(clientId, {}));
    // "An issue was found" is a marker, not a change: it never counts as another change nearby or spoils a control keyword.
    const ev = ev0 && { ...ev0, events: ev0.events.filter((e) => e.kind !== "issue-found") };
    const ctx = scopeContext(tracked);
    const except = [...new Set([...(exceptEventId ? [exceptEventId] : []), ...exceptEventIds])];
    const around = eventsAround(ev.events, day, 90, except).filter((e) => inScope(e, scope, ctx));
    // The control: tracked keywords that are not the subject and had no change of their own near the day.
    const subjectKeys = new Set(subject.map((k) => rosterKey(k.query)));
    // The keywords the change itself named are never "untouched", even when they are not the page's.
    for (const e of ev.events) if (except.includes(e.id)) for (const kw of e.keywords ?? []) subjectKeys.add(rosterKey(kw));
    // For a change on a page, a keyword with no page of its own could be ranking with that very page: it is no control.
    const controls = tracked.filter((k) => !subjectKeys.has(rosterKey(k.query)) && (scope.kind !== "page" || !!k.pageUrl) && !eventsAround(ev.events, day, 90, except).some((e) => touches(e, k.query, ctx)));
    const results = [];
    for (const measure of measures) {
      if (!RULES[measure]) continue;
      const own = await series(clientId, measure, scope, { from, to });
      let control = null;
      let why;
      if (measure === "ai") why = "AI answers are about the whole business: there is no untouched part to compare with";
      else if (scope.kind === "site" || !subject.length) why = "the change is on the whole client, so nothing was left untouched to compare with";
      else if (!controls.length) why = "every other tracked keyword had a change of its own near this day";
      else {
        const members = [];
        for (const k of controls) {
          const s = await series(clientId, measure, { kind: "keyword", value: k.query }, { from, to });
          if (s?.points.length) members.push(toPts(s));
        }
        control = members.length ? meanSeries(members) : null;
        if (!control) why = "the untouched keywords have no readings for this measure";
        results.push({ measure, source: own?.source ?? null, note: own?.note, outcome: outcomeOf({ measure, series: toPts(own), control, controlMembers: members.length, noControlWhy: why, eventDay: day, today, overlaps: around.length }) });
        continue;
      }
      results.push({ measure, source: own?.source ?? null, note: own?.note, outcome: outcomeOf({ measure, series: toPts(own), control: null, noControlWhy: why, eventDay: day, today, overlaps: around.length }) });
    }
    return { day, scope, subjectKeywords: subject.map((k) => k.query), controlKeywords: controls.length, results, overlaps: around.slice(0, 30) };
  }

  // --- "What changed after": one change, keyword by keyword (docs/PROMPT-TIMELINE-NOTES.md) ------------------------------------------

  const MAX_ROWS = 60;
  const MAX_CONTROLS = 40;
  /** The event an id names: a timeline event id, a change Log entry id (rec|annotation|…, rec|work|…, patch|…), or a bare note id. */
  function findEvent(list, id) {
    const want = String(id ?? "");
    const tries = [want, `an|${want}`];
    let m1;
    if ((m1 = /^rec\|annotation\|(.+)$/.exec(want))) tries.push(`an|${m1[1]}`);
    if ((m1 = /^rec\|work\|(.+)$/.exec(want))) tries.push(`wk|${m1[1]}`);
    if ((m1 = /^rec\|link\|(.+)\|(live|lost)$/.exec(want))) tries.push(`lk|${m1[1]}|${m1[2]}`);
    if ((m1 = /^patch\|(.+)$/.exec(want))) tries.push(`pp|${m1[1]}`);
    for (const t of tries) {
      const hit = list.find((e) => e.id === t);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * One change, keyword by keyword: for each keyword in its scope, where Google (computer and phone apart), Maps and Search Console had it, and its
   * clicks and impressions, in the 28 days before against the first 28, 56 and 90 days after (src/lib/work/beforeAfter.ts: the same windows and
   * words as the Change Log's "Result so far"). Positions are judged beyond a control of tracked keywords nobody changed near the day.
   * @param {string} clientId
   * @param {{ event?: string, scope?: object, keywords?: string[], day?: string }} o   an event/note/change id, or a scope and a day
   */
  async function outcomeByKeyword(clientId, { event, scope: scopeIn, keywords: namedIn, day: dayIn } = {}) {
    const p = await projectOf(clientId);
    if (!p) return null;
    const ev0 = await events(clientId, {});
    const evAll = ev0.events.filter((e) => e.kind !== "issue-found");
    let found = null;
    let scope = scopeIn;
    let named = namedIn ?? [];
    let day = dayIn;
    if (event) {
      found = findEvent(ev0.events, event);
      // A change Log entry that is not a timeline event (a profile edit, a setting): read for the scope and day it came with, when it gave them.
      if (!found && !(scopeIn && DAY_RE.test(dayIn ?? ""))) return { error: "no-such-change", message: `No change or note "${event}" on this client.` };
      if (found) {
        const r = eventScope(found);
        scope = r.scope;
        named = r.keywords ?? [];
        day = found.day;
      }
    }
    if (!scope || !DAY_RE.test(day ?? "")) return null;
    const today = dayOf(now());
    const tracked = await trackedOf(clientId);
    const ctx = scopeContext(tracked);
    const except = found ? [found.id] : [];
    const domain = projectDomain(p);
    const ident = mapsIdentity(p, domain);
    const notes = [];

    // --- who is in the table
    const subjectTracked = keywordsOf(scope, tracked);
    const items = new Map();
    const put = (keyword, source, page) => {
      const key = rosterKey(keyword);
      if (!key || items.has(key)) return;
      items.set(key, { keyword: String(keyword).trim().replace(/\s+/g, " "), source, page: page ?? null });
    };
    for (const k of subjectTracked) put(k.query, "tracked", k.pageUrl ?? null);
    for (const v of [...(scope.kind === "keyword" ? [scope.value] : scope.kind === "keywords" ? scope.values : []), ...named]) {
      const t = tracked.find((k) => rosterKey(k.query) === rosterKey(v));
      put(v, t ? "tracked" : "named", t?.pageUrl ?? null);
    }
    const hasGsc = !!(g() && p.gscProperty && g().tracked(p.gscProperty));
    const gscStart = addDays(day, -BEFORE_DAYS);
    // Search Console reports with a lag: its windows end at the last settled day, never at today, so a day Google has not finished
    // reporting is not counted as a quiet one; and the before side starts at the store's first day, never counting earlier days as zero.
    const settledTo = addDays(today, -SETTLED_LAG_DAYS);
    const gscFirstDay = hasGsc ? ((await g().firstDay?.(p.gscProperty)) ?? null) : null;
    const gscEnd = addDays(day, 90) < settledTo ? addDays(day, 90) : settledTo;
    if (scope.kind === "page") {
      if (!hasGsc) notes.push("Search Console is not connected and synced for this client, so only this page's tracked keywords are listed.");
      else {
        for (const alt of pageSpellings(scope.value)) {
          const rows = (await g().read("queryPages", p.gscProperty, gscStart, gscEnd, { pageExact: alt, limit: 400 })) ?? [];
          if (!rows.length) continue;
          rows.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
          for (const r of rows) {
            if (items.size >= MAX_ROWS) break;
            put(r.query, "search-console", scope.value);
          }
          break;
        }
      }
    }
    if (scope.kind === "site" && !items.size) notes.push("This client has no tracked keywords yet, so there is nothing to compare.");
    const all = [...items.values()];
    const truncated = Math.max(0, all.length - MAX_ROWS);
    const list = all.slice(0, MAX_ROWS);

    // --- the control for Google rank
    const subjectKeys = new Set(list.map((r) => rosterKey(r.keyword)));
    const near = eventsAround(evAll, day, 90, except);
    const controls =
      scope.kind === "site" || !list.length
        ? []
        : tracked
            .filter((k) => !subjectKeys.has(rosterKey(k.query)) && (scope.kind !== "page" || !!k.pageUrl) && !near.some((e) => touches(e, k.query, ctx)))
            .slice(0, MAX_CONTROLS);
    const controlWhy = scope.kind === "site" ? "the change is on the whole client, so nothing was left untouched to compare with" : !controls.length ? "every other tracked keyword had a change of its own near this day" : null;
    const controlSeries = (dev) => {
      if (!m() || !domain) return null;
      const members = [];
      for (const k of controls) {
        const d = rankDaysByDevice(clientId, domain, k).get(dev);
        if (d?.size) members.push([...d].map(([dd, value]) => ({ day: dd, value })));
      }
      return members.length ? meanSeries(members) : null;
    };
    const ctl = { desktop: controlSeries("desktop"), mobile: controlSeries("mobile") };

    // --- each keyword's row
    const dayPts = (map) => [...map].map(([d, value]) => ({ day: d, value }));
    const maxMapsAt = addDays(day, 90) < today ? addDays(day, 90) : today;
    const rows = [];
    for (const it of list) {
      const t = tracked.find((k) => rosterKey(k.query) === rosterKey(it.keyword));
      const pseudo = { query: it.keyword, location: t?.location };
      const google = [];
      if (m() && domain) {
        const by = rankDaysByDevice(clientId, domain, pseudo);
        for (const dev of ["desktop", "mobile"]) {
          const d = by.get(dev);
          if (!d?.size) continue;
          google.push({ device: dev, windows: AFTER_WINDOWS.map((n) => positionWindow(dayPts(d), ctl[dev], day, today, n, MIN_READINGS.rank)) });
        }
      }
      let maps = null;
      if (m() && (ident.domain || ident.cid)) {
        const md = new Map();
        try {
          for (const c of m().history(clientId, it.keyword, { from: startOfDay(gscStart), to: endOfDay(maxMapsAt), items: 150, limit: 1500, kind: "maps" })) {
            const pos = mapsPositionOf(c.items ?? [], ident.domain, ident.names, "maps", ident.cid);
            md.set(dayOf(c.checkedAt), pos == null ? NOT_IN_MAPS : Math.min(pos, NOT_IN_MAPS));
          }
        } catch {
          /* no map checks of it */
        }
        if (md.size) maps = AFTER_WINDOWS.map((n) => positionWindow(dayPts(md), null, day, today, n, MIN_READINGS.maps));
      }
      let gscPosition = null;
      let clicks = null;
      let impressions = null;
      if (hasGsc) {
        const raw = (await g().read("series", p.gscProperty, gscStart, gscEnd, { query: gscQuery(it.keyword) })) ?? [];
        if (raw.length) {
          const counts = raw.map((r) => ({ day: r.date, clicks: r.clicks, impressions: r.impressions }));
          gscPosition = AFTER_WINDOWS.map((n) => positionWindow(raw.filter((r) => r.impressions > 0 && r.position != null).map((r) => ({ day: r.date, value: r.position })), null, day, settledTo, n, MIN_READINGS["gsc-position"]));
          clicks = AFTER_WINDOWS.map((n) => countWindow(counts, "clicks", day, settledTo, n, gscFirstDay));
          impressions = AFTER_WINDOWS.map((n) => countWindow(counts, "impressions", day, settledTo, n, gscFirstDay));
        }
      }
      rows.push({ keyword: it.keyword, source: it.source, page: it.page, google, maps, gscPosition, clicks, impressions });
    }
    if (!hasGsc && scope.kind !== "page") notes.push("Search Console is not connected and synced for this client: no clicks, impressions or Search Console position.");
    if (!m()) notes.push("The rank-check store is not available.");

    const overlaps = near.filter((e) => inScope(e, scope, ctx)).slice(0, 30);
    return {
      day,
      today,
      /** The last day Search Console has settled: its clicks, impressions and position are read to here (src/lib/work/beforeAfter.ts). */
      settledTo,
      scope,
      ...(found ? { event: { id: found.id, day: found.day, source: found.source, kind: found.kind, title: found.title, ...(found.detail ? { detail: found.detail } : {}), ...(found.url ? { url: found.url } : {}), ...(found.keywords?.length ? { keywords: found.keywords } : {}) } } : {}),
      windows: [...AFTER_WINDOWS],
      beforeDays: BEFORE_DAYS,
      rows,
      summary: AFTER_WINDOWS.map((_, i) => summarize(rows, i)),
      control: { keywords: controls.length, appliesTo: "Google rank checks", ...(controlWhy ? { why: controlWhy } : {}) },
      overlaps,
      label: overlaps.length ? "indicative-not-proof" : "no-overlap-found",
      truncated,
      notes,
    };
  }

  // --- links: what happened after the links went live (docs/DATA-PLAN.md §5.4) ------------------------------------------------------

  const memo = new Map();
  /** A result kept for ten minutes: these read a lot, and the answer does not change by the minute. */
  async function cached(key, fn) {
    const hit = memo.get(key);
    if (hit && now() - hit.at < 10 * 60_000) return hit.value;
    // The promise is kept, not the answer: the What worked screen, the MCP and the reports asking at once share one run.
    const value = fn();
    memo.set(key, { at: now(), value });
    try {
      return await value;
    } catch (e) {
      memo.delete(key);
      throw e;
    }
  }
  const yieldLoop = () => new Promise((r) => setImmediate(r));
  async function liveClients(which) {
    const t = await tables(["project"]);
    const all = (t.project ?? []).filter((p) => p && !p.trashedAt && !p.deletedAt).map((p) => p.id);
    return which && which !== "all" ? all.filter((id) => id === which) : all;
  }

  /** The link dose table across the clients (or one), and, for one client with a page, that page's months. */
  async function links({ client = "all", page = null } = {}) {
    const key = `links|${client}`;
    const built = await cached(key, async () => {
      const today = dayOf(now());
      const from = dayOf(now() - 18 * 30 * DAY);
      const t = await tables(["linkPlanItem", "trackedKeyword"]);
      const linkRows = [];
      const pages = [];
      for (const id of await liveClients(client)) {
        const items = (t.linkPlanItem ?? []).filter((l) => l && l.projectId === id && l.liveAt && l.status !== "cancelled" && l.status !== "planned");
        const tracked = (t.trackedKeyword ?? []).filter((k) => k && k.projectId === id && k.status !== "retired" && k.pageUrl);
        const urls = new Map();
        for (const k of tracked) urls.set(pageKey(k.pageUrl), k.pageUrl);
        for (const l of items) if (!urls.has(pageKey(l.targetPage))) urls.set(pageKey(l.targetPage), l.targetPage);
        // Only clients with daily rank checks can be read.
        for (const [pk, url] of urls) {
          const s = await series(id, "rank", { kind: "page", value: url }, { from, to: today });
          if (s?.points.length) pages.push({ projectId: id, page: pk, series: toPts(s) });
          await yieldLoop();
        }
        linkRows.push(...items.map((l) => ({ projectId: id, targetPage: l.targetPage, liveAt: l.liveAt, anchorType: l.anchorType, liveUrl: l.liveUrl, vendorDomain: l.vendorDomain, notes: l.notes })));
      }
      const units = buildUnits({ links: linkRows, pages, today });
      return { units, table: doseTable(units, today) };
    });
    return { table: built.table, ...(page && client !== "all" ? { page: pageView(built.units, client, page) } : {}) };
  }

  // --- the playbook table: which kinds of change tend to be followed by a gain (docs/DATA-PLAN.md §5.5) ----------------------------

  /** The table for the clients (or one): every change with a page or a keyword, measured on the daily ranks against untouched keywords. */
  async function playbook({ client = "all" } = {}) {
    return cached(`playbook|${client}`, async () => {
      const today = dayOf(now());
      const measured = [];
      let events_ = 0;
      for (const id of await liveClients(client)) {
        const ev = await events(id, {});
        if (!ev) continue;
        // A link LOST is not a change that was made: only links going live are tallied (judged on the kind, never on the id, which holds
        // the page's address: a page called /lost-car-keys/ lost every change).
        const own = ev.events.filter((e) => ["work", "logged", "page-watch", "link", "patch"].includes(e.source) && e.kind !== "algorithm-update" && e.kind !== "link-lost" && e.day >= dayOf(now() - 540 * DAY)).slice(-200);
        // A note naming several keywords is measured on those keywords (never dropped, never the whole client).
        const scopeOf = (e) => {
          const r = eventScope(e);
          return r.scope.kind === "site" ? null : r.scope;
        };
        // One edit the page watch sees as a new title, meta, content and schema on the same day is ONE change measured once: credited
        // to "several changes at once", not the same gain counted in four rows. Same for anything else on one subject on one day.
        const groups = new Map();
        for (const e of own) {
          const scope = scopeOf(e);
          if (!scope) continue;
          const k = `${scope.kind}|${scope.kind === "page" ? pageKey(scope.value) : scope.kind === "keywords" ? scope.values.map(rosterKey).sort().join("+") : rosterKey(scope.value)}|${e.day}`;
          const g = groups.get(k) ?? { scope, day: e.day, events: [] };
          g.events.push(e);
          groups.set(k, g);
        }
        for (const g of groups.values()) {
          events_++;
          const kinds = [...new Set(g.events.map((e) => (e.kind === "links" ? "link-live" : e.kind)))];
          const lead = g.events.find((e) => e.source !== "page-watch") ?? g.events[0];
          let o = null;
          // Changes younger than 28 days are "too soon" without reading anything.
          if (addDays(g.day, 28) <= today) {
            const out = await outcome(id, { scope: g.scope, day: g.day, measures: ["rank"], exceptEventId: lead.id, exceptEventIds: g.events.map((e) => e.id), eventsOut: ev });
            o = out?.results[0]?.outcome ?? null;
          }
          measured.push({ id: `${id}|${lead.id}`, projectId: id, day: g.day, kind: kinds.length === 1 ? kinds[0] : "several", source: lead.source, page: g.scope.kind === "page" ? g.scope.value : lead.url, outcome: o ? { verdict: o.verdict, gain: o.gain, basis: o.basis, controlled: o.control.kind === "untouched-keywords" } : null });
          await yieldLoop();
        }
      }
      const rows = tallyPlaybook(measured);
      return { today, clients: client === "all" ? (await liveClients("all")).length : 1, changes: events_, rows, patterns: patternsFor(rows), note: PLAYBOOK_NOTE };
    });
  }

  return { events, series, outcome, outcomeByKeyword, links, playbook, projectOf, trackedOf, keywordsOf, tables, METRICS };
}

/** The spellings a page address is stored under: with and without www, with and without a trailing slash. */
export function pageSpellings(u) {
  const out = new Set([u]);
  try {
    const x = new URL(u);
    const alt = x.pathname.endsWith("/") ? x.pathname.slice(0, -1) || "/" : `${x.pathname}/`;
    for (const host of [x.host, x.host.startsWith("www.") ? x.host.slice(4) : `www.${x.host}`]) {
      for (const proto of ["https:", "http:"]) {
        out.add(`${proto}//${host}${x.pathname}${x.search}`);
        out.add(`${proto}//${host}${alt}${x.search}`);
      }
    }
  } catch {
    /* as given */
  }
  return [...out];
}
