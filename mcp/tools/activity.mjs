// list_activity — every record Claude created or changed, when, what changed,
// and which screen shows it: the "where did it land?" answer without the app.
import { z } from "zod";
import { describeChanges, recordTitle } from "../../src/lib/activityFormat.ts";
import { authedFetch } from "../vaultSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { PROJECT, allProjects, guarded, json, localTime, ownerZone, resolveProject } from "../toolkit.mjs";

const TABLES = ["workItem", "issue", "gamePlanItem", "trackedKeyword", "linkPlanItem", "linkBudget", "annotation", "playbook", "serpCheck", "project"];
const SCREEN = {
  workItem: "Work Plan",
  issue: "Issues",
  gamePlanItem: "Game Plan",
  trackedKeyword: "SERP Tracker",
  serpCheck: "SERP Explorer",
  linkPlanItem: "Link Plan",
  linkBudget: "Link Plan (budget)",
  playbook: "Campaigns",
  annotation: "Today's Focus (chart annotations)",
  linkVendor: "Link Marketplace",
  project: "Client",
  competitorImport: "Backlinks → Compare (a competitor's links)",
  domainFlag: "Backlinks → Domains / Spam (a mark that applies to every client)",
  linkVerdict: "Backlinks (your verdict on a link or site)",
};
const TYPE = {
  workItem: "work item",
  issue: "issue",
  gamePlanItem: "Game Plan item",
  trackedKeyword: "tracked keyword",
  serpCheck: "SERP check",
  linkPlanItem: "planned link",
  linkBudget: "link budget",
  playbook: "playbook",
  annotation: "annotation",
  linkVendor: "vendor",
  project: "client",
  competitorImport: "competitor backlink import",
  domainFlag: "spam mark",
  linkVerdict: "link verdict",
};

/** The competitor backlink imports Claude made (market store, source "claude"), as log entries. */
async function claudeCompetitorImports(projectIds, sinceMs) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, projectIds.length) }, async () => {
      while (next < projectIds.length) {
        const id = projectIds[next++];
        const res = await authedFetch(`/api/market/backlinks/summary?client=${encodeURIComponent(id)}`).catch(() => null);
        const body = res?.ok ? await res.json().catch(() => null) : null;
        for (const c of body?.competitors ?? []) {
          for (const i of c.imports ?? []) {
            if (i.source !== "claude" || (sinceMs && i.at < sinceMs)) continue;
            out.push({ at: i.at, table: "competitorImport", key: i.id, projectId: id, status: "inserted", before: null, after: i, title: `${c.competitor}: ${i.rows} ${i.tool} ${i.report} rows`, changes: [`File: ${i.fileName ?? "(unnamed)"}`, `As of: ${i.asOf ?? "—"}`] });
          }
        }
      }
    }),
  );
  return out;
}

export function registerActivityTools(server) {
  server.registerTool(
    "list_activity",
    {
      title: "List Claude's activity",
      description:
        "Every record Claude created or changed through this MCP: when, the record, what changed (readable before → after) and the screen in RankLens that shows it. One client or all; filter by since and type. Changes made before the server's change log existed (2026-09-25) are listed from the records themselves, without field-level changes.",
      inputSchema: {
        project: z.union([PROJECT, z.literal("all")]).optional().describe('A client, or "all" (default).'),
        since: z.string().optional().describe("YYYY-MM-DD or an ISO date-time: only activity at or after it."),
        type: z.enum(Object.keys(TYPE)).optional().describe("Only one kind of record."),
        limit: z.number().int().min(1).max(500).optional().describe("Default 100."),
      },
    },
    guarded(async ({ project, since, type, limit = 100 }) => {
      const p = project && project !== "all" ? await resolveProject(project) : null;
      const sinceMs = since ? Date.parse(/T/.test(since) ? since : `${since}T00:00:00Z`) : undefined;
      if (since && !Number.isFinite(sinceMs)) throw new Error(`"${since}" is not a date.`);
      const q = new URLSearchParams({ limit: String(Math.min(2000, limit * 4)) });
      if (p) q.set("project", p.id);
      if (type) q.set("table", type);
      if (sinceMs) q.set("since", String(sinceMs));
      const res = await authedFetch(`/__vault/activity?${q}`);
      // The log holds every actor's patches (the server's placement monitor writes as "monitor"): only Claude's are Claude's activity.
      const logged = res.ok ? ((await res.json()).entries ?? []).filter((e) => e.actor === "claude") : null;

      // Records marked as Claude's that the log has no entry for (made before it existed).
      const inLog = new Set((logged ?? []).map((e) => `${e.table}|${e.key}`));
      const tables = type ? [type] : TABLES.filter((t) => t !== "project");
      const { tables: rows } = await readTables(tables);
      const unlogged = [];
      for (const t of tables) {
        for (const r of rows[t] || []) {
          if (r.createdBy !== "claude" && r.updatedBy !== "claude") continue;
          if (inLog.has(`${t}|${r.id}`)) continue;
          if (p && r.projectId && r.projectId !== p.id) continue;
          const at = ["updatedAt", "createdAt", "addedAt", "checkedAt"].map((f) => r[f]).find((v) => typeof v === "number") ?? 0;
          if (sinceMs && at < sinceMs) continue;
          unlogged.push({ at, table: t, key: r.id, projectId: r.projectId ?? null, status: r.createdBy === "claude" ? "inserted" : "updated", before: null, after: r, unlogged: true });
        }
      }

      const allRows = await allProjects();
      const names = new Map(allRows.map((x) => [x.id, x.name]));
      // Competitor exports Claude imported go to the server's market store, not the vault, so the vault's log doesn't hold them.
      const imported = type && type !== "competitorImport" ? [] : await claudeCompetitorImports(p ? [p.id] : allRows.map((x) => x.id), sinceMs);
      const zone = await ownerZone();
      const entries = [...(logged ?? []), ...unlogged, ...imported]
        .sort((a, b) => b.at - a.at)
        .slice(0, limit)
        .map((e) => ({
          at: e.at ? new Date(e.at).toISOString() : null,
          // The same moment in the owner's time zone (added; `at` stays UTC).
          ...(e.at ? localTime(e.at, zone) : {}),
          action: e.status === "inserted" ? "created" : "changed",
          type: TYPE[e.table] ?? e.table,
          title: e.title ?? recordTitle(e.after ?? e.before, e.key),
          id: e.key,
          client: e.projectId ? (names.get(e.projectId) ?? e.projectId) : "all clients",
          screen: SCREEN[e.table] ?? null,
          ...(e.unlogged
            ? { changes: "not recorded (made before the change log existed)" }
            : e.changes
              ? { changes: e.changes }
              : { changes: describeChanges(e.before, e.after).map((c) => `${c.label}: ${c.from} → ${c.to}`) }),
          ...(typeof e.after?.evidence === "string" ? { evidence: e.after.evidence } : {}),
        }));
      return json({
        scope: p ? { id: p.id, name: p.name } : "all clients",
        ...(since ? { since } : {}),
        logAvailable: logged !== null,
        total: entries.length,
        entries,
      });
    }),
  );
}
