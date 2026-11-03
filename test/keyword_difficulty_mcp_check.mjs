// keyword_difficulty end to end: a REAL server on a throwaway state directory (no DataForSEO or Ahrefs key: nothing can spend), a seeded
// difficulty store, and a real MCP client reading it, pricing a pull (a dry run) and being refused a confirmed pull with no key.
// Run: node test/keyword_difficulty_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createDifficultyStore } from "../server/keywordDifficulty.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const now = Date.now();
const P = { id: "p-kd", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1 };
const kw = (query) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1 });
const plan = (value) => ({ id: `g-${value}`, projectId: P.id, kind: "keyword", value, priority: "medium", status: "todo", targetPosition: 3, createdAt: 1, updatedAt: 1 });

const srv = await startThrowawayServer({
  password: "difficulty check",
  async beforeStart(stateDir) {
    const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    createDifficultyStore(store.db).put(P.id, [{ keyword: "ceramic coating naples", difficulty: 52 }, { keyword: "window tint naples", difficulty: 21 }, { keyword: "ppf naples", difficulty: 71 }], { source: "dataforseo", at: now - 5 * 86_400_000 });
    store.close();
  },
});
let client;
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 300)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return body;
}
const stored = async () => (await srv.app("GET", `/api/market/difficulty?client=${P.id}`)).body.rows.length;

async function main() {
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [kw("window tint naples")], gamePlanItem: [plan("ceramic coating naples"), plan("ppf naples"), plan("boat detailing naples")], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "difficulty check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "difficulty-check", version: "1" });
  await client.connect(b);
  assert.ok((await client.listTools()).tools.some((t) => t.name === "keyword_difficulty"));

  const r = await call("keyword_difficulty");
  assert.equal(r.count, 4, "the Game Plan's keywords and the tracked ones, once each");
  assert.deepEqual(r.keywords.map((k) => [k.keyword, k.difficulty, k.word]), [["ppf naples", 71, "hard"], ["ceramic coating naples", 52, "medium"], ["window tint naples", 21, "easy"], ["boat detailing naples", null, null]]);
  assert.equal(r.keywords[0].source, "dataforseo");
  assert.ok(r.keywords[0].readAt, "the day it was read");
  assert.equal(r.notRead, 1);
  assert.match(r.next, /pull: true/);
  assert.equal(r.reuseDays, 30);
  log("  ok: reads what is stored for the Game Plan and tracked keywords: number, word, source, day; one not read yet");

  const some = await call("keyword_difficulty", { keywords: ["PPF  Naples"] });
  assert.equal(some.count, 1);
  assert.equal(some.keywords[0].difficulty, 71);
  log("  ok: a keyword asked for is matched like the app does (case, spaces)");

  const dry = await call("keyword_difficulty", { pull: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.equal(dry.plan.due, 1, "only the one with no number is due: the others were read 5 days ago");
  assert.equal(dry.plan.reused, 3);
  assert.equal(dry.plan.estimate.dataforseoUsd, 0.0121);
  assert.match(dry.summary, /1 of 4 keyword\(s\) to read from dataforseo: about \$0\.012/);
  const ah = await call("keyword_difficulty", { pull: true, source: "ahrefs" });
  assert.equal(ah.plan.due, 4, "another source reads them all");
  assert.equal(ah.plan.estimate.ahrefsUnits, 50, "11 units a keyword: 44, at least 50 a request");
  const forced = await call("keyword_difficulty", { pull: true, force: true });
  assert.equal(forced.plan.due, 4);
  assert.equal(await stored(), 3, "a dry run writes nothing");
  log("  ok: pull without confirm is a dry run: what is due, the price, what is reused; nothing written");

  const quote = await call("keyword_difficulty", { pull: true });
  assert.ok(quote.confirmToken, "the dry run carries the server's signed quote");
  assert.equal((await call("keyword_difficulty", { pull: true, confirm: true })).dryRun, true, "confirm: true without the token only answers with the quote");
  const spent = await call("keyword_difficulty", { pull: true, confirm: true, confirmToken: quote.confirmToken }, { expectError: true });
  assert.match(JSON.stringify(spent), /No DataForSEO login|No Ahrefs API key/);
  assert.equal(await stored(), 3, "no key saved: nothing called, nothing written");
  const dryConfirm = await call("keyword_difficulty", { pull: true, confirm: true, dryRun: true });
  assert.equal(dryConfirm.dryRun, true, "dryRun wins over confirm");
  log("  ok: a confirmed pull on a server with no key is refused plainly; dryRun wins over confirm");
}

main()
  .then(async () => {
    log("\nkeyword difficulty MCP check: passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 200).unref();
  });
