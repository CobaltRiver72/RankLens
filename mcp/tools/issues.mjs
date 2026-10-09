// The issue register — problems found on a client's site, kept and re-verified.
import { z } from "zod";
import {
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  ISSUE_SOURCES,
  ISSUE_STATUSES,
  OPEN_ISSUE_STATUSES,
  SEVERITY_RANK,
  buildIssue,
  summarizeIssues,
} from "../../src/lib/issues/model.ts";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DEDUPE, DRY_RUN, EVIDENCE, PAGE_SIZE, PROJECT, allProjects, guarded, json, paginate, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const CATEGORY = z.enum(ISSUE_CATEGORIES);
const SEVERITY = z.enum(ISSUE_SEVERITIES);
const SOURCE = z.enum(ISSUE_SOURCES);
const STATUS = z.enum(ISSUE_STATUSES);

export function showIssue(i) {
  return {
    id: i.id,
    title: i.title,
    category: i.category,
    severity: i.severity,
    status: i.status,
    url: i.url ?? null,
    subject: i.subject ?? null,
    evidence: i.evidence ?? null,
    evidencePath: i.evidencePath ?? null,
    sourceTool: i.sourceTool,
    firstSeen: i.firstSeen,
    lastVerifiedAt: i.lastVerifiedAt ? new Date(i.lastVerifiedAt).toISOString() : null,
    verifiedHow: i.verifiedHow ?? null,
    linkedWorkItemIds: i.linkedWorkItemIds ?? [],
    notes: i.notes ?? null,
    createdBy: i.createdBy ?? "operator",
    ...(i.dedupeKey ? { dedupeKey: i.dedupeKey } : {}),
  };
}

const ISSUE_FIELDS = {
  title: z.string().min(1).max(300),
  category: CATEGORY,
  severity: SEVERITY,
  url: z.string().max(2000).optional().describe("The page it is on."),
  subject: z.string().max(500).optional().describe("What else it is about, when not one page (a keyword, a domain, \"sitewide\")."),
  evidence: EVIDENCE,
  evidencePath: z.string().max(1000).optional().describe("Vault file path or URL where the evidence lives."),
  sourceTool: SOURCE.optional().describe("Default manual."),
  status: STATUS.optional().describe("Default open."),
  firstSeen: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("yyyy-mm-dd. Default today."),
  notes: z.string().max(4000).optional(),
  dedupeKey: DEDUPE.describe("Idempotency key, e.g. \"missing-h1:/services/tint\". Recording the same finding again returns the existing issue."),
};

function createOps(projectId, inputs, existing) {
  const c = clock();
  return inputs.map((input) => {
    const prior = input.dedupeKey && existing.find((i) => i.projectId === projectId && i.dedupeKey === input.dedupeKey);
    const row = prior ?? buildIssue({ ...input, projectId, createdBy: CLAUDE }, { now: c.now, today: c.today, random: randomId });
    return { op: "insert", table: "issue", row };
  });
}

const byWorst = (a, b) =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.firstSeen || "").localeCompare(b.firstSeen || "") || a.title.localeCompare(b.title);

