// Bot v2, part 4: what the Slack bot can reach. Every MCP read it may call is held to "stored, free, read-only": the real handlers are run behind a
// transport that REFUSES anything that is not a plain GET (a write, a paid run, a sync would show up as a refused call), no allowed read has a dryRun /
// confirm / confirmToken / force input, a write tool beside them is never captured, and the table is the list the team's day-to-day questions need.
// Run: node test/slack_reads_check.mjs
import assert from "node:assert/strict";
import { setTransport } from "../mcp/vaultSource.mjs";

const { BOT_TOOLS, ALLOWED_MCP_READS, WRITE_INPUTS, captureMcpReads, capturedInputs, createSlackTools } = await import("../server/slackTools.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const ok = (m) => console.log(`  ✓ ${m}`);

// The tool list before Bot v2 (22 tools, 10 MCP reads) and after: the report asked for in the task.
const BEFORE_TOOLS = ["request_info", "close_work", "waiting_for_me", "client_document", "refresh_report", "list_clients", "all_clients_snapshot", "client_info", "onboarding_status", "tracked_keywords", "rank_positions", "map_grid", "rank_changes", "monthly_report", "report_pdf", "costs_this_month", "tracking_health", "reports_status", "bot_ai_spend", "work_items", "my_requests", "log_request"];
const BEFORE_READS = ["fleet_overview", "get_project", "onboarding_status", "list_tracked_keywords", "positions_table", "grid_results", "rank_movers", "cost_report", "tracking_health_check", "list_work_items"];
const NEW_READS = {
  rankings: ["rank_history", "serp_changes", "competitor_positions"],
  mapGrid: ["grid_competitors"],
  googleListing: ["gbp_reviews", "gbp_posts_photos", "gbp_profile_checklist", "gbp_changes"],
  aiVisibility: ["ai_visibility", "ai_competitors"],
  searchConsole: ["gsc_status", "opportunities", "client_monthly_summaries"],
  linksAndAttention: ["link_plan", "placement_report", "alerts", "issue_summary"],
  visitsAndWork: ["ga4_summary", "change_log"],
  // rank_check_info: "refresh the rankings" is answered from the stored schedule and the stored checks (nothing is run).
  rankCheckInfo: ["rank_schedule", "list_serp_checks"],
};
const newReads = Object.values(NEW_READS).flat();

{
  const names = BOT_TOOLS.map((t) => t.name);
  for (const b of BEFORE_TOOLS) assert.ok(names.includes(b), `${b} is still there`);
  for (const r of BEFORE_READS) assert.ok(ALLOWED_MCP_READS.has(r), `${r} is still reachable`);
  for (const r of newReads) assert.ok(ALLOWED_MCP_READS.has(r), `${r} is now reachable`);
  assert.equal(ALLOWED_MCP_READS.size, BEFORE_READS.length + newReads.length, "no other MCP read slipped in");
  assert.equal(new Set(names).size, names.length, "tool names are unique");
  assert.ok(names.includes("recheck_last_action"));
  assert.ok(!names.some((x) => /^(add|update|set|create|run|build|approve|connect|delete|upsert|apply|import|queue|grid_scan|send|start|sync|pull|save|take|record|queue|verify|reopen)/.test(x)), `bot tool names are reads or the five scoped actions: ${names}`);
  ok(`reach: ${BEFORE_TOOLS.length} tools / ${BEFORE_READS.length} MCP reads before → ${names.length} tools / ${ALLOWED_MCP_READS.size} MCP reads now`);
}
{
  // Every new tool declares only inputs the handler knows, and none of the write switches.
  for (const t of BOT_TOOLS.filter((x) => x.mcp && newReads.includes(x.mcp))) {
    assert.ok(t.pick.every((k) => t.parameters.properties[k]), `${t.name}: every picked argument is declared`);
    assert.ok(!t.pick.some((k) => WRITE_INPUTS.includes(k)), `${t.name}: no write switch is ever passed on`);
    assert.ok(!Object.keys(t.fixed ?? {}).some((k) => WRITE_INPUTS.includes(k)), `${t.name}: none is fixed either`);
    assert.ok(t.description.length < 520, `${t.name}: the description stays short (it is sent with every AI call)`);
  }
  const real = await captureMcpReads();
  const inputs = capturedInputs();
  assert.deepEqual([...ALLOWED_MCP_READS].filter((n) => !real.has(n)), [], "every allowed read was captured from the real MCP modules (none dropped for a write switch)");
  assert.equal(real.size, ALLOWED_MCP_READS.size, "and nothing else was kept");
  for (const n of ALLOWED_MCP_READS) assert.deepEqual((inputs.get(n) ?? []).filter((k) => WRITE_INPUTS.includes(k)), [], `${n} has no dryRun / confirm / confirmToken / force input`);
  // The write and paid tools registered in the same modules are not reachable.
  for (const w of ["set_gbp_tracking", "gbp_read_now", "gbp_extras_read", "run_ai_check", "ai_tick", "set_gbp_extras_switch", "build_all_reports", "create_link_plan_item", "update_link_plan_item", "set_link_budget", "verify_link_placement", "review_serp_change", "set_ai_tracking", "set_profile_checklist_item", "gsc_sync_now", "gsc_track", "connect_ga4_property", "ga4_sync_now", "build_client_report", "save_review_reply_draft", "create_issue", "update_issue", "placement_recheck"]) {
    assert.ok(!real.has(w) && !ALLOWED_MCP_READS.has(w), `${w} is not reachable`);
  }
  ok(`the ${real.size} captured MCP reads have no write switch; write, paid, sync and connect tools registered beside them are not captured`);
}
{
  // The real handlers, run through the bot's own table, behind a transport that refuses everything but GET.
  const project = { id: "p-ficks", name: "Fick's Detailing", domain: "ficksdetailing.com" };
  const gets = [];
  const refused = [];
  setTransport(async (pathAndQuery, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" || /\/__vault\/patch|\/refresh|\/run\b|\/scan\b|\/sync\b|\/connect\b/.test(pathAndQuery)) {
      refused.push(`${method} ${pathAndQuery}`);
      return Response.json({ ok: false, code: "refused-by-test" }, { status: 500 });
    }
    gets.push(pathAndQuery);
    if (pathAndQuery.startsWith("/__vault/meta")) return Response.json({ mtimeMs: 1 });
    if (pathAndQuery.startsWith("/__vault/tables")) {
      const names = (new URL(pathAndQuery, "http://x").searchParams.get("names") ?? "project").split(",");
      return Response.json({ mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, n === "project" ? [project] : []])) });
    }
    return Response.json({ ok: true, rows: [], items: [], clients: [], points: [] });
  });
  const { store } = await openSlackStore(":memory:");
  const handlers = await captureMcpReads();
  const tools = createSlackTools({ handlers, store, baseUrl: "https://ranklens.test", listClients: async () => [project], readReport: async () => null });
  const args = { project: "fick", keyword: "tint fresno", month: "2026-10" };
  const ran = [];
  let toResult = 0; // how many got as far as a result (the rest stop on the fake server's thin answers: what they DID send before that is what is checked)
  for (const t of BOT_TOOLS.filter((x) => x.mcp && newReads.includes(x.mcp))) {
    const out = await tools.run(t.name, Object.fromEntries(t.pick.filter((k) => args[k] !== undefined || k === "project").map((k) => [k, args[k]])), { fromName: "Ali", fromSlackId: "U1", text: "t" });
    assert.equal(typeof out.text, "string", `${t.name} answered`);
    assert.equal(out.wrote, false, `${t.name} never writes`);
    if (!out.isError) toResult++;
    ran.push(t.name);
  }
  assert.deepEqual(refused, [], `no write, run, sync or connect was attempted by any read: ${refused.join(" | ")}`);
  assert.ok(gets.length > 0, "the handlers did reach the (fake) server, with GET only");
  // rank_check_info is not one MCP read but two (rank_schedule, list_serp_checks): it goes through the same spy.
  const info = await tools.run("rank_check_info", { project: "fick" }, { fromName: "Ali", fromSlackId: "U1", text: "refresh rankings", isOwner: false });
  assert.equal(info.wrote, false);
  assert.deepEqual(refused, [], "rank_check_info attempted no write, run, sync or connect either");
  assert.equal(ran.length, newReads.length - NEW_READS.rankCheckInfo.length, "every directly mapped new read ran");
  // A tool the bot does not have, even a read, is refused by name.
  assert.equal((await tools.run("gbp_extras_read", { project: "fick", feature: "posts" }, { fromName: "A", fromSlackId: "U1", text: "t" })).isError, true);
  assert.equal((await tools.run("gbp_read_now", { project: "fick", confirm: true }, { fromName: "A", fromSlackId: "U1", text: "t" })).isError, true);
  setTransport(null);
  ok(`${ran.length} new reads called through the real handlers behind a GET-only fake server: ${toResult} ran to a result, the rest stopped on the fake's thin answers (no real client data here); every call any of them made was a GET (${gets.length}), none was a write, run, sync or connect. The proof that none CAN write is the table above (no write input, name-picked) plus this`);
}
{
  // The numbers the answer is built from come out of the handler, not out of the AI: a handler's JSON is what the AI is shown (capped).
  const { store } = await openSlackStore(":memory:");
  const seen = [];
  const handlers = new Map([["rank_history", async (a) => (seen.push(a), { content: [{ type: "text", text: JSON.stringify({ keyword: a.keyword, weeks: [{ week: "2026-W44", position: 3.2 }] }) }] })]]);
  const tools = createSlackTools({ handlers, store, listClients: async () => [{ id: "p1", name: "Fick's Detailing", domain: "ficksdetailing.com" }], readReport: async () => null });
  const out = await tools.run("rank_history", { project: "fick", keyword: "tint fresno", confirm: true, dryRun: false, force: true, summary: false }, { fromName: "A", fromSlackId: "U1", text: "t" });
  assert.deepEqual(seen[0], { summary: false, project: "p1", keyword: "tint fresno" }, "only declared arguments pass; confirm, dryRun and force are dropped; the client id is resolved");
  const d = await tools.run("rank_history", { project: "fick", keyword: "tint fresno" }, { fromName: "A", fromSlackId: "U1", text: "t" });
  assert.equal(seen[1].summary, true, "a long read defaults to week/month rows");
  assert.match(out.text, /2026-W44/);
  assert.ok(d.text);
  ok("arguments: only the declared ones pass (confirm, dryRun, force dropped); rank_history defaults to weekly rows");
}
console.log("slack_reads_check: all passed");
