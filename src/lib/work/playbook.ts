// ---------------------------------------------------------------------------
// Playbooks — the same sequence of work, applied across many clients at once.
//
// This exists because the failure mode is not "I forgot a task", it is "I did
// the thing for 31 of 34 clients and cannot tell which three I missed". A
// per-client list cannot surface that: finding the gap means opening 34 lists.
// So a playbook is defined once, applied in one action, and read back as a grid
// where a missed step is an empty cell.
//
// APPLYING IS IDEMPOTENT, and that is the whole recurrence design. A scheduled
// job was the obvious alternative and is the wrong one here: this app's own
// daily GSC sweep only fires while a browser tab is open, and the Hostinger
// process's liveness is unverified — so a timer would silently not run, which
// for a "did you send the report" feature is worse than no feature. Instead,
// applying for a month creates only what is missing. Pressing it twice, or on
// the 1st and again on the 20th, converges rather than duplicating. Recurrence
// becomes a habit the operator can perform safely at any time.
// ---------------------------------------------------------------------------

import { assertWorkUnlocked } from "@/lib/onboarding/lockCache";
import { db, uid } from "@/lib/db";
import type { Provenance } from "@/lib/provenance";
import type { WorkItem, WorkPriority } from "./types";
import { activeSteps, playbookCandidates, playbookItemId, withStepAdded as addStep, withStepRemoved } from "./model";

// What works across clients (the playbook TABLE, docs/DATA-PLAN.md §5.5) is pure and lives in playbookTable.ts, which the server and the
// reports import: this file reads the browser's database, so only the app can import it. The same names are re-exported for the app.
export { MIN_MEASURED, PLAYBOOK_NOTE, dedupeChanges, kindLabel, patternsFor, tallyPlaybook, type Measured, type PlaybookRow } from "./playbookTable";

// The step and id rules are pure and shared with the MCP server (model.ts).
export { activeSteps, playbookItemId, withStepRemoved };

export interface PlaybookStep {
  /** Stable within the playbook, so a step keeps its grid column across edits. */
  key: string;
  kind: string;
  /** Overrides the kind's label when set. */
  title?: string;
  priority: WorkPriority;
  /**
   * Removed from the playbook. Kept in the array rather than cut out of it so
   * that adding the same kind back revives this step — same key, same grid
   * column. A fresh key re-created that step's work for every client while the
   * items made under the old one silently dropped out of the grid.
   */
  retired?: boolean;
}

export interface Playbook extends Provenance {
  id: string;
  name: string;
  description?: string;
  /**
   * Steps are embedded rather than a separate table: they are always read and
   * written together, they are few, and a join would buy nothing but a second
   * place for them to get out of sync.
   */
  steps: PlaybookStep[];
  createdAt: number;
  updatedAt: number;
  /**
   * Set instead of deleting the row. The vault restores by upsert and never
   * deletes, so a hard-deleted playbook came back the next time another
   * browser's snapshot was hydrated; an archived one stays archived.
   */
  archivedAt?: number;
}

export function newStep(kind: string, priority: WorkPriority = "medium"): PlaybookStep {
  return { key: uid().slice(0, 8), kind, priority };
}

/** Add a step of `kind` at the end, reviving a removed step of that kind (and its key) when there is one. */
export function withStepAdded(p: Playbook, kind: string): PlaybookStep[] {
  return addStep(p, kind, () => uid().slice(0, 8));
}

