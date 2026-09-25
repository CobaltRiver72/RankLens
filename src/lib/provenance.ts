// Who made a record, and on what evidence.
//
// Carried as optional columns on every table Claude can write to through the
// MCP (work items, issues, link plan, annotations, game plan, tracked
// keywords), so a row always says whether a person or Claude put it there and
// what it was based on. Optional because every row made before this, and every
// row the app makes by hand, has none — and that absence means "the operator".

export interface Provenance {
  /** "claude" for rows written through the MCP; absent (or "operator") for rows made in the app. */
  createdBy?: string;
  /** Who changed it last, same vocabulary. */
  updatedBy?: string;
  /** What it is based on: a vault file path, a URL, or a short note. */
  evidence?: string;
  /** The caller's idempotency key. Creating twice with the same key returns the first row. */
  dedupeKey?: string;
}
