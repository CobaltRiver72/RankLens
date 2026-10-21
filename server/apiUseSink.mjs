// ---------------------------------------------------------------------------
// Where a spender of Ahrefs, Mangools or Semrush writes its use (docs/COSTS-PLAN.md, "API usage"). The server plugs the log (server/apiUse.mjs) in at boot with
// `setApiUse`; until then, and in any test that does not, `logApiUse` does nothing. Pure ESM with one import (dfsClient.mjs): the companion loads it too.
// ---------------------------------------------------------------------------

import { dfsContext } from "./dfsClient.mjs";

// --- the sink the spenders write to ------------------------------------------------------------------------------------------

/** @type {{ record(e: object): any } | null} */
let current = null;

/** The server plugs the log in at boot; `null` switches it off (a test that wants no log, or a server whose cost store did not start). */
export function setApiUse(log) {
  current = log && typeof log.record === "function" ? log : null;
}
export const apiUse = () => current;

/**
 * Log one use of Ahrefs, Mangools or Semrush. The client, who asked and the run come from the running work's context (runScope / withDfsContext) unless given.
 * Never throws and never waits: the call it describes has already been made.
 * @param {{ source: "ahrefs" | "mangools" | "semrush", feature: string, units: number | null | undefined, basis?: "read" | "counted" | "estimated", client?: string, what?: string }} e
 */
export function logApiUse(e) {
  if (!current || !e) return null;
  try {
    const ctx = dfsContext();
    return current.record({ ...e, client: e.client || ctx.client, askedBy: e.askedBy ?? ctx.source, askedDetail: e.askedDetail ?? ctx.sourceDetail, runId: e.runId ?? ctx.runId });
  } catch (err) {
    try {
      console.warn(`[usage] a use of ${e.source} could not be logged: ${err?.message || err}`);
    } catch {
      /* nothing */
    }
    return null;
  }
}
