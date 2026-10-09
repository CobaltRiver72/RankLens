// The AI Visibility part of a frozen snapshot (src/lib/report/snapshot.ts): which round stands for the day, "named in X of Y" per platform with
// the client's brand checks left out (the caller leaves them out of `rows`), and a few answers' own words so a report can show what the AIs
// said then and now. The round's id (its start time) is kept so the full first answers can still be opened in the AI Visibility screen.
//
// Pure: the server reads the runs and passes them in.

import { cellStats, type Rate, type RunRow } from "../ai/metrics.ts";
import { platformOf, type PlatformId } from "../ai/platforms.ts";
import { addDays } from "../placement/results.ts";
import { monthRange } from "./monthly.ts";
import { dayOf, dayStartMs, type SnapshotSpec, type Sourced } from "./snapshot.ts";

const DAY = 86_400_000;
const MAX_BEFORE_DAYS = 14;
const MAX_STALE_DAYS = 45;

export interface SnapAiAnswer {
  promptId: string;
  prompt: string;
  platform: PlatformId;
  label: string;
  named: boolean;
  rank: number | null;
  /** What the AI said, cut to a few lines. */
  excerpt: string;
}
export interface SnapAi extends Sourced {
  /** The round's id: its start time in ms (cycleAt in the AI store). */
  roundId: number;
  runs: number;
  /** All platforms together. */
  named: Rate;
  platforms: { platform: PlatformId; label: string; apiAnswer: boolean; named: Rate; cited: Rate; avgRank: number | null }[];
  answers: SnapAiAnswer[];
}

/** The round that stands for the day: see `pickFor` in snapshot.ts (the same rule, over rounds). A half-read round is passed over for a settled one. */
export function pickRound(rows: readonly RunRow[], spec: SnapshotSpec): { cycleAt: number; rows: RunRow[] } | null {
  const cyc = rows.filter((r) => r.kind === "cycle");
  const ats = [...new Set(cyc.map((r) => r.cycleAt))].sort((a, b) => a - b);
  if (!ats.length) return null;
  const settled = (t: number) => !cyc.some((r) => r.cycleAt === t && r.cyclePending);
  let at: number | undefined;
  if (spec.kind === "start") {
    const target = dayStartMs(spec.day);
    const after = ats.filter((t) => t >= target);
    at = after.find(settled) ?? after[0] ?? [...ats].reverse().find((t) => t < target && t >= target - MAX_BEFORE_DAYS * DAY);
  } else {
    const [from, to] = spec.kind === "month" ? [dayStartMs(`${spec.month}-01`), dayStartMs(addDays(monthRange(spec.month).end, 1)) - 1] : [dayStartMs(spec.day) - MAX_STALE_DAYS * DAY, dayStartMs(spec.day) + DAY - 1];
    const inside = ats.filter((t) => t >= from && t <= to);
    at = [...inside].reverse().find(settled) ?? inside[inside.length - 1];
  }
  return at === undefined ? null : { cycleAt: at, rows: cyc.filter((r) => r.cycleAt === at) };
}

const cut = (s: string, n = 320) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n).replace(/\s+\S*$/, "")}…`;
};

/**
 * @param rows        the finished runs, brand checks already left out
 * @param prompts     the client's prompts (id → text)
 * @param excerptOf   the words of one run's answer (a snippet, or the start of the text), or null when it has none stored
 * @param prefer      answers to show first when they exist in this round: the baseline's, so "then" and "now" are the same questions
 */
export function aiSnapshot(
  rows: readonly RunRow[],
  prompts: readonly { id: string; text: string }[],
  spec: SnapshotSpec,
  excerptOf: (runId: string) => string | null,
  prefer: readonly { promptId: string; platform: string }[] = [],
): SnapAi | null {
  const round = pickRound(rows, spec);
  if (!round || !round.rows.length) return null;
  const ids = [...new Set(round.rows.map((r) => r.platform))];
  const platforms = ids.map((platform) => {
    const st = cellStats(round.rows.filter((r) => r.platform === platform));
    return { platform, label: platformOf(platform)?.label ?? platform, apiAnswer: platformOf(platform)?.source === "api", named: st.mentioned, cited: st.cited, avgRank: st.avgRank };
  });
  const all = cellStats(round.rows);
  const text = (id: string) => prompts.find((p) => p.id === id)?.text ?? id;
  // A few answers in the AI's own words: the preferred pairs first, then a spread (per platform: one that named the client, one that didn't).
  const chosen: RunRow[] = [];
  const take = (r: RunRow | undefined) => {
    if (r && !chosen.includes(r) && chosen.length < 8) chosen.push(r);
  };
  for (const p of prefer) take(round.rows.find((r) => r.promptId === p.promptId && r.platform === p.platform && r.sample === 0) ?? round.rows.find((r) => r.promptId === p.promptId && r.platform === p.platform));
  for (const platform of ids) {
    take(round.rows.find((r) => r.platform === platform && r.mentioned));
    take(round.rows.find((r) => r.platform === platform && !r.mentioned));
  }
  const answers = chosen
    .map((r): SnapAiAnswer | null => {
      const ex = excerptOf(r.id);
      return ex ? { promptId: r.promptId, prompt: text(r.promptId), platform: r.platform, label: platformOf(r.platform)?.label ?? r.platform, named: r.mentioned, rank: r.rank, excerpt: cut(ex) } : null;
    })
    .filter((a): a is SnapAiAnswer => !!a);
  return { source: "AI answers (ChatGPT, Gemini, Google's AI) to the questions customers ask", day: dayOf(round.cycleAt), roundId: round.cycleAt, runs: round.rows.length, named: all.mentioned, platforms, answers };
}
