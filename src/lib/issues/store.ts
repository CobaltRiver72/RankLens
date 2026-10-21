// Reads and writes for the issue register in the app. The shape and rules are
// in model.ts (shared with the MCP); this is only the Dexie side, and the read
// of the server's history of each issue (server/historyStore.mjs).

import { db } from "@/lib/db";
import { buildIssue, statusDates, type Issue, type IssueCategory, type IssueSeverity, type IssueStatus } from "./model";
import type { IssueEvent } from "./history";
import { todayIso } from "@/lib/work/store";
import { noLeadsIssue, type NoLeadsPage, type NoLeadsPeriod } from "./noLeads";

// The local day, as work items use (src/lib/work/store.ts): 6 pm Pacific on Sept 30 is Sept 30 here too, not Oct 1.
const today = todayIso;

export function listIssues(projectId: string): Promise<Issue[]> {
  return db.issue.where("projectId").equals(projectId).toArray();
}

/**
 * Change an issue's status from the app. Issues are never deleted — "won't
 * fix" is how one is set aside, so the next audit does not raise it again.
 * The day it changed (and, the first time, the day it was fixed) goes on the
 * issue; the server writes the change into the issue's history when the save
 * lands.
 */
export async function setIssueStatus(id: string, status: IssueStatus): Promise<void> {
  const cur = await db.issue.get(id);
  if (!cur || cur.status === status) return;
  await db.issue.update(id, { status, ...statusDates(cur, status, today()), updatedAt: Date.now(), updatedBy: "operator" });
}

export interface AddIssueInput {
  projectId: string;
  title: string;
  category: IssueCategory;
  severity: IssueSeverity;
  url?: string;
  evidence?: string;
  notes?: string;
  clientLine?: string;
}

/** Record an issue by hand. Found "manual", first seen today; the history starts with its "created" event. */
export async function addIssue(input: AddIssueInput): Promise<Issue> {
  const row = buildIssue({ ...input, sourceTool: "manual" }, { now: Date.now(), today: today(), random: () => crypto.randomUUID() });
  await db.issue.add(row);
  return row;
}

/** An issue's history from the server, oldest first. Empty when the server's history is not running or not reachable. */
export async function fetchIssueEvents(projectId: string, issueId?: string): Promise<IssueEvent[]> {
  try {
    const q = new URLSearchParams({ client: projectId });
    if (issueId) q.set("issue", issueId);
    const res = await fetch(`/api/history/issue-events?${q}`, { cache: "no-store" });
    const body = await res.json().catch(() => null);
    return res.ok && body?.ok && Array.isArray(body.events) ? (body.events as IssueEvent[]) : [];
  } catch {
    return [];
  }
}

/**
 * Add the "Clicks but no leads" issues for these pages (src/lib/issues/noLeads.ts). A page already recorded (even if fixed or set aside) is left
 * alone: the result says how many were new and how many were already there.
 */
export async function addNoLeadsIssues(projectId: string, pages: readonly NoLeadsPage[], o: { period: NoLeadsPeriod; leadEvents: string[] }): Promise<{ added: number; already: number }> {
  let added = 0;
  let already = 0;
  for (const p of pages) {
    const row = noLeadsIssue(projectId, p, { ...o, now: Date.now(), today: today(), random: () => crypto.randomUUID() });
    if (await db.issue.get(row.id)) already++;
    else {
      await db.issue.add(row);
      added++;
    }
  }
  return { added, already };
}
