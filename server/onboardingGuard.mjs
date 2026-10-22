// "Unlock anyway" is Kalraj's, in the app only (docs/ONBOARDING-PLAN.md decision 2). The app saves the whole vault (PUT /__vault/snapshot); every
// other writer, the MCP above all, goes through POST /__vault/patch. So the patch route refuses any write that would add, change or remove a
// client's `onboarding.override`: Claude can record a phase and a gate decision (onboarding_set), never an unlock or a lock.

import { tableSpans } from "./vaultPatch.mjs";

/** JSON with the keys in order, so two spellings of one record compare equal. */
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/**
 * @param {Buffer} current  the vault file as it is
 * @param {{op: string, table: string, row: any}[]} ops  already validated
 * @returns {null | { projectId: string, message: string }}
 */
export function overrideViolation(current, ops) {
  const touched = ops.filter((o) => o.table === "project");
  if (!touched.length) return null;
  const stored = new Map();
  const span = tableSpans(current)?.spans.get("project");
  if (span) {
    try {
      for (const r of JSON.parse(current.subarray(span.start, span.end).toString("utf8"))) if (r && r.id) stored.set(r.id, r);
    } catch {
      /* an unreadable table: nothing to compare with, every override reads as new */
    }
  }
  for (const o of touched) {
    const had = stored.get(o.row.id);
    if (o.op === "insert" && had) continue; // an insert leaves an existing row as it is
    const before = had?.onboarding?.override ?? null;
    const after = o.row.onboarding?.override ?? null;
    if (stable(before) !== stable(after)) {
      return { projectId: o.row.id, message: "Only Kalraj unlocks or locks a client, in the app (Client → Setup). A tool cannot change the tracking-first override." };
    }
  }
  return null;
}
