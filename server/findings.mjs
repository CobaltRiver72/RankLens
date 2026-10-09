// ---------------------------------------------------------------------------
// LinkMap's findings into RankLens Issues (docs/LINKMAP-API-CONTRACT.md §12, docs/ISSUES-HISTORY-PLAN.md §7).
//
//   POST /api/v1/clients/:id/findings   (scope results; routes in lmApi.mjs)   one batch per usable crawl, idempotent per crawl.snapshotId
//   GET  /api/v1/clients/:id/findings   (scope read)                           each crawl-found issue's rule, status, fixedOn, set-aside
//
// The rules are src/lib/issues/findings.ts (pure, each with its own test). This file reads the vault's issue table, asks the plan what to write,
// and writes it through the server's own patch path (so the issue history records every change, with the actor "linkmap"), then keeps the crawl
// (a re-post replays its answer) and each issue's affected pages (up to 200: in the history store's SQLite file, not in the vault) beside it.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { crawlDayOf, findingsReadBack, parseFindings, planFindings } from "../src/lib/issues/findings.ts";

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: object[], base: number): Promise<{ ok: boolean, status: number }> },
 *   history: () => any,                 // the history store (historyStore.mjs), or null while it is starting
 *   now?: () => number,
 * }} o
 */
export function createFindings({ vault, history, now = Date.now }) {
  // One post at a time: two posts for the same client would each plan from the same rows.
  let chain = Promise.resolve();
  const one = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  async function post(project, body) {
    const store = history();
    if (!store) throw bad(503, "history-starting", "The issue history is still starting: try again in a moment.");
    const { crawl, groups, ignored } = parseFindings(body, now());
    const done = store.crawl(project.id, crawl.snapshotId);
    // A crawl already taken is not applied again: its answer is replayed.
    if (done) return { ...done.reply, crawl: { snapshotId: crawl.snapshotId }, replayed: true };
    for (let attempt = 0; attempt < 4; attempt++) {
      const snap = await vault.read(["issue"]);
      if (!snap) throw bad(503, "no-vault", "The vault isn't readable right now.");
      const existing = (snap.tables.issue || []).filter((i) => i && i.projectId === project.id && i.rule);
      const plan = planFindings({
        projectId: project.id,
        crawl,
        groups,
        parsedIgnored: ignored,
        existing,
        prevCompletePages: store.prevCompletePages(project.id, crawl.crawledAt - 1),
        newestCrawlAt: store.newestCrawlAt(project.id),
        now: now(),
      });
      if (plan.rows.length) {
        const res = await vault.patch(
          plan.rows.map((row) => ({ op: "put", table: "issue", keyPath: "id", row })),
          snap.mtimeMs,
        );
        if (!res.ok) {
          if (res.status === 412) continue; // the vault changed under us: read it again and plan again
          throw bad(503, "vault-write-failed", `The issues could not be written (HTTP ${res.status}). Nothing was changed: post the crawl again.`);
        }
      }
      // The vault write landed. The rest is kept beside it; a failure here is logged, never undoes what was written (a re-post replays nothing, so
      // the pages are written first, then the crawl, which is what makes the post "taken").
      const t = now();
      if (plan.foundAgain.length) {
        store.addEvents(plan.foundAgain.map((f) => ({ id: crypto.randomUUID(), issueId: f.issueId, client: project.id, at: t, day: crawlDayOf(t), who: "linkmap", kind: "found-again", field: null, before: null, after: null, note: f.note, source: "mcp" })));
      }
      for (const [issueId, p] of plan.pages) store.setPages(issueId, { client: project.id, snapshotId: crawl.snapshotId, crawledAt: crawl.crawledAt, total: p.total, fix: p.fix, items: p.items });
      const reply = { ok: true, ...plan.reply };
      store.addCrawl(project.id, crawl, reply, t);
      return { ...reply, crawl: { snapshotId: crawl.snapshotId } };
    }
    throw bad(503, "vault-busy", "The vault kept changing while the findings were written. Nothing was changed: post the crawl again.");
  }

  async function read(project) {
    const snap = await vault.read(["issue"]);
    return findingsReadBack((snap?.tables.issue || []).filter((i) => i && i.projectId === project.id));
  }

  return { post: (project, body) => one(() => post(project, body)), read };
}
