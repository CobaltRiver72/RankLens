// The issue register — problems found on a client's site, kept and re-verified, with every change to it dated and kept
// (docs/ISSUES-HISTORY-PLAN.md): issue_history reads the history, issues_month builds a month's found / fixed / open / set aside with
// what Google did after each fix, and list_issues carries the fixed day and that result.
import { z } from "zod";
import {
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  ISSUE_SOURCES,
  ISSUE_STATUSES,
  OPEN_ISSUE_STATUSES,
  SEVERITY_RANK,
  buildIssue,
  statusDates,
  summarizeIssues,
} from "../../src/lib/issues/model.ts";
import { eventLine, fixedDay, setAsideDay, statusOn, whoLabel } from "../../src/lib/issues/history.ts";
import { AFTER_CAP, buildIssuesMonth, issueAsWork, monthBounds } from "../../src/lib/issues/month.ts";
import { VERDICT_TEXT, measurable } from "../../src/lib/work/results.ts";
import { pickForResults } from "../../src/lib/report/workGroups.ts";
import { isoDay } from "../../src/lib/placement/results.ts";
import { usableRange } from "../../src/lib/gsc/coverage.ts";
import { authedFetch } from "../vaultSource.mjs";
import { gscClientForProject } from "../gscSource.mjs";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DEDUPE, DRY_RUN, EVIDENCE, PAGE_SIZE, PROJECT, allProjects, guarded, json, paginate, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { computeWorkResults } from "./workResults.mjs";

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-mm-dd");
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "yyyy-mm");

/**
 * A client's issue history from the server (oldest first), optionally one issue's or a window's. Empty with `note` when the server's history
 * is not running: the tools say so rather than showing a month as if nothing happened.
 */
