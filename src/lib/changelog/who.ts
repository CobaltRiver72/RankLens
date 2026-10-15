// Who did it: one vocabulary over the four ways RankLens records a hand (the vault's actor header, a record's createdBy/updatedBy, a check's source,
// a spend row's source). Pure.

import type { Who } from "./types.ts";

/** The vault's X-Vault-Actor: "claude" (the MCP), "person" (the owner in the app), "monitor" (the server's placement monitor). */
export function whoOfActor(actor: string | null | undefined): Who {
  const a = String(actor ?? "").trim().toLowerCase();
  if (a === "claude") return "claude";
  if (a === "person" || a === "operator" || a === "owner" || a === "you" || a === "app") return "you";
  if (a === "linkmap" || a === "jev") return "linkmap";
  // monitor, scheduler, system: the server's own passes.
  return "schedule";
}

/** A record's createdBy / updatedBy (and, for a work item or a decision, its `source`): absent means the owner made it in the app. */
export function whoOfRecord(r: { createdBy?: unknown; updatedBy?: unknown; source?: unknown } | null | undefined, which: "created" | "updated" = "updated"): Who {
  if (!r) return "you";
  const by = String(which === "created" ? (r.createdBy ?? "") : (r.updatedBy ?? r.createdBy ?? "")).toLowerCase();
  if (by === "claude") return "claude";
  if (by === "linkmap" || String(r.source ?? "").toLowerCase() === "linkmap") return "linkmap";
  if (by === "monitor" || by === "schedule" || by === "system") return "schedule";
  return "you";
}

/** A market-store check, scan or import: "schedule", "manual" (someone pressed a button), "claude", "brightlocal" (a report the owner imported), "file". */
export function whoOfSource(source: string | null | undefined): Who {
  const s = String(source ?? "").toLowerCase();
  if (s === "schedule" || s === "scheduled") return "schedule";
  if (s === "claude" || s === "mcp" || s === "claude-mcp") return "claude";
  if (s === "linkmap") return "linkmap";
  return "you";
}

/** The spend ledger's source: schedule, person, claude-mcp, linkmap-request, linkmap-reported. */
export function whoOfSpend(source: string | null | undefined): Who {
  const s = String(source ?? "").toLowerCase();
  if (s === "person") return "you";
  if (s === "claude-mcp") return "claude";
  if (s.startsWith("linkmap")) return "linkmap";
  return "schedule";
}
