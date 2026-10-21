// pull_competitor_backlinks with source mangools (mcp/tools/competitorBacklinks.mjs): the background job's wait,
// its `running` answer, the jobId read, and that the other sources answer exactly as before. A fake transport
// stands in for the RankLens server: nothing real is called, nothing is spent.
// Run: node test/mangools_mcp_check.mjs
import assert from "node:assert/strict";
import { setTransport } from "../mcp/vaultSource.mjs";
import { registerCompetitorBacklinkTools } from "../mcp/tools/competitorBacklinks.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const tools = new Map();
const server = { registerTool: (name, def, handler) => tools.set(name, { def, handler }) };
const h = { resolveExp: async () => ({ project: { id: "p1", name: "Precision Auto Styling" } }) };
registerCompetitorBacklinkTools(server, h);
const pull = tools.get("pull_competitor_backlinks");
const run = async (args) => JSON.parse((await pull.handler(args)).content[0].text);
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

assert.deepEqual(pull.def.inputSchema.source.options, ["dataforseo", "ahrefs", "semrush", "mangools"], "mangools is added to the enum, the others stay");
assert.match(pull.def.description, /Mangools no dollars.*Backlink rows/s);
assert.ok(pull.def.inputSchema.jobId, "an optional jobId reads a background pull");

let polls = 0;
let state = "running";
const seen = [];
setTransport(async (pathAndQuery, init = {}) => {
  seen.push(`${init.method ?? "GET"} ${pathAndQuery}`);
  const u = new URL(`http://x${pathAndQuery}`);
  if (u.pathname.endsWith("/pull")) {
    if (u.searchParams.get("source") === "dataforseo") return reply({ ok: true, rows: 3, source: "dataforseo" });
    if (u.searchParams.get("confirm") !== "1") return reply({ ok: true, dryRun: true, estimate: { rows: 1000, label: "up to 1,000 backlink rows of the Mangools plan; 1,198,500 rows left this month", mangoolsRows: 1000, rowsLeft: 1_198_500 }, sources: { mangools: true } });
    return reply({ ok: true, started: true, jobId: "pj_1", job: { state: "running" } }, 202);
  }
  assert.ok(u.pathname.endsWith("/pull-status"));
  assert.equal(u.searchParams.get("job"), "pj_1");
  polls++;
  if (state === "running" && polls < 2) return reply({ ok: true, job: { state: "running", pages: 1, expectedPages: 2, rows: 500 } });
  state = "done";
  return reply({ ok: true, job: { state: "done", pages: 2, expectedPages: 2, rows: 1000 }, result: { ok: true, source: "mangools", competitor: "rival.example", rows: 1000, pages: 2, spent: { mangoolsRows: 1000 } } });
});

{
  const dry = await run({ project: "p1", competitor: "rival.example", source: "mangools", limit: 1000 });
  assert.equal(dry.dryRun, true);
  assert.match(dry.summary, /Would pull up to 1000 rows.*mangools.*rows left this month/);
  assert.equal(dry.keysOnServer.mangools, true);
  ok("dry run: the estimate with the rows left, nothing started");
}
{
  const r = await run({ project: "p1", competitor: "rival.example", source: "mangools", limit: 1000, confirm: true });
  assert.equal(r.state, "done", "a normal pull answers in one call: the tool waited for the job");
  assert.equal(r.ok, true);
  assert.equal(r.rows, 1000);
  assert.deepEqual(r.spent, { mangoolsRows: 1000 });
  assert.match(r.next, /competitor_backlinks, link_gap and anchor_compare/);
  assert.ok(polls >= 2);
  ok("confirm: starts the background job and returns the finished result in the other sources' shape");
}
{
  // A pull that outlasts the wait: running, with progress and how to read it.
  polls = -100;
  state = "running";
  const realNow = Date.now;
  let t = realNow();
  Date.now = () => (t += 30_000); // the tool's clock runs fast: 50 seconds pass in two looks
  try {
    const r = await run({ project: "p1", competitor: "rival.example", source: "mangools", limit: 20000, confirm: true });
    assert.equal(r.running, true);
    assert.equal(r.jobId, "pj_1");
    assert.match(r.progress, /page 2 of up to 2, 500 links so far/);
    assert.match(r.next, /again with this jobId/);
  } finally {
    Date.now = realNow;
  }
  polls = 5;
  const later = await run({ project: "p1", competitor: "rival.example", source: "mangools", jobId: "pj_1" });
  assert.equal(later.state, "done");
  assert.equal(later.rows, 1000);
  ok("a long pull answers `running` with progress and a jobId; the jobId read gives the result and spends nothing");
}
{
  const r = await run({ project: "p1", competitor: "rival.example", source: "dataforseo", confirm: true });
  assert.deepEqual(r, { project: "Precision Auto Styling", ok: true, rows: 3, source: "dataforseo", next: "See competitor_backlinks, link_gap and anchor_compare." }, "the other sources answer exactly as before");
  ok("the other sources answer exactly as before");
}
setTransport(null);
console.log("mangools mcp checks passed");
