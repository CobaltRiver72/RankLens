// GA-2's routes ("After the click"): /api/ga4/screens/...  (docs/GA4-PLAN.md, appendix A.3).
//
// `ctx` is what ga4Api.mjs offers a screen route (appendix A.4): ctx.read(fn, ...args) reads the store on its worker thread, ctx.context(url)
// resolves ?client=&start=&end= into the envelope and the lead events in force, ctx.rowOf(totals) adds the shared rates, ctx.sendJson answers.
// Numbers come from the store's reads and src/lib/ga4/numbers.ts only: no formula here.
//
//   GET screens/funnel?client&start&end&pages=k1|k2|..&channel=   visits and leads of one or more pages (a keyword's ranking pages)
//   GET screens/no-leads?client&start&end&min=&limit=&channel=      pages with visits from Google and no leads ("Clicks but no leads")
//   GET screens/focus?client&start&end                              Today's Focus in one read: totals vs before, top pages for leads, pages with no leads
//   GET screens/change-leads?client&day=&page=&days=28,56,90        before / after visits and leads around a change (a page, or the site)
//   GET screens/snapshot?client&kind=start|month|now&day=|month=   the numbers a frozen baseline / monthly summary carries
//   GET screens/leads-by-page?client&start&end                      leads per page (one read for a picker): rows { page, leads, sessions }
//
// A client with no GA4 answers { ok: true, client, connected: false } and nothing else: absent, not empty.

import { toDay, fromDay } from "./gscStore.mjs";
import { pageJoinKey } from "../src/lib/ga4/pageKey.ts";
import { gscWindow } from "../src/lib/report/snapshot.ts";

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s) => typeof s === "string" && DAY_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const MAX_PAGES = 60;
/** The windows the Did-it-work reading uses (src/lib/work/results.ts). */
const WINDOWS = [28, 56, 90];
/** A page needs this many visits from Google in the period before it counts as "visits but no leads". */
export const NO_LEADS_MIN_VISITS = 30;

