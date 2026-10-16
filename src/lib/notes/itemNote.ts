// ---------------------------------------------------------------------------
// ONE note per keyword (or page) of a client, wherever it shows: the Search Console keyword / page drawer, the Game Plan item, the SERP
// Tracker keyword sheet, and the MCP. It used to be two notes that never met: the drawer wrote the per-item tag record (db.tag), the
// Game Plan wrote its item's `notes`, so a note written in one was missing from the other (2026-10-16, Precision Auto Styling "car ppf cost").
//
// Now a note is saved to both, in one transaction: the tag record (keyed by client + kind + value, created on first use) and every
// Game Plan item of that keyword. Read, the tag's note wins, and the item's is the fallback for notes written only there before.
// ---------------------------------------------------------------------------

import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { GamePlanKind } from "@/lib/db";

/** The one note, from what is stored: the tag record's, else a Game Plan item's (a note written only on the Game Plan before). */
export const itemNoteOf = (tag: { note?: string } | null | undefined, items: readonly { notes?: string; archivedAt?: number }[] = []): string =>
  tag?.note?.trim() ? tag.note : (items.find((i) => !i.archivedAt && i.notes?.trim())?.notes ?? items.find((i) => i.notes?.trim())?.notes ?? "");

/** Save the note everywhere it shows: the tag record (created on first use, a deterministic id) and every Game Plan item of the same keyword. */
export async function saveItemNote(projectId: string, kind: GamePlanKind, value: string, note: string | undefined): Promise<void> {
  const text = note?.trim() ? note : undefined;
  const key: [string, string, string] = [projectId, kind, value];
  await db.transaction("rw", db.tag, db.gamePlanItem, async () => {
    const cur = await db.tag.where("[projectId+kind+value]").equals(key).first();
    if (cur) await db.tag.update(cur.id, { note: text });
    else if (text) await db.tag.put({ id: key.join("|"), projectId, kind, value, tags: [], note: text });
    const items = await db.gamePlanItem.where("projectId").equals(projectId).filter((i) => i.kind === kind && i.value === value).toArray();
    const now = Date.now();
    for (const i of items) if ((i.notes ?? undefined) !== text) await db.gamePlanItem.update(i.id, { notes: text, updatedAt: now });
  });
}

/** The note of one keyword or page, live. */
export function useItemNote(projectId: string | null | undefined, kind: GamePlanKind, value: string | null | undefined): string | undefined {
  return useLiveQuery(async () => {
    if (!projectId || !value) return "";
    const [tag, items] = await Promise.all([
      db.tag.where("[projectId+kind+value]").equals([projectId, kind, value]).first(),
      db.gamePlanItem.where("projectId").equals(projectId).filter((i) => i.kind === kind && i.value === value).toArray(),
    ]);
    return itemNoteOf(tag, items);
  }, [projectId, kind, value]);
}
