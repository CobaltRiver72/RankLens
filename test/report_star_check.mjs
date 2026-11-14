// The star on a monthly report ("good to send"): saved on the server per client and month, kept in an append-only history, independent of build / rebuild /
// approve / reopen, in the Reports list, the sidebar filter and count, and an added `starred` field on the MCP client_reports. No MCP tool sets a star.
// Run: node test/report_star_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import { Readable } from "node:stream";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { listedRow, starredCountText } from "../src/lib/reports/stars.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- the store: toggle, per-month separation, history kept, nothing deleted ---
{
  const opened = await openReportStore(":memory:");
  assert.ok(opened.ok, opened.reason);
  const { stars } = opened.store;
  assert.deepEqual(stars.get("a", "2026-10"), { clientId: "a", month: "2026-10", starred: false, at: null, by: null });
  assert.deepEqual(stars.set({ client: "a", month: "2026-10", starred: true, by: "owner", now: 100 }), { clientId: "a", month: "2026-10", starred: true, at: 100, by: "owner" });
  assert.equal(stars.get("a", "2026-11").starred, false, "October's star is not November's");
  stars.set({ client: "a", month: "2026-11", starred: true, now: 150 });
  stars.set({ client: "b", month: "2026-10", starred: true, now: 160 });
  stars.set({ client: "a", month: "2026-10", starred: true, now: 170 }); // already starred: nothing written
  stars.set({ client: "a", month: "2026-10", starred: false, now: 200 });
  assert.equal(stars.get("a", "2026-10").starred, false, "un-starring sets it to false");
  assert.equal(stars.get("a", "2026-11").starred, true, "…and leaves November alone");
  assert.deepEqual(stars.history("a", "2026-10").map((h) => [h.starred, h.at]), [[true, 100], [false, 200]], "history is kept; a repeat writes nothing");
  assert.deepEqual([...stars.forMonth("2026-10")].map(([c, s]) => [c, s.starred]).sort(), [["a", false], ["b", true]]);
  // A real approve and reopen of the same client and month (the seeded gate may refuse Approve over HTTP, so this is the store itself).
  const draft = { client: "a", month: "2026-11", report: { headline: ["x"] }, html: "<p>x</p>", now: 300 };
  opened.store.saveDraft(draft);
  opened.store.approve({ client: "a", month: "2026-11", by: "Kalraj", now: 310 });
  assert.equal(stars.get("a", "2026-11").starred, true, "approved: the star stays");
  opened.store.reopen({ client: "a", month: "2026-11", by: "Kalraj", now: 320 });
  opened.store.saveDraft({ ...draft, now: 330 });
  assert.equal(stars.get("a", "2026-11").starred, true, "reopened and rebuilt: the star stays");
  assert.equal(stars.history("a", "2026-11").length, 1);
  assert.throws(() => opened.store.db.exec("DELETE FROM report_star"), /never deleted/);
  assert.throws(() => opened.store.db.exec("UPDATE report_star SET starred = 1"), /frozen/);
  ok("toggle, per-month separation, history kept, no update or delete");
}

// --- a store without stars (an older or fake store): the list still works and the route answers 503, no crash ---
{
  const store = { list: () => [], months: () => [], get: () => null };
  const vault = { read: async () => ({ tables: { project: [{ id: "a", name: "A", domain: "a.invalid" }] } }) };
  const service = createReportService({ store, vault, ownerSession: () => true, now: () => Date.parse("2026-11-15T12:00:00Z"), sendJson(res, status, body) { res.status = status; res.body = body; } });
  const rows = await service.list("2026-10");
  assert.equal(rows[0].starred, false);
  const req = Readable.from([Buffer.from(JSON.stringify({ starred: true }))]);
  req.method = "POST";
  const res = {};
  await service.handle(req, res, new URL("/api/reports/star?client=a&month=2026-10", "http://fixture"));
  assert.equal(res.status, 503, JSON.stringify(res.body));
  ok("no stars on the store: list says false, the route answers 503");
}

