// Reads and writes for the issue register in the app. The shape and rules are
// in model.ts (shared with the MCP); this is only the Dexie side.

import { db } from "@/lib/db";
import type { Issue, IssueStatus } from "./model";

export function listIssues(projectId: string): Promise<Issue[]> {
  return db.issue.where("projectId").equals(projectId).toArray();
}

/**
 * Change an issue's status from the app. Issues are never deleted — "won't
 * fix" is how one is set aside, so the next audit does not raise it again.
 */
export async function setIssueStatus(id: string, status: IssueStatus): Promise<void> {
  await db.issue.update(id, { status, updatedAt: Date.now(), updatedBy: "operator" });
}
