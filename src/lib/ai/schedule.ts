// Which AI runs are due: a cycle (weekly or monthly) of every prompt × platform × sample, plus daily runs of starred prompts.
// Pure: the server's scheduler calls it with what is already stored. docs/LOCAL-AND-AI-PLAN.md, "Sampling and cadence".

import type { PlatformId } from "./platforms.ts";
import { MAX_STARRED, type AiPrompt, type AiTracking } from "./types.ts";
import { platformsFor, samplesOf } from "./cost.ts";
import { platformOf } from "./platforms.ts";

export interface RunSpec {
  promptId: string;
  platform: PlatformId;
  sample: number;
  kind: "cycle" | "daily";
  /** The cycle's start (ms), or the start of the UTC day for a daily run. */
  cycleAt: number;
}

/** A run already stored (any status) in the window that matters. */
export interface Existing {
  promptId: string;
  platform: PlatformId;
  sample: number;
  kind: "cycle" | "daily" | "manual";
  cycleAt: number;
  status: "queued" | "posted" | "done" | "error";
}

const DAY = 86_400_000;
export const CYCLE_MS = { weekly: 7 * DAY, monthly: 30 * DAY } as const;
/** A cycle that ran at 06:10 is due again at 04:10 a week on, so it never drifts later (the rank schedule's rule). */
const SLACK_MS = 2 * 3_600_000;
/** A failed run is tried again, up to this many attempts in all. */
export const MAX_ATTEMPTS = 2;

export const startOfDay = (ms: number) => Math.floor(ms / DAY) * DAY;

export interface Plan {
  specs: RunSpec[];
  /** A new cycle starts with these runs. */
  newCycle: boolean;
  cycleAt: number | null;
}

export function planRuns(o: { tracking: AiTracking; prompts: readonly AiPrompt[]; existing: readonly Existing[]; now: number; force?: boolean }): Plan {
  const { tracking: t, prompts, existing, now } = o;
  if (!t.on) return { specs: [], newCycle: false, cycleAt: null };
  const cycles = existing.filter((e) => e.kind === "cycle").map((e) => e.cycleAt);
  const last = cycles.length ? Math.max(...cycles) : null;
  const interval = CYCLE_MS[t.cadence];
  const newCycle = o.force ? true : last == null || now - last >= interval - SLACK_MS;
  const cycleAt = newCycle ? now : last;
  const specs: RunSpec[] = [];
  const key = (p: string, pl: string, s: number, k: string, c: number) => `${p}|${pl}|${s}|${k}|${c}`;
  const tries = new Map<string, number>();
  const live = new Set<string>();
  for (const e of existing) {
    const k = key(e.promptId, e.platform, e.sample, e.kind, e.cycleAt);
    tries.set(k, (tries.get(k) ?? 0) + 1);
    if (e.status !== "error") live.add(k);
  }
  const missing = (p: string, pl: string, s: number, kind: "cycle" | "daily", at: number) => {
    const k = key(p, pl, s, kind, at);
    return !live.has(k) && (tries.get(k) ?? 0) < MAX_ATTEMPTS;
  };
  if (cycleAt != null) {
    for (const pr of prompts.filter((p) => p.active)) {
      for (const pl of platformsFor(pr, t, prompts)) {
        for (let s = 1; s <= samplesOf(t, pl); s++) if (missing(pr.id, pl.id, s, "cycle", cycleAt)) specs.push({ promptId: pr.id, platform: pl.id, sample: s, kind: "cycle", cycleAt });
      }
    }
  }
  if (t.starredDaily) {
    const day = startOfDay(now);
    for (const pr of prompts.filter((p) => p.active && p.starred).slice(0, MAX_STARRED)) {
      for (const pl of platformsFor(pr, t, prompts).filter((x) => platformOf(x.id)?.source !== "api")) {
        if (missing(pr.id, pl.id, 1, "daily", day)) specs.push({ promptId: pr.id, platform: pl.id, sample: 1, kind: "daily", cycleAt: day });
      }
    }
  }
  return { specs, newCycle, cycleAt };
}