// --- the filter and the count the sidebar shows ---
{
  const rows = [{ id: "a", name: "Alpha Auto", starred: true }, { id: "b", name: "Beta Tint" }, { id: "c", name: "Alpha Glass", starred: false }, { id: "d", name: "Delta", starred: true }];
  assert.equal(starredCountText(rows), "2 starred");
  assert.equal(starredCountText([]), "0 starred");
  assert.deepEqual(rows.filter((r) => listedRow(r, { onlyStarred: true })).map((r) => r.id), ["a", "d"]);
  assert.deepEqual(rows.filter((r) => listedRow(r, {})).map((r) => r.id), ["a", "b", "c", "d"]);
  assert.deepEqual(rows.filter((r) => listedRow(r, { needle: " alpha ", onlyStarred: true })).map((r) => r.id), ["a"], "search and filter together");
  ok("Starred filter and the count");
}

// --- the screen: the star sits left of the chip, saves on its own click, the filter and the count are wired in ---
{
  const parts = fs.readFileSync(new URL("../src/views/reports/parts.tsx", import.meta.url), "utf8");
  const reports = fs.readFileSync(new URL("../src/views/Reports.tsx", import.meta.url), "utf8");
  assert.match(parts, /export const STAR_TIP = "Star: good to send"/);
  assert.match(parts, /e\.stopPropagation\(\);\s*stars\?\.onToggle\(r\.id\)/, "a click on the star does not also select the row");
  assert.ok(parts.indexOf("{starButton(r)}") < parts.indexOf("<Chip variant={r.status.variant}>", parts.indexOf("{starButton(r)}")), "star left of the status chip");
  assert.match(parts, />\s*Starred\s*</, "a Starred filter button");
  assert.match(reports, /reportStar\(id, month, !was\)/, "the toggle saves for that client and that month");
  assert.match(reports, /ready for review.*· \{starredText\}\./, "the count is in the header line");
  assert.match(reports, /starred: r\.starred === true/);
  ok("sidebar: star left of the chip, own click, filter and header count wired");
}

// --- the small wording fix: "Level 2 starts on 2026-11-11, after this report's month…" (no stray ".,") ---
{
  const pkg = fs.readFileSync(new URL("../src/views/client/Package.tsx", import.meta.url), "utf8");
  const chain = pkg.match(/data\.warnings\[0\]\?(\.replace\([^)]*\))(\.replace\([^)]*\))\}/);
  assert.ok(chain, "the not-started note strips the closing full stop before ', after this report's month'");
  const fix = (w) => w.replace(/ No scope is assumed before then\.$/, "").replace(/\.$/, "");
  assert.equal(`${fix("Level 2 starts on 2026-11-11. No scope is assumed before then.")}, after this report's month`, "Level 2 starts on 2026-11-11, after this report's month");
  assert.equal(`${fix("Level 2 starts on 2026-11-11.")}, after this report's month`, "Level 2 starts on 2026-11-11, after this report's month");
  ok("no stray '.,' in the Level 2 start note");
}

