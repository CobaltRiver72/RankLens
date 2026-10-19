// What is going on right now (2026-10-19: "I said Claude please set up the tracking for Precision and there's no way I can see what is
// being set up or in progress… maybe a progress bar or circle where I can see something is going on"). One read for the top bar's
// activity circle:
// - running: the Google checks a run is collecting (rankScheduler progress: N of M), and every paid run still open in the spend ledger
//   (Check now, a map grid scan, Claude's tools, the schedule), with its checks so far and what they cost, for every client;
// - claude: what Claude changed for this client in the last 30 minutes (the change Log, who = claude).
// Read only. A run left open by a restart is not "running" forever: an open run with no checks after 10 minutes, or any open run
// after 3 hours, is left out.
//
// GET /api/activity/now?client=<project id>

const STALE_EMPTY_MS = 10 * 60_000;
const STALE_ANY_MS = 3 * 3_600_000;
const CLAUDE_WINDOW_MS = 30 * 60_000;

/** The runs still going: open, and not left over from a restart. Pure, for the test. */
export function openRuns(runs, now) {
  return runs.filter((r) => r.endedAt == null && now - r.startedAt < STALE_ANY_MS && (r.calls > 0 || now - r.startedAt < STALE_EMPTY_MS));
}

/** Claude's changes in the window, newest first. Pure, for the test. */
export function recentClaude(entries, now) {
  return entries.filter((e) => e.who === "claude" && !e.dayOnly && now - e.at < CLAUDE_WINDOW_MS && e.at <= now + 60_000).sort((a, b) => b.at - a.at);
}

export function createActivityApi({ ledger, scheduler, changeLog, names, sendJson, now = () => Date.now() }) {
  async function read(client) {
    const t = now();
    const nameOf = await names().catch(() => new Map());
    const running = [];
    // The Google checks being collected (the progress the SERP Tracker's Check now shows), per client.
    for (const p of scheduler()?.progressAll?.() ?? []) {
      if (p.done) continue;
      running.push({ kind: "rank", client: p.client, clientName: nameOf.get(p.client) ?? null, label: "Google checks", startedAt: p.startedAt, progress: { done: (p.answered ?? 0) + (p.failed ?? 0), total: p.total ?? 0 } });
    }
    const l = ledger();
    if (l) {
      for (const r of openRuns(l.runs({ from: t - STALE_ANY_MS, limit: 200 }), t)) {
        // The rank pass already shows above with its progress: the same work is not listed twice.
        if (r.feature === "google-check" && running.some((x) => x.kind === "rank" && (x.client === r.client || !r.client))) continue;
        running.push({ kind: "run", client: r.client ?? null, clientName: r.client ? (nameOf.get(r.client) ?? null) : null, label: r.label, source: r.source, startedAt: r.startedAt, checks: r.calls, charged: +Number(r.charged || 0).toFixed(4) });
      }
    }
    running.sort((a, b) => (a.client === client ? -1 : 0) - (b.client === client ? -1 : 0) || b.startedAt - a.startedAt);

    let claude = { count: 0, lastAt: null, items: [] };
    const cl = client ? await changeLog() : null;
    if (cl) {
      const day = new Date(t - CLAUDE_WINDOW_MS - 86_400_000).toISOString().slice(0, 10);
      const out = await cl.read(client, { who: "claude", from: day, limit: 50, results: false }).catch(() => null);
      const recent = recentClaude(out?.entries ?? [], t);
      claude = { count: recent.reduce((n, e) => n + (e.count ?? 1), 0), lastAt: recent[0]?.at ?? null, items: recent.slice(0, 8).map((e) => ({ at: e.at, title: e.title, kind: e.kind, ...(e.count > 1 ? { count: e.count } : {}) })) };
    }
    return { ok: true, now: t, running, claude };
  }

  return {
    read,
    async handle(req, res, url) {
      if (req.method !== "GET" || url.pathname !== "/api/activity/now") return false;
      const client = url.searchParams.get("client") || null;
      sendJson(res, 200, await read(client));
      return true;
    },
  };
}
