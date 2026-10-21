// Google Analytics channels and safety (docs/GA4-PLAN.md §8, GA-3): which channel brings people, and whether tracking is healthy.
//   profile_visits    READ. Visits and leads from the Business Profile's website link (tagged with utm), this period against the one before, the pages they land on.
//   ai_visits         READ. Visits and leads from each AI assistant (ChatGPT, Perplexity, Gemini, Copilot, Claude...), and the pages they land on.
//   link_visitors     READ. Linking sites that sent visitors; for each backlink or bought link given, whether it sent anyone since it went live.
//   tracking_health   READ. The tracking checks: tag seen, key events set, lead events firing, other hosts, self-referrals, Business Profile link tagged.
// The same routes and the same shared rules as the screens: a number reads the same in the app and here. Nothing here writes and nothing spends: Analytics is free.
// A client without Analytics answers "not connected": it is connected only by the owner (Imports), never by Claude on its own.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { sourceMatchesDomain } from "../../src/lib/ga4/referrers.ts";

const PERIOD = { start: DAY.optional().describe("First day, yyyy-mm-dd (the property's own days). Default: 28 days ending at the last stored day."), end: DAY.optional().describe("Last day, yyyy-mm-dd.") };

async function ga4Get(route, params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  const res = await authedFetch(`/api/ga4/${route}?${q}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Analytics: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
  return body;
}

const NOT_CONNECTED = "This client has no Google Analytics connected. Only the owner connects it (RankLens → Imports); nothing to read until then.";
const pct = (x) => (x == null ? null : Math.round(x * 1000) / 10);
const block = (t) => (t ? { visits: t.sessions, leads: t.leads, leadRatePct: pct(t.leadRate), stayedPct: pct(t.stayed) } : null);
const periodOf = (b) => ({
  range: `${b.range.start} → ${b.range.end}`,
  analyticsStarts: b.range.startsLater ? `Analytics only starts on ${b.range.startsLater}: the numbers before that are not zero, they do not exist.` : undefined,
  timeZone: b.timeZone,
  leadsAre: `the events ${b.leadEvents.join(", ") || "(none chosen yet)"}${b.leadSource === "owner" ? " (the owner's choice)" : " (the property's key events)"}; a lead is an event, not a person`,
  ...(b.approx.length ? { approx: `${b.approx.length} day${b.approx.length === 1 ? "" : "s"} in the period are approximate (Google folded, sampled or withheld some rows): say "approx."` } : {}),
});

export function registerGa4ChannelTools(server) {
  server.registerTool(
    "profile_visits",
    {
      title: "Business Profile visits and leads",
      description:
        "Read-only. Visits and leads that came from the client's Google Business Profile website link, this period against the one before (the change as a percentage), and the pages those visits land on. It works only when the profile's website link is tagged (?utm_source=GBP&utm_medium=organic); an untagged link makes its visits look like ordinary Google search. When no tagged visit has ever been seen, the answer says so and gives the exact link to put on the profile. Business Profile calls and direction requests are not here (a different Google API). Uses the same numbers as the Business Profile screen.",
      inputSchema: { project: PROJECT, ...PERIOD },
    },
    guarded(async ({ project, start, end }) => {
      const p = await resolveProject(project);
      const b = await ga4Get("channels/profile", { client: p.id, start, end });
      if (!b.connected) return json({ project: projectRef(p), connected: false, note: NOT_CONNECTED });
      return json({
        project: projectRef(p),
        ...periodOf(b),
        thisPeriod: block(b.totals),
        beforeThat: { range: `${b.previous.range.start} → ${b.previous.range.end}`, ...block(b.previous.totals), ...(b.previous.startsLater ? { analyticsStarts: b.previous.startsLater } : {}) },
        changePct: { visits: pct(b.change.sessions), leads: pct(b.change.leads) },
        landingPages: b.pages.map((x) => ({ page: x.page, visits: x.sessions, leads: x.leads })),
        ...(b.taggedVisitsSeen ? {} : { warning: "No visit tagged as the Business Profile has been stored: its website link is probably untagged.", linkToUse: b.suggestedLink }),
      });
    }),
  );

  server.registerTool(
    "ai_visits",
    {
      title: "Visits from AI assistants",
      description:
        "Read-only. Real visits and leads from each AI assistant (ChatGPT, Perplexity, Gemini, Copilot, Claude, Meta AI, DeepSeek, Grok...) as Google Analytics saw them, this period against the one before, and the pages they land on. These are people who clicked a link in an answer: the AI answer checks (ai_visibility) say whether the client is mentioned, this says whether anyone came. Small numbers are normal; say so plainly rather than inflating them.",
      inputSchema: { project: PROJECT, ...PERIOD },
    },
    guarded(async ({ project, start, end }) => {
      const p = await resolveProject(project);
      const b = await ga4Get("channels/ai", { client: p.id, start, end });
      if (!b.connected) return json({ project: projectRef(p), connected: false, note: NOT_CONNECTED });
      return json({
        project: projectRef(p),
        ...periodOf(b),
        thisPeriod: block(b.totals),
        beforeThat: { range: `${b.previous.range.start} → ${b.previous.range.end}`, ...block(b.previous.totals) },
        changePct: { visits: pct(b.change.sessions), leads: pct(b.change.leads) },
        assistants: b.rows.map((r) => ({ assistant: r.assistant, sources: [...new Set(r.sources)], visits: r.sessions, leads: r.leads })),
        landingPages: b.pages.map((x) => ({ page: x.page, visits: x.sessions, leads: x.leads })),
      });
    }),
  );

  server.registerTool(
    "link_visitors",
    {
      title: "Backlinks that sent visitors",
      description:
        "Read-only. The websites that sent visitors to the client in the period (referral visits grouped by the linking site, www. and m. folded together), each with visits, leads, the first and last day a visit came. Pass `links` (a linking domain and, for a bought or placed link, the day it went live) to get, per link, whether it sent anyone since it went live and how many visits: a link that sent nobody is not proof it is worthless (most links are for ranking, not traffic), only that no one clicked it. Pass `start` at or before the earliest go-live day. The visits are Google Analytics' referral source host matched to the linking domain; a subdomain of the linking site counts, a different site never does.",
      inputSchema: {
        project: PROJECT,
        ...PERIOD,
        links: z.array(z.object({ domain: z.string().describe("The linking site, as a domain or URL."), since: DAY.optional().describe("The day the link went live (default: the whole period).") })).max(200).optional(),
        top: z.number().int().min(1).max(200).optional().describe("How many sending sites to list (default 30)."),
      },
    },
    guarded(async ({ project, start, end, links, top }) => {
      const p = await resolveProject(project);
      const b = await ga4Get("channels/referrals", { client: p.id, start, end });
      if (!b.connected) return json({ project: projectRef(p), connected: false, note: NOT_CONNECTED });
      const sinceOf = (host, since) => {
        const days = (b.rows.filter((r) => sourceMatchesDomain(r.host, host)).flatMap((r) => r.daily ?? [])).filter(([d]) => !since || d >= since);
        return { visits: days.reduce((t, [, n]) => t + n, 0), lastVisit: days.reduce((m, [d]) => (d > m ? d : m), "") || null };
      };
      return json({
        project: projectRef(p),
        ...periodOf(b),
        senders: b.rows.slice(0, top ?? 30).map((r) => ({ site: r.host, otherNames: r.sources.filter((s) => s !== r.host), visits: r.sessions, leads: r.leads, firstDay: r.firstDay, lastDay: r.lastDay })),
        ...(links?.length
          ? {
              links: links.map((l) => {
                const s = sinceOf(l.domain, l.since);
                const outOfWindow = l.since && l.since < b.range.start;
                return { domain: l.domain, since: l.since ?? null, sentVisitors: s.visits > 0, visits: s.visits, lastVisit: s.lastVisit, ...(outOfWindow ? { warning: `The period starts ${b.range.start}, after the day this link went live: visits before that are not counted. Ask again with start ${l.since}.` } : {}) };
              }),
            }
          : {}),
      });
    }),
  );

  server.registerTool(
    "tracking_health",
    {
      title: "Analytics tracking health check",
      description:
        "Read-only. Is Analytics tracking this client properly: the tag seen in the last 2 days, key events set in Google Analytics, lead events firing, hosts seen that are not the client's (booking pages, staging, spam), self-referrals, the Business Profile link tagged, and the last read. Each check says OK, or what to do in plain words (the exact link for the profile). Leave `project` out for one line per connected client with its open fixes. Changing GA4 settings is for the owner's team: these checks only tell them what to change.",
      inputSchema: { project: PROJECT.optional() },
    },
    guarded(async ({ project }) => {
      if (!project) {
        const r = await ga4Get("health", {});
        return json({ clients: r.rows.map((x) => ({ client: x.name, id: x.client, checksOk: x.ok, fixes: x.fixes })) });
      }
      const p = await resolveProject(project);
      const b = await ga4Get("health", { client: p.id });
      if (!b.connected) return json({ project: projectRef(p), connected: false, note: NOT_CONNECTED });
      return json({
        project: projectRef(p),
        window: b.window ? `${b.window.start} → ${b.window.end}` : null,
        openFixes: b.fixes,
        checks: b.checks.map((c) => ({ check: c.title, status: c.status === "ok" ? "OK" : "FIX", detail: c.detail, ...(c.todo ? { whatToDo: c.todo } : {}) })),
      });
    }),
  );
}