// --- the server: the app's route, the list, independence of build / approve / reopen, the MCP field ---
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD, beforeStart: seedStores });
try {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const other = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  const url = (p, m = month) => `/api/reports/${p}?client=c1&month=${m}`;
  const row = async (m = month) => (await srv.app("GET", `/api/reports?month=${m}`)).body.reports.find((r) => r.client === "c1");
  assert.equal((await row()).starred, false, "the list row starts unstarred");

  // The owner (the app) stars; the answer is the stored mark.
  const on = await srv.app("POST", url("star"), { starred: true });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.deepEqual([on.body.star.clientId, on.body.star.month, on.body.star.starred, on.body.star.by], ["c1", month, true, "owner"]);
  assert.equal(typeof on.body.star.at, "number");
  assert.equal((await row()).starred, true);
  assert.equal((await row(other)).starred, false, "another month is not starred");
  assert.equal((await srv.app("POST", url("star"), { starred: "yes" })).status, 400);
  assert.equal((await srv.app("POST", `/api/reports/star?client=nobody&month=${month}`, { starred: true })).status >= 400, true);
  ok("the app's route stars one client for one month; the list row says so");

  // Not part of the report: build, rebuild, headline edit, approve and reopen leave it alone; an unbuilt report can be starred too.
  { const r = await srv.app("POST", url("build"), {}); assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 600)); }
  assert.equal((await row()).starred, true, "built");
  assert.equal((await srv.app("POST", url("build"), {})).status, 200);
  assert.equal((await row()).starred, true, "rebuilt");
  assert.equal((await srv.app("POST", url("headline"), { lines: ["The link went live on October 5, 2026."] })).status, 200);
  const gated = await row();
  assert.ok(gated.consistency.findings.length > 0, "the gate disagrees");
  assert.equal(gated.starred, true, "a starred report whose gate says Numbers disagree keeps its star");
  assert.equal((await srv.app("POST", url("headline"), { lines: [] })).status, 200);
  const one = (await srv.app("GET", `${url("one")}&slim=1`)).body.report;
  const approve = await srv.app("POST", url("approve"), { confirm: true, expectedBuiltAt: one.builtAt });
  if (approve.status === 200) {
    assert.equal((await row()).status, "approved");
    assert.equal((await row()).starred, true, "approved");
    assert.equal((await srv.app("POST", url("reopen"), { confirm: true })).status, 200);
    assert.equal((await row()).starred, true, "reopened");
  } else {
    assert.equal(approve.body.code, "numbers-disagree", "the seeded client's gate still disagrees, so Approve is refused");
    assert.equal((await row()).starred, true, "approve refused: the star stays");
  }
  ok("a star survives build, rebuild, edit, approve (or its refusal) and reopen, and shows beside a failed gate");

  // Un-star: false, not deleted; history keeps both.
  const off = await srv.app("POST", url("star"), { starred: false });
  assert.equal(off.body.star.starred, false);
  assert.equal((await row()).starred, false);
  ok("un-starring sets it to false");

  // --- the owner only: a cookie request without the app's browser metadata (what an MCP client sends) is refused ---
  const mcpStyle = await fetch(srv.base + url("star"), { method: "POST", headers: { cookie: srv.cookie, "content-type": "application/json" }, body: JSON.stringify({ starred: true }) });
  assert.equal(mcpStyle.status, 403);
  assert.equal((await fetch(srv.base + url("star"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ starred: true }) })).status, 401);
  assert.equal((await srv.v1("test-api-token", "POST", url("star"), { starred: true })).status, 401);
  assert.equal((await row()).starred, false, "nothing but the app changed it");
  ok("only the signed-in owner in the app sets a star (cookie-only 403, no cookie 401, API token 401)");

  // --- the MCP: client_reports adds `starred`; nothing is renamed or removed; no tool sets a star ---
  assert.equal((await srv.app("POST", url("star"), { starred: true })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "star-check", version: "1" });
  await client.connect(b);
  try {
    const call = async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const text = res.content?.[0]?.text ?? "";
      assert.ok(!res.isError, `${name}: ${text.slice(0, 400)}`);
      return JSON.parse(text);
    };
    const names = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(!names.some((n) => /star/i.test(n)), "no MCP tool sets (or reads) a star by name");
    const crs = await call("client_reports", { month, projects: ["c1"] });
    assert.equal(crs.reports[0].starred, true, "starred in client_reports");
    for (const k of ["project", "status", "headline", "approvedVersions", "headlineEdited", "hasPrivateLink", "consistency"]) assert.ok(k in crs.reports[0], `client_reports still has ${k}`);
    for (const k of ["month", "clients", "notBuilt", "drafts", "approved", "written", "outDir", "reports", "excluded"]) assert.ok(k in crs, `client_reports still has ${k}`);
    assert.equal((await call("client_reports", { month: other, projects: ["c1"] })).reports[0].starred, false, "another month: false");
    await srv.app("POST", url("star"), { starred: false });
    assert.equal((await call("client_reports", { month, projects: ["c1"] })).reports[0].starred, false);
    ok("client_reports adds starred (true/false per client), keeps every existing field; no star tool");
  } finally {
    await client.close();
    await server.close();
  }
} finally {
  await srv.stop();
}
console.log("report star: store, filter and count, owner-only route, independence of approval, MCP field");