export async function readIssueEvents(clientId, { issueId, from, to } = {}) {
  const q = new URLSearchParams({ client: clientId });
  if (issueId) q.set("issue", issueId);
  if (from) q.set("from", String(from));
  if (to) q.set("to", String(to));
  try {
    const res = await authedFetch(`/api/history/issue-events?${q}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) return { events: body.events ?? [], note: null };
    return { events: [], note: `The issue history is not available (HTTP ${res.status}${body?.code ? `, ${body.code}` : ""}).` };
  } catch (e) {
    return { events: [], note: `The issue history could not be read: ${String(e?.message || e).slice(0, 120)}` };
  }
}

const kwSet = (tables, projectId) => new Set((tables.trackedKeyword || []).filter((k) => k.projectId === projectId && k.status !== "retired").map((k) => String(k.query).toLowerCase().replace(/\s+/g, " ")));

/**
 * "What Google did after" for fixed issues: each is read as work done on its fixed day (src/lib/issues/month.ts issueAsWork) by the same
 * code "Did it work?" uses (computeWorkResults, src/lib/work/results.ts). Nothing when the client is not connected to Search Console.
 * @returns {Promise<{ results: Record<string, { verdict: string, verdictText: string, basisDays: number|null, note: string, label: string }>, note: string|null }>}
 */
export async function issueAfterResults({ project, picked, events, tables, today }) {
  const client = await gscClientForProject(project.id);
  if (!client) return { results: {}, note: "This client isn't connected to Search Console, so there is nothing to compare." };
  const range = usableRange(client, today);
  if (!range.ok) return { results: {}, note: range.reason };
  const kws = kwSet(tables, project.id);
  const works = picked.map((i) => issueAsWork(i, fixedDay(i, events), kws)).filter((w) => w && measurable(w).ok);
  if (!works.length) return { results: {}, note: null };
  const all = (tables.workItem || []).filter((w) => w.projectId === project.id);
  const { raw } = await computeWorkResults({ client, picked: works, tables, all, today });
  return { results: Object.fromEntries(raw.map((r) => [r.itemId, { verdict: r.verdict, verdictText: VERDICT_TEXT[r.verdict], basisDays: r.basis, note: r.note, label: r.label }])), note: null };
}

/** The readings a monthly report shows: fixed issues about 28, 56 or 90 days old at month end (and the month's own, early), at most AFTER_CAP. */
export async function issueAfterForMonth({ project, issues, events, tables, month, today }) {
  const monthEnd = monthBounds(month).end;
  const kws = kwSet(tables, project.id);
  const works = issues.map((i) => issueAsWork(i, fixedDay(i, events), kws)).filter(Boolean);
  const chosen = pickForResults(works, monthEnd, month, AFTER_CAP, (w) => measurable(w).ok);
  const byId = new Map(issues.map((i) => [i.id, i]));
  const { results } = await issueAfterResults({ project, picked: chosen.map((w) => byId.get(w.id)), events, tables, today });
  return Object.fromEntries(Object.entries(results).map(([id, r]) => [id, { verdict: r.verdict, note: r.note }]));
}

const CATEGORY = z.enum(ISSUE_CATEGORIES);
const SEVERITY = z.enum(ISSUE_SEVERITIES);
const SOURCE = z.enum(ISSUE_SOURCES);
const STATUS = z.enum(ISSUE_STATUSES);

export function showIssue(i, events = null) {
  const fixedOn = fixedDay(i, events ?? []);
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
    clientLine: i.clientLine ?? null,
    statusChangedOn: i.statusChangedOn ?? null,
    fixedOn,
    setAsideOn: i.status === "wontfix" ? (setAsideDay(i, events ?? []) ?? null) : null,
    createdBy: i.createdBy ?? "operator",
    ...(i.rule ? { crawl: { rule: i.rule, pages: i.count ?? null, lastSeenOn: i.lastSeenOn ?? null, snapshotId: i.lastSnapshotId ?? null, linkmapSeverity: i.lmSeverity ?? null } } : {}),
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
  clientLine: z.string().max(240).optional().describe("The plain line a client reads about this issue: what was wrong and why it mattered, no tool names (never the title). Without one the report uses a standard line for the category."),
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
        const next = compute(cur);
        // A status change dates itself: statusChangedOn, the first fixedOn, setAsideOn (src/lib/issues/model.ts statusDates).
        const dates = next.status !== cur.status ? statusDates(cur, next.status, clock().today) : {};
        return { ops: [{ op: "put", table: "issue", row: { ...next, ...dates, updatedBy: CLAUDE, updatedAt: clock().now } }] };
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
        clientLine: z.string().max(240).optional().describe("The plain line a client reads: what was wrong and why it mattered. No tool names."),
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
      description:
        "A client's issue register, worst first. Filters: status (default: the open ones — open, verified, in-progress), severity, category, url contains, a text search (title, notes, evidence, url, subject). Paged. Each issue carries fixedOn (the first day it became fixed) and statusChangedOn; fixed ones on the page also carry `after`: what Google did in the 28 days after the fix against the 28 before (Search Console, the same rules as work_results: too soon under 28 days, too few clicks to tell, judged against the rest of the site; a pattern, not proof). Turn it off with after=false (each reading asks the Search Console store).",
      inputSchema: {
        project: PROJECT,
        status: z.union([STATUS, z.array(STATUS), z.literal("all")]).optional(),
        severity: z.union([SEVERITY, z.array(SEVERITY)]).optional(),
        category: z.union([CATEGORY, z.array(CATEGORY)]).optional(),
        url: z.string().optional().describe("Only issues whose url or subject contains this."),
        sourceTool: SOURCE.optional(),
        recordedBy: z.enum(["you", "claude", "linkmap"]).optional().describe("Who recorded it: you (in the app), Claude (through this MCP) or LinkMap's crawl."),
        after: z.boolean().optional().describe("Read what Google did after each fixed issue on the page (default true; at most 20 are read)."),
        text: z.string().max(200).optional().describe("Only issues whose title, notes, evidence, url or subject contains this (case-insensitive)."),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async (a) => {
      const p = await resolveProject(a.project);
      const { tables } = await readTables(["issue", "workItem", "trackedKeyword", "annotation", "googleUpdate"]);
      const { events, note: historyNote } = await readIssueEvents(p.id);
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
        .filter((i) => !a.recordedBy || (i.createdBy === "claude" ? "claude" : i.createdBy === "linkmap" ? "linkmap" : "you") === a.recordedBy)
        .filter((i) => !text || [i.title, i.notes, i.evidence, i.url, i.subject].some((f) => typeof f === "string" && f.toLowerCase().includes(text)))
        .filter((i) => !needle || `${i.url ?? ""} ${i.subject ?? ""}`.toLowerCase().includes(needle))
        .sort(byWorst);
      const page = paginate(rows, a.cursor, a.pageSize);
      let after = { results: {}, note: null };
      const fixedHere = page.rows.filter((i) => fixedDay(i, events));
      if (a.after !== false && fixedHere.length) after = await issueAfterResults({ project: p, picked: fixedHere.slice(0, 20), events, tables, today: isoDay(Date.now()) });
      return json({
        project: projectRef(p),
        ...page,
        rows: page.rows.map((i) => ({ ...showIssue(i, events), ...(fixedDay(i, events) && a.after !== false ? { after: after.results[i.id] ?? null } : {}) })),
        ...(after.note ? { afterNote: after.note } : {}),
        ...(historyNote ? { historyNote } : {}),
      });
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
      const projects = (await allProjects()).filter((p) => !p.trashedAt && !p.deletedAt);
      const rows = projects
        .map((p) => ({ project: projectRef(p), ...summarizeIssues(issues.filter((i) => i.projectId === p.id)) }))
        .filter((r) => r.total > 0)
        .sort((a, b) => b.bySeverity.critical - a.bySeverity.critical || b.bySeverity.high - a.bySeverity.high || b.open - a.open);
      return json({ fleet: summarizeIssues(issues), clients: rows });
    }),
  );

  server.registerTool(
    "issue_history",
    {
      title: "An issue's history",
      description:
        "Every change to one issue, or to all of a client's issues, newest first: the day and time, who made it (you, Claude, LinkMap, a check), what changed (recorded, status, severity, category, checked on the live site, work item linked, an edited field) with before and after. Written by the server when a save lands, from the app and from Claude alike, and kept for good. An event marked source 'backfill' or 'backup' was recovered from the register and the daily backups when history began, not seen as it happened. Read-only.",
      inputSchema: {
        project: PROJECT.optional().describe("The client. Not needed when issueId is given."),
        issueId: z.string().optional().describe("One issue."),
        since: DAY.optional(),
        until: DAY.optional(),
        limit: z.number().int().min(1).max(1000).optional().describe("Default 200."),
      },
    },
    guarded(async ({ project, issueId, since, until, limit = 200 }) => {
      const { tables } = await readTables(["issue"]);
      const issues = tables.issue || [];
      const one = issueId ? issues.find((i) => i.id === issueId) : null;
      if (issueId && !one) throw new Error(`No issue with id ${issueId}.`);
      const p = await resolveProject(project ?? one?.projectId);
      const from = since ? Date.parse(`${since}T00:00:00Z`) : undefined;
      const to = until ? Date.parse(`${until}T23:59:59Z`) : undefined;
      const { events, note } = await readIssueEvents(p.id, { issueId, from, to });
      const title = new Map(issues.filter((i) => i.projectId === p.id).map((i) => [i.id, i.title]));
      const newest = [...events].sort((a, b) => b.at - a.at).slice(0, limit);
      return json({
        project: projectRef(p),
        total: events.length,
        returned: newest.length,
        ...(note ? { note } : {}),
        events: newest.map((e) => ({ at: new Date(e.at).toISOString(), day: e.day, who: whoLabel(e.who), kind: e.kind, what: eventLine(e), field: e.field, before: e.before, after: e.after, note: e.note, source: e.source, issue: { id: e.issueId, title: title.get(e.issueId) ?? null } })),
      });
    }),
  );

  server.registerTool(
    "issues_month",
    {
      title: "Site issues for a month",
      description:
        "What happened to a client's issues in a month: found (by severity), fixed (each with its fixed day and how it was checked), still open at month end (high and critical listed), set aside, and what Google did after earlier fixes (about 28, 56 and 90 days on: Search Console, the same rules as work_results; a pattern, not proof). `forClient` is exactly what the monthly client report prints (plain lines, no titles, no tool names, no internal notes); the other lists are internal and carry the titles. Read-only. Needs the issue history for fixed days of issues fixed before it began (older ones fall back to their own dates).",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("Default last month."),
        after: z.boolean().optional().describe("Read what Google did after (default true; each reading asks the Search Console store)."),
      },
    },
    guarded(async ({ project, month, after }) => {
      const p = await resolveProject(project);
      const today = isoDay(Date.now());
      const m = month ?? (() => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
      const { tables } = await readTables(["issue", "workItem", "trackedKeyword", "annotation", "googleUpdate"]);
      const issues = (tables.issue || []).filter((i) => i.projectId === p.id);
      const { events, note } = await readIssueEvents(p.id);
      const afterNotes = after === false ? {} : await issueAfterForMonth({ project: p, issues, events, tables, month: m, today });
      const forClient = buildIssuesMonth({ issues, events, month: m, after: afterNotes });
      const b = monthBounds(m);
      const inMonth = (d) => !!d && d >= b.start && d <= b.end;
      const row = (i) => ({ id: i.id, title: i.title, severity: i.severity, category: i.category, status: i.status, url: i.url ?? null, firstSeen: i.firstSeen, fixedOn: fixedDay(i, events) });
      return json({
        project: projectRef(p),
        month: m,
        ...(note ? { historyNote: note } : {}),
        found: issues.filter((i) => inMonth(i.firstSeen)).map(row),
        fixed: issues.filter((i) => inMonth(fixedDay(i, events))).map(row),
        stillOpenAtMonthEnd: issues.filter((i) => ["open", "verified", "in-progress"].includes(statusOn(i, events, b.end) ?? "")).map(row),
        setAside: issues.filter((i) => inMonth(setAsideDay(i, events)) && statusOn(i, events, b.end) === "wontfix").map(row),
        afterEarlierFixes: forClient?.after ?? [],
        forClient,
      });
    }),
  );
}
