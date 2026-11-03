// What is going on right now (2026-10-19: "I said Claude please set up the tracking for Precision and there's no way I can see what is
// being set up or in progress… maybe a progress bar or circle where I can see something is going on"). One read for the top bar's
// activity circle:
// - running: the Google checks a run is collecting (rankScheduler progress: N of M), and every paid run still open in the spend ledger
//   (Check now, a map grid scan, Claude's tools, the schedule), with its checks so far and what they cost, for every client;
// - claude: what Claude changed for this client in the last 30 minutes (the change Log, who = claude).
// Read only. A run left open by a restart is not "running" forever: an open run whose last call was over 15 minutes ago (or that made
// none in 15 minutes), or any open run after 3 hours, is left out. A run row keeps its calls and cost only when it ends, so an open
// run's are counted from the calls written down so far (the ledger's openProgress).
//
// GET /api/activity/now?client=<project id>

const STALE_QUIET_MS = 15 * 60_000;
const STALE_ANY_MS = 3 * 3_600_000;
const CLAUDE_WINDOW_MS = 30 * 60_000;

/** The runs still going: open, not over 3 hours old, and not quiet for 15 minutes (a restart leaves its run open). Pure, for the test.
 *  `progress`: run id → { calls, charged, lastAt } as written down so far; without it a run's own calls and start time are judged. */
export function openRuns(runs, now, progress) {
  return runs
    .filter((r) => {
      if (r.endedAt != null || now - r.startedAt >= STALE_ANY_MS) return false;
      const p = progress?.get(r.id);
      return now - (p?.lastAt ?? r.startedAt) < STALE_QUIET_MS;
    })
    .map((r) => {
      const p = progress?.get(r.id);
      return p ? { ...r, calls: p.calls, charged: p.charged } : r;
    });
}

/** Claude's changes in the window, newest first. Pure, for the test. */
export function recentClaude(entries, now) {
  return entries.filter((e) => e.who === "claude" && !e.dayOnly && now - e.at < CLAUDE_WINDOW_MS && e.at <= now + 60_000).sort((a, b) => b.at - a.at);
}

export function createActivityApi({ ledger, scheduler, changeLog, names, sendJson, serpJobs = () => null, now = () => Date.now() }) {
  async function read(client) {
    const t = now();
    const nameOf = await names().catch(() => new Map());
    const running = [];
    // The Google checks being collected (the progress the SERP Tracker's Check now shows), per client.
    for (const p of scheduler()?.progressAll?.() ?? []) {
      if (p.done) continue;
      running.push({ kind: "rank", client: p.client, clientName: nameOf.get(p.client) ?? null, label: "Google checks", startedAt: p.startedAt, progress: { done: p.answered ?? 0, total: p.total ?? 0 } }); // a failed answer is an answer: `failed` is a subset of `answered`
    }
    // Google checks a person or Claude started (server/serpJobs.mjs) that DataForSEO has and whose answer is not stored yet: listed by client and keyword, so a
    // reload does not leave a paid check nobody can see (2026-11-03, Tint Pros Fresno).
    const jobLabels = [];
    for (const j of serpJobs()?.list?.() ?? []) {
      const open = j.entries.filter((e) => e.status === "posted" || e.status === "queued" || e.status === "posting");
      if (!open.length || t - j.startedAt >= STALE_ANY_MS) continue;
      const keywords = [...new Set(open.map((e) => e.keyword))];
      const places = [...new Set(open.map((e) => String(e.location).split(",")[0]))];
      const devices = [...new Set(open.map((e) => e.device))];
      jobLabels.push({ label: j.label, at: j.startedAt });
      running.push({ kind: "check", client: j.client, clientName: nameOf.get(j.client) ?? null, label: String(j.action || "Google check"), source: j.source, startedAt: j.startedAt, jobId: j.id, keywords: keywords.slice(0, 5), keywordCount: keywords.length, place: places.length === 1 ? places[0] : `${places.length} places`, device: devices.length === 1 ? devices[0] : "both", depth: j.depth, progress: { done: j.entries.length - open.length, total: j.entries.length } });
    }
    const l = ledger();
    if (l) {
      const open = l.runs({ from: t - STALE_ANY_MS, limit: 200 }).filter((r) => r.endedAt == null);
      for (const r of openRuns(open, t, l.openProgress?.(open.map((x) => x.id)))) {
        // A run for every client is recorded under "agency": no client.
        const client = r.client && r.client !== "agency" ? r.client : null;
        // The rank pass already shows above with its progress: the same work is not listed twice (its run carries no feature, only its label).
        const rankPass = r.feature === "google-check" || /^(scheduled )?rank checks/i.test(r.label ?? "");
        if (rankPass && running.some((x) => x.kind === "rank" && (x.client === client || !client))) continue;
        if (jobLabels.some((x) => x.label === r.label && Math.abs(x.at - r.startedAt) < 120_000)) continue; // listed above, with its keywords
        running.push({ kind: "run", client, clientName: client ? (nameOf.get(client) ?? null) : null, label: r.label, source: r.source, startedAt: r.startedAt, checks: r.calls, charged: +Number(r.charged || 0).toFixed(4) });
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
