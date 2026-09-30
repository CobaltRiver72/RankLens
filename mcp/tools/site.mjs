// Site data reads, the spam quarantine, project domains, and the fleet overview.
import { z } from "zod";
import { summarizeIssues } from "../../src/lib/issues/model.ts";
import { linkBudgetId, linkPlanTotals } from "../../src/lib/linkplan/model.ts";
import { isOverdue } from "../../src/lib/work/model.ts";
import { normalizeDomain, projectDomain, projectDomainSource } from "../../src/lib/projectDomain.ts";
import { gsc, gscStoreAvailable } from "../gscSource.mjs";
import { loadFromVault } from "../vaultSource.mjs";
import { linksWithQuarantine } from "../anchors.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DRY_RUN, PAGE_SIZE, PROJECT, allProjects, guarded, json, paginate, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const strip = ({ projectId: _p, ...rest }) => rest;
const iso = (ms) => (typeof ms === "number" ? new Date(ms).toISOString() : (ms ?? null));
const daysAgo = (end, n) => new Date(Date.parse(`${end}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function projectRows(table, projectId) {
  const { tables } = await readTables([table]);
  return (tables[table] || []).filter((r) => r.projectId === projectId);
}

export function registerSiteTools(server) {
  server.registerTool(
    "list_site_pages",
    {
      title: "List site pages",
      description:
        "A client's pages: the sitemap inventory (with page kind: home, service, location, blog, blogpost …, and whether the kind was confirmed) and the Services mapping (service → page URL, target keywords). Filter by kind.",
      inputSchema: { project: PROJECT, kind: z.string().optional().describe("e.g. service, location, blogpost"), cursor: CURSOR, pageSize: PAGE_SIZE },
    },
    guarded(async ({ project, kind, cursor, pageSize }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["sitePage", "servicePage"]);
      const services = (tables.servicePage || []).filter((s) => s.projectId === p.id);
      const serviceByUrl = new Map(services.filter((s) => s.urlKey).map((s) => [s.urlKey, s]));
      const pages = (tables.sitePage || [])
        .filter((s) => s.projectId === p.id && (!kind || s.kind === kind))
        .sort((a, b) => a.url.localeCompare(b.url))
        .map((s) => ({
          url: s.url,
          kind: s.kind ?? null,
          kindConfirmed: !!s.kindConfirmed,
          lastmod: s.lastmod ?? null,
          service: serviceByUrl.get(s.urlKey)?.name ?? null,
          targetKeywords: serviceByUrl.get(s.urlKey)?.keywords ?? [],
        }));
      return json({
        project: projectRef(p),
        ...paginate(pages, cursor, pageSize),
        services: services.map((s) => ({ name: s.name, url: s.url ?? null, targetKeywords: s.keywords ?? [], brands: s.brands ?? [] })),
      });
    }),
  );

  server.registerTool(
    "redirect_results",
    {
      title: "Redirect results",
      description: "Redirect traces RankLens has run for URLs on the client's domain: each hop, final URL and status, loops and errors.",
      inputSchema: { project: PROJECT, onlyProblems: z.boolean().optional().describe("Only chains, loops, errors and non-200 finals."), cursor: CURSOR, pageSize: PAGE_SIZE },
    },
    guarded(async ({ project, onlyProblems, cursor, pageSize }) => {
      const p = await resolveProject(project);
      const domain = projectDomain(p);
      const { tables } = await readTables(["redirectResult"]);
      const rows = (tables.redirectResult || [])
        .filter((r) => {
          const d = normalizeDomain(r.url);
          return domain && d && (d === domain || d.endsWith(`.${domain}`));
        })
        .filter((r) => !onlyProblems || r.loop || r.error || (r.chain?.length ?? 0) > 1 || (r.finalStatus && r.finalStatus !== 200))
        .sort((a, b) => b.checkedAt - a.checkedAt)
        .map((r) => ({ url: r.url, finalUrl: r.finalUrl ?? null, finalStatus: r.finalStatus ?? null, hops: r.chain ?? [], loop: !!r.loop, error: r.error ?? null, checkedAt: iso(r.checkedAt) }));
      return json({ project: projectRef(p), domain, ...paginate(rows, cursor, pageSize) });
    }),
  );

  server.registerTool(
    "verification_results",
    {
      title: "Verification results",
      description: "Checks RankLens ran on this client's backlinks: page indexed (SERP), link still on page (fetch), with method and date. Newest first.",
      inputSchema: { project: PROJECT, kind: z.string().optional(), cursor: CURSOR, pageSize: PAGE_SIZE },
    },
    guarded(async ({ project, kind, cursor, pageSize }) => {
      const p = await resolveProject(project);
      const rows = (await projectRows("verificationResult", p.id))
        .filter((r) => !kind || r.kind === kind)
        .sort((a, b) => b.checkedAt - a.checkedAt)
        .map((r) => ({ ...strip(r), checkedAt: iso(r.checkedAt) }));
      return json({ project: projectRef(p), ...paginate(rows, cursor, pageSize) });
    }),
  );

  server.registerTool(
    "intake_answers",
    {
      title: "Intake answers",
      description: "What the client wrote in their intake form, verbatim, by section.",
      inputSchema: { project: PROJECT, section: z.string().optional() },
    },
    guarded(async ({ project, section }) => {
      const p = await resolveProject(project);
      const rows = (await projectRows("intakeAnswer", p.id)).filter((r) => !section || r.section === section).map(strip);
      return json({ project: projectRef(p), total: rows.length, answers: rows });
    }),
  );

  server.registerTool(
    "profile_entries",
    {
      title: "Profile entries",
      description: "The client's (and owner's) profiles on other platforms: status, URL, whether the bio links to the site, whether it is in the live schema sameAs, last verified.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const rows = (await projectRows("profileEntry", p.id)).sort((a, b) => a.platform.localeCompare(b.platform)).map((r) => ({ ...strip(r), updatedAt: iso(r.updatedAt) }));
      return json({ project: projectRef(p), total: rows.length, profiles: rows });
    }),
  );

  server.registerTool(
    "quarantine",
    {
      title: "Spam quarantine",
      description:
        "Referring domains the app quarantines as spam for this client, and why: the operator's global override, their toxic verdict, or Ahrefs' spam flag. Also lists domains the operator marked clean (overriding Ahrefs). The same rule as Backlinks → Spam.",
      inputSchema: { project: PROJECT, cursor: CURSOR, pageSize: PAGE_SIZE },
    },
    guarded(async ({ project, cursor, pageSize }) => {
      const p = await resolveProject(project);
      const exp = (await loadFromVault()).find((x) => x.project.id === p.id);
      if (!exp) throw new Error(`${p.name} is not in the vault snapshot yet.`);
      const { links, reasonByDomain, flags } = await linksWithQuarantine(exp);
      const counts = new Map();
      for (const l of links) if (l.quarantined) counts.set(l.sourceDomainKey, (counts.get(l.sourceDomainKey) ?? 0) + 1);
      const rows = [...reasonByDomain.entries()]
        .map(([domain, reason]) => ({ domain, reason, links: counts.get(domain) ?? 0 }))
        .sort((a, b) => b.links - a.links);
      const domainsWithLinks = new Set(links.map((l) => l.sourceDomainKey));
      return json({
        project: projectRef(p),
        quarantinedDomains: rows.length,
        quarantinedLinks: links.filter((l) => l.quarantined).length,
        ...paginate(rows, cursor, pageSize),
        markedClean: [...flags.entries()].filter(([d, f]) => f === "clean" && domainsWithLinks.has(d)).map(([d]) => d),
      });
    }),
  );

  server.registerTool(
    "set_project_domain",
    {
      title: "Set a project's domain",
      description: "Set the canonical domain a client is resolved by (any form accepted; stored as a bare host like acme.com).",
      inputSchema: { project: PROJECT, domain: z.string().min(3).max(300), dryRun: DRY_RUN },
    },
    guarded(async ({ project, domain, dryRun }) => {
      const p = await resolveProject(project);
      const d = normalizeDomain(domain);
      if (!d) throw new Error(`"${domain}" is not a domain.`);
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          const clash = (t.project || []).find((x) => x.id !== p.id && projectDomain(x) === d);
          if (clash) throw new Error(`${clash.name} already resolves to ${d}.`);
          return { ops: [{ op: "put", table: "project", row: { ...cur, domain: d, updatedAt: clock().now, updatedBy: CLAUDE } }] };
        },
        { dryRun },
      );
      return json({ project: projectRef({ ...p, domain: d }), ...writeReport(`${dryRun ? "Would set the domain to" : "Domain set to"} ${d}.`, out) });
    }),
  );

  server.registerTool(
    "backfill_project_domains",
    {
      title: "Backfill project domains",
      description:
        "Write the canonical domain onto every project that has none, derived from its client field, GSC property or business website. Projects where nothing yields a domain are listed. Use dryRun first.",
      inputSchema: { dryRun: DRY_RUN },
    },
    guarded(async ({ dryRun }) => {
      const out = await writeTables(
        ["project"],
        (t) => {
          const rows = t.project || [];
          const { now } = clock();
          const ops = [];
          for (const p of rows) {
            if (p.domain) continue;
            const d = projectDomain(p);
            if (d) ops.push({ op: "put", table: "project", row: { ...p, domain: d, updatedAt: now, updatedBy: CLAUDE } });
          }
          return { ops, result: { noDomain: rows.filter((p) => !projectDomain(p)).map((p) => p.name), sources: Object.fromEntries(rows.filter((p) => !p.domain && projectDomain(p)).map((p) => [p.name, projectDomainSource(p)])) } };
        },
        { dryRun },
      );
      return json({
        ...writeReport(`${dryRun ? "Would set" : "Set"} ${out.changes.length} domain(s).`, { ...out, changes: out.changes.map((c) => ({ project: c.after?.name, domain: c.after?.domain, status: c.status })) }),
        derivedFrom: out.result.sources,
        stillWithoutDomain: out.result.noDomain,
      });
    }),
  );

  server.registerTool(
    "alerts",
    {
      title: "Alerts",
      description:
        "What needs attention, across every tracked client or one: clicks or impressions down last week against the four weeks before, top-10 keywords that slipped 5+ places or vanished, pages that lost half their clicks, clicks up 30%+ (a win to tell the client), and Search Console syncs that are failing or stale. Worst first. Worked out on the server from the lifetime GSC store; cached 30 minutes unless fresh.",
      inputSchema: {
        project: PROJECT.optional().describe("One client; omit for all."),
        severity: z.enum(["high", "medium", "low", "good"]).optional().describe("Only this severity. good = wins."),
        fresh: z.boolean().optional().describe("Rebuild now instead of using the 30-minute cache."),
      },
    },
    guarded(async ({ project, severity, fresh }) => {
      if (!(await gscStoreAvailable())) throw new Error("The lifetime GSC store is not available on the server.");
      let client;
      if (project) {
        const p = await resolveProject(project);
        const { gscClientForProject } = await import("../gscSource.mjs");
        client = await gscClientForProject(p.id);
        if (!client) throw new Error(`${p.name} has no Search Console property in the lifetime store.`);
      }
      const r = await gsc.alerts({ client, fresh });
      const list = severity ? r.alerts.filter((a) => a.severity === severity) : r.alerts;
      const count = (s) => list.filter((a) => a.severity === s).length;
      return json({
        summary: `${list.length} alert(s): ${count("high")} high, ${count("medium")} medium, ${count("good")} win(s). Last week ${r.windows.recent.start}…${r.windows.recent.end} against ${r.windows.base.start}…${r.windows.base.end}.`,
        builtAt: r.at,
        windows: r.windows,
        alerts: list,
      });
    }),
  );

  server.registerTool(
    "fleet_overview",
    {
      title: "Fleet overview",
      description:
        "Every client on one page: 28-day clicks / impressions / position vs the previous 28 days (lifetime GSC store), open issues by severity, open and overdue work items, last activity date, and this month's link budget used. Sorted by what needs attention.",
      inputSchema: { end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Last day of the 28-day window. Default: 2 days ago (Search Console lags)."), sort: z.enum(["attention", "clicks", "change", "name"]).optional() },
    },
    guarded(async ({ end, sort }) => {
      const projects = await allProjects();
      const { month } = clock();
      const e = end ?? daysAgo(new Date().toISOString().slice(0, 10), 2);
      const s = daysAgo(e, 27);
      const pe = daysAgo(s, 1);
      const ps = daysAgo(pe, 27);
      const [{ tables }, cur, prev] = await Promise.all([
        readTables(["issue", "workItem", "annotation", "linkPlanItem", "linkBudget"]),
        (await gscStoreAvailable()) ? gsc.fleet(s, e) : null,
        (await gscStoreAvailable()) ? gsc.fleet(ps, pe) : null,
      ]);
      const gscBy = (res) => new Map((res?.clients || []).map((c) => [c.projectId, c]));
      const now28 = gscBy(cur);
      const prev28 = gscBy(prev);
      const rows = projects.map((p) => {
        const issues = (tables.issue || []).filter((i) => i.projectId === p.id);
        const work = (tables.workItem || []).filter((w) => w.projectId === p.id);
        const plan = (tables.linkPlanItem || []).filter((i) => i.projectId === p.id && i.month === month);
        const budget = (tables.linkBudget || []).find((b) => b.id === linkBudgetId(p.id, month));
        const g = now28.get(p.id);
        const gp = prev28.get(p.id);
        const a = g?.summary;
        const b = gp?.summary;
        const pctChange = (x, y) => (y ? +(((x - y) / y) * 100).toFixed(1) : null);
        const activity = [
          ...work.map((w) => w.updatedAt),
          ...issues.map((i) => i.updatedAt),
          ...(tables.annotation || []).filter((x) => x.projectId === p.id).map((x) => x.updatedAt ?? Date.parse(`${x.date}T12:00:00Z`)),
          ...plan.map((i) => i.updatedAt),
        ].filter((n) => typeof n === "number");
        const sum = summarizeIssues(issues);
        const totals = linkPlanTotals(plan);
        return {
          project: p.name,
          projectId: p.id,
          domain: projectDomain(p) ?? null,
          // Numbers only for a client being synced (connected and synced by the
          // user on Imports): a stopped one's stored days would read as a fall.
          gsc: a && g.tracked
            ? {
                synced: !!g.tracked,
                clicks: a.clicks,
                clicksPrev: b?.clicks ?? null,
                clicksChangePct: b ? pctChange(a.clicks, b.clicks) : null,
                impressions: a.impressions,
                impressionsChangePct: b ? pctChange(a.impressions, b.impressions) : null,
                position: +a.position.toFixed(1),
                positionPrev: b ? +b.position.toFixed(1) : null,
              }
            : {
                synced: !!g?.tracked,
                note: !g?.gscProperty
                  ? "not connected to Search Console (the user connects it on Imports)"
                  : !g.tracked
                    ? "connected but not synced; numbers are not current (the user syncs it on Imports)"
                    : "no stored days in this window",
              },
          issues: { open: sum.open, ...sum.bySeverity },
          work: {
            open: work.filter((w) => w.status === "planned" || w.status === "doing").length,
            overdue: work.filter((w) => isOverdue(w, month)).length,
            doneThisMonth: work.filter((w) => w.status === "done" && (w.doneOn || "").startsWith(month)).length,
          },
          lastActivity: activity.length ? new Date(Math.max(...activity)).toISOString().slice(0, 10) : null,
          linkBudget: { month, budget: budget?.amount ?? null, committed: totals.committed, planned: totals.planned },
        };
      });
      const attention = (r) =>
        (r.issues.critical ?? 0) * 100 + (r.issues.high ?? 0) * 20 + r.work.overdue * 10 + (r.gsc.clicksChangePct != null && r.gsc.clicksChangePct < -10 ? -r.gsc.clicksChangePct : 0);
      const sorters = {
        attention: (x, y) => attention(y) - attention(x),
        clicks: (x, y) => (y.gsc.clicks ?? -1) - (x.gsc.clicks ?? -1),
        change: (x, y) => (x.gsc.clicksChangePct ?? 0) - (y.gsc.clicksChangePct ?? 0),
        name: (x, y) => x.project.localeCompare(y.project),
      };
      rows.sort(sorters[sort ?? "attention"]);
      return json({ window: { start: s, end: e }, comparedWith: { start: ps, end: pe }, month, clients: rows.length, rows });
    }),
  );

}
