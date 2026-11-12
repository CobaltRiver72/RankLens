// Work Plan / Work Log, Game Plan, Playbooks and Campaigns — read and write.
import { z } from "zod";
import { WORK_KINDS, WORK_KIND_BY_KEY, kindLabel } from "../../src/lib/work/types.ts";
import { reportMonthOf, showsInReport } from "../../src/lib/work/months.ts";
import { lineProblem } from "../../src/lib/report/evidence.ts";
import { effectiveDue } from "../../src/lib/work/board.ts";
import { buildWorkItem, isOverdue, patchWorkItem, playbookCandidates, activeSteps, withStepAdded, withStepRemoved } from "../../src/lib/work/model.ts";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { assertWorkAllowed } from "../onboardingLock.mjs";
import {
  CURSOR,
  DAY,
  DEDUPE,
  DRY_RUN,
  EVIDENCE,
  MONTH,
  PAGE_SIZE,
  PROJECT,
  guarded,
  json,
  paginate,
  projectRef,
  resolveProject,
  resolveProjects,
  writeReport,
} from "../toolkit.mjs";

// The no-disavow rule: the kind exists in the app, never through the MCP.
const MCP_KINDS = WORK_KINDS.filter((k) => k.key !== "disavow").map((k) => k.key);
const KIND = z.enum(MCP_KINDS).describe(`Work kind. One of: ${WORK_KINDS.filter((k) => k.key !== "disavow").map((k) => `${k.key} (${k.label})`).join(", ")}`);
// "doing" is what is stored; the app calls it In progress, and so do the tool descriptions.
const STATUS = z.enum(["planned", "doing", "done", "dropped"]).describe("planned | doing (shown as \"In progress\" in the app) | done | dropped");
const PRIORITY = z.enum(["low", "medium", "high"]);
const AREA = z.enum(["onpage", "offpage", "technical", "content", "gmb", "reporting"]);
const SUBJECT_KIND = z.enum(["site", "page", "keyword", "domain"]);

const workItemId = (projectId, dedupeKey) => (dedupeKey ? `wi|claude|${projectId}|${dedupeKey}` : `wi|${randomId()}`);

/** A work item as tools show it. */
export function showWork(i, month = clock().month, today = clock().today) {
  return {
    id: i.id,
    title: i.title,
    kind: i.kind,
    kindLabel: kindLabel(i.kind),
    area: i.area,
    status: i.status,
    priority: i.priority,
    plannedFor: i.plannedFor ?? null,
    dueOn: i.dueOn ?? null,
    owner:i.owner??null, planStatus:i.planStatus??"recorded", targetService:i.targetService??null, cadence:i.cadence??null, dueRule:i.dueRule??null,
    policyVersion:i.policyVersion??null, completionStage:i.completionStage??null, originalEventIds:i.originalEventIds??[], reportEligible:i.reportEligible??null,
    startedOn: i.startedOn ?? null, startedMonth: i.startedMonth ?? null, reportMonth: i.reportMonth ?? null,
    // The month a client report shows it in: reportMonth, else the month it finished. showsInReport: false when switched off.
    reportsIn: reportMonthOf(i) ?? null, showsInReport: showsInReport(i),
    ...(i.prReleaseId ? { prReleaseId: i.prReleaseId } : {}),
    subject: i.subjectValue ? `${i.subjectKind}: ${i.subjectValue}` : i.subjectKind,
    doneOn: i.doneOn ?? null,
    doneMonth: i.doneMonth ?? null,
    deliveredCount: i.deliveredCount ?? null,
    observed: i.observed ?? null,
    notes: i.notes ?? null,
    overdue: isOverdue(i, month, today),
    ...(i.playbookId ? { playbookId: i.playbookId, stepKey: i.stepKey } : {}),
    ...(i.evidence ? { evidence: i.evidence } : {}),
    createdBy: i.createdBy ?? "operator",
    ...(i.updatedBy ? { updatedBy: i.updatedBy } : {}),
    ...(i.dedupeKey ? { dedupeKey: i.dedupeKey } : {}),
    ...(i.clientLine ? { clientLine: i.clientLine } : {}),
    ...(i.doneBy ? { doneBy: i.doneBy } : {}),
    ...(i.proof ? { proof: i.proof } : {}),
    ...(i.check ? { redirectTest: { from: i.check.from, to: i.check.to, last: i.check.lastResult ?? null } } : {}),
    // Where it came from, as the app shows it (a LinkMap suggestion: its keyword, its reason, the competitor pages).
    ...(i.source ? { source: i.source } : {}),
    ...(i.keyword ? { keyword: i.keyword } : {}),
    ...(i.reason ? { reason: i.reason } : {}),
    ...(i.evidenceUrls?.length ? { evidenceUrls: i.evidenceUrls } : {}),
  };
}

