// The app's read of one client's change Log (server/changeLog.mjs, GET /api/learn/changelog). Read-only.

import type { ChangeEntry, ChangeFilter, LogKind, Who } from "./types";

export interface ChangeLogOut {
  project: { id: string; name: string };
  zone: string;
  now: number;
  total: number;
  next?: string;
  /** over the date range and words, not the kind or who */
  counts: { kind: Partial<Record<LogKind, number>>; who: Partial<Record<Who, number>> };
  entries: ChangeEntry[];
}

export async function fetchChangeLog(projectId: string, f: ChangeFilter & { limit?: number; cursor?: string | null }, signal?: AbortSignal): Promise<ChangeLogOut> {
  const q = new URLSearchParams({ client: projectId, limit: String(f.limit ?? 100) });
  if (f.kind && f.kind !== "all") q.set("kind", f.kind);
  if (f.who && f.who !== "all") q.set("who", f.who);
  if (f.from) q.set("from", f.from);
  if (f.to) q.set("to", f.to);
  if (f.q) q.set("q", f.q);
  if (f.cursor) q.set("cursor", f.cursor);
  const res = await fetch(`/api/learn/changelog?${q}`, { cache: "no-store", signal });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string } & ChangeLogOut) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `The change Log: HTTP ${res.status}`);
  return body;
}
