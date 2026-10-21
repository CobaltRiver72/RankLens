// The Backlinks → Action Queue (docs/MCP-PARITY-PLAN.md §9): links queued for follow-up (force-index, outreach), with each one's
// status, note, and what the link is now. Citation work has its own tools (citations.mjs).
//
//   action_queue         read: the queue, each item joined to the link as it is now ("now Confirmed", "detected: mark indexed?")
//   queue_link_action    queue a link (the star in All links)
//   update_queue_item    change status / kind / note on one or many items
//
// The queue's one other kind of item is not managed from here: such items are not listed, and cannot be changed or created
// through this MCP. Nothing is deleted: "dismissed" hides an item, as the queue's own filter does.
import { z } from "zod";
import { canonicalUrlKey, lenientUrlKey } from "../../src/lib/backlinks/urlKey.ts";
import { BUCKET_LABEL } from "../engine.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DRY_RUN, EVIDENCE, PAGE_SIZE, PROJECT, guarded, json, paginate, projectRef, writeReport } from "../toolkit.mjs";

const STATUS = z.enum(["todo", "submitted", "indexed", "gave-up", "dismissed"]);
const KIND = z.enum(["force-index", "outreach", "ignore", "reclaim"]);
/** Queue kinds this MCP manages. "citation" is the citation tools'; the remaining kind is left alone entirely. */
const MANAGED = new Set(["force-index", "outreach", "ignore", "reclaim"]);
const LABEL = { todo: "to do", submitted: "submitted", indexed: "indexed", "gave-up": "gave up", dismissed: "dismissed (hidden)" };
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

const show = (a, entity) => {
  const nowConfirmed = entity?.bucket === "confirmed" && a.bucketAtQueueTime !== "confirmed";
  return {
    id: a.id,
    status: a.status,
    statusLabel: LABEL[a.status] ?? a.status,
    kind: a.kind,
    link: a.subjectUrl ?? entity?.displayUrl ?? a.subjectKey,
    target: a.targetUrlKey ?? entity?.targetUrlKey ?? null,
    ...(a.redirectTo ? { redirectTo: a.redirectTo } : {}),
    domain: entity?.sourceDomainKey ?? null,
    queuedAs: a.bucketAtQueueTime ? (BUCKET_LABEL[a.bucketAtQueueTime] ?? a.bucketAtQueueTime) : null,
    now: entity ? (BUCKET_LABEL[entity.bucket] ?? entity.bucket) : "no longer in the imported data",
    nowConfirmed,
    // The app only suggests this; it never changes the status for you.
    suggestIndexed: entity?.bucket === "confirmed" && a.status !== "indexed",
    notes: a.notes ?? null,
    queuedAt: iso(a.createdAt),
    submittedAt: iso(a.submittedAt),
    createdBy: a.createdBy ?? "operator",
  };
};

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ resolveExp: (q: string) => Promise<any>, quarantinedLinks: (exp: any) => Promise<any> }} h
 */
