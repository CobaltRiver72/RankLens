// ---------------------------------------------------------------------------
// The AI rounds a client has (FIX 21): per AI tool, each round ("cycle") of runs with its dates, how many prompts and answers it holds and whether it is FULL.
// A report must use the newest FULL round of its month: an early or half-read round (a restart cut it short, a tool failed, answers still to come)
// shows a few prompts and reads like a lower score. One definition of "full", here, for the read tool (ai_cycles), the checks and the report picking its round.
//
//   a round = the runs of one tool that share a cycle time (ai_run.cycle_at) and kind (cycle = the scheduled round, daily, manual), for the client's prompts or
//             for its keywords (prompt kind "keyword") apart.
//   FULL    = nothing still waiting (queued or posted), no run failed or unread, every run answered, AND it asked as many prompts as the biggest round that tool
//             has in the period read (so a round that planned only 3 of 12 prompts is not full even if all 3 answered).
//
// Pure: the server, the MCP and the tests load it.
// ---------------------------------------------------------------------------

export interface CycleRun {
  platform: string;
  /** ai_run.cycle_at (ms). */
  cycleAt: number;
  /** cycle | daily | manual. */
  kind: string;
  promptId: string;
  /** "keyword" for a tracked keyword's run, else the prompt's kind. */
  promptKind?: string | null;
  /** queued | posted | done | error (or failed / unread / no-answer). */
  status: string;
  createdAt: number;
  doneAt?: number | null;
}

export interface CycleSummary {
  /** `${platform}|${kind}|${scope}|${cycleAt}`: stable, usable to name the round. */
  cycleId: string;
  platform: string;
  kind: string;
  /** "prompts" (the client's saved prompts) or "keywords" (its tracked keywords asked as typed). */
  scope: "prompts" | "keywords";
  cycleAt: number;
  /** The day of the cycle time (UTC), yyyy-mm-dd. */
  cycleDay: string;
  /** When the first run of the round was queued, and when the last answer arrived. */
  firstRunAt: number;
  lastAnswerAt: number | null;
  promptsAsked: number;
  promptsAnswered: number;
  runs: number;
  answers: number;
  waiting: number;
  failed: number;
  full: boolean;
  /** Why it is not full, in words; null when it is. */
  notFullBecause: string | null;
}

const WAITING = new Set(["queued", "posted"]);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The rounds in `runs`, per tool, oldest first within a tool, with the full test applied over the whole list. */
export function summarizeCycles(runs: readonly CycleRun[]): CycleSummary[] {
  const groups = new Map<string, CycleRun[]>();
  for (const r of runs) {
    const scope = r.promptKind === "keyword" ? "keywords" : "prompts";
    const key = `${r.platform}|${r.kind}|${scope}|${r.cycleAt}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const rows = [...groups.entries()].map(([cycleId, list]) => {
    const first = list[0];
    const scope: "prompts" | "keywords" = first.promptKind === "keyword" ? "keywords" : "prompts";
    const asked = new Set(list.map((r) => r.promptId));
    const answeredIds = new Set(list.filter((r) => r.status === "done").map((r) => r.promptId));
    const answers = list.filter((r) => r.status === "done").length;
    const waiting = list.filter((r) => WAITING.has(r.status)).length;
    const failed = list.length - answers - waiting;
    const doneAt = list.map((r) => r.doneAt ?? 0).filter((n) => n > 0);
    return {
      cycleId,
      platform: first.platform,
      kind: first.kind,
      scope,
      cycleAt: first.cycleAt,
      cycleDay: day(first.cycleAt),
      firstRunAt: Math.min(...list.map((r) => r.createdAt)),
      lastAnswerAt: doneAt.length ? Math.max(...doneAt) : null,
      promptsAsked: asked.size,
      promptsAnswered: answeredIds.size,
      runs: list.length,
      answers,
      waiting,
      failed,
      full: false,
      notFullBecause: null as string | null,
    };
  });
  // The biggest round of each tool (and scope, and kind) in the list is what "all the prompts" means for it.
  const biggest = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.platform}|${r.kind}|${r.scope}`;
    biggest.set(k, Math.max(biggest.get(k) ?? 0, r.promptsAsked));
  }
  for (const r of rows) {
    const most = biggest.get(`${r.platform}|${r.kind}|${r.scope}`) ?? r.promptsAsked;
    const why: string[] = [];
    if (r.waiting) why.push(`${r.waiting} run${r.waiting === 1 ? " is" : "s are"} still waiting for an answer`);
    if (r.failed) why.push(`${r.failed} run${r.failed === 1 ? "" : "s"} failed or came back unread`);
    if (r.promptsAsked < most) why.push(`it asked ${r.promptsAsked} of the ${most} prompts this tool's biggest round asked`);
    r.full = why.length === 0;
    r.notFullBecause = why.length ? why.join("; ") : null;
  }
  return rows.sort((a, b) => a.platform.localeCompare(b.platform) || a.scope.localeCompare(b.scope) || a.cycleAt - b.cycleAt);
}

/**
 * What a report can use when a tool has NO full round in the period (newestFullCycles gives it nothing): the scheduled round with the most prompts answered
 * (the newest of equals). Not full: say so wherever it is used.
 */
export function bestAvailableCycles(cycles: readonly CycleSummary[]): CycleSummary[] {
  const full = new Set(newestFullCycles(cycles).map((c) => `${c.platform}|${c.scope}`));
  const by = new Map<string, CycleSummary>();
  for (const c of cycles) {
    if (c.kind !== "cycle" || full.has(`${c.platform}|${c.scope}`)) continue;
    const k = `${c.platform}|${c.scope}`;
    const cur = by.get(k);
    if (!cur || c.promptsAnswered > cur.promptsAnswered || (c.promptsAnswered === cur.promptsAnswered && c.cycleAt > cur.cycleAt)) by.set(k, c);
  }
  return [...by.values()].sort((a, b) => a.platform.localeCompare(b.platform) || a.scope.localeCompare(b.scope));
}

/** The newest FULL round of each tool and scope among `cycles` (kind "cycle" only): the round a monthly report should read. */
export function newestFullCycles(cycles: readonly CycleSummary[]): CycleSummary[] {
  const by = new Map<string, CycleSummary>();
  for (const c of cycles) {
    if (!c.full || c.kind !== "cycle") continue;
    const k = `${c.platform}|${c.scope}`;
    const cur = by.get(k);
    if (!cur || c.cycleAt > cur.cycleAt) by.set(k, c);
  }
  return [...by.values()].sort((a, b) => a.platform.localeCompare(b.platform) || a.scope.localeCompare(b.scope));
}