// The dates and switches a client report reads (src/lib/work/months.ts).
const DATE_FIELDS = {
  doneMonth: MONTH.optional().describe("yyyy-mm: the month it was finished when the exact day is unknown. Not with doneOn (a day wins)."),
  startedOn: DAY.optional().describe("yyyy-mm-dd: the day the work started."),
  startedMonth: MONTH.optional().describe("yyyy-mm: the month the work started, when the day is unknown. With a later finish month the report says, for example, \"October to November 2026\"."),
  reportMonth: MONTH.optional().describe("yyyy-mm: which month's client report shows this work. Default: the month it was finished."),
  reportEligible: z.boolean().optional().describe("The show-in-report switch: false keeps the item out of every client report; true (or never set) shows it."),
  deliveredCount: z.number().int().min(0).max(100000).optional().describe("How many were delivered (kept on the item; the client report does not print counts for links or listings)."),
};

const WORK_FIELDS = {
  kind: KIND,
  title: z.string().max(300).optional().describe("Defaults to the kind's label."),
  subjectKind: SUBJECT_KIND.optional().describe("Defaults to the kind's usual subject."),
  subjectValue: z.string().max(1000).optional().describe("The page URL, keyword or domain it is about. Empty for sitewide work."),
  priority: PRIORITY.optional(),
  plannedFor: MONTH.optional().describe("yyyy-mm. Default: this month (or the month of dueOn, when that is given)."),
  dueOn: DAY.optional().describe("yyyy-mm-dd: the day it is due, inside the planned month. Once set, the item counts as overdue from the day after it; without one, from the month turning."),
  status: STATUS.optional().describe("Default planned."),
  owner:z.string().max(160).optional().describe("Assigned owner, or an explicitly unassigned agency role."),
  planStatus:z.enum(["proposed","approved","recorded"]).optional().describe("An approved commitment requires the owner's recorded decision; generated scope stays proposed."),
  targetService:z.string().max(240).optional(),cadence:z.string().max(160).optional(),dueRule:z.string().max(240).optional(),
  doneOn: DAY.optional().describe("With status done: when it was done. Default today."),
  ...DATE_FIELDS,
  observed: z.string().max(4000).optional().describe("What changed afterwards (self-reported)."),
  notes: z.string().max(4000).optional(),
  clientLine: z.string().max(240).optional().describe("The plain sentence the client reads about this in their report (one sentence a shop owner understands; never the agency's name or the word disavow). Optional: a standard line is used when the item is done by evidence."),
  redirect: z.object({ from: z.string().url(), to: z.string().url() }).optional().describe("For kind 'redirect': the old and the new address. RankLens tests it by itself and marks the item done on the day the old one answers 301 to a page that answers 200."),
  evidence: EVIDENCE,
  dedupeKey: DEDUPE,
};

/** Build new items for one project, deduped against what exists (by dedupeKey, whatever the id). */
function createOps(projectId, inputs, existing) {
  const c = clock();
  const ops = [];
  for (const input of inputs) {
    if (input.kind === "disavow") throw new Error("Disavow work cannot be created through RankLens MCP (agency rule: we never disavow).");
    const prior = input.dedupeKey && existing.find((w) => w.projectId === projectId && w.dedupeKey === input.dedupeKey);
    if (input.clientLine) {
      const bad = lineProblem(input.clientLine);
      if (bad) throw new Error(`clientLine: ${bad}`);
    }
    const { redirect, ...rest } = input;
    const row = prior ?? buildWorkItem({ ...rest, ...(redirect ? { check: { kind: "redirect", from: redirect.from, to: redirect.to }, subjectKind: "page", subjectValue: redirect.from } : {}), projectId, createdBy: CLAUDE }, workItemId(projectId, input.dedupeKey), c);
    if (!prior && input.subjectKind) row.subjectKind = input.subjectKind;
    ops.push({ op: "insert", table: "workItem", row });
  }
  return ops;
}

