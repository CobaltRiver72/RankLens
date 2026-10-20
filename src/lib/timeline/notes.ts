// The notes (annotations) that concern a chart, for the shared note layer (src/components/charts/NoteMarkers.tsx). Pure.

import { buildEvents, inScope, scopeContext, type Scope } from "./events.ts";

export interface ChartNote {
  /** The annotation's id. */
  id: string;
  /** The timeline event id "What changed after" reads it by. */
  eventId: string;
  day: string;
  label: string;
  note?: string;
  kind: string;
}

/** The notes (annotations) that concern a scope, oldest first: the whole client's, a page's, a keyword's. */
export function notesInScope(
  projectId: string,
  annotations: readonly { id: string; projectId: string; date: string; kind: string; label: string; url?: string; keywords?: string[]; note?: string }[],
  tracked: readonly { query: string; pageUrl?: string; status?: string }[],
  scope: Scope,
): ChartNote[] {
  const ctx = scopeContext(tracked);
  return buildEvents({ projectId, annotations })
    .filter((e) => e.ref?.annotationId && inScope(e, scope, ctx))
    .map((e) => ({ id: e.ref!.annotationId!, eventId: e.id, day: e.day, label: e.title, ...(e.detail ? { note: e.detail } : {}), kind: e.kind }));
}
