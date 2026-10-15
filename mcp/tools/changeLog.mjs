// change_log — the client's change Log (the app's Timeline → Log): everything done and seen on one client, newest first, with the date and time in the
// owner's zone, who did it, what it was and what changed (before → after where the record has it), the cost if it was paid, and the result so far.
// The same entries the Log shows (server/changeLog.mjs). Read-only and free.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { CURSOR, PROJECT, guarded, json, localTime, ownerZone, projectRef, resolveProject } from "../toolkit.mjs";
import { KIND_LABEL, LOG_KINDS, WHO_LABEL, WHO_LIST } from "../../src/lib/changelog/types.ts";
import { dayInZone } from "../../src/lib/ui/format.ts";

/** "2026-10-15" or an ISO date-time → ms (a bare day is the start of that day in UTC here; the server filters whole days in the owner's zone). */
const parseWhen = (v, name) => {
  if (!v) return undefined;
  const ms = Date.parse(/T/.test(v) ? v : `${v}T00:00:00Z`);
  if (!Number.isFinite(ms)) throw new Error(`${name} "${v}" is not a date (use YYYY-MM-DD or an ISO date-time).`);
  return ms;
};

export function registerChangeLogTool(server) {
  server.registerTool(
    "change_log",
    {
      title: "A client's change Log",
      description:
        "Read-only, free. Everything done and seen on ONE client, newest first: Business Profile changes, site and page changes, links, rankings and checks (SERP checks, Google Maps checks, map grid scans), imports, settings and tracking switches, spend, and notes and work. Each entry has the moment in UTC (`at`) and in the owner's time zone (`atLocal`, `atLocalIso`, `zone`: Pacific unless the owner chose another), who did it (you = the owner in the app, claude = the MCP, schedule = the server's own passes, linkmap, seen = a change RankLens only noticed), what it was, what changed (before → after where the record has it), the cost if it was paid (with the balance before and after for spend), and the result so far (the rank, clicks or map coverage since it: the two weeks before against the latest week; 'too soon' under a week; a result is beside the change, never proof it caused it). `chart` says where the app's Chart would open for it. A day-only entry (work marked done, a change logged for a date) has `dayOnly: true` and no time. Filter by kind, who and a date range; page with `cursor`. list_activity is the older Claude-only list of records changed.",
      inputSchema: {
        project: PROJECT,
        since: z.string().optional().describe("YYYY-MM-DD or an ISO date-time: only entries at or after it (whole days in the owner's zone for a bare date)."),
        until: z.string().optional().describe("YYYY-MM-DD or an ISO date-time: only entries up to it (the whole of that day for a bare date)."),
        kind: z.enum(LOG_KINDS).optional().describe(Object.entries(KIND_LABEL).map(([k, v]) => `${k} = ${v}`).join("; ")),
        who: z.enum(WHO_LIST).optional().describe(Object.entries(WHO_LABEL).map(([k, v]) => `${k} = ${v}`).join("; ")),
        limit: z.number().int().min(1).max(500).optional().describe("Entries per page (default 100)."),
        cursor: CURSOR,
      },
    },
    guarded(async ({ project, since, until, kind, who, limit = 100, cursor }) => {
      const p = await resolveProject(project);
      const zone = await ownerZone();
      const sinceMs = parseWhen(since, "since");
      const untilMs = parseWhen(until, "until");
      const q = new URLSearchParams({ client: p.id, limit: String(limit) });
      if (kind) q.set("kind", kind);
      if (who) q.set("who", who);
      // The server filters whole days in the owner's zone; a date-time is cut to the exact moment below.
      if (sinceMs != null) q.set("from", /T/.test(since) ? dayInZone(sinceMs, zone) : since);
      if (untilMs != null) q.set("to", /T/.test(until) ? dayInZone(untilMs, zone) : until);
      if (cursor) q.set("cursor", cursor);
      const res = await authedFetch(`/api/learn/changelog?${q}`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(`Change log: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
      const exact = (e) => e.dayOnly || ((sinceMs == null || !/T/.test(since) || e.at >= sinceMs) && (untilMs == null || !/T/.test(until) || e.at <= untilMs));
      const entries = body.entries.filter(exact).map((e) => ({
        id: e.id,
        at: new Date(e.at).toISOString(),
        ...(e.dayOnly ? { dayOnly: true, day: new Date(e.at).toISOString().slice(0, 10) } : localTime(e.at, zone)),
        kind: e.kind,
        kindLabel: KIND_LABEL[e.kind],
        who: e.who,
        whoLabel: WHO_LABEL[e.who],
        ...(e.whoDetail ? { whoDetail: e.whoDetail } : {}),
        title: e.title,
        ...(e.detail ? { detail: e.detail } : {}),
        ...(e.changes?.length ? { changes: e.changes.map((c) => ({ field: c.field, label: c.label, from: c.from, to: c.to })) } : {}),
        ...(e.cost ? { cost: { usd: e.cost.usd, ...(e.cost.balanceBefore != null ? { balanceBefore: e.cost.balanceBefore } : {}), ...(e.cost.balanceAfter != null ? { balanceAfter: e.cost.balanceAfter } : {}) } } : {}),
        ...(e.count ? { count: e.count } : {}),
        ...(e.items?.length ? { items: e.items } : {}),
        ...(e.result?.length ? { result: e.result.map((r) => ({ measure: r.measure, before: r.before, after: r.after, days: r.days, tone: r.tone, text: r.text })) } : {}),
        ...(e.chart ? { chart: e.chart } : {}),
        ...(e.ref ? { record: e.ref } : {}),
        source: e.source,
      }));
      return json({
        project: projectRef(p),
        zone,
        ...(since ? { since } : {}),
        ...(until ? { until } : {}),
        total: body.total,
        returned: entries.length,
        ...(body.next ? { nextCursor: body.next } : {}),
        counts: body.counts,
        entries,
      });
    }),
  );
}
