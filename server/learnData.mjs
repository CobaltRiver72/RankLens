// ---------------------------------------------------------------------------
// What the timeline chart and "Did it work?" read, from the stores on this server (docs/DATA-PLAN.md §5.1, §5.6): one client's events
// (everything done and everything seen to change), and the outcome series — clicks, Search Console position, the daily rank
// position of its keywords, map coverage from the grid scans, and how often AI names it — each as plain {day, value} points.
//
// Read-only and in-process: the vault through the in-process reader, the Search Console store, the market store, the AI store. It
// never fetches anything and never spends. Each number says where it comes from (`source`).
// ---------------------------------------------------------------------------

import { buildEvents, eventsAround, inScope, scopeContext } from "../src/lib/timeline/events.ts";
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

const DAY = 86_400_000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (d) => Date.parse(`${d}T00:00:00Z`);
const endOfDay = (d) => Date.parse(`${d}T23:59:59.999Z`);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const round1 = (n) => Math.round(n * 10) / 10;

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
      startedOn: typeof p.startedOn === "string" && DAY_RE.test(p.startedOn) ? p.startedOn : null,
      keywordPages: [...scopeContext(tracked).keywordPage].map(([keyword, page]) => ({ keyword, page })),
    };
  }

  // --- series ---------------------------------------------------------------------------------------------------------------------

  /** Positions are capped here: a check deeper than the top 20 must not make a page look better or worse than one checked at 20. */
  const NOT_IN_TOP = 21;
  const rankMemo = new Map();
  /**
   * One tracked keyword's daily position (the day's last check), its whole history, read once and kept ten minutes: the playbook and
   * the link table read the same keywords again and again, and reading every check per event blocked the server for seconds.
   */
  function rankDays(clientId, domain, k) {
    // Checks are stored under DataForSEO's spelling of the place ("Naples,Florida,United States"), not the keyword's ("Naples, FL"):
    // asking with the keyword's own spelling found no check at all, and every rank line, outcome and dose table came out empty.
    const loc = k.location ? (toSerpLocation(k.location)?.locationName ?? k.location) : null;
    const key = `${clientId}|${domain}|${rosterKey(k.query)}|${loc ?? ""}|${k.device ?? ""}`;
    const hit = rankMemo.get(key);
    if (hit && now() - hit.at < 10 * 60_000) return hit.days;
    const checks = m().positions(clientId, k.query, [domain], { from: 0, to: now() + DAY, ...(loc ? { location: loc } : {}), ...(k.device ? { device: k.device } : {}) });
    // Not in the results read = just past the top 20, whatever the check's depth: a fall out of the top 20 still counts as a fall.
    const days = new Map();
    for (const c of checks) {
      const p = c.positions[domain];
      days.set(dayOf(c.checkedAt), p == null ? NOT_IN_TOP : Math.min(p, NOT_IN_TOP));
    }
    if (rankMemo.size > 5000) rankMemo.clear();
    rankMemo.set(key, { at: now(), days });
    return days;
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
      const filter = scope.kind === "page" ? { page: scope.value } : scope.kind === "keyword" ? { query: scope.value } : {};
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
        const scopeOf = (e) => (e.subject.kind === "page" ? { kind: "page", value: e.subject.value } : e.subject.kind === "keyword" ? { kind: "keyword", value: e.subject.value } : e.keywords?.length === 1 ? { kind: "keyword", value: e.keywords[0] } : null);
        // One edit the page watch sees as a new title, meta, content and schema on the same day is ONE change measured once: credited
        // to "several changes at once", not the same gain counted in four rows. Same for anything else on one subject on one day.
        const groups = new Map();
        for (const e of own) {
          const scope = scopeOf(e);
          if (!scope) continue;
          const k = `${scope.kind}|${scope.kind === "page" ? pageKey(scope.value) : rosterKey(scope.value)}|${e.day}`;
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

  return { events, series, outcome, links, playbook, projectOf, trackedOf, keywordsOf, tables, METRICS };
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
