// Dummy harness: research.pull(source ahrefs, rows=Infinity) through the real spend guard, with a mocked fetch (no network).
import fs from "node:fs";
import path from "node:path";
import { createSpendGuard } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/companionMount.mjs";
import { createResearch } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/research.mjs";
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR, "spend-"));
const spend = createSpendGuard(dir);
const calls = [];
const fetchImpl = async (url) => { calls.push(String(url).replace(/^https:\/\/api\.ahrefs\.com\/v3\//, "")); return { ok: true, status: 200, json: async () => ({ keywords: [], pages: [], limits_and_usage: { units_usage_api_key: 0 } }) }; };
const store = { reads: () => [], addRead: () => ({ id: 1 }), addKeywords: () => 0, addPages: () => 0, authorityReadFor: () => null, authorityMonths: () => [] };
const project = { id: "p1", name: "Dummy", website: "https://client.example", domain: "client.example", competitorDomains: ["rival.example"] };
const research = createResearch({ store, spend, readProject: async () => project, fetchImpl, env: { AHREFS_API_KEY: "dummy" } });
const run = async (rows) => {
  calls.length = 0;
  const before = (await spend.status()).ahrefsUnits;
  const plan = await research.plan({ client: "p1", feature: "gap", source: "ahrefs", rows });
  const r = await research.pull({ client: "p1", feature: "gap", source: "ahrefs", rows, confirm: true });
  const after = (await spend.status()).ahrefsUnits;
  return { rows, planShownUnits: plan.estimate.ahrefsUnits, stopped: r.stopped ?? null, requests: calls.filter((c) => c.startsWith("site-explorer")).map((c) => (c.match(/limit=([^&]*)/) || [])[1]), unitsCountedByGuard: after - before };
};
console.log(JSON.stringify([await run(8000), await run(100000), await run(Infinity)], null, 1));