export function registerWorkTools(server) {
  server.registerTool(
    "create_work_item",
    {
      title: "Create a work item",
      description:
        "Add one item to a client's Work Plan (or, with status done, to the Work Log). Idempotent with dedupeKey. Returns the exact row written. TRACKING FIRST: work on the website, the Business Profile or links (every kind except the technical fixes, force-index, disavow clean-up, monthly-report, client-call and audit) is refused with \"Tracking isn't ready for <client>: missing X, Y\" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app.",
      inputSchema: { project: PROJECT, ...WORK_FIELDS, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun, ...input }) => {
      const p = await resolveProject(project);
      await assertWorkAllowed(p, [input.kind]);
      const out = await writeTables(["workItem"], (t) => ({ ops: createOps(p.id, [input], t.workItem || []) }), { dryRun });
      const ch = out.changes[0];
      return json({
        project: projectRef(p),
        ...writeReport(ch?.status === "exists" ? "Already exists (same dedupeKey) — returned as is." : dryRun ? "Would create 1 work item." : "Created 1 work item.", out),
        item: ch?.after ? showWork(ch.after) : null,
      });
    }),
  );

  server.registerTool(
    "bulk_create_work_items",
    {
      title: "Create many work items",
      description:
        "Add up to 500 work items in one write (one read and one precondition round trip). Each item may name its own project; otherwise the top-level project is used. Idempotent per dedupeKey. TRACKING FIRST: if any item is website, Business Profile or link work for a client whose tracking is not ready (and not unlocked by Kalraj), the WHOLE call is refused naming the client and what is missing; nothing is written.",
      inputSchema: {
        project: PROJECT.optional().describe("Default project for items that do not name one."),
        items: z.array(z.object({ project: PROJECT.optional(), ...WORK_FIELDS })).min(1).max(500),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, items, dryRun }) => {
      const byProject = new Map();
      for (const it of items) {
        const q = it.project ?? project;
        if (!q) throw new Error("Every item needs a project (per item or top-level).");
        const p = await resolveProject(q);
        if (!byProject.has(p.id)) byProject.set(p.id, { p, inputs: [] });
        const { project: _drop, ...rest } = it;
        byProject.get(p.id).inputs.push(rest);
      }
      for (const { p, inputs } of byProject.values()) await assertWorkAllowed(p, inputs.map((i) => i.kind));
      const out = await writeTables(
        ["workItem"],
        (t) => ({ ops: [...byProject.values()].flatMap(({ p, inputs }) => createOps(p.id, inputs, t.workItem || [])) }),
        { dryRun },
      );
      const created = out.changes.filter((c) => c.status === "inserted" || c.status === "insert").length;
      const existed = out.changes.filter((c) => c.status === "exists").length;
      return json({
        ...writeReport(`${dryRun ? "Would create" : "Created"} ${created}; ${existed} already existed.`, out),
        items: out.changes.map((c) => (c.after ? showWork(c.after) : { key: c.key, status: c.status })),
      });
    }),
  );

  const UPDATE_FIELDS = {
    id: z.string().describe("Work item id."),
    title: z.string().max(300).optional(),
    status: STATUS.optional().describe('"dropped" retires the item (it is never deleted).'),
    priority: PRIORITY.optional(),
    plannedFor: MONTH.optional().describe("Moving to another month drops the old due day unless a new dueOn inside the new month is given."),
    dueOn: DAY.nullable().optional().describe("yyyy-mm-dd, inside the planned month. null clears the due day."),
    subjectKind: SUBJECT_KIND.optional(),
    subjectValue: z.string().max(1000).optional(),
    notes: z.string().max(4000).optional(),
    doneOn: DAY.nullable().optional().describe("yyyy-mm-dd. null clears the day (use with doneMonth when the day is unknown)."),
    ...DATE_FIELDS,
    observed: z.string().max(4000).optional(),
    clientLine: z.string().max(240).optional().describe("The plain sentence the client reads about this in their report. Never the agency's name or the word disavow."),
    owner:z.string().max(160).optional(),planStatus:z.enum(["proposed","approved","recorded"]).optional(),targetService:z.string().max(240).optional(),cadence:z.string().max(160).optional(),dueRule:z.string().max(240).optional(),
    evidence: EVIDENCE,
    dryRun: DRY_RUN,
  };

  async function updateWorkItem({ id, dryRun, ...patch }, summary) {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    // null clears the due day: the key stays, with no value, so the patch overwrites it.
    if (clean.dueOn === null) clean.dueOn = undefined;
    if (clean.doneOn === null) clean.doneOn = undefined;
    if (clean.clientLine !== undefined) {
      const bad = lineProblem(clean.clientLine);
      if (bad) throw new Error(`clientLine: ${bad}`);
    }
    let found = null;
    const out = await writeTables(
      ["workItem"],
      (t) => {
        const cur = (t.workItem || []).find((w) => w.id === id);
        if (!cur) throw new Error(`No work item with id ${id}.`);
        found = cur;
        const next = patchWorkItem(cur, { ...clean, updatedBy: CLAUDE }, clock());
        return { ops: [{ op: "put", table: "workItem", row: next }] };
      },
      { dryRun },
    );
    const after = out.changes[0]?.after ?? found;
    return json({ ...writeReport(summary(after, dryRun), out), item: showWork(after) });
  }

  server.registerTool(
    "update_work_item",
    {
      title: "Update a work item",
      description:
        "Change a work item's status, priority, month, due day, subject, notes, and what a client report reads: doneOn/doneMonth (a day wins over a month), startedOn/startedMonth, reportMonth (which month's report shows it; default the month it finished), reportEligible (false keeps it out of every client report), deliveredCount and clientLine. dryRun previews. Moving to done stamps doneOn; moving off done clears it. status dropped retires it. status doing is \"In progress\" in the app. dueOn sets the day it is due inside the month (null clears it); moving the item to another month drops the old day.",
      inputSchema: UPDATE_FIELDS,
    },
    guarded((args) => updateWorkItem(args, (w, dry) => `${dry ? "Would set the work item to" : "Work item is now"} ${w.status}.`)),
  );

  server.registerTool(
    "complete_work_item",
    {
      title: "Complete a work item",
      description: "Mark a work item done, with the date it was done (default today) and what was observed afterwards.",
      inputSchema: { id: z.string(), doneOn: DAY.optional(), observed: z.string().max(4000).optional(), evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(({ id, doneOn, observed, evidence, dryRun }) =>
      updateWorkItem({ id, status: "done", doneOn, observed, evidence, dryRun }, (w, dry) => `${dry ? "Would mark it done on" : "Done on"} ${w.doneOn}.`),
    ),
  );

  server.registerTool(
    "list_work_items",
    {
      title: "List work items",
      description:
        "A client's work items with filters. overdue: still planned or in progress and past its due day (or, with no due day, planned for a month before this one). dueBefore: items whose due day (or, with none, the last day of their month) is before that date. Each item carries dueOn. Paged with cursor.",
      inputSchema: {
        project: PROJECT,
        status: z.union([STATUS, z.array(STATUS)]).optional(),
        month: MONTH.optional().describe("Only items planned for this month."),
        area: AREA.optional(),
        kind: z.string().optional(),
        subjectContains: z.string().optional(),
        overdue: z.boolean().optional(),
        priority: PRIORITY.optional(),
        dueBefore: DAY.optional().describe("Only items due before this day (yyyy-mm-dd). An item with no due day counts as due on the last day of its month."),
        createdBy: z.enum(["claude", "operator"]).optional(),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async (a) => {
      const p = await resolveProject(a.project);
      const { tables } = await readTables(["workItem"]);
      const { month, today } = clock();
      const statuses = a.status ? [a.status].flat() : null;
      const needle = a.subjectContains?.toLowerCase();
      const rows = (tables.workItem || [])
        .filter((w) => w.projectId === p.id)
        .filter((w) => !statuses || statuses.includes(w.status))
        .filter((w) => !a.month || w.plannedFor === a.month)
        .filter((w) => !a.area || w.area === a.area)
        .filter((w) => !a.kind || w.kind === a.kind)
        .filter((w) => !needle || (w.subjectValue || "").toLowerCase().includes(needle) || (w.title || "").toLowerCase().includes(needle))
        .filter((w) => a.overdue === undefined || isOverdue(w, month, today) === a.overdue)
        .filter((w) => !a.priority || w.priority === a.priority)
        .filter((w) => !a.dueBefore || (!!w.plannedFor && effectiveDue(w) < a.dueBefore))
        .filter((w) => !a.createdBy || (a.createdBy === "claude" ? w.createdBy === "claude" : w.createdBy !== "claude"))
        .sort((x, y) => (x.plannedFor || "").localeCompare(y.plannedFor || "") || (x.dueOn || "9").localeCompare(y.dueOn || "9") || x.createdAt - y.createdAt);
      const page = paginate(rows.map((w) => showWork(w, month, today)), a.cursor, a.pageSize);
      return json({ project: projectRef(p), ...page });
    }),
  );

  // --- Game Plan -----------------------------------------------------------------

  /**
   * A keyword's ONE note (src/lib/notes/itemNote.ts) is kept on its tag record too, so the Search Console drawer, the SERP Tracker sheet
   * and the Game Plan all show what Claude wrote. The ops that set it (update the record, or create it with the app's id).
   */
  const noteOps = (t, projectId, kind, value, note) => {
    const text = note && note.trim() ? note : undefined;
    const cur = (t.tag || []).find((x) => x.projectId === projectId && x.kind === kind && x.value === value);
    if (cur) return (cur.note ?? undefined) === text ? [] : [{ op: "put", table: "tag", row: { ...cur, note: text } }];
    return text ? [{ op: "put", table: "tag", row: { id: [projectId, kind, value].join("|"), projectId, kind, value, tags: [], note: text } }] : [];
  };
  const tagNoteOf = (t, projectId, kind, value) => (t.tag || []).find((x) => x.projectId === projectId && x.kind === kind && x.value === value)?.note;
  const GP_STATUS = z.enum(["todo", "doing", "done"]);
  const showGp = (g) => ({
    id: g.id,
    kind: g.kind,
    value: g.value,
    targetPage: g.targetPage ?? null,
    targetPosition: g.targetPosition ?? null,
    priority: g.priority,
    status: g.status,
    notes: g.notes ?? null,
    archived: !!g.archivedAt,
    createdBy: g.createdBy ?? "operator",
    ...(g.evidence ? { evidence: g.evidence } : {}),
  });

  server.registerTool(
    "create_game_plan_item",
    {
      title: "Add to the Game Plan",
      description: "Add a keyword or page to a client's Game Plan. One item per keyword/page: adding one that is already there returns it.",
      inputSchema: {
        project: PROJECT,
        kind: z.enum(["keyword", "page"]),
        value: z.string().min(1).max(1000).describe("The keyword or page URL."),
        targetPage: z.string().max(1000).optional(),
        targetPosition: z.number().min(1).max(100).optional().describe("Default 3."),
        priority: PRIORITY.optional(),
        notes: z.string().max(4000).optional(),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, dryRun, ...a }) => {
      const p = await resolveProject(project);
      const out = await writeTables(
        ["gamePlanItem", "tag"],
        (t) => {
          const prior = (t.gamePlanItem || []).find(
            (g) => g.projectId === p.id && ((g.kind === a.kind && g.value === a.value) || (a.dedupeKey && g.dedupeKey === a.dedupeKey)),
          );
          const { now } = clock();
          // Removed in the app (archived) and asked for again: bring the same row back.
          if (prior?.archivedAt) return { ops: [{ op: "put", table: "gamePlanItem", row: { ...prior, archivedAt: undefined, updatedBy: CLAUDE, updatedAt: now } }] };
          const row = prior ?? {
            id: `gp|claude|${p.id}|${a.dedupeKey ?? `${a.kind}|${a.value}`}`.slice(0, 500),
            projectId: p.id,
            kind: a.kind,
            value: a.value,
            targetPage: a.targetPage,
            targetPosition: a.targetPosition ?? 3,
            priority: a.priority ?? "medium",
            status: "todo",
            // The keyword's note: the one given, else the one already written for it (in the Search Console drawer).
            notes: a.notes ?? tagNoteOf(t, p.id, a.kind, a.value),
            createdBy: CLAUDE,
            updatedBy: CLAUDE,
            evidence: a.evidence,
            dedupeKey: a.dedupeKey,
            createdAt: now,
            updatedAt: now,
          };
          return { ops: [{ op: "insert", table: "gamePlanItem", row }, ...(a.notes !== undefined ? noteOps(t, p.id, a.kind, a.value, a.notes) : [])] };
        },
        { dryRun },
      );
      const ch = out.changes[0];
      return json({ project: projectRef(p), ...writeReport(ch.status === "exists" ? "Already in the Game Plan." : dryRun ? "Would add it to the Game Plan." : "Added to the Game Plan.", out), item: showGp(ch.after) });
    }),
  );

  server.registerTool(
    "update_game_plan_item",
    {
      title: "Update a Game Plan item",
      description:
        "Change a Game Plan item's status, priority, target page, target position or notes. archive: true takes it off the Game Plan (the same as Remove in the app; kept, never deleted); archive: false brings it back.",
      inputSchema: {
        id: z.string(),
        status: GP_STATUS.optional(),
        priority: PRIORITY.optional(),
        targetPage: z.string().max(1000).optional(),
        targetPosition: z.number().min(1).max(100).optional(),
        notes: z.string().max(4000).optional(),
        archive: z.boolean().optional().describe("true: take it off the Game Plan (kept, never deleted). false: bring an archived item back."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, dryRun, archive, ...patch }) => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      let verb = "update";
      const out = await writeTables(
        ["gamePlanItem", "tag"],
        (t) => {
          const cur = (t.gamePlanItem || []).find((g) => g.id === id);
          if (!cur) throw new Error(`No Game Plan item with id ${id}.`);
          const { now } = clock();
          // Archiving an archived item keeps its first date; that is when it left the plan.
          const archived = archive === true ? { archivedAt: cur.archivedAt ?? now } : archive === false ? { archivedAt: undefined } : {};
          if (archive === true) verb = cur.archivedAt ? "keep archived" : "archive";
          if (archive === false) verb = cur.archivedAt ? "restore" : "update";
          return { ops: [{ op: "put", table: "gamePlanItem", row: { ...cur, ...clean, ...archived, updatedBy: CLAUDE, updatedAt: now } }, ...(clean.notes !== undefined ? noteOps(t, cur.projectId, cur.kind, cur.value, clean.notes) : [])] };
        },
        { dryRun },
      );
      const words = {
        update: ["Would update the Game Plan item.", "Game Plan item updated."],
        archive: ["Would archive the Game Plan item (take it off the plan; nothing is deleted).", "Game Plan item archived: off the plan, kept."],
        "keep archived": ["Would change only the other fields given: the Game Plan item is already archived.", "The Game Plan item was already archived; other fields updated."],
        restore: ["Would bring the Game Plan item back onto the plan.", "Game Plan item restored to the plan."],
      }[verb];
      return json({ ...writeReport(dryRun ? words[0] : words[1], out), item: showGp(out.changes[0].after) });
    }),
  );

  // --- Playbooks and campaigns ---------------------------------------------------

  const STEP = z.object({ kind: KIND, priority: PRIORITY.optional(), title: z.string().max(200).optional() });
  const showPlaybook = (pb) => ({
    id: pb.id,
    name: pb.name,
    description: pb.description ?? null,
    archived: !!pb.archivedAt,
    steps: activeSteps(pb).map((s) => ({ key: s.key, kind: s.kind, label: s.title || kindLabel(s.kind), priority: s.priority })),
    retiredSteps: pb.steps.filter((s) => s.retired).map((s) => ({ key: s.key, kind: s.kind })),
    createdBy: pb.createdBy ?? "operator",
  });
  const findPlaybook = (rows, q) => {
    const hit = rows.find((p) => p.id === q) ?? rows.filter((p) => !p.archivedAt).find((p) => p.name.toLowerCase() === String(q).toLowerCase());
    if (!hit) throw new Error(`No playbook "${q}". Available: ${rows.filter((p) => !p.archivedAt).map((p) => p.name).join(", ") || "none"}`);
    return hit;
  };
  const newKey = () => randomId().slice(0, 8);

  server.registerTool(
    "list_playbooks",
    {
      title: "List playbooks",
      description: "Campaign playbooks: a named list of work steps applied to many clients per month.",
      inputSchema: { includeArchived: z.boolean().optional() },
    },
    guarded(async ({ includeArchived }) => {
      const { tables } = await readTables(["playbook"]);
      return json((tables.playbook || []).filter((p) => includeArchived || !p.archivedAt).map(showPlaybook));
    }),
  );

  server.registerTool(
    "create_playbook",
    {
      title: "Create a playbook",
      description: "Define a campaign playbook: steps of work kinds with priorities. A playbook with the same name (or dedupeKey) is returned instead of duplicated.",
      inputSchema: { name: z.string().min(1).max(120), description: z.string().max(1000).optional(), steps: z.array(STEP).min(1).max(40), dedupeKey: DEDUPE, evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(async ({ name, description, steps, dedupeKey, evidence, dryRun }) => {
      const out = await writeTables(
        ["playbook"],
        (t) => {
          const rows = t.playbook || [];
          const prior = rows.find((p) => !p.archivedAt && (p.name.toLowerCase() === name.toLowerCase() || (dedupeKey && p.dedupeKey === dedupeKey)));
          const { now } = clock();
          let pb = prior;
          if (!pb) {
            pb = { id: dedupeKey ? `pb|claude|${dedupeKey}` : randomId(), name: name.trim(), description, steps: [], createdAt: now, updatedAt: now, createdBy: CLAUDE, updatedBy: CLAUDE, evidence, dedupeKey };
            for (const s of steps) pb = { ...pb, steps: withStepAdded(pb, s.kind, newKey, s) };
          }
          return { ops: [{ op: "insert", table: "playbook", row: pb }] };
        },
        { dryRun },
      );
      const ch = out.changes[0];
      return json({ ...writeReport(ch.status === "exists" ? "A playbook with that name already exists — returned as is." : dryRun ? "Would create the playbook." : "Playbook created.", out), playbook: showPlaybook(ch.after) });
    }),
  );

  server.registerTool(
    "update_playbook",
    {
      title: "Update a playbook",
      description:
        "Rename, re-describe, add steps or retire steps. Adding a kind that was retired revives the old step (same key, same grid column). archive: true retires the whole playbook (never deleted).",
      inputSchema: {
        playbook: z.string().describe("Playbook id or exact name."),
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(1000).optional(),
        addSteps: z.array(STEP).max(40).optional(),
        retireSteps: z.array(z.string()).max(40).optional().describe("Step keys, or kinds, to retire."),
        archive: z.boolean().optional(),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ playbook, name, description, addSteps, retireSteps, archive, dryRun }) => {
      const out = await writeTables(
        ["playbook"],
        (t) => {
          let pb = findPlaybook(t.playbook || [], playbook);
          const { now } = clock();
          for (const s of addSteps ?? []) pb = { ...pb, steps: withStepAdded(pb, s.kind, newKey, s) };
          for (const r of retireSteps ?? []) {
            const step = pb.steps.find((s) => !s.retired && (s.key === r || s.kind === r));
            if (!step) throw new Error(`Playbook ${pb.name} has no active step "${r}".`);
            pb = { ...pb, steps: withStepRemoved(pb, step.key) };
          }
          pb = {
            ...pb,
            ...(name ? { name } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(archive === true ? { archivedAt: now } : archive === false ? { archivedAt: undefined } : {}),
            updatedAt: now,
            updatedBy: CLAUDE,
          };
          return { ops: [{ op: "put", table: "playbook", row: pb }] };
        },
        { dryRun },
      );
      return json({ ...writeReport(dryRun ? "Would update the playbook." : "Playbook updated.", out), playbook: showPlaybook(out.changes[0].after) });
    }),
  );

  server.registerTool(
    "apply_playbook",
    {
      title: "Apply a playbook to a month",
      description:
        'Create the playbook\'s work items for a month across projects (a list, or "all"). Idempotent per project + step + month: re-applying only fills what is missing and never resets a step already done.',
      inputSchema: {
        playbook: z.string().describe("Playbook id or exact name."),
        month: MONTH,
        projects: z.union([z.literal("all"), z.array(PROJECT).min(1)]),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ playbook, month, projects, evidence, dryRun }) => {
      const targets = await resolveProjects(projects);
      {
        // Tracking first: a playbook's site, Business Profile and link steps are refused for a client whose tracking is not ready.
        const { tables: pt } = await readTables(["playbook"]);
        const pb0 = findPlaybook(pt.playbook || [], playbook);
        for (const p of targets) await assertWorkAllowed(p, activeSteps(pb0).map((s) => s.kind));
      }
      let pbShown = null;
      const out = await writeTables(
        ["playbook", "workItem"],
        (t) => {
          const pb = findPlaybook(t.playbook || [], playbook);
          if (pb.archivedAt) throw new Error(`Playbook ${pb.name} is archived.`);
          if (activeSteps(pb).some((s) => s.kind === "disavow")) throw new Error("This playbook has a disavow step; it cannot be applied through RankLens MCP.");
          pbShown = pb;
          const rows = playbookCandidates(pb, targets.map((p) => p.id), month, t.workItem || [], clock(), { createdBy: CLAUDE, evidence });
          return { ops: rows.map((row) => ({ op: "insert", table: "workItem", row })) };
        },
        { dryRun },
      );
      const created = out.changes.filter((c) => c.status === "inserted" || c.status === "insert").length;
      return json({
        playbook: pbShown ? { id: pbShown.id, name: pbShown.name } : null,
        month,
        projects: targets.map(projectRef),
        ...writeReport(`${dryRun ? "Would create" : "Created"} ${created} work item(s); everything else already existed.`, { ...out, changes: out.changes.map((c) => ({ ...c, before: undefined })) }),
      });
    }),
  );

  server.registerTool(
    "campaign_grid",
    {
      title: "Campaign grid",
      description: "Every client × every step of a playbook for one month, with each cell's status — answers \"who hasn't had X done this month\".",
      inputSchema: { playbook: z.string(), month: MONTH, onlyMissing: z.boolean().optional().describe("Only clients with a step not done.") },
    },
    guarded(async ({ playbook, month, onlyMissing }) => {
      const { tables } = await readTables(["playbook", "workItem", "project"]);
      const pb = findPlaybook(tables.playbook || [], playbook);
      const steps = activeSteps(pb);
      const items = (tables.workItem || []).filter((w) => w.playbookId === pb.id && w.plannedFor === month);
      const cell = new Map(items.map((w) => [`${w.projectId}|${w.stepKey}`, w]));
      const rows = (tables.project || [])
        .map((p) => {
          const cells = Object.fromEntries(steps.map((s) => [s.title || kindLabel(s.kind), cell.get(`${p.id}|${s.key}`)?.status ?? "not applied"]));
          const done = Object.values(cells).filter((v) => v === "done").length;
          return { project: p.name, projectId: p.id, done, of: steps.length, cells };
        })
        .filter((r) => !onlyMissing || r.done < r.of)
        .sort((a, b) => a.done - b.done || a.project.localeCompare(b.project));
      const stepTotals = steps.map((s) => {
        const label = s.title || kindLabel(s.kind);
        return { step: label, key: s.key, done: rows.filter((r) => r.cells[label] === "done").length, notApplied: rows.filter((r) => r.cells[label] === "not applied").length };
      });
      return json({ playbook: { id: pb.id, name: pb.name }, month, clients: (tables.project || []).length, steps: stepTotals, rows });
    }),
  );

  // The kinds, so Claude does not have to guess them.
  server.registerTool(
    "list_work_kinds",
    { title: "List work kinds", description: "The work kinds (with area and default subject) accepted by the work and playbook tools." },
    guarded(async () => json(WORK_KINDS.filter((k) => k.key !== "disavow").map((k) => ({ ...k, subjectDefault: WORK_KIND_BY_KEY.get(k.key)?.subject })))),
  );

}
