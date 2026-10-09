// MCP session A §2: gsc_status, gsc_sync_now, gsc_track, gsc_devices, gsc_countries through a real MCP client on a throwaway
// server with a throwaway Search Console store. A stand-in Google token (no OAuth client configured) makes the server say
// "Google is connected" without any network call; a sync then fails at once with "not connected yet", which is what the error
// state is checked against. Nothing real is read.
// Run: node test/mcp_gsc_control_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const DAYS = 10;
const to = Math.floor(Date.now() / 86_400_000) - 3;
const from = to - DAYS + 1;
const TOKEN = (dir) => path.join(dir, "companion", "gsc-token.json");

const srv = await startThrowawayServer({
  password: PASSWORD,
  async beforeStart(stateDir) {
    const { openGscStore } = await import("../server/gscStore.mjs");
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    for (const [site, tracked] of [["sc-domain:alpha.invalid", true], ["sc-domain:bravo.invalid", false]]) {
      const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
      for (let d = from; d <= to; d++) {
        rows.total.push({ day: d, keys: [], clicks: 4, impressions: 40, position: 5 });
        rows.device.push({ day: d, keys: ["MOBILE"], clicks: 3, impressions: 30, position: 5 }, { day: d, keys: ["DESKTOP"], clicks: 1, impressions: 10, position: 5 });
        rows.country.push({ day: d, keys: ["usa"], clicks: 4, impressions: 40, position: 5 });
      }
      o.store.replaceDays(site, from, to, rows, () => true);
      o.store.setTracked(site, tracked);
    }
    o.store.close();
    fs.mkdirSync(path.join(stateDir, "companion"), { recursive: true });
    fs.writeFileSync(TOKEN(stateDir), JSON.stringify({ refreshToken: "stand-in", obtainedAt: Date.now() }));
  },
});
try {
  const mk = (id, name, extra = {}) => ({ id, name, client: `${id}.invalid`, domain: `${id}.invalid`, createdAt: 1, updatedAt: 1, ...extra });
  const A = mk("alpha", "Alpha Detail", { gscProperty: "sc-domain:alpha.invalid" });
  const B = mk("bravo", "Bravo Tint", { gscProperty: "sc-domain:bravo.invalid" });
  const C = mk("charlie", "Charlie Wraps");
  const D = mk("delta", "Delta Auto");
  const empty = { trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] };
  assert.equal((await srv.putVault({ project: [A, B, C, D], ...empty })).status, 200);
  const reg = [A, B, C].map((p) => ({ clientId: p.id, projectId: p.id, name: p.name, domain: p.domain, gscProperty: p.gscProperty, rules: {} }));
  assert.equal((await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg })).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "gsc-control-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["gsc_status", "gsc_sync_now", "gsc_track", "gsc_devices", "gsc_countries"]) assert.ok(tools.includes(n), n);

  // --- gsc_status
  const st = await call("gsc_status");
  assert.equal(st.google.connected, true);
  const by = Object.fromEntries(st.clients.map((c) => [c.project, c]));
  assert.equal(by["Alpha Detail"].state, "ok", JSON.stringify(by["Alpha Detail"]));
  assert.equal(by["Alpha Detail"].storedThrough, new Date(to * 86_400_000).toISOString().slice(0, 10));
  assert.equal(by["Alpha Detail"].tracked, true);
  assert.equal(typeof by["Alpha Detail"].daysMissing, "number", "history progress is shown for a synced client");
  assert.equal(by["Bravo Tint"].state, "stopped");
  assert.equal(by["Charlie Wraps"].state, "not connected");
  assert.deepEqual(st.notRegisteredWithTheStore.map((x) => x.name), ["Delta Auto"]);
  assert.deepEqual(st.counts, { ok: 1, stopped: 1, "not connected": 1 });
  assert.equal(st.clients.at(-1).state, "not connected", "worst first");
  assert.equal((await call("gsc_status", { project: "bravo.invalid" })).clients.length, 1);
  ok("gsc_status: every client's state (ok / stopped / not connected), stored-through date, history progress, Google connected, clients the store doesn't know");

  // --- gsc_sync_now
  const dry = await call("gsc_sync_now", { project: "Alpha Detail", dryRun: true });
  assert.match(dry.summary, /^Would start a sync of sc-domain:alpha\.invalid/);
  assert.equal(dry.wrote, false);
  assert.equal((await call("gsc_status", { project: "Alpha Detail" })).clients[0].lastError, null, "a dry run starts nothing");
  const err1 = await call("gsc_sync_now", { project: "Charlie Wraps" }, true);
  assert.match(err1, /not connected to Search Console/);
  assert.match(await call("gsc_sync_now", { project: "Delta Auto" }, true), /not registered/);
  const gate = await call("gsc_sync_now", { project: "Bravo Tint" });
  assert.equal(gate.needsConfirm, true, "a stopped client needs a confirm to be switched back on");
  assert.equal((await call("gsc_status", { project: "Bravo Tint" })).clients[0].state, "stopped", "nothing changed");
  const go = await call("gsc_sync_now", { project: "Alpha Detail" });
  assert.equal(go.wrote, true);
  assert.equal(go.changes[0].queued, true);
  // The stand-in token has no OAuth client behind it, so the fetch fails at once: the error is reported, not hidden.
  let sa;
  for (let i = 0; i < 40; i++) {
    sa = (await call("gsc_status", { project: "Alpha Detail" })).clients[0];
    if (sa.state === "error") break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(sa.state, "error", JSON.stringify(sa));
  assert.match(sa.lastError, /not connected yet/);
  ok("gsc_sync_now: dry run starts nothing, a client with no property or unknown to the store is refused, a stopped client needs confirm, a sync is queued and its error shows in gsc_status");

  // no Google, no sync (the hard rule)
  const tokenFile = TOKEN(srv.stateDir);
  const saved = fs.readFileSync(tokenFile);
  fs.unlinkSync(tokenFile);
  assert.match(await call("gsc_sync_now", { project: "Alpha Detail" }, true), /Google is not connected/);
  assert.match(await call("gsc_track", { project: "Alpha Detail", on: true }, true), /Google is not connected/);
  fs.writeFileSync(tokenFile, saved);
  ok("with Google disconnected, gsc_sync_now is refused");

  // --- gsc_track
  const noop = await call("gsc_track", { project: "Alpha Detail", on: true });
  assert.match(noop.summary, /Nothing to change/);
  const dOff = await call("gsc_track", { project: "Alpha Detail", on: false, dryRun: true });
  assert.match(dOff.summary, /^Would switch sync off/);
  assert.equal((await call("gsc_status", { project: "Alpha Detail" })).clients[0].tracked, true);
  const needs = await call("gsc_track", { project: "Alpha Detail", on: false });
  assert.equal(needs.needsConfirm, true);
  assert.equal((await call("gsc_status", { project: "Alpha Detail" })).clients[0].tracked, true, "stopping without confirm changes nothing");
  await call("gsc_track", { project: "Alpha Detail", on: false, confirm: true });
  assert.equal((await call("gsc_status", { project: "Alpha Detail" })).clients[0].state, "stopped");
  await call("gsc_track", { project: "Bravo Tint", on: true });
  assert.equal((await call("gsc_status", { project: "Bravo Tint" })).clients[0].tracked, true);
  assert.match(await call("gsc_track", { project: "Charlie Wraps", on: true }, true), /not connected to Search Console/);
  assert.equal((await call("gsc_status", { project: "Charlie Wraps" })).clients[0].state, "not connected", "gsc_track never connects a client");
  ok("gsc_track: dry run, stop needs confirm, start works, a client with no property is refused and stays unconnected");

  // --- gsc_devices / gsc_countries
  const dev = await call("gsc_devices", { project: "Alpha Detail" });
  assert.equal(dev.rows.length, 2);
  const mobile = dev.rows.find((r) => /mobile/i.test(JSON.stringify(r)));
  assert.equal(mobile.clicks, 3 * DAYS);
  assert.match(dev.source, /alpha\.invalid/);
  assert.match(dev.storedHistory, /→/);
  const ctry = await call("gsc_countries", { project: "Alpha Detail", start: new Date(from * 86_400_000).toISOString().slice(0, 10), end: new Date(to * 86_400_000).toISOString().slice(0, 10) });
  assert.equal(ctry.rows[0].clicks, 4 * DAYS);
  assert.match(await call("gsc_devices", { project: "Charlie Wraps" }, true), /no Search Console property/);
  ok("gsc_devices and gsc_countries: summed over the range, with the source and what is stored");
} finally {
  await srv.stop();
}
