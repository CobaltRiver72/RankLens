// Tracking health check (the server's daily "what quietly stopped measuring" check; src/lib/health/trackingHealth.ts).
//   tracking_health_check   READ. Per client (or every client): keywords with no recent Google / Maps / Local Finder result, checks that keep
//                           failing, a scheduler that has gone quiet, map grid keywords that gave up, Business Profile / volume / AI passes failing.
// Not `tracking_health`, which is the Google Analytics tag check (ga4Channels.mjs). Nothing here calls anything paid or writes.
import { z } from "zod";
import { market } from "./competitors.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
/** The server's items with their times as dates, and nothing the reader has to decode. */
const itemOut = (i) => ({ rule: i.rule, severity: i.severity, scope: i.scope ?? "client", summary: i.summary, ...(i.keywords?.length ? { keywords: i.keywords } : {}), ...(i.since ? { since: iso(i.since) } : {}), ...(i.detail ? { detail: i.detail } : {}) });

export function registerTrackingHealthCheckTools(server) {
  server.registerTool(
    "tracking_health_check",
    {
      title: "Tracking health check: what quietly stopped measuring",
      description:
        "Read-only, nothing is called or spent: it reads what RankLens has stored. The server works it out once a day and when asked (kept 5 minutes). For each client, over its TRACKED keywords only (retired and filed ones are ignored; a check switched off on purpose is not a failure): `stale` = a keyword with no good Google, Google Maps or Local Finder result newer than its cadence plus slack (a day, or twice the cadence for weekly and slower; a keyword tracked less than a day with no check yet is new, not stale; a keyword with no readable location is listed as such); `failing` = checks that keep erroring (the same list as rank_schedule's preview `failing`: a failed check is retried a day later, a week after three failures); `scheduler` = the rank scheduler or the AI scheduler has not finished a run in over an hour (not per client: every client shows it); `grid-gave-up` = scheduled map grid keywords that stopped after two failed scans in a row (scan by hand to start again); `pass-failing` = Business Profile reads, search volumes or AI posting that keep failing, or the last scheduled Google / Maps / Finder / grid pass failing whole. Each item has a `severity` (warn or bad), a plain-sentence `summary` (\"9 keywords have no Google Maps result in 3 days: ppf fresno, ...\"), the `keywords`, when it began (`since`) and a `detail`. A client is `level` ok, warn or bad. project: a client (name, domain or id), or \"all\" (the default) for every client that has a problem. Use it before trusting a rank change (a quiet keyword is not a ranking drop) and as the morning check; then fix the cause (set_rank_schedule, set_maps_schedule, a keyword's location, a hand scan) with the owner's say-so.",
      inputSchema: {
        project: PROJECT.optional().describe("A client, or \"all\" (default): every client, listing only those with a problem."),
      },
    },
    guarded(async ({ project }) => {
      if (!project || project.trim().toLowerCase() === "all") {
        const r = await market("health/fleet?full=1&fresh=1");
        const bad = r.clients.filter((c) => !c.ok);
        return json({
          checkedAt: iso(r.checkedAt),
          headline: bad.length ? `${bad.length} of ${r.clients.length} clients have a tracking problem (${r.counts.bad} bad, ${r.counts.warn} warn).` : `All ${r.clients.length} clients are being measured on their schedules.`,
          counts: r.counts,
          // The schedulers once, not repeated under every client.
          fleetProblems: r.fleetItems.map(itemOut),
          clients: bad.map((c) => ({ client: { id: c.client, name: c.name }, level: c.level, problems: c.items.filter((i) => i.scope !== "fleet").map(itemOut) })),
          okClients: r.clients.length - bad.length,
        });
      }
      const p = await resolveProject(project);
      const h = (await market(`health?client=${encodeURIComponent(p.id)}&fresh=1`)).health;
      return json({
        project: projectRef(p),
        checkedAt: iso(h.checkedAt),
        ok: h.level === "ok",
        level: h.level,
        headline: h.level === "ok" ? "No problems: every tracked keyword is being measured on its schedule." : `${h.items.length} problem${h.items.length === 1 ? "" : "s"} found.`,
        items: h.items.map(itemOut),
      });
    }),
  );
}
