// Real SQLite -> read-only collector/API: missing answers remain visible but never become misses.
import assert from "node:assert/strict";
import { openAiStore } from "../server/aiStore.mjs";
import { keywordBoardFor } from "../server/aiKeywords.mjs";
import { createAiApi } from "../server/aiApi.mjs";

const opened = await openAiStore(":memory:");
assert.equal(opened.ok, true);
const store = opened.store;
try {
  const at = Date.parse("2026-10-20T12:00:00Z");
  const query = "window tint near me";
  const project = { id: "c", name: "Fixture shop", client: "https://fixture.example/", aiPrompts: [{ id: "q", text: "Who installs window tint nearby?", kind: "commercial" }] };
  const runs = [];
  for (const kind of ["question", "keyword"]) for (const status of ["done", "error", "no-answer", "unread", "queued", "posted"]) {
    runs.push({ id: `${kind}-${status}`, client: project.id, promptId: kind === "keyword" ? `kw:${query}` : "q", promptText: kind === "keyword" ? query : project.aiPrompts[0].text, promptKind: kind === "keyword" ? "keyword" : "commercial", platform: "chatgpt", sample: runs.length + 1, kind: status === "done" ? "cycle" : "manual", cycleAt: at });
  }
  store.addRuns(runs, at);
  for (const r of runs) {
    if (r.id.endsWith("-done")) store.complete(r.id, { analysis: { mentioned: true, rank: 1, cited: true, citedUrls: ["https://fixture.example/"], competitors: [], named: [] }, parsed: { text: "Fixture shop installs window tint.", sources: [], fanOut: [] } }, at + 1);
    else if (r.id.endsWith("-error")) store.markError(r.id, "Stored provider failure", at + 2);
    else if (r.id.endsWith("-no-answer")) store.markNoAnswer(r.id, "Stored empty answer", {}, at + 3);
    else if (r.id.endsWith("-unread")) store.db.prepare("UPDATE ai_run SET status = 'unread', done_at = ?, error = ? WHERE id = ?").run(at + 4, "Stored unread answer", r.id);
    else if (r.id.endsWith("-posted")) store.markPosted(r.id, { taskId: "already-stored", endpoint: "stored-only" }, at + 5);
  }
  // Other clients, outside-window rows and keyword runs never enter question attempts.
  store.addRuns([{ ...runs[0], id: "other-client", client: "other" }], at);
  store.addRuns([{ ...runs[0], id: "old-queued" }], at - 200 * 86_400_000);
  const window = { from: at - 1, to: at + 10 };
  assert.equal(store.rows(project.id, window).length, 1);
  assert.equal(store.keywordRows(project.id, window).length, 1);
  assert.equal(store.rows(project.id, window)[0].promptText, project.aiPrompts[0].text, "original stored prompt wording survives the report read");
  assert.equal(store.rows(project.id, window)[0].promptKind, "commercial");
  const attempts = store.keywordAttempts(project.id, window);
  assert.deepEqual(attempts.map(r => r.status).sort(), ["error", "no-answer", "posted", "queued", "unread"]);
  assert.ok(attempts.every(r => r.keyword === query && r.promptText === query && !r.mentioned && r.citedUrls.length === 0));
  assert.equal(attempts.find(r => r.status === "queued").at, at, "pending timestamp is its stored creation, not the report build time");
  assert.equal(attempts.find(r => r.status === "posted").at, at + 5);
  assert.equal(store.questionAttempts(project.id, window).length, 5);
  assert.equal(store.questionAttempts(project.id, { ...window, platform: "gemini" }).length, 0);
  assert.equal(store.keywordAttempts(project.id, { ...window, promptId: "q" }).length, 0);

  const beforeCount = store.db.prepare("SELECT COUNT(*) AS n FROM ai_run").get().n;
  const collected = keywordBoardFor({ project, tracked: [{ query, status: "active" }], aiStore: store, at: at + 10, since: at - 1 });
  assert.equal(collected.runs.length, 6, "actual stored unsuccessful and pending keyword attempts reach the pure board");
  assert.deepEqual(collected.board.rows[0].samples.named, { hits: 1, of: 1 }, "only the readable answer enters sample denominator");
  assert.deepEqual(collected.board.named, { hits: 1, of: 1 }, "failed and empty answers never count as an unmentioned answer");
  assert.deepEqual(collected.board.rows[0].samples.unavailableByState, { failed: 1, unread: 1, noAnswer: 1, queued: 1, posted: 1 }, "every stored missing-answer state survives source collection outside the readable denominator");
  assert.equal(collected.board.rows[0].answerState, "posted", "the newest stored attempt determines the row's status");
  assert.match(collected.board.rows[0].answerReason, /awaiting its result/);
  assert.equal(collected.runs.find(r => r.status === "unread").error, "Stored unread answer");
  const emptyOnly = keywordBoardFor({ project, tracked: [{ query, status: "active" }], aiStore: { keywordRows: () => [], keywordAttempts: () => attempts.filter(r => r.status === "no-answer") }, at: at + 10, since: at - 1 });
  assert.equal(emptyOnly.board.named.of, 0);
  assert.equal(emptyOnly.board.rows[0].answerState, "no-answer");
  assert.equal(emptyOnly.board.rows[0].answerReason, "Stored empty answer");

  let response;
  const api = createAiApi({ store, scheduler: new Proxy({}, { get() { throw new Error("No scheduling or provider calls are allowed in this test"); } }), vault: { read: async () => ({ tables: { project: [project], trackedKeyword: [] } }) }, sendJson(_res, status, body) { response = { status, body }; }, now: () => at + 10 });
  assert.equal(await api.handle({ method: "GET" }, {}, new URL("http://fixture.invalid/api/ai/report?client=c&month=2026-10")), true);
  assert.equal(response.status, 200);
  assert.equal(response.body.part.runs, 1);
  assert.equal(response.body.part.unread, 5, "stored question failures, no-answer, unread and pending attempts reach only the report's unread count");
  assert.deepEqual(response.body.part.platforms[0].named, { hits: 1, of: 1 });
  assert.equal(store.rows(project.id, window).length, 1, "ordinary metric reads remain done-only");
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM ai_run").get().n, beforeCount, "all report collection is read-only");
  console.log("Stored AI attempts: SQLite reader, keyword collector and monthly question API preserve unread/error/no-answer evidence and readable-only denominators PASS");
} finally {
  store.db.close();
}