export function registerActionQueueTools(server, h) {
  server.registerTool(
    "action_queue",
    {
      title: "A client's link Action Queue",
      description:
        "The Backlinks → Action Queue: links queued for force-indexing or outreach, newest first, each with its status (to do / submitted / indexed / gave up), kind, note, the link and the page it points at, what it was when queued and what it is now in the imported data, 'nowConfirmed' when a queued link has since been confirmed live, and 'suggestIndexed' when it is confirmed but not yet marked indexed (a suggestion only). Hidden (dismissed) items are left out unless status asks for them. Paged.",
      inputSchema: {
        project: PROJECT,
        status: z.union([STATUS, z.literal("open")]).optional().describe("open = to do + submitted. Default: everything but dismissed."),
        kind: KIND.optional(),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async ({ project, status, kind, cursor, pageSize }) => {
      const exp = await h.resolveExp(project);
      const { tables } = await readTables(["linkAction"]);
      const mine = (tables.linkAction || []).filter((a) => a.projectId === exp.project.id && a.subjectKind === "link" && MANAGED.has(a.kind));
      const reconciled = await h.quarantinedLinks(exp);
      const byKey = new Map(reconciled.links.map((l) => [l.sourceUrlKey, l]));
      const wanted = (a) => (status === "open" ? a.status === "todo" || a.status === "submitted" : status ? a.status === status : a.status !== "dismissed");
      const rows = mine.filter(wanted).filter((a) => !kind || a.kind === kind).sort((a, b) => b.createdAt - a.createdAt);
      const counts = {};
      for (const a of mine) counts[a.status] = (counts[a.status] ?? 0) + 1;
      return json({
        project: projectRef(exp.project),
        counts,
        ...paginate(rows.map((a) => show(a, byKey.get(a.subjectKey))), cursor, pageSize),
        note: "Links only; citations are citation_plan. 'now' is read from the client's current imports.",
      });
    }),
  );

  server.registerTool(
    "queue_link_action",
    {
      title: "Queue a link for follow-up",
      description:
        "Star links into the client's Action Queue (what backlink_gaps lists as force-index candidates): each one queued once as 'to do' with kind force-index (or outreach / ignore). Give the linking page's URL as listed by list_backlinks. A link already queued is left as it is (change it with update_queue_item); one that was hidden comes back to 'to do'. The link must be in the client's imported backlinks. Up to 100 per call. dryRun first.",
      inputSchema: {
        project: PROJECT,
        urls: z.array(z.string().min(4).max(2000)).min(1).max(100).describe("Linking pages (sourceUrl from list_backlinks)."),
        kind: KIND.optional().describe("Default force-index."),
        notes: z.string().max(1000).optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, urls, kind = "force-index", notes, evidence, dryRun }) => {
      const exp = await h.resolveExp(project);
      const p = exp.project;
      const { links } = await h.quarantinedLinks(exp);
      const byKey = new Map(links.map((l) => [l.sourceUrlKey, l]));
      const byLenient = new Map(links.filter((l) => l.sourceUrlLenient).map((l) => [l.sourceUrlLenient, l]));
      const found = [];
      const unknown = [];
      for (const u of urls) {
        const l = byKey.get(canonicalUrlKey(u)) ?? byLenient.get(lenientUrlKey(u));
        if (l && !found.includes(l)) found.push(l);
        else if (!l) unknown.push(u);
      }
      if (!found.length) throw new Error(`None of those links is in ${p.name}'s imported backlinks${unknown.length ? ` (${unknown.slice(0, 3).join(", ")})` : ""}.`);
      const out = await writeTables(
        ["linkAction"],
        (t) => {
          const { now } = clock();
          const ops = [];
          const result = [];
          for (const l of found) {
            const cur = (t.linkAction || []).find((a) => a.projectId === p.id && a.subjectKind === "link" && a.subjectKey === l.sourceUrlKey);
            if (cur && !MANAGED.has(cur.kind)) {
              result.push({ link: l.displayUrl ?? l.sourceUrlKey, result: "already in the queue (not managed here)" });
              continue;
            }
            if (cur && cur.status !== "dismissed") {
              result.push({ link: l.displayUrl ?? l.sourceUrlKey, result: `already queued (${LABEL[cur.status]})` });
              continue;
            }
            if (cur) {
              ops.push({ op: "put", table: "linkAction", row: { ...cur, status: "todo", updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) } });
              result.push({ link: l.displayUrl ?? l.sourceUrlKey, result: "put back in the queue" });
              continue;
            }
            ops.push({
              op: "insert",
              table: "linkAction",
              row: { id: `la|claude|${p.id}|link|${l.sourceUrlKey}`, projectId: p.id, kind, subjectKind: "link", subjectKey: l.sourceUrlKey, subjectUrl: l.displayUrl, targetUrlKey: l.targetUrlKey, bucketAtQueueTime: l.bucket, status: "todo", ...(notes ? { notes } : {}), createdAt: now, updatedAt: now, createdBy: CLAUDE, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) },
            });
            result.push({ link: l.displayUrl ?? l.sourceUrlKey, result: "queued" });
          }
          return { ops, result };
        },
        { dryRun },
      );
      const n = out.result.filter((r) => r.result === "queued" || r.result === "put back in the queue").length;
      return json({
        project: projectRef(p),
        ...writeReport(n ? `${dryRun ? "Would queue" : "Queued"} ${n} link${n === 1 ? "" : "s"} as ${kind}.` : "Nothing to queue: already in the queue.", out),
        links: out.result,
        ...(unknown.length ? { notInImportedData: unknown } : {}),
      });
    }),
  );

  server.registerTool(
    "update_queue_item",
    {
      title: "Update Action Queue items",
      description:
        "Change queued links: status (todo, submitted, indexed, gave-up, or dismissed to hide an item; the first move to submitted stamps the day), kind (force-index, outreach, ignore) and/or the note (notes replaces it; an empty string clears it). One id or up to 100 ids with the same change. Items of a kind this MCP doesn't manage, and citations, are refused. Nothing is deleted. dryRun first.",
      inputSchema: {
        ids: z.array(z.string()).min(1).max(100).describe("Queue item ids (from action_queue)."),
        status: STATUS.optional(),
        kind: KIND.optional(),
        notes: z.string().max(1000).optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ ids, status, kind, notes, evidence, dryRun }) => {
      if (status === undefined && kind === undefined && notes === undefined) throw new Error("Nothing to change: pass status, kind or notes.");
      const out = await writeTables(
        ["linkAction"],
        (t) => {
          const { now } = clock();
          const ops = [];
          const result = [];
          for (const id of ids) {
            const cur = (t.linkAction || []).find((a) => a.id === id);
            if (!cur || cur.subjectKind !== "link" || !MANAGED.has(cur.kind)) {
              result.push({ id, result: cur ? "not a queue item this MCP manages" : "no such item" });
              continue;
            }
            const row = { ...cur, updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) };
            if (status !== undefined) {
              row.status = status;
              if (status === "submitted" && cur.submittedAt === undefined) row.submittedAt = now;
            }
            if (kind !== undefined) row.kind = kind;
            if (notes !== undefined) row.notes = notes;
            const same = ["status", "kind", "notes"].every((f) => JSON.stringify(row[f]) === JSON.stringify(cur[f]));
            if (same) {
              result.push({ id, result: "already as asked" });
              continue;
            }
            ops.push({ op: "put", table: "linkAction", row });
            result.push({ id, result: "updated", before: { status: cur.status, kind: cur.kind, notes: cur.notes ?? null }, after: { status: row.status, kind: row.kind, notes: row.notes ?? null } });
          }
          return { ops, result };
        },
        { dryRun },
      );
      const n = out.result.filter((r) => r.result === "updated").length;
      return json({ ...writeReport(n ? `${dryRun ? "Would update" : "Updated"} ${n} queue item${n === 1 ? "" : "s"}.` : "Nothing changed.", out), items: out.result });
    }),
  );
}
