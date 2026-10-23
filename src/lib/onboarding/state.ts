// ---------------------------------------------------------------------------
// A client's onboarding state (docs/ONBOARDING-PLAN.md Part 2 #1) and the "tracking first" lock's override.
//
// Stored as ONE column on the project row (`project.onboarding`): a column, not a table, so it rides the vault sync, the backups and the
// export like the rest of the client, and a fresh session reads it back with onboarding_status. It holds:
//   - the phase the pipeline is at (0 to 12, from Kalraj's brief) and a status per phase;
//   - the gate decisions (who decided, when, what);
//   - the override: Kalraj's "Unlock anyway" (who, when, the reason, what was missing then). Only the app writes it. The MCP's
//     onboarding_set cannot, and the server refuses any non-browser write that changes it (server/onboardingGuard.mjs).
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

export const PHASES: readonly { n: number; label: string }[] = [
  { n: 0, label: "Read context" },
  { n: 1, label: "Record and facts" },
  { n: 2, label: "Services and Core" },
  { n: 3, label: "Page inventory" },
  { n: 4, label: "Service-page keywords" },
  { n: 5, label: "Rank tracking schedule" },
  { n: 6, label: "City-page keywords" },
  { n: 7, label: "Competitors" },
  { n: 8, label: "Map grid" },
  { n: 9, label: "Business Profile tracking" },
  { n: 10, label: "AI visibility" },
  { n: 11, label: "Verify and report" },
  { n: 12, label: "Log" },
];

/** The ten decisions that are Kalraj's (the brief's section 4). */
export const GATES: readonly { n: number; label: string; phase: number }[] = [
  { n: 1, label: "Start date, confirm the shop pin", phase: 1 },
  { n: 2, label: "Core services", phase: 2 },
  { n: 3, label: "Page kinds", phase: 3 },
  { n: 4, label: "Service keyword table", phase: 4 },
  { n: 5, label: "Tracking schedule", phase: 5 },
  { n: 6, label: "City keywords", phase: 6 },
  { n: 7, label: "Competitors", phase: 7 },
  { n: 8, label: "Grid keywords and cadence", phase: 8 },
  { n: 9, label: "Business Profile competitor reading", phase: 9 },
  { n: 10, label: "AI prompts and switches", phase: 10 },
];

export type PhaseStatus = "not_started" | "waiting_for_kalraj" | "done";
export const PHASE_STATUSES: readonly PhaseStatus[] = ["not_started", "waiting_for_kalraj", "done"];
export const PHASE_STATUS_LABEL: Record<PhaseStatus, string> = { not_started: "Not started", waiting_for_kalraj: "Waiting for Kalraj", done: "Done" };

export interface PhaseRecord {
  status: PhaseStatus;
  at: number;
  note?: string;
}

/** A decision at a gate: who made it, when, what it was. `by` is a person, never Claude. */
export interface GateDecision {
  decision: string;
  by: string;
  at: number;
  note?: string;
  /** What he approved to spend a month at this gate (USD), when it had a cost. */
  costUsd?: number;
}

/** Kalraj's "Unlock anyway". */
export interface Override {
  by: string;
  at: number;
  reason: string;
  /** The item labels that were missing when he unlocked. */
  missingAtUnlock: string[];
}

export interface OverrideEvent {
  kind: "unlock" | "lock";
  by: string;
  at: number;
  reason?: string;
  missing?: string[];
}

/** An onboarding profile applied to this client (src/lib/onboarding/profile.ts): which, by whom, when, and what it came to a month. */
export interface ProfileUse {
  id: string;
  name: string;
  /** Who applied it: Kalraj in the app, "claude" through the MCP (after his yes). */
  by: string;
  at: number;
  /** The monthly cost of every switch as the screens added them up right after (USD). */
  monthlyUsd?: number;
}

export interface Onboarding {
  /** The phase the pipeline is at now (0 to 12). */
  phase?: number;
  phases?: Record<string, PhaseRecord>;
  gates?: Record<string, GateDecision>;
  /** Present while the client is unlocked; "Lock again" removes it. */
  override?: Override | null;
  /** Every unlock and lock, newest last (the Change Log has them too). */
  overrideLog?: OverrideEvent[];
  /** The onboarding profile last applied to this client (apply_onboarding_profile, or Setup → Apply profile). */
  profile?: ProfileUse | null;
  /** Map grid size from results, per Core service (grid_size_plan): the size each settled on and why. Keyed by the service's name. */
  gridSizing?: { strongPct?: number; updatedAt?: number; services?: Record<string, import("../grid/sizePlan.ts").ServiceSizingRecord> } | null;
  updatedAt?: number;
}

export const isPhase = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 12;
export const isGate = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10;

