// Claude's tools for "After the click" (docs/GA4-PLAN.md §8): search_funnel, pages_without_leads, change_leads.
//
// They answer from the same server routes the screens use (/api/ga4/screens/*, server/ga4ApiScreens.mjs), so a number reads the same here as in
// the app: visits are Google Analytics sessions from Google search, leads are the client's chosen lead events, and every rate comes from the
// route (src/lib/ga4/numbers.ts), never from a second formula here. Read-only: nothing here connects Analytics or changes a client.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { gsc, gscClientForProject, excluderFor } from "../gscSource.mjs";
import { ratio } from "../../src/lib/ga4/numbers.ts";
import { pageJoinKey } from "../../src/lib/ga4/pageKey.ts";

const MAX_PAGES = 20;

/** One GET of /api/ga4/screens/<route>; throws the server's plain words. */
async function screens(route, params) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const res = await authedFetch(`/api/ga4/screens/${route}${qs.size ? `?${qs}` : ""}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Google Analytics: ${body?.message || body?.code || `HTTP ${res.status}`}`);
  return body;
}

const notConnected = (p) => ({ project: projectRef(p), connected: false, message: `${p.name} is not connected to Google Analytics. Only the owner connects it (Imports), so there are no visits or leads to report.` });

/** The words that go with every answer: approx. days, where Analytics starts, and what the numbers are. */
function caveats(a) {
  const notes = [];
  if (a.range?.startsLater) notes.push(`Analytics only starts on ${a.range.startsLater}, after the period begins: visits and leads count from that day, not zero before it.`);
  if (a.range?.endsEarlier) notes.push(`The stored Analytics days end on ${a.range.endsEarlier}, before the period ends.`);
  if (a.approx?.length) notes.push(`approx.: ${a.approx.length} day${a.approx.length === 1 ? "" : "s"} in the period are approximate (${[...new Set(a.approx.flatMap((d) => d.reasons))].join(", ")}).`);
  return notes;
}

const period = (a) => ({ start: a.range.start, end: a.range.end, timeZone: a.timeZone, note: "Analytics days are the property's own days (its time zone); Search Console days are Pacific." });
const leadNote = (a) => (a.leadEvents?.length ? `Leads = ${a.leadEvents.join(", ")} (${a.leadSource === "owner" ? "chosen by the owner" : "the property's key events"}); a visit that calls and sends a form is two leads.` : "No lead events are set for this client, so leads read 0 until calls, forms or bookings are marked as key events or chosen in Imports.");
const totalsOf = (t) => ({ visits: t.sessions, stayed: t.stayed, leads: t.leads, leadRate: t.leadRate, avgSeconds: t.avgSeconds });
const visitsPerClick = (visits, clicks) => (clicks > 0 ? ratio(visits, clicks) : null);

/** The Search Console numbers of a page or a keyword, and the pages the keyword ranks on. */
async function searchConsoleSide(p, { keyword, page, start, end }) {
  const c = await gscClientForProject(p.id);
  if (!c) return { connected: false };
  const ex = excluderFor(c);
  if (keyword) {
    const res = await gsc.queryPages(c, start, end, { query: keyword.toLowerCase() });
    const rows = res.rows.filter((r) => !ex || !ex(r.page)).sort((a, b) => b.clicks - a.clicks);
    const clicks = rows.reduce((n, r) => n + r.clicks, 0);
    const impressions = rows.reduce((n, r) => n + r.impressions, 0);
    return { connected: true, range: res.range, clicks, impressions, pages: rows.map((r) => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position })) };
  }
  const key = pageJoinKey(page);
  const path = key.slice(key.indexOf("/"));
  const res = await gsc.pages(c, start, end, { search: path === "/" ? undefined : path, limit: 5000 });
  const mine = res.rows.filter((r) => pageJoinKey(r.page) === key);
  return { connected: true, range: res.range, clicks: mine.reduce((n, r) => n + r.clicks, 0), impressions: mine.reduce((n, r) => n + r.impressions, 0), pages: [{ page, clicks: mine.reduce((n, r) => n + r.clicks, 0), impressions: mine.reduce((n, r) => n + r.impressions, 0) }] };
}

