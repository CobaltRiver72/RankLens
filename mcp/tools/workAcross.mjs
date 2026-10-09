// Work across all clients — read-only.
//   work_across_clients   Every client's open work for a month in the groups the "Work · all clients" screen shows: Overdue,
//                         Today, This week, Later this month, plus the five things to do next (earliest due day, then
//                         priority). Same functions as the screen (src/lib/work/board.ts), so they cannot disagree.
import { z } from "zod";
import { acrossGroups, matchesFilter, nextUp, weekEnd, whyLine } from "../../src/lib/work/board.ts";
import { clock, readTables } from "../vaultWrite.mjs";
import { DAY, MONTH, PROJECT, guarded, json, resolveProject } from "../toolkit.mjs";

const AREA = z.enum(["onpage", "offpage", "technical", "content", "gmb", "reporting"]);

export function registerWorkAcrossTools(server) {
  server.registerTool(
    "work_across_clients",
    {
      title: "Work across all clients",
      description:
        "Read-only: every client's open work (planned and in progress) for a month, in the groups the 'Work · all clients' screen shows. overdue: past its due day, or (no due day) planned for an earlier month, whatever month you ask for. today: due today. thisWeek: due after today and up to Sunday. laterThisMonth: the rest of the month's open work (due later, or with no due day). nextUp: the top 5 by due day (an item with no due day counts as the end of its month), then priority. Reads the table itself, so work added a moment ago is in it. status 'doing' is 'In progress' in the app. Filters: project, area, status (planned | doing | overdue), priority. limit caps the rows in each group (the counts are always complete).",
      inputSchema: {
        month: MONTH.optional().describe("yyyy-mm. Default: this month."),
        today: DAY.optional().describe("Treat this as today (yyyy-mm-dd). Default: today."),
        project: PROJECT.optional().describe("Only this client."),
        area: AREA.optional(),
        status: z.enum(["planned", "doing", "overdue"]).optional(),
        priority: z.enum(["low", "medium", "high"]).optional(),
        limit: z.number().int().min(1).max(500).optional().describe("Most rows per group (default 100)."),
      },
    },
    guarded(async (a) => {
      const c = clock();
      const today = a.today ?? c.today;
      const currentMonth = today.slice(0, 7);
      const month = a.month ?? currentMonth;
      const limit = a.limit ?? 100;
      const { tables } = await readTables(["workItem", "project"]);
      const live = (tables.project || []).filter((p) => !p.trashedAt);
      const only = a.project ? await resolveProject(a.project) : null;
      const name = new Map(live.map((p) => [p.id, p.name]));
      const items = (tables.workItem || []).filter((w) => name.has(w.projectId) && (!only || w.projectId === only.id));
      const flt = { area: a.area, status: a.status, priority: a.priority };
      const kept = items.filter((w) => matchesFilter(w, flt, currentMonth, today, name.get(w.projectId)));
      const groups = acrossGroups(kept, { month, currentMonth, today });
      const row = (w) => {
        const why = whyLine(w);
        return {
          id: w.id,
          client: name.get(w.projectId),
          projectId: w.projectId,
          title: w.title,
          kind: w.kind,
          area: w.area,
          status: w.status,
          priority: w.priority,
          plannedFor: w.plannedFor ?? null,
          dueOn: w.dueOn ?? null,
          subject: w.subjectValue ? `${w.subjectKind}: ${w.subjectValue}` : w.subjectKind,
          why: why.text || null,
          whySource: why.source ?? null,
          createdBy: w.createdBy ?? "operator",
        };
      };
      const cut = (list) => ({ count: list.length, items: list.slice(0, limit).map(row) });
      return json({
        month,
        today,
        thisWeekEnds: weekEnd(today),
        clients: new Set(kept.map((w) => w.projectId)).size,
        counts: { overdue: groups.overdue.length, today: groups.today.length, thisWeek: groups.thisWeek.length, laterThisMonth: groups.later.length },
        overdue: cut(groups.overdue),
        dueToday: cut(groups.today),
        thisWeek: cut(groups.thisWeek),
        laterThisMonth: cut(groups.later),
        nextUp: nextUp(groups, 5).map(row),
      });
    }),
  );
}