export function registerIssueTools(server) {
  server.registerTool(
    "create_issue",
    {
      title: "Record an issue",
      description:
        "Add a problem found on a client's site to its issue register (separate from the plan, permanent, re-verifiable). Idempotent with dedupeKey.",
      inputSchema: { project: PROJECT, ...ISSUE_FIELDS, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun, ...input }) => {
      const p = await resolveProject(project);
      const out = await writeTables(["issue"], (t) => ({ ops: createOps(p.id, [input], t.issue || []) }), { dryRun });
      const ch = out.changes[0];
      return json({
        project: projectRef(p),
        ...writeReport(ch.status === "exists" ? "Already recorded (same dedupeKey) — returned as is." : dryRun ? "Would record 1 issue." : "Recorded 1 issue.", out),
        issue: showIssue(ch.after),
      });
    }),
  );

  server.registerTool(
    "bulk_create_issues",
    {
      title: "Record many issues",
      description: "Record up to 500 issues for one client in one write — an audit's findings. Idempotent per dedupeKey.",
      inputSchema: { project: PROJECT, issues: z.array(z.object(ISSUE_FIELDS)).min(1).max(500), dryRun: DRY_RUN },
    },
    guarded(async ({ project, issues, dryRun }) => {
      const p = await resolveProject(project);
      const out = await writeTables(["issue"], (t) => ({ ops: createOps(p.id, issues, t.issue || []) }), { dryRun });
      const created = out.changes.filter((c) => c.status === "inserted" || c.status === "insert").length;
      return json({
        project: projectRef(p),
        ...writeReport(`${dryRun ? "Would record" : "Recorded"} ${created}; ${out.changes.length - created} already existed.`, out),
        issues: out.changes.map((c) => showIssue(c.after)),
      });
    }),
  );

  async function patchIssue(id, compute, dryRun, summary) {
    const out = await writeTables(
      ["issue"],
      (t) => {
        const cur = (t.issue || []).find((i) => i.id === id);
        if (!cur) throw new Error(`No issue with id ${id}.`);
        return { ops: [{ op: "put", table: "issue", row: { ...compute(cur), updatedBy: CLAUDE, updatedAt: clock().now } }] };
      },
      { dryRun },
    );
    return json({ ...writeReport(summary(out.changes[0].after, dryRun), out), issue: showIssue(out.changes[0].after) });
  }

  server.registerTool(
    "update_issue",
    {
      title: "Update an issue",
      description: "Change an issue's status, severity, category, title, url, evidence or notes. Issues are never deleted: use status wontfix or fixed.",
      inputSchema: {
        id: z.string(),
        title: z.string().min(1).max(300).optional(),
        category: CATEGORY.optional(),
        severity: SEVERITY.optional(),
        status: STATUS.optional(),
        url: z.string().max(2000).optional(),
        subject: z.string().max(500).optional(),
        evidence: EVIDENCE,
        evidencePath: z.string().max(1000).optional(),
        notes: z.string().max(4000).optional(),
        dryRun: DRY_RUN,
      },
    },
    guarded(({ id, dryRun, ...patch }) => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      return patchIssue(id, (cur) => ({ ...cur, ...clean }), dryRun, (i, dry) => `${dry ? "Would set the issue to" : "Issue is now"} ${i.status}, ${i.severity}.`);
    }),
  );

  server.registerTool(
    "verify_issue",
    {
      title: "Verify an issue",
      description:
        'Record that an issue was checked against the live site: when, how (e.g. "live curl 200", "rendered browser"), and the resulting status (default verified; use fixed when the fix is confirmed live, open when it could not be reproduced).',
      inputSchema: {
        id: z.string(),
        verifiedHow: z.string().min(1).max(300),
        status: STATUS.optional().describe("Default verified."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(({ id, verifiedHow, status, evidence, dryRun }) =>
      patchIssue(
        id,
        (cur) => ({ ...cur, status: status ?? "verified", verifiedHow, lastVerifiedAt: clock().now, ...(evidence ? { evidence } : {}) }),
        dryRun,
        (i, dry) => `${dry ? "Would record the check" : "Recorded the check"} (${i.verifiedHow}); status ${i.status}.`,
      ),
    ),
  );

  server.registerTool(
    "link_issue_to_work_item",
    {
      title: "Link an issue to a work item",
      description: "Record that a work item fixes an issue. The issue lists its work items; both must belong to the same client.",
      inputSchema: { issueId: z.string(), workItemId: z.string(), dryRun: DRY_RUN },
    },
    guarded(async ({ issueId, workItemId, dryRun }) => {
      const out = await writeTables(
        ["issue", "workItem"],
        (t) => {
          const issue = (t.issue || []).find((i) => i.id === issueId);
          if (!issue) throw new Error(`No issue with id ${issueId}.`);
          const work = (t.workItem || []).find((w) => w.id === workItemId);
          if (!work) throw new Error(`No work item with id ${workItemId}.`);
          if (work.projectId !== issue.projectId) throw new Error("That work item belongs to a different client.");
          const linked = issue.linkedWorkItemIds ?? [];
          if (linked.includes(workItemId)) return { ops: [] };
          return { ops: [{ op: "put", table: "issue", row: { ...issue, linkedWorkItemIds: [...linked, workItemId], updatedBy: CLAUDE, updatedAt: clock().now } }] };
        },
        { dryRun },
      );
      return json(writeReport(!out.changes.length ? "Already linked." : dryRun ? "Would link them." : "Linked.", out));
    }),
  );

  server.registerTool(
    "list_issues",
    {
      title: "List issues",
      description: "A client's issue register, worst first. Filters: status (default: the open ones — open, verified, in-progress), severity, category, url contains, who made it (createdBy), a text search. Paged.",
      inputSchema: {
        project: PROJECT,
        status: z.union([STATUS, z.array(STATUS), z.literal("all")]).optional(),
        severity: z.union([SEVERITY, z.array(SEVERITY)]).optional(),
        category: z.union([CATEGORY, z.array(CATEGORY)]).optional(),
        url: z.string().optional().describe("Only issues whose url or subject contains this."),
        sourceTool: SOURCE.optional(),
        createdBy: z.string().max(40).optional().describe('Only issues made by this writer: "claude" (through the MCP) or "operator" (made in the app).'),
        text: z.string().max(200).optional().describe("Only issues whose title, notes, evidence, url or subject contains this (case-insensitive)."),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async (a) => {
      const p = await resolveProject(a.project);
      const { tables } = await readTables(["issue"]);
      const statuses = a.status === "all" ? null : a.status ? [a.status].flat() : OPEN_ISSUE_STATUSES;
      const sev = a.severity ? [a.severity].flat() : null;
      const cat = a.category ? [a.category].flat() : null;
      const needle = a.url?.toLowerCase();
      const text = a.text?.trim().toLowerCase();
      const rows = (tables.issue || [])
        .filter((i) => i.projectId === p.id)
        .filter((i) => !statuses || statuses.includes(i.status))
        .filter((i) => !sev || sev.includes(i.severity))
        .filter((i) => !cat || cat.includes(i.category))
        .filter((i) => !a.sourceTool || i.sourceTool === a.sourceTool)
        .filter((i) => !a.createdBy || (i.createdBy ?? "operator") === a.createdBy)
        .filter((i) => !text || [i.title, i.notes, i.evidence, i.url, i.subject].some((f) => typeof f === "string" && f.toLowerCase().includes(text)))
        .filter((i) => !needle || `${i.url ?? ""} ${i.subject ?? ""}`.toLowerCase().includes(needle))
        .sort(byWorst);
      return json({ project: projectRef(p), ...paginate(rows.map(showIssue), a.cursor, a.pageSize) });
    }),
  );

  server.registerTool(
    "issue_summary",
    {
      title: "Issue summary",
      description: "Counts by severity, category and status for one client — or, with no project, for every client (fleet rollup, worst first).",
      inputSchema: { project: PROJECT.optional() },
    },
    guarded(async ({ project }) => {
      const { tables } = await readTables(["issue"]);
      const issues = tables.issue || [];
      if (project) {
        const p = await resolveProject(project);
        return json({ project: projectRef(p), ...summarizeIssues(issues.filter((i) => i.projectId === p.id)) });
      }
      const projects = await allProjects();
      const rows = projects
        .map((p) => ({ project: projectRef(p), ...summarizeIssues(issues.filter((i) => i.projectId === p.id)) }))
        .filter((r) => r.total > 0)
        .sort((a, b) => b.bySeverity.critical - a.bySeverity.critical || b.bySeverity.high - a.bySeverity.high || b.open - a.open);
      return json({ fleet: summarizeIssues(issues), clients: rows });
    }),
  );
}