export function createGa4ApiScreens(ctx) {
  const channelOf = (url, d = "google") => {
    const raw = url.searchParams.get("channel");
    if (!raw) return d === "all" ? undefined : d;
    return ctx.channelParam(url);
  };
  const sum = (rows) => {
    const t = { sessions: 0, engaged: 0, engSeconds: 0, keyEvents: 0, leads: 0 };
    for (const r of rows) {
      t.sessions += r.sessions;
      t.engaged += r.engaged;
      t.engSeconds += r.engSeconds ?? 0;
      t.keyEvents += r.keyEvents;
      t.leads += r.leads;
    }
    return t;
  };

  async function funnel(url, res) {
    const c = await ctx.context(url);
    if (!c.connected) return ctx.sendJson(res, 200, ctx.notConnected(c.project)), true;
    const channel = channelOf(url);
    const keys = [...new Set(String(url.searchParams.get("pages") ?? "").split("|").map((k) => pageJoinKey(k)).filter(Boolean))];
    if (!keys.length) throw bad(400, "pages-required", "pages is a list of page URLs or keys separated by |.");
    if (keys.length > MAX_PAGES) throw bad(400, "too-many-pages", `At most ${MAX_PAGES} pages at once.`);
    const rows = [];
    for (const k of keys) rows.push(await ctx.read("page", c.project.id, c.start, c.end, k, { leadEvents: c.leadEvents, channel }));
    const out = rows.map((r, i) => ({ page: keys[i], ...ctx.rowOf(r) }));
    const totals = ctx.rowOf(sum(out));
    return ctx.sendJson(res, 200, { ...c.envelope, channel: channel ?? "all", pages: out.sort((a, b) => b.sessions - a.sessions || b.leads - a.leads), totals }), true;
  }

  /** Pages with visits (from `channel`) and no leads. Without any lead event there is nothing to be missing: leadsTracked false, no rows. */
  async function noLeadsOf(c, channel, min, limit) {
    const leadsTracked = c.leadEvents.length > 0;
    if (!leadsTracked) return { leadsTracked, min, total: 0, rows: [] };
    const all = await ctx.read("pages", c.project.id, c.start, c.end, { leadEvents: c.leadEvents, channel, order: "sessions", limit: 5000, offset: 0 });
    const list = all.rows.filter((r) => r.sessions >= min && r.leads === 0);
    // Only worth flagging when the site as a whole does get leads: a client whose forms are not tracked yet is not a page problem.
    const site = await ctx.read("summary", c.project.id, c.start, c.end, { leadEvents: c.leadEvents, channel });
    return { leadsTracked, siteLeads: site.leads, min, total: list.length, rows: list.slice(0, limit).map((r) => ({ ...r, ...ctx.rowOf(r) })) };
  }

  async function noLeads(url, res) {
    const c = await ctx.context(url);
    if (!c.connected) return ctx.sendJson(res, 200, ctx.notConnected(c.project)), true;
    const channel = channelOf(url);
    const min = Math.max(1, Math.min(100000, Number(url.searchParams.get("min")) || NO_LEADS_MIN_VISITS));
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit")) || 50));
    return ctx.sendJson(res, 200, { ...c.envelope, channel: channel ?? "all", ...(await noLeadsOf(c, channel, min, limit)) }), true;
  }

  /** Today's Focus in one read: this period vs the one before (visits from Google), the pages that bring leads, and the pages with visits and no leads. */
  async function focus(url, res) {
    const c = await ctx.context(url);
    if (!c.connected) return ctx.sendJson(res, 200, ctx.notConnected(c.project)), true;
    const channel = channelOf(url);
    const prev = ctx.previousOf(c.start, c.end);
    const [now, before, top] = await Promise.all([
      ctx.read("summary", c.project.id, c.start, c.end, { leadEvents: c.leadEvents, channel }),
      ctx.read("summary", c.project.id, prev.start, prev.end, { leadEvents: c.leadEvents, channel }),
      ctx.read("pages", c.project.id, c.start, c.end, { leadEvents: c.leadEvents, channel, order: "leads", limit: 5, offset: 0 }),
    ]);
    const days = toDay(c.end) - toDay(c.start) + 1;
    // Visits needed before a page with no leads is worth a look: 30 in 28 days, in proportion for other periods, never under 10.
    const min = Math.max(10, Math.round((NO_LEADS_MIN_VISITS * days) / 28));
    const out = {
      ...c.envelope,
      channel: channel ?? "all",
      totals: ctx.rowOf(now),
      previous: { range: prev, startsLater: c.cov.firstDay && c.cov.firstDay > prev.start ? c.cov.firstDay : null, totals: ctx.rowOf(before) },
      topPages: top.rows.filter((r) => r.leads > 0).map((r) => ({ ...r, ...ctx.rowOf(r) })),
      noLeads: await noLeadsOf(c, channel, min, 10),
    };
    return ctx.sendJson(res, 200, out), true;
  }

  async function leadsByPage(url, res) {
    const c = await ctx.context(url);
    if (!c.connected) return ctx.sendJson(res, 200, ctx.notConnected(c.project)), true;
    const channel = channelOf(url);
    const all = await ctx.read("pages", c.project.id, c.start, c.end, { leadEvents: c.leadEvents, channel, order: "leads", limit: 5000, offset: 0 });
    return ctx.sendJson(res, 200, { ...c.envelope, channel: channel ?? "all", total: all.total, rows: all.rows.map((r) => ({ page: r.page, sessions: r.sessions, leads: r.leads })) }), true;
  }

  async function changeLeads(url, res) {
    // `start`/`end` are not the screen's period here: the windows hang off the day of the change.
    const day = url.searchParams.get("day");
    if (!isDay(day)) throw bad(400, "bad-day", "day is the date of the change, YYYY-MM-DD.");
    const project = await ctx.resolveProject(url.searchParams.get("client"));
    if (!project.ga4?.propertyId) return ctx.sendJson(res, 200, ctx.notConnected(project)), true;
    const probe = new URL(url);
    probe.searchParams.set("start", fromDay(toDay(day) - 1));
    probe.searchParams.set("end", day);
    const c = await ctx.context(probe);
    const channel = channelOf(url);
    const key = pageJoinKey(url.searchParams.get("page") ?? "");
    const want = String(url.searchParams.get("days") ?? "").split(",").map(Number).filter((n) => WINDOWS.includes(n));
    const sizes = want.length ? want : WINDOWS;
    const throughDay = c.cov.lastDay;
    const readTotals = async (start, end) => (key ? ctx.read("page", c.project.id, start, end, key, { leadEvents: c.leadEvents, channel }) : ctx.read("summary", c.project.id, start, end, { leadEvents: c.leadEvents, channel }));
    const windows = [];
    for (const n of sizes) {
      const bStart = fromDay(toDay(day) - n);
      const bEnd = fromDay(toDay(day) - 1);
      const aStart = fromDay(toDay(day) + 1);
      const aFull = fromDay(toDay(day) + n);
      const aEnd = throughDay && throughDay < aFull ? throughDay : aFull;
      const beforeFrom = c.cov.firstDay && c.cov.firstDay > bStart ? c.cov.firstDay : null;
      const afterDays = aEnd >= aStart ? toDay(aEnd) - toDay(aStart) + 1 : 0;
      const before = await readTotals(bStart, bEnd);
      const after = afterDays > 0 ? await readTotals(aStart, aEnd) : null;
      windows.push({
        days: n,
        before: { start: bStart, end: bEnd, startsLater: beforeFrom, ...ctx.rowOf(before) },
        after: after ? { start: aStart, end: aEnd, ...ctx.rowOf(after) } : null,
        afterDays,
        // The "after" window is as long as the "before" one only when complete: otherwise compare per day, never the raw totals.
        complete: afterDays === n,
        perDay: after ? { beforeVisits: before.sessions / n, afterVisits: after.sessions / afterDays, beforeLeads: before.leads / n, afterLeads: after.leads / afterDays } : null,
      });
    }
    return ctx.sendJson(res, 200, { ok: true, client: c.project.id, connected: true, timeZone: c.info?.timeZone ?? null, leadEvents: c.leadEvents, storedFrom: c.cov.firstDay, storedThrough: c.cov.lastDay, day, page: key || null, channel: channel ?? "all", windows }), true;
  }

  /** What a frozen baseline or monthly summary carries about Analytics (docs/DATA-PLAN.md; src/lib/report/snapshot.ts SnapGa4). */
  async function snapshot(url, res) {
    const project = await ctx.resolveProject(url.searchParams.get("client"));
    if (!project.ga4?.propertyId) return ctx.sendJson(res, 200, ctx.notConnected(project)), true;
    const kind = url.searchParams.get("kind");
    const spec = kind === "month" ? { kind, month: String(url.searchParams.get("month") ?? "") } : { kind, day: String(url.searchParams.get("day") ?? "") };
    if (!["start", "month", "now"].includes(kind) || (kind === "month" ? !/^\d{4}-\d{2}$/.test(spec.month) : !isDay(spec.day))) throw bad(400, "bad-spec", "kind is start, month or now, with day=YYYY-MM-DD (or month=YYYY-MM).");
    const win = gscWindow(spec);
    const probe = new URL(url);
    probe.searchParams.set("start", win.start);
    probe.searchParams.set("end", win.end);
    const c = await ctx.context(probe);
    const gaps = [];
    // Analytics only counts from the day it was set up: a period it does not fully cover has no numbers, said plainly, never a smaller number
    // passed off as the whole period.
    if (!c.cov.firstDay) return ctx.sendJson(res, 200, { ok: true, client: project.id, connected: true, ga4: null, gaps: ["Google Analytics is connected but nothing is stored yet."] }), true;
    if (c.cov.firstDay > win.start) return ctx.sendJson(res, 200, { ok: true, client: project.id, connected: true, ga4: null, gaps: [`Google Analytics starts on ${c.cov.firstDay}, after ${win.start}, so there are no visit or lead numbers for ${win.start} to ${win.end}.`] }), true;
    if (c.cov.lastDay < win.end) return ctx.sendJson(res, 200, { ok: true, client: project.id, connected: true, ga4: null, gaps: [`The stored Google Analytics days end on ${c.cov.lastDay}, before ${win.end}, so there are no visit or lead numbers for that period yet.`] }), true;
    if (!c.leadEvents.length) gaps.push("No lead events are set for this client, so leads are not counted.");
    const [google, all, top] = await Promise.all([
      ctx.read("summary", project.id, win.start, win.end, { leadEvents: c.leadEvents, channel: "google" }),
      ctx.read("summary", project.id, win.start, win.end, { leadEvents: c.leadEvents }),
      ctx.read("pages", project.id, win.start, win.end, { leadEvents: c.leadEvents, channel: "google", order: "leads", limit: 40, offset: 0 }),
    ]);
    const approx = c.envelope.approx ?? [];
    const g = ctx.rowOf(google);
    const a = ctx.rowOf(all);
    const pick = (r) => ({ visits: r.sessions, stayed: r.stayed, leads: r.leads, leadRate: r.leadRate });
    return ctx.sendJson(res, 200, {
      ok: true,
      client: project.id,
      connected: true,
      ga4: {
        source: "Google Analytics",
        day: win.start,
        dayTo: win.end,
        period: win,
        timeZone: c.info?.timeZone ?? null,
        leadEvents: c.leadEvents,
        google: pick(g),
        all: pick(a),
        topPages: top.rows.filter((r) => r.sessions > 0).map((r) => ({ page: r.page, visits: r.sessions, leads: r.leads })),
        ...(approx.length ? { approxDays: approx.length, note: `${approx.length} day${approx.length === 1 ? "" : "s"} in the period are approximate (Google folded, sampled or withheld some rows).` } : {}),
      },
      gaps,
    }), true;
  }

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/ga4/screens/") || req.method !== "GET") return false;
    const route = p.slice("/api/ga4/screens/".length).replace(/\/+$/, "");
    if (route === "funnel") return funnel(url, res);
    if (route === "no-leads") return noLeads(url, res);
    if (route === "focus") return focus(url, res);
    if (route === "change-leads") return changeLeads(url, res);
    if (route === "snapshot") return snapshot(url, res);
    if (route === "leads-by-page") return leadsByPage(url, res);
    return false;
  }
  return { handle };
}

/** The module-level handler (GA-1's stub test calls it with no context): answers nothing. The real one lives in createGa4ApiScreens(ctx). */
export async function handle(_req, _res, _url) {
  return false;
}