export function registerGa4FunnelTools(server) {
  server.registerTool(
    "search_funnel",
    {
      title: "After the click: impressions → clicks → visits → leads (a keyword or a page)",
      description:
        "Read-only. The search funnel for ONE keyword or ONE page over a period: impressions and clicks from Search Console, then visits from Google and leads from Google Analytics. Same numbers as the 'After the click' card in the Search Console drawer. A keyword has no visits of its own in Analytics (it records the landing page, not the search), so a keyword's visits and leads are those of the pages it ranks on (the top 20 by clicks): say so when you quote them. Visits = Google-search sessions; leads = the client's chosen lead events (a visit that calls and sends a form is two). Quote 'approx.' when the answer says days are approximate, and say 'Analytics from <date>' when it starts later than the period. A client without Analytics is not connected: say so; only the owner connects it. Give keyword OR page; start and end default to the last 28 stored days.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string().min(1).max(200).optional().describe("The keyword."),
        page: z.string().min(1).max(2000).optional().describe("The page address (as Search Console writes it, or host/path)."),
        start: DAY.optional(),
        end: DAY.optional(),
      },
    },
    guarded(async ({ project, keyword, page, start, end }) => {
      if (!!keyword === !!page) throw new Error("Give a keyword or a page, not both and not neither.");
      const p = await resolveProject(project);
      const sc = await searchConsoleSide(p, { keyword, page, start, end });
      // The period: the one asked for, else Search Console's own (so the clicks and the visits cover the same days).
      const s = start ?? sc.range?.start;
      const e = end ?? sc.range?.end;
      const list = [...new Set(sc.pages?.map((x) => x.page) ?? (page ? [page] : []))].slice(0, MAX_PAGES);
      if (!list.length) {
        return json({ project: projectRef(p), keyword, funnel: { impressions: sc.impressions ?? null, clicks: sc.clicks ?? null, visits: null, leads: null }, note: sc.connected ? "Search Console has no page ranking for this keyword in the period, so Analytics has no page to read." : "Search Console is not connected for this client, so a keyword has no pages to follow into Analytics." });
      }
      const a = await screens("funnel", { client: p.id, start: s, end: e, pages: list.join("|") });
      if (!a.connected) return json(notConnected(p));
      const t = a.totals;
      return json({
        project: projectRef(p),
        ...(keyword ? { keyword } : { page }),
        period: period(a),
        funnel: {
          impressions: sc.connected ? sc.impressions : null,
          clicks: sc.connected ? sc.clicks : null,
          visits: t.sessions,
          leads: t.leads,
          visitsPerClick: sc.connected ? visitsPerClick(t.sessions, sc.clicks) : null,
          stayed: t.stayed,
          leadRate: t.leadRate,
        },
        ...(keyword ? { visitsAndLeadsAreFor: `the ${list.length} page${list.length === 1 ? "" : "s"} this keyword ranks on (all their Google visits, not only this keyword's)`, pages: a.pages.map((x) => ({ page: x.page, visits: x.sessions, leads: x.leads, leadRate: x.leadRate })) } : {}),
        ...(sc.connected ? {} : { searchConsole: "Not connected for this client: impressions and clicks are not available." }),
        approx: a.approx.length > 0,
        notes: [...caveats(a), leadNote(a)],
      });
    }),
  );

  server.registerTool(
    "pages_without_leads",
    {
      title: "Clicks but no leads: pages with visits from Google and no leads",
      description:
        "Read-only. Pages that got at least `min` visits from Google in the period and not one lead, most visits first: the 'Clicks but no leads' list on Today's Focus. A candidate for a fix (the phone number hard to find, the form broken, the wrong offer): check the page before blaming anything. Only meaningful when the client has lead events set (a client with none says so and lists nothing). Same numbers as the app. A client without Analytics is not connected: say so.",
      inputSchema: { project: PROJECT, start: DAY.optional(), end: DAY.optional(), min: z.number().int().min(1).max(100000).optional().describe("Fewest visits a page needs to be listed (default 30)."), limit: z.number().int().min(1).max(500).optional().describe("Default 50.") },
    },
    guarded(async ({ project, start, end, min, limit }) => {
      const p = await resolveProject(project);
      const a = await screens("no-leads", { client: p.id, start, end, min, limit });
      if (!a.connected) return json(notConnected(p));
      if (!a.leadsTracked) return json({ project: projectRef(p), period: period(a), leadsTracked: false, pages: [], message: "No lead events are set for this client, so no page can be said to have no leads. The owner picks what counts as a lead in Imports (calls, forms, bookings)." });
      return json({
        project: projectRef(p),
        period: period(a),
        leadsTracked: true,
        minVisits: a.min,
        total: a.total,
        siteLeads: a.siteLeads,
        ...(a.siteLeads === 0 ? { warning: "The whole site had no leads from Google in the period, so this is probably tracking (a lead event not set up), not these pages." } : {}),
        pages: a.rows.map((r) => ({ page: r.page, visits: r.sessions, stayed: r.stayed, leads: r.leads })),
        approx: a.approx.length > 0,
        notes: [...caveats(a), leadNote(a)],
      });
    }),
  );

  server.registerTool(
    "change_leads",
    {
      title: "Did a change bring visits and leads (before and after)",
      description:
        "Read-only. Visits from Google and leads on a changed page (or the whole site) in the 28, 56 and 90 days before the day against the first 28, 56 and 90 days after it: the Analytics half of 'Did it work' (change_results has the rankings and clicks). A window not over yet is 'so far' and compared per day, never as a raw total. Indicative, not proof: other changes, Google updates and the season move leads too. Say 'Analytics from <date>' when it starts after the 'before' window began. A client without Analytics is not connected: say so.",
      inputSchema: { project: PROJECT, day: DAY.describe("The day of the change."), page: z.string().min(1).max(2000).optional().describe("The changed page; omit for the whole site."), windowDays: z.union([z.literal(28), z.literal(56), z.literal(90)]).optional().describe("One window only; default all three.") },
    },
    guarded(async ({ project, day, page, windowDays }) => {
      const p = await resolveProject(project);
      const a = await screens("change-leads", { client: p.id, day, page, days: windowDays });
      if (!a.connected) return json(notConnected(p));
      const side = (w) => (w ? { from: w.start, to: w.end, visits: w.sessions, leads: w.leads, stayed: w.stayed, leadRate: w.leadRate } : null);
      return json({
        project: projectRef(p),
        day: a.day,
        scope: a.page ? { page: a.page } : "the whole site",
        channel: "visits from Google search",
        timeZone: a.timeZone,
        windows: a.windows.map((w) => ({
          days: w.days,
          before: { ...side(w.before), ...(w.before.startsLater ? { note: `Analytics only starts on ${w.before.startsLater}: this window is partly before it.` } : {}) },
          after: side(w.after),
          state: !w.after ? "not started: no stored Analytics days after the change yet" : w.complete ? "complete" : `so far (${w.afterDays} of ${w.days} days)`,
          ...(w.perDay ? { perDay: { visitsBefore: w.perDay.beforeVisits, visitsAfter: w.perDay.afterVisits, leadsBefore: w.perDay.beforeLeads, leadsAfter: w.perDay.afterLeads } } : {}),
        })),
        notes: [leadNote(a), `Analytics is stored through ${a.storedThrough}.`, "Indicative, not proof: other changes, Google updates and the season move visits and leads too."],
      });
    }),
  );
}
