// The Work Plan due day and the all-clients read, end to end: a REAL server on a throwaway state directory, a real MCP client.
// Nothing real is read. Run: node test/work_across_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "work across check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-workacross-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;



// --- server, browser, MCP ----------------------------------------------------------
let child;
let serverLog = "";
async function startServer() {
  child = spawn(process.execPath, [path.join(REPO, "server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
      RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      RANKLENS_STATE_DIR: stateDir,
      RANKLENS_VAULT_DIR: "",
      RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
      PUBLIC_BASE_URL: "",
      RANKLENS_TRUSTED_PROXIES: "0",
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
      RANKLENS_GSC_INGEST: "0",
      RANKLENS_PLACEMENT_MONITOR: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (serverLog += c));
  child.stderr.on("data", (c) => (serverLog += c));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start:\n" + serverLog);
}
let cookie;
async function browserLogin() {
  const res = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD }), redirect: "manual" });
  cookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
const realFetch = globalThis.fetch;
async function browserPut(data) {
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { cookie, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts) }, body: zlib.gzipSync(JSON.stringify(data)) });
  return { status: r.status, body: await r.json() };
}
async function vaultTable(name) {
  const r = await realFetch(`${base}/__vault/tables?names=${name}`, { headers: { cookie } });
  return (await r.json()).tables[name] ?? [];
}
async function rawPatch(ops) {
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie } })).json();
  const r = await realFetch(`${base}/__vault/patch`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs) }, body: JSON.stringify({ ops }) });
  return { status: r.status, body: await r.json() };
}

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const pr = await import("../mcp/tools/pr.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "pr-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (VERBOSE) log(`\n→ ${name} ${JSON.stringify(args).slice(0, 300)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}

const A = { id: "p-a", name: "Alpha Detailing", client: "https://alpha.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const B = { id: "p-b", name: "Bravo Tint", client: "https://bravo.invalid/", createdAt: 2, updatedAt: 2, ...UNLOCKED };
const T = { id: "p-t", name: "Trashed Garage", client: "https://trashed.invalid/", createdAt: 3, updatedAt: 3, trashedAt: 5 };
const TODAY = "2026-10-14"; // a Wednesday; the all-clients read is told this so the groups do not depend on the real date

async function main() {
  await startServer();
  await browserLogin();
  // The trashed client's work is seeded directly: since audit fix #67 the MCP refuses to write for a client in the trash.
  const trashedWork = { id: "wi|trashed", projectId: T.id, area: "onpage", kind: "schema", title: "Trashed client's work", subjectKind: "site", status: "planned", priority: "medium", plannedFor: "2026-10", dueOn: "2026-10-01", createdAt: 1, updatedAt: 1 };
  const seeded = await browserPut({ project: [A, B, T], workItem: [trashedWork], annotation: [], linkPlanItem: [], prRelease: [], syndication: [], playbook: [], gamePlanItem: [], trackedKeyword: [], linkVendor: [], linkBudget: [], googleUpdate: [], issue: [], "~tombstones": [] });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await connectMcp();
  const tools = (await client.listTools()).tools;
  assert.ok(tools.some((t) => t.name === "work_across_clients"));
  const upd = tools.find((t) => t.name === "update_work_item").inputSchema.properties;
  assert.ok(upd.dueOn && upd.priority, "update_work_item takes dueOn");
  assert.ok(tools.find((t) => t.name === "create_work_item").inputSchema.properties.dueOn);
  assert.ok(tools.find((t) => t.name === "bulk_create_work_items").inputSchema.properties.items.items.properties.dueOn);
  const lw = tools.find((t) => t.name === "list_work_items").inputSchema.properties;
  assert.ok(lw.priority && lw.dueBefore, "list_work_items filters by priority and dueBefore");

  // --- the due day on create ------------------------------------------------------------
  const mk = async (project, over) => (await call("create_work_item", { project, ...over })).item;
  const a1 = await mk(A.id, { kind: "schema", title: "Late by day", plannedFor: "2026-10", dueOn: "2026-10-10", priority: "low" });
  assert.equal(a1.dueOn, "2026-10-10");
  assert.equal(a1.plannedFor, "2026-10");
  const a2 = await mk(A.id, { kind: "title-meta", title: "Only a due day", dueOn: "2026-11-03" });
  assert.equal(a2.plannedFor, "2026-11", "a due day alone sets the month");
  const bad = await call("create_work_item", { project: A.id, kind: "schema", plannedFor: "2026-10", dueOn: "2026-11-02" }, { expectError: true });
  assert.match(JSON.stringify(bad), /not inside the planned month/);
  await call("create_work_item", { project: A.id, kind: "schema", dueOn: "2026-02-30" }, { expectError: true });
  const dis = await call("create_work_item", { project: A.id, kind: "disavow" }, { expectError: true });
  assert.match(JSON.stringify(dis), /received .disavow/);
  log("  ok: create_work_item takes dueOn; a day outside the month, a day that is not a date and disavow are refused");

  // --- bulk, and the other clients' work -------------------------------------------------
  const bulk = await call("bulk_create_work_items", {
    items: [
      { project: A.id, kind: "copy", title: "Due today", plannedFor: "2026-10", dueOn: TODAY, priority: "high", dedupeKey: "t-today" },
      { project: A.id, kind: "faq", title: "This week", plannedFor: "2026-10", dueOn: "2026-10-16" },
      { project: A.id, kind: "blog", title: "Later, no day", plannedFor: "2026-10" },
      { project: B.id, kind: "schema", title: "Bravo earlier month", plannedFor: "2026-09", priority: "high" },
      { project: B.id, kind: "gmb-post", title: "Bravo Sunday", plannedFor: "2026-10", dueOn: "2026-10-18", status: "doing" },
      { project: B.id, kind: "gmb-photos", title: "Bravo next Monday", plannedFor: "2026-10", dueOn: "2026-10-19" },
      { project: B.id, kind: "pr", title: "Bravo finished", plannedFor: "2026-10", status: "done", doneOn: "2026-10-02" },
    ],
  });
  assert.equal(bulk.items.length, 7);
  assert.equal(bulk.items[0].dueOn, TODAY);
  log("  ok: bulk_create_work_items takes dueOn per item");

  // --- update: set, move, clear ----------------------------------------------------------
  const u1 = (await call("update_work_item", { id: a1.id, dueOn: "2026-10-30" })).item;
  assert.equal(u1.dueOn, "2026-10-30");
  await call("update_work_item", { id: a1.id, dueOn: "2026-11-01" }, { expectError: true });
  const moved = (await call("update_work_item", { id: a1.id, plannedFor: "2026-11" })).item;
  assert.equal(moved.dueOn, null, "moved to another month: the old day is dropped");
  const movedWith = (await call("update_work_item", { id: a1.id, plannedFor: "2026-10", dueOn: "2026-10-10" })).item;
  assert.equal(movedWith.dueOn, "2026-10-10");
  const cleared = (await call("update_work_item", { id: a1.id, dueOn: null })).item;
  assert.equal(cleared.dueOn, null);
  assert.equal(cleared.plannedFor, "2026-10");
  await call("update_work_item", { id: a1.id, dueOn: "2026-10-10" });
  const stored = (await vaultTable("workItem")).find((w) => w.id === a1.id);
  assert.equal(stored.dueOn, "2026-10-10");
  log("  ok: update_work_item sets, moves (dropping the old day unless a new one comes with it) and clears (null) the due day");

  // --- list_work_items ---------------------------------------------------------------------
  const all = await call("list_work_items", { project: A.id });
  assert.ok(all.rows.every((i) => "dueOn" in i), "every item carries dueOn");
  const hi = await call("list_work_items", { project: A.id, priority: "high" });
  assert.deepEqual(hi.rows.map((i) => i.title), ["Due today"]);
  const before = await call("list_work_items", { project: A.id, dueBefore: "2026-10-15" });
  assert.deepEqual(before.rows.map((i) => i.title).sort(), ["Due today", "Late by day"], "due before the 15th: those with a day by then (items with no day count as the month's last day)");
  const beforeNov = await call("list_work_items", { project: A.id, dueBefore: "2026-11-01" });
  assert.equal(beforeNov.rows.length, 4, "the undated one counts as due on Oct 31");
  // overdue by the day, whatever today is: a day long gone in a month long gone, and a day still ahead
  await mk(A.id, { kind: "speed", title: "Gone", plannedFor: "2026-01", dueOn: "2026-01-05" });
  const od = await call("list_work_items", { project: A.id, overdue: true });
  assert.ok(od.rows.some((i) => i.title === "Gone" && i.overdue));
  assert.ok(!od.rows.some((i) => i.title === "Only a due day"), "a day in a future month is not overdue");
  log("  ok: list_work_items returns dueOn and filters by priority and dueBefore");

  // --- work_plan (the older read) shows the day ---------------------------------------------
  const wp = await call("work_plan", { project: A.id });
  const rows = Object.values(wp.byMonth).flat();
  assert.equal(rows.find((r) => r.title === "Due today").dueOn, TODAY);

  // --- work_across_clients -------------------------------------------------------------------
  const x = await call("work_across_clients", { month: "2026-10", today: TODAY });
  assert.equal(x.month, "2026-10");
  assert.equal(x.thisWeekEnds, "2026-10-18");
  const t = (g) => g.items.map((i) => i.title);
  assert.deepEqual(t(x.overdue), ["Gone", "Bravo earlier month", "Late by day"], "overdue: by the day and by the month, earliest first; the trashed client is left out");
  assert.deepEqual(t(x.dueToday), ["Due today"]);
  assert.deepEqual(t(x.thisWeek), ["This week", "Bravo Sunday"], "up to and including Sunday");
  assert.deepEqual(t(x.laterThisMonth), ["Bravo next Monday", "Later, no day"], "the next Monday, then the one with no day");
  assert.deepEqual(x.counts, { overdue: 3, today: 1, thisWeek: 2, laterThisMonth: 2 });
  assert.equal(x.clients, 2);
  assert.deepEqual(t({ items: x.nextUp }), ["Gone", "Bravo earlier month", "Late by day", "Due today", "This week"], "next up: the top 5 by due day");
  assert.equal(x.nextUp[0].client, "Alpha Detailing");
  assert.ok(!JSON.stringify(x).includes("Trashed client"), "a client in the trash is not in it");
  assert.ok(!JSON.stringify(x).includes("Bravo finished"), "done work is not open work");
  log("  ok: work_across_clients groups every client's open work: overdue, today, this week (to Sunday), later this month, and the top 5 next");

  const f1 = await call("work_across_clients", { month: "2026-10", today: TODAY, project: B.id });
  assert.deepEqual(f1.counts, { overdue: 1, today: 0, thisWeek: 1, laterThisMonth: 1 });
  const f2 = await call("work_across_clients", { month: "2026-10", today: TODAY, priority: "high" });
  assert.deepEqual(f2.counts, { overdue: 1, today: 1, thisWeek: 0, laterThisMonth: 0 });
  const f3 = await call("work_across_clients", { month: "2026-10", today: TODAY, status: "doing" });
  assert.deepEqual(t({ items: f3.nextUp }), ["Bravo Sunday"], "doing is In progress");
  const f4 = await call("work_across_clients", { month: "2026-10", today: TODAY, status: "overdue" });
  assert.equal(f4.counts.overdue, 3);
  assert.equal(f4.counts.today + f4.counts.thisWeek + f4.counts.laterThisMonth, 0);
  const f5 = await call("work_across_clients", { month: "2026-10", today: TODAY, area: "gmb" });
  assert.deepEqual(t(f5.thisWeek), ["Bravo Sunday"]);
  const f6 = await call("work_across_clients", { month: "2026-10", today: TODAY, limit: 1 });
  assert.equal(f6.overdue.items.length, 1);
  assert.equal(f6.overdue.count, 3, "the count is complete whatever the limit");
  const nov = await call("work_across_clients", { month: "2026-11", today: TODAY });
  assert.deepEqual(t(nov.laterThisMonth), ["Only a due day"].concat(t(nov.laterThisMonth).slice(1)));
  assert.equal(nov.counts.overdue, 3, "overdue shows whatever month is asked for");
  log("  ok: filters (client, priority, status, area), the limit, another month");

  // added a moment ago, shows straight away (a read of the table itself, not the cached copy)
  await mk(B.id, { kind: "schema", title: "Just added", plannedFor: "2026-10", dueOn: TODAY });
  const fresh = await call("work_across_clients", { month: "2026-10", today: TODAY });
  assert.ok(t(fresh.dueToday).includes("Just added"));
  log("  ok: work added a moment ago is in the all-clients read");
}

main()
  .then(() => {
    log("\nwork across MCP check: passed");
    cleanup();
  })
  .catch((e) => {
    console.error(e);
    console.error("--- server log ---\n" + serverLog.slice(-3000));
    cleanup();
    process.exitCode = 1;
  });
function cleanup() {
  try {
    child?.kill();
  } catch {}
  fs.rmSync(stateDir, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
}
