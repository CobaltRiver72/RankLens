// ---------------------------------------------------------------------------
// Notes on a client's competitors: why one is kept, or why it stopped being watched, and who said so (the owner in the
// app, or Claude through the MCP). One note per domain, the newest decision; a stopped competitor keeps its note so
// the list of stopped ones says why, and "Watch again" can bring it back.
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";

export type CompetitorNoteStatus = "watching" | "stopped";
export interface CompetitorNoteRow {
  status: CompetitorNoteStatus;
  note: string;
  by: "you" | "claude";
  at: number;
}

/** A note is kept short: it is a reason, not a report. */
export const NOTE_MAX = 300;

/** The notes with one domain's decision set (an empty note keeps the status and clears the text). */
export function withCompetitorNote(
  notes: Record<string, CompetitorNoteRow> | undefined,
  domain: string,
  status: CompetitorNoteStatus,
  note: string,
  by: "you" | "claude",
  at: number,
): Record<string, CompetitorNoteRow> {
  const d = normalizeDomain(domain) ?? domain.trim().toLowerCase();
  return { ...(notes ?? {}), [d]: { status, note: String(note ?? "").trim().slice(0, NOTE_MAX), by, at } };
}

/** The competitors that were stopped and are not on the list again, newest first. */
export function stoppedCompetitors(notes: Record<string, CompetitorNoteRow> | undefined, watching: readonly string[] | undefined): ({ domain: string } & CompetitorNoteRow)[] {
  const on = new Set(watching ?? []);
  return Object.entries(notes ?? {})
    .filter(([d, n]) => n.status === "stopped" && !on.has(d))
    .map(([domain, n]) => ({ domain, ...n }))
    .sort((a, b) => b.at - a.at);
}
