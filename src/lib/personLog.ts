// ---------------------------------------------------------------------------
// The person activity log, browser side: what the owner changes in the app is logged the way Claude's changes are (docs/RANKLENS-BLUEPRINT.md,
// Timeline → Log). The write middleware in vault.ts calls `personEditsFor` with each local write's row before and after; a write that a person
// just made (a click, a key, a form within the last 30 seconds: src/lib/changelog/personEdit.ts) becomes a record in the local-only
// `activityOutbox` table, in the SAME IndexedDB transaction as the write, so a reload or a crash loses nothing. `startPersonLog` posts the
// outbox to POST /__vault/activity a few seconds later and clears what the server took. Nothing here deletes anything of the owner's: only the
// outbox's own sent rows are cleared.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { PERSON_TABLES, buildPersonEdit, isPersonWrite, type PersonEdit } from "@/lib/changelog/personEdit";

/** The local-only table the edits wait in (db.ts v27; vault.ts keeps it out of every snapshot). */
export const OUTBOX = "activityOutbox";

export interface OutboxRow {
  id: string;
  at: number;
  edit: PersonEdit;
}

let lastInputAt: number | null = null;
const noteInput = () => {
  lastInputAt = Date.now();
};
if (typeof window !== "undefined") {
  // Capture phase: before the handler that makes the write.
  for (const ev of ["pointerdown", "keydown", "submit", "change", "paste", "drop"]) window.addEventListener(ev, noteInput, { capture: true, passive: true });
}

/** Mark "the owner just used the page" (the tests; the page's own listeners do this on a click or a key). */
export const notePersonInput = noteInput;

/** Is a write made now the owner's (they just used the page)? */
export const personWriteNow = (): boolean => isPersonWrite(Date.now(), lastInputAt);

export const tracksTable = (table: string): boolean => PERSON_TABLES.has(table);

// Each edit's moment is later than the one before, even within one millisecond: an add and its removal made in the same ms were read
// back (ordered by `at`) either way round, in the outbox, the server's log and the change Log.
let lastAt = 0;

/** The outbox rows for a write's keys: before[i] / after[i] are the row at keys[i] (null for none). */
export function personEditsFor(table: string, keys: readonly unknown[], before: readonly unknown[] | undefined, after: readonly unknown[] | undefined, atGiven: number): OutboxRow[] {
  const out: OutboxRow[] = [];
  keys.forEach((k, i) => {
    if (k == null) return;
    const at = (lastAt = Math.max(atGiven, lastAt + 1));
    const uid = crypto.randomUUID();
    const edit = buildPersonEdit({
      table,
      key: String(k),
      before: (before?.[i] ?? null) as Record<string, unknown> | null,
      after: (after?.[i] ?? null) as Record<string, unknown> | null,
      at,
      uid,
    });
    if (edit) out.push({ id: uid, at, edit });
  });
  return out;
}

// --- sending ----------------------------------------------------------------------------------------------------------------------

const FLUSH_MS = 5000;
const BATCH = 100;
/** The outbox is capped: a build with no server to send to must not grow it without end. The oldest are dropped first. */
const OUTBOX_CAP = 3000;
let flushing = false;
let failures = 0;
let nextAt = 0;

const outbox = () => db.table<OutboxRow, string>(OUTBOX);

export async function flushPersonLog(): Promise<void> {
  if (flushing || Date.now() < nextAt) return;
  flushing = true;
  try {
    const rows = await outbox().orderBy("at").limit(BATCH).toArray();
    if (!rows.length) return;
    const res = await fetch("/__vault/activity", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries: rows.map((r) => r.edit) }),
      cache: "no-store",
    });
    if (res.ok) {
      failures = 0;
      // The server took them (or had them already): clear exactly what was sent.
      await outbox().bulkDelete(rows.map((r) => r.id));
      if (rows.length === BATCH) nextAt = 0;
      return;
    }
    if (res.status === 404) {
      // No vault here (a plain dev build): nothing will ever take them.
      await outbox().bulkDelete(rows.map((r) => r.id));
      return;
    }
    throw new Error(`HTTP ${res.status}`);
  } catch {
    // Signed out, offline, a restart: they stay, and are tried again with a growing pause.
    failures++;
    nextAt = Date.now() + Math.min(5 * 60_000, FLUSH_MS * 2 ** Math.min(failures, 6));
    try {
      const n = await outbox().count();
      if (n > OUTBOX_CAP) {
        const old = await outbox().orderBy("at").limit(n - OUTBOX_CAP).primaryKeys();
        await outbox().bulkDelete(old);
      }
    } catch {
      /* best effort */
    }
  } finally {
    flushing = false;
  }
}

/** The pause after a failed send, forgotten (the tests). */
export const resetPersonLogBackoff = (): void => {
  nextAt = 0;
  failures = 0;
};

let started = false;
/** Send the outbox every few seconds, when the tab is hidden, and once now (edits left by an earlier session). */
export function startPersonLog(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  window.setInterval(() => void flushPersonLog(), FLUSH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      nextAt = 0;
      void flushPersonLog();
    }
  });
  window.setTimeout(() => void flushPersonLog(), 2500);
}
