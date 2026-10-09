// Annotations — dated events on a client's timeline (a launch, a redirect, an
// algorithm update), so a drop can be lined up against what happened.
import { z } from "zod";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { DAY, DEDUPE, DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, resolveProjects, writeReport } from "../toolkit.mjs";

import { ANNOTATION_KINDS as KINDS, parseKeywords } from "../../src/lib/timeline/changeKinds.ts";
import { ruleBrokenBy } from "../../src/lib/placement/guards.ts";

export const ANNOTATION_KINDS = [...KINDS];
const KIND = z.enum(ANNOTATION_KINDS);

export const showAnnotation = (a) => ({
  id: a.id,
  date: a.date,
  kind: a.kind,
  label: a.label,
  url: a.url ?? null,
  evidence: a.evidence ?? null,
  ...(a.keywords?.length ? { keywords: a.keywords } : {}),
  ...(a.note ? { note: a.note } : {}),
  createdBy: a.createdBy ?? "operator",
});

/** A project's annotations inside [start, end] (either may be open), oldest first. */
export async function annotationsInRange(projectId, start, end) {
  const { tables } = await readTables(["annotation"]);
  return (tables.annotation || [])
    .filter((a) => a.projectId === projectId && (!start || a.date >= start) && (!end || a.date <= end))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(showAnnotation);
}

export function registerAnnotationTools(server) {
  server.registerTool(
    "add_annotation",
    {
      title: "Add an annotation",
      description:
        'Log a dated event on a client\'s timeline: a launch, redirect, title/meta/content/schema/internal-links/technical change, link work, GBP change or a Google algorithm update. For a change to a page, give its url and the keywords it was meant to move (the "Log a change" button in the app does the same). gsc_history and rank_history return the annotations inside their range. project "all" adds it to every client (for algorithm updates). An identical date + kind + label is not added twice.',
      inputSchema: {
        project: z.union([PROJECT, z.literal("all")]),
        date: DAY,
        label: z.string().min(1).max(300),
        kind: KIND,
        url: z.string().max(2000).optional().describe("The page it concerns, if one."),
        keywords: z.array(z.string().min(1).max(120)).max(20).optional().describe("The keywords the change was meant to move (a change to a page, title, content, schema, internal links)."),
        note: z.string().max(1000).optional().describe("The owner's own note on it."),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, date, label, kind, url, keywords, note, evidence, dedupeKey, dryRun }) => {
      const broken = ruleBrokenBy([label, note ?? "", ...(keywords ?? [])].join(" "));
      if (broken) throw new Error(broken === "disavow" ? "No disavow, anywhere: this text mentions it." : "The agency name never goes on a client's timeline.");
      const targets = project === "all" ? await resolveProjects("all") : [await resolveProject(project)];
      const out = await writeTables(
        ["annotation"],
        (t) => {
          const rows = t.annotation || [];
          const { now } = clock();
          return {
            ops: targets.map((p) => {
              const prior = rows.find(
                (a) =>
                  a.projectId === p.id &&
                  ((dedupeKey && a.dedupeKey === dedupeKey) || (a.date === date && a.kind === kind && a.label.trim().toLowerCase() === label.trim().toLowerCase())),
              );
              const row = prior ?? {
                id: dedupeKey ? `an|claude|${p.id}|${dedupeKey}` : `an|${randomId()}`,
                projectId: p.id,
                date,
                label: label.trim(),
                kind,
                url,
                ...(keywords?.length ? { keywords: parseKeywords(keywords) } : {}),
                ...(note ? { note } : {}),
                evidence,
                dedupeKey,
                createdBy: CLAUDE,
                updatedBy: CLAUDE,
                createdAt: now,
                updatedAt: now,
              };
              return { op: "insert", table: "annotation", row };
            }),
          };
        },
        { dryRun },
      );
      const added = out.changes.filter((c) => c.status === "inserted" || c.status === "insert").length;
      return json({
        ...(targets.length === 1 ? { project: projectRef(targets[0]) } : { projects: targets.length }),
        ...writeReport(`${dryRun ? "Would add" : "Added"} ${added}; ${out.changes.length - added} already there.`, out),
        annotations: out.changes.slice(0, 5).map((c) => showAnnotation(c.after)),
      });
    }),
  );

  server.registerTool(
    "list_annotations",
    {
      title: "List annotations",
      description: "A client's timeline events, oldest first, optionally within a date range or of one kind.",
      inputSchema: { project: PROJECT, start: DAY.optional(), end: DAY.optional(), kind: KIND.optional() },
    },
    guarded(async ({ project, start, end, kind }) => {
      const p = await resolveProject(project);
      const rows = (await annotationsInRange(p.id, start, end)).filter((a) => !kind || a.kind === kind);
      return json({ project: projectRef(p), total: rows.length, annotations: rows });
    }),
  );
}