/** The stored state, made safe (it may be absent or old). */
export function normalizeOnboarding(o: Partial<Onboarding> | null | undefined): Onboarding {
  const ov = o?.override;
  return {
    ...(isPhase(o?.phase) ? { phase: o?.phase } : {}),
    phases: o?.phases && typeof o.phases === "object" ? o.phases : {},
    gates: o?.gates && typeof o.gates === "object" ? o.gates : {},
    override: ov && typeof ov === "object" && typeof ov.reason === "string" && ov.reason.trim() ? { by: String(ov.by ?? ""), at: Number(ov.at) || 0, reason: ov.reason, missingAtUnlock: Array.isArray(ov.missingAtUnlock) ? ov.missingAtUnlock.map(String) : [] } : null,
    overrideLog: Array.isArray(o?.overrideLog) ? o.overrideLog : [],
    ...(o?.profile && typeof o.profile === "object" && typeof o.profile.id === "string" ? { profile: { id: o.profile.id, name: String(o.profile.name ?? o.profile.id), by: String(o.profile.by ?? ""), at: Number(o.profile.at) || 0, ...(typeof o.profile.monthlyUsd === "number" ? { monthlyUsd: o.profile.monthlyUsd } : {}) } } : {}),
    ...(o?.gridSizing && typeof o.gridSizing === "object" && o.gridSizing.services && typeof o.gridSizing.services === "object" ? { gridSizing: o.gridSizing } : {}),
    ...(typeof o?.updatedAt === "number" ? { updatedAt: o.updatedAt } : {}),
  };
}

/** Is the client unlocked by Kalraj? A reason is always required (an override without one does not count). */
export const isUnlocked = (o: Partial<Onboarding> | null | undefined): boolean => !!normalizeOnboarding(o).override;

/** The state with Kalraj's unlock recorded (the app calls this; nothing else does). */
export function unlockedState(o: Partial<Onboarding> | null | undefined, who: { by: string; reason: string; missing: string[]; now: number }): Onboarding {
  const cur = normalizeOnboarding(o);
  const reason = who.reason.trim();
  if (!reason) throw new Error("A reason is required to unlock.");
  const by = who.by.trim() || "Kalraj";
  return { ...cur, override: { by, at: who.now, reason, missingAtUnlock: who.missing }, overrideLog: [...(cur.overrideLog ?? []), { kind: "unlock", by, at: who.now, reason, missing: who.missing }], updatedAt: who.now };
}

/** The state locked again. */
export function lockedAgainState(o: Partial<Onboarding> | null | undefined, who: { by: string; now: number }): Onboarding {
  const cur = normalizeOnboarding(o);
  return { ...cur, override: null, overrideLog: [...(cur.overrideLog ?? []), { kind: "lock", by: who.by.trim() || "Kalraj", at: who.now }], updatedAt: who.now };
}

/**
 * The phase and the gates a session records through onboarding_set: this can NEVER touch the override. `by` on a gate is a person.
 * Returns the new state; throws a sentence on a bad input.
 */
export function recordedState(
  o: Partial<Onboarding> | null | undefined,
  rec: { phase?: number; status?: PhaseStatus; note?: string; gate?: { n: number; decision: string; by: string; note?: string; costUsd?: number } },
  now: number,
): Onboarding {
  const cur = normalizeOnboarding(o);
  const next: Onboarding = { ...cur, phases: { ...(cur.phases ?? {}) }, gates: { ...(cur.gates ?? {}) } };
  if (rec.phase !== undefined) {
    if (!isPhase(rec.phase)) throw new Error("phase is 0 to 12.");
    next.phase = rec.phase;
    next.phases![String(rec.phase)] = { status: rec.status ?? next.phases![String(rec.phase)]?.status ?? "not_started", at: now, ...(rec.note ? { note: rec.note.slice(0, 1000) } : {}) };
  } else if (rec.status !== undefined) {
    throw new Error("status needs a phase.");
  }
  if (rec.gate) {
    const g = rec.gate;
    if (!isGate(g.n)) throw new Error("gate is 1 to 10.");
    if (!g.decision.trim()) throw new Error("A gate decision says what was decided.");
    if (!g.by.trim()) throw new Error("A gate decision says who decided.");
    if (/^\s*claude\b/i.test(g.by)) throw new Error("A gate is decided by a person (Kalraj), not Claude: record who decided.");
    next.gates![String(g.n)] = { decision: g.decision.trim().slice(0, 1000), by: g.by.trim().slice(0, 100), at: now, ...(g.note ? { note: g.note.slice(0, 1000) } : {}), ...(typeof g.costUsd === "number" && g.costUsd >= 0 ? { costUsd: g.costUsd } : {}) };
  }
  next.updatedAt = now;
  return next;
}

/** Everything recorded, in order, for a read: each phase with its status, each gate with its decision. */
export function describeState(o: Partial<Onboarding> | null | undefined) {
  const s = normalizeOnboarding(o);
  return {
    phase: s.phase ?? null,
    phaseLabel: s.phase != null ? (PHASES.find((p) => p.n === s.phase)?.label ?? null) : null,
    phases: PHASES.map((p) => ({ n: p.n, label: p.label, status: s.phases?.[String(p.n)]?.status ?? "not_started", ...(s.phases?.[String(p.n)]?.at ? { at: s.phases[String(p.n)].at } : {}), ...(s.phases?.[String(p.n)]?.note ? { note: s.phases[String(p.n)].note } : {}) })),
    gates: GATES.map((g) => ({ n: g.n, label: g.label, phase: g.phase, decided: !!s.gates?.[String(g.n)], ...(s.gates?.[String(g.n)] ? { decision: s.gates[String(g.n)].decision, by: s.gates[String(g.n)].by, at: s.gates[String(g.n)].at, ...(s.gates[String(g.n)].note ? { note: s.gates[String(g.n)].note } : {}), ...(s.gates[String(g.n)].costUsd != null ? { costUsd: s.gates[String(g.n)].costUsd } : {}) } : {}) })),
    override: s.override ?? null,
    profile: s.profile ?? null,
    gridSizing: s.gridSizing ?? null,
  };
}
