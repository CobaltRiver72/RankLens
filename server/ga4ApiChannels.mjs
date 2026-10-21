// GA-3's routes ("Channels and safety"): /api/ga4/health and /api/ga4/channels/...  (docs/GA4-PLAN.md, appendix A.3, A.6).
//
//   GET channels/profile?client=&start=&end=    Business Profile visits and leads from the tagged website link, this period and the one before,
//                                              the pages they land on, and the exact link to use when no tagged visit has been seen
//   GET channels/ai?client=&start=&end=         visits and leads from each AI assistant, and the pages they land on
//   GET channels/referrals?client=&start=&end=  visits per linking site (a source host, "www."/"m." folded), first and last day seen, and
//                                              a per-day list (daily=0 leaves it out), for "which backlinks sent visitors"
//   GET channels/devices?client=&start=&end=    phone / computer / tablet: visits and GA4 key events (leads by device are key events)
//   GET health?client=                          the tracking health check: tag seen, key events, lead events, other hosts, self-referrals,
//                                              Business Profile link, last pass. Without client: one line per connected client.
//
// `ctx` is what ga4Api.mjs offers a route (appendix A.4). Everything reads the store through ctx.read, so it runs on the read worker.
// A client with no GA4 answers { ok: true, client, connected: false } and nothing else.
import { CHANNEL_LABELS, isBusinessProfileUrl } from "../src/lib/ga4/channels.ts";
import { assistantName, referrerHost, sourceMatchesDomain } from "../src/lib/ga4/referrers.ts";
import { changeRatio, withRates } from "../src/lib/ga4/numbers.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { toDay, fromDay } from "./ga4Store.mjs";

/** The link a Business Profile's website field should carry (plan §3, step 6). */
export const profileLinkFor = (host) => `https://${host}/?utm_source=GBP&utm_medium=organic`;