export async function listPlaybooks(): Promise<Playbook[]> {
  return (await db.playbook.toArray()).filter((p) => !p.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function savePlaybook(p: Playbook): Promise<void> {
  await db.playbook.put({ ...p, updatedAt: Date.now() });
}

export async function createPlaybook(name: string, steps: PlaybookStep[] = []): Promise<Playbook> {
  const now = Date.now();
  const p: Playbook = { id: uid(), name, steps, createdAt: now, updatedAt: now };
  await db.playbook.put(p);
  return p;
}

/** Archive, never delete — see Playbook.archivedAt. Work already created from it stays in each client's plan. */
export async function deletePlaybook(id: string): Promise<void> {
  const now = Date.now();
  await db.playbook.update(id, { archivedAt: now, updatedAt: now });
}

export interface ApplyResult {
  created: number;
  existed: number;
}

/**
 * Create any missing work items for `playbook` × `projectIds` × `plannedFor`.
 *
 * Existing items are left completely alone — including their status, notes and
 * observations. Re-applying must never reset a step someone already finished,
 * which is the one behaviour that would make the operator stop trusting the
 * button and go back to remembering things.
 *
 * Read and write happen in ONE transaction, and new rows get deterministic ids
 * (playbookItemId). Read-then-write outside a transaction let two tabs both
 * see an empty month and both create every step; random ids made two machines
 * do the same across the vault. Rows made before this keep their random ids and
 * still count as existing, because the check is on playbook, month, client and
 * step — never on the id.
 */
export async function applyPlaybook(
  playbook: Playbook,
  projectIds: string[],
  plannedFor: string,
): Promise<ApplyResult> {
  return db.transaction("rw", db.workItem, async () => {
    // One indexed read covers every client for this campaign-month, rather than a
    // query per project.
    const existing = await db.workItem.where("[playbookId+plannedFor]").equals([playbook.id, plannedFor]).toArray();
    const now = Date.now();
    const d = new Date(now);
    const today = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, "0")}-${`${d.getDate()}`.padStart(2, "0")}`;
    const candidates = playbookCandidates(playbook, projectIds, plannedFor, existing, { now, today, month: today.slice(0, 7) });
    // An item made for this month and since moved to another one still holds
    // this month's id. It was made; it is not made again, and bulkAdd must not
    // collide with it.
    const clash = await db.workItem.bulkGet(candidates.map((c) => c.id));
    const toAdd = candidates.filter((_, i) => !clash[i]);
    // Tracking first: refuse a client whose tracking is not ready when a step is website, Business Profile or link work.
    for (const id of new Set(toAdd.map((r) => r.projectId))) await assertWorkUnlocked(id, toAdd.filter((r) => r.projectId === id).map((r) => r.kind));
    if (toAdd.length) await db.workItem.bulkAdd(toAdd);
    return { created: toAdd.length, existed: existing.length };
  });
}

/**
 * Every item for one campaign-month, keyed projectId -> stepKey -> item. An item made for this month keeps its place in this month's grid when
 * it is moved to another month in the Work Plan (its id says the month it was made for, playbookItemId): it used to drop out, read "not applied"
 * and count as done in the footer. Where a client has two items for a step, the one made for this month is shown.
 */
export async function campaignGrid(
  playbookId: string,
  plannedFor: string,
): Promise<Map<string, Map<string, WorkItem>>> {
  const madeFor = `wi|${playbookId}|${plannedFor}|`;
  const rows = (await db.workItem.where("playbookId").equals(playbookId).toArray()).filter((r) => r.plannedFor === plannedFor || r.id.startsWith(madeFor));
  const out = new Map<string, Map<string, WorkItem>>();
  for (const r of rows) {
    if (!r.stepKey) continue;
    let m = out.get(r.projectId);
    if (!m) {
      m = new Map();
      out.set(r.projectId, m);
    }
    const cur = m.get(r.stepKey);
    if (!cur || (!cur.id.startsWith(madeFor) && r.id.startsWith(madeFor))) m.set(r.stepKey, r);
  }
  return out;
}

/**
 * The playbook the user described for this month, offered as a starting point
 * so the feature is usable immediately rather than after typing six steps.
 * Order follows the real dependency: socials must be collected before schema
 * that cites them can be written.
 */
export const STARTER_STEPS: { kind: string; priority: WorkPriority }[] = [
  { kind: "socials", priority: "high" },
  { kind: "schema-sameas", priority: "high" },
  { kind: "homepage-fixes", priority: "high" },
  { kind: "citations-campaign", priority: "medium" },
  { kind: "pr", priority: "medium" },
  { kind: "monthly-report", priority: "high" },
];