export function createGa4ApiChannels(ctx) {
  const rd = (...a) => ctx.read(...a);
  const rowOf = (x) => ctx.rowOf(x);
  const num = (url, k, d, max) => Math.max(0, Math.min(max, Number(url.searchParams.get(k)) || d));

  /** The client's own site, for the suggested profile link and the self-referral check. */
  const ownHosts = (c) => {
    const fromInfo = (c.info?.hosts ?? []).map((h) => referrerHost(h)).filter(Boolean);
    const dom = projectDomain(c.project);
    return [...new Set([...fromInfo, ...(dom ? [referrerHost(dom)] : [])].filter(Boolean))];
  };

  const withPrevious = async (c, channel) => {
    const { project, start, end, leadEvents } = c;
    const totals = await rd("summary", project.id, start, end, { leadEvents, channel });
    const prev = ctx.previousOf(start, end);
    const pt = await rd("summary", project.id, prev.start, prev.end, { leadEvents, channel });
    return {
      totals: { ...rowOf(totals), days: totals.days },
      previous: { range: prev, startsLater: c.cov.firstDay && c.cov.firstDay > prev.start ? c.cov.firstDay : null, totals: { ...rowOf(pt), days: pt.days } },
      change: { sessions: changeRatio(pt.sessions, totals.sessions), leads: changeRatio(pt.leads, totals.leads) },
    };
  };

  async function profile(c) {
    const { project, start, end, leadEvents } = c;
    const t = await withPrevious(c, "profile");
    const pages = await rd("pages", project.id, start, end, { leadEvents, channel: "profile", order: "sessions", limit: 10, offset: 0 });
    const sources = await rd("sources", project.id, start, end, { leadEvents, channel: "profile", limit: 10 });
    const host = ownHosts(c)[0] ?? null;
    return {
      ...c.envelope,
      channel: "profile",
      label: CHANNEL_LABELS.profile,
      ...t,
      /** True once a visit tagged as the Business Profile has been stored (ever, in the stored range). When false, the link is probably untagged. */
      taggedVisitsSeen: t.totals.sessions > 0 || t.previous.totals.sessions > 0,
      suggestedLink: host ? profileLinkFor(host) : null,
      pages: pages.rows.map((x) => ({ ...x, ...rowOf(x) })),
      sources: sources.map((x) => ({ ...x, ...rowOf(x) })),
    };
  }

  async function ai(c, url) {
    const { project, start, end, leadEvents } = c;
    const t = await withPrevious(c, "ai");
    const sources = await rd("sources", project.id, start, end, { leadEvents, channel: "ai", limit: 500 });
    const by = new Map();
    for (const s of sources) {
      const name = assistantName(s.source);
      let g = by.get(name);
      if (!g) by.set(name, (g = { assistant: name, sources: [], sessions: 0, engaged: 0, engSeconds: 0, keyEvents: 0, leads: 0 }));
      g.sources.push(s.source);
      g.sessions += s.sessions;
      g.engaged += s.engaged;
      g.engSeconds += s.engSeconds;
      g.keyEvents += s.keyEvents;
      g.leads += s.leads;
    }
    const rows = [...by.values()].sort((a, b) => b.sessions - a.sessions || b.leads - a.leads).map((g) => ({ ...g, ...rowOf(g) }));
    const pages = await rd("pages", project.id, start, end, { leadEvents, channel: "ai", order: "sessions", limit: num(url, "pages", 10, 100), offset: 0 });
    return { ...c.envelope, channel: "ai", label: CHANNEL_LABELS.ai, ...t, rows, pages: pages.rows.map((x) => ({ ...x, ...rowOf(x) })) };
  }

  async function referrals(c, url) {
    const { project, start, end, leadEvents } = c;
    const all = await rd("sources", project.id, start, end, { leadEvents, limit: 5000 });
    const hosts = new Map();
    for (const s of all) {
      if (!["referral", "social", "other"].includes(s.channel)) continue;
      const host = referrerHost(s.source);
      if (!host) continue;
      let g = hosts.get(host);
      if (!g) hosts.set(host, (g = { host, sources: [], channel: s.channel, sessions: 0, engaged: 0, engSeconds: 0, keyEvents: 0, leads: 0 }));
      if (!g.sources.includes(s.source)) g.sources.push(s.source);
      g.sessions += s.sessions;
      g.engaged += s.engaged;
      g.engSeconds += s.engSeconds;
      g.keyEvents += s.keyEvents;
      g.leads += s.leads;
    }
    const days = await rd("sourceDays", project.id, start, end, {});
    const daily = new Map();
    for (const d of days) {
      const host = referrerHost(d.source);
      if (!host || !hosts.has(host)) continue;
      let m = daily.get(host);
      if (!m) daily.set(host, (m = new Map()));
      m.set(d.day, (m.get(d.day) ?? 0) + d.sessions);
    }
    const withDaily = url.searchParams.get("daily") !== "0";
    const rows = [...hosts.values()]
      .sort((a, b) => b.sessions - a.sessions || b.leads - a.leads)
      .map((g) => {
        const m = daily.get(g.host);
        const list = m ? [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : [];
        return { ...g, ...rowOf(g), firstDay: list[0]?.[0] ?? null, lastDay: list.length ? list[list.length - 1][0] : null, ...(withDaily ? { daily: list } : {}) };
      });
    return { ...c.envelope, rows };
  }

  async function devices(c, url) {
    const { project, start, end } = c;
    const channel = ctx.channelParam(url);
    const list = await rd("devices", project.id, start, end, { channel });
    const total = list.reduce((t, r) => t + r.sessions, 0);
    const rows = list.map((r) => ({ ...r, ...withRates({ sessions: r.sessions, engaged: r.engaged, engSeconds: r.engSeconds, keyEvents: r.keyEvents, leads: r.keyEvents }), share: total ? r.sessions / total : 0 }));
    const keys = rows.reduce((t, r) => t + r.keyEvents, 0);
    const mobile = rows.find((r) => r.device === "mobile");
    return { ...c.envelope, channel: channel ?? "all", leadsMeans: "keyEvents", rows, mostLeadsFrom: keys > 0 && mobile ? (mobile.keyEvents / keys > 0.5 ? "mobile" : "desktop") : null, mobileShareOfLeads: keys > 0 ? (mobile?.keyEvents ?? 0) / keys : null };
  }

  // --- the tracking health check (F20) --------------------------------------------------------------------------------------------
  const ok = (id, title, detail) => ({ id, title, status: "ok", detail });
  const fix = (id, title, detail, todo) => ({ id, title, status: "fix", detail, todo });

  /** One client's checks over the last 28 stored days. Each is OK or what to do, in plain words. */
  async function healthOf(c) {
    const { project, cov, info, leadEvents } = c;
    const id = project.id;
    const through = cov.fetchedThrough ?? cov.lastDay;
    const checks = [];
    if (!through || !cov.lastDay) {
      return { checks: [fix("tag", "Analytics tag seen", "No visits are stored yet.", "Wait for the first read to finish (a few minutes after connecting), or press Refresh in Imports. If it stays empty, check that the property collects data and the login can read it.")], through: null, window: null };
    }
    const to = through;
    const from = fromDay(toDay(to) - 27);
    const daily = await rd("dailyForAlerts", id, from, to, leadEvents);
    const last2 = daily.slice(-2).reduce((t, d) => t + d.sessions, 0);
    if (last2 > 0) checks.push(ok("tag", "Analytics tag seen in the last 2 days", `${last2} visits in the last 2 days (to ${to}).`));
    else checks.push(fix("tag", "Analytics tag seen in the last 2 days", `No visits in the last 2 days. The last visit stored is ${cov.lastDay}.`, "Open the website and check the Google tag is still on every page: a site edit, a theme change or a plugin update often removes it. In Google Analytics, Admin → Data streams shows when it last saw data."));

    const props = info?.keyEvents ?? [];
    if (props.length) checks.push(ok("keyEvents", "Key events set in Google Analytics", `${props.length} key event${props.length === 1 ? "" : "s"}: ${props.slice(0, 6).join(", ")}${props.length > 6 ? ", …" : ""}.`));
    else checks.push(fix("keyEvents", "Key events set in Google Analytics", "The property has no key events, so RankLens can show visits but no leads.", "In Google Analytics → Admin → Events, mark phone-number clicks, form sends, quote and booking clicks as key events. Then tick what counts as a lead in Imports."));

    const total28 = daily.reduce((t, d) => t + d.sessions, 0);
    const leads28 = daily.reduce((t, d) => t + d.leads, 0);
    if (!leadEvents.length) checks.push(fix("leads", "Lead events firing", "No event counts as a lead for this client yet.", "Tick the events that count as a lead (calls, forms, bookings) in Imports → Analytics → What counts as a lead."));
    else if (leads28 > 0) checks.push(ok("leads", "Lead events firing", `${leads28} lead${leads28 === 1 ? "" : "s"} in the last 28 days (${leadEvents.slice(0, 4).join(", ")}${leadEvents.length > 4 ? ", …" : ""}).`));
    else if (total28 >= 50) checks.push(fix("leads", "Lead events firing", `${total28} visits in 28 days and no lead events (${leadEvents.slice(0, 4).join(", ")}).`, "Test the phone number, the form and the booking button on the live site and watch GA4's Realtime report. If nothing fires, the event is missing or the form broke."));
    else checks.push(ok("leads", "Lead events firing", `Only ${total28} visits in 28 days, too few to say. No lead events yet.`));

    const own = ownHosts(c);
    const seen = await rd("hosts", id, from, to, own);
    const others = seen.filter((h) => !h.ownHost);
    const hostTotal = seen.reduce((t, h) => t + h.sessions, 0);
    const big = others.filter((h) => hostTotal > 0 && h.sessions / hostTotal > 0.05);
    if (big.length) checks.push(fix("hosts", "Only the client's own site is counted", `${big.map((h) => `${h.host} (${h.sessions})`).join(", ")} send more than 5% of the visits and are not ${own[0] ?? "the client's site"}.`, "If that is a booking page or a second site of the client, add it to the property's hosts. If it is a staging site or spam, filter it out in Google Analytics (Admin → Data filters) so it does not count as visits."));
    else if (others.length) checks.push(ok("hosts", "Only the client's own site is counted", `${others.length} other host${others.length === 1 ? "" : "s"} seen, each under 5% of the visits: ${others.slice(0, 4).map((h) => h.host).join(", ")}${others.length > 4 ? ", …" : ""}.`));
    else checks.push(ok("hosts", "Only the client's own site is counted", "Every visit is on the client's own host."));

    const sources = await rd("sources", id, from, to, { leadEvents, limit: 5000 });
    const self = sources.filter((s) => own.some((h) => sourceMatchesDomain(s.source, h)) && s.channel !== "direct");
    const selfVisits = self.reduce((t, s) => t + s.sessions, 0);
    if (selfVisits > 0 && total28 > 0 && selfVisits / total28 >= 0.02) checks.push(fix("selfReferrals", "No self-referrals", `${selfVisits} visits (${Math.round((selfVisits / total28) * 100)}%) list the client's own site as the place they came from (${self.slice(0, 3).map((s) => s.source).join(", ")}). Each one cut a real visit in two.`, "In Google Analytics → Admin → Data streams → Configure tag settings → List unwanted referrals, add the client's domain (and the booking or checkout domain)."));
    else checks.push(ok("selfReferrals", "No self-referrals", selfVisits > 0 ? `${selfVisits} visit${selfVisits === 1 ? "" : "s"} name the client's own site as the source: under 2%.` : "No visit names the client's own site as where it came from."));

    const prof = await rd("summary", id, cov.firstDay && cov.firstDay > from ? cov.firstDay : from, to, { leadEvents, channel: "profile" });
    const known = ctx.profileWebsite ? await Promise.resolve(ctx.profileWebsite(project)).catch(() => null) : null;
    const link = own[0] ? profileLinkFor(own[0]) : null;
    if (known && !isBusinessProfileUrl(known)) checks.push(fix("profileLink", "Business Profile link is tagged", `The profile's website link is ${known}: it has no tag, so its visits arrive as ordinary Google search.`, `Change the website link on the Google Business Profile to ${link ?? "the site with ?utm_source=GBP&utm_medium=organic"}.`));
    else if (prof.sessions > 0) checks.push(ok("profileLink", "Business Profile link is tagged", `${prof.sessions} visit${prof.sessions === 1 ? "" : "s"} from the tagged profile link in the last 28 days.`));
    else if (known) checks.push(ok("profileLink", "Business Profile link is tagged", "The profile's website link is tagged. No visit has come through it in the last 28 days."));
    else checks.push(fix("profileLink", "Business Profile link is tagged", "No visit from a tagged Business Profile link in the last 28 days, so the profile's website link is probably untagged (its visits then count as ordinary Google search).", `Set the website link on the Google Business Profile to ${link ?? "the site with ?utm_source=GBP&utm_medium=organic"}.`));

    const lp = cov.lastPass;
    if (!lp) checks.push(ok("sync", "Reading Analytics", "Waiting for the first read."));
    else if (lp.ok) checks.push(ok("sync", "Reading Analytics", `Last read ${new Date(lp.at).toISOString().slice(0, 16).replace("T", " ")} UTC.`));
    else checks.push(fix("sync", "Reading Analytics", `The last read failed${lp.error ? `: ${lp.error}` : ""}.`, "Open Imports → Analytics and press Refresh. If it keeps failing, reconnect Google and check the login still has Viewer access to the property."));
    return { checks, through: to, window: { start: from, end: to } };
  }

  async function health(url) {
    if (!url.searchParams.get("client")) {
      const list = await ctx.connectedProjects();
      const rows = [];
      for (const p of list) {
        const c = await ctx.context(new URL(`http://x/?client=${encodeURIComponent(p.id)}`));
        if (!c.connected) continue;
        const h = await healthOf(c);
        rows.push({ client: p.id, name: p.name, ok: h.checks.filter((x) => x.status === "ok").length, fixes: h.checks.filter((x) => x.status === "fix").map((x) => ({ id: x.id, title: x.title, todo: x.todo })) });
      }
      return { ok: true, rows };
    }
    const c = await ctx.context(url);
    if (!c.connected) return ctx.notConnected(c.project);
    const h = await healthOf(c);
    return { ...c.envelope, window: h.window, checks: h.checks, fixes: h.checks.filter((x) => x.status === "fix").length };
  }

  async function handle(req, res, url) {
    const p = url.pathname;
    const route = p.startsWith("/api/ga4/") ? p.slice("/api/ga4/".length).replace(/\/+$/, "") : "";
    if (req.method !== "GET") return false;
    const read = { "channels/profile": profile, "channels/ai": ai, "channels/referrals": referrals, "channels/devices": devices };
    try {
      if (route === "health") return ctx.sendJson(res, 200, await health(url)), true;
      if (!read[route]) return false;
      const c = await ctx.context(url);
      if (!c.connected) return ctx.sendJson(res, 200, ctx.notConnected(c.project)), true;
      return ctx.sendJson(res, 200, await read[route](c, url)), true;
    } catch (e) {
      const status = Number(e?.status) || 500;
      ctx.sendJson(res, status, { ok: false, code: e?.code ?? "error", message: String(e?.message || e) });
      return true;
    }
  }

  return { handle };
}

/** The module-level stub of the foundation (GA-1's test asks it): answers nothing. The routes are in createGa4ApiChannels(ctx).handle. */
export async function handle(_req, _res, _url) {
  return false;
}
