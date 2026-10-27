// qualify_keywords (docs/ONBOARDING-PLAN.md Part 2 #3): phase 6 of the onboarding in one tool. A list of FILED keywords (city keywords, usually), a depth,
// the devices and a rule ("track if found in the top 50 on either device, check every 2 weeks"):
//   1. the first call (no confirm) returns the PRICE and the plan, and runs nothing;
//   2. confirm: true starts ONE background job on the server (server/serpJobs.mjs: it survives a restart, every paid answer is stored once, none is
//      lost) and waits a little; the same call with jobId reads it back: a compact table (keyword, device, position, ranking page, map pack, pass/fail);
//   3. apply: true (with the jobId) tracks the PASSES through the bulk tool: one dry run with the one total monthly cost, applied with confirm: true.
//      The keywords that fail stay filed. Nothing is ever deleted.
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { devicesOf } from "../../src/lib/rank/schedule.ts";
import { clientKeywordLocation } from "../../src/lib/rank/keywordLocation.ts";
import { normalizeSerpDepth, serpCheckCost } from "../../src/lib/serp/depth.ts";
import { toSerpLocation } from "../../src/lib/serp/location.ts";
import { DEFAULT_QUALIFY_RULE, QUALIFY_CADENCES, judgeAll, normalizeRule, ruleText } from "../../src/lib/rank/qualify.ts";
import { readTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { assertCanSpend, cellsOf, markJobApplied, planChecks, progressOf, quoteSerpJob, readSerpJob, resultTable, settled, startSerpJob, waitForJob, whoOf } from "../serpJob.mjs";
import { CONFIRM_TOKEN, NEEDS_TOKEN } from "../paidConfirm.mjs";
import { updateTrackedKeywordsData } from "./bulkKeywords.mjs";
import { keywordState } from "../../src/lib/rank/keywordState.ts";

const MAX_KEYWORDS = 500;
const ITEM = z.union([z.string().min(1).max(300), z.object({ keyword: z.string().min(1).max(300), location: z.string().max(200).optional().describe('This keyword\'s place ("Canton, GA"). Default: the place saved on its roster row, else the client\'s keyword location.') }).strict()]);
const RULE = z
  .object({
    topN: z.number().int().min(1).max(100).optional().describe(`Found at this place or better passes. Default ${DEFAULT_QUALIFY_RULE.topN}.`),
    devices: z.enum(["either", "all"]).optional().describe(`"either" (default): found on any device checked; "all": found on every device checked.`),
    cadence: z.enum(QUALIFY_CADENCES).optional().describe(`How often a passing keyword is checked once tracked. Default ${DEFAULT_QUALIFY_RULE.cadence}.`),
    mapPackPasses: z.boolean().optional().describe("true: being in the local pack (the Businesses box) also passes. Default false."),
  })
  .strict();

const usd = (n) => `$${(+n || 0).toFixed(4).replace(/0{1,2}$/, "")}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The verdicts of a job with its rule: lists of passing, failing and undecided keywords. */
function verdictsOf(job) {
  const rule = normalizeRule(job.rule);
  const verdicts = judgeAll(cellsOf(job), rule);
  return { rule, verdicts, passes: verdicts.filter((v) => v.pass === true), fails: verdicts.filter((v) => v.pass === false), open: verdicts.filter((v) => v.pass === null) };
}

/** What a job says now: progress, the compact table, and who passes. */
function jobView(job) {
  const pr = progressOf(job);
  const { rule, verdicts, passes, fails, open } = verdictsOf(job);
  const done = settled(job);
  return {
    jobId: job.id,
    status: done ? "done" : "running",
    startedAt: new Date(job.startedAt).toISOString(),
    rule: { ...rule, text: ruleText(rule) },
    progress: { checks: pr.bought, answered: pr.answered, failed: pr.failed, waiting: pr.open, reused: pr.reused },
    verdicts: { pass: passes.length, fail: fails.length, notJudged: open.length, keywords: verdicts.length },
    passes: passes.map((v) => v.keyword),
    fails: fails.map((v) => ({ keyword: v.keyword, why: v.reason })),
    ...(open.length ? { notJudged: open.map((v) => ({ keyword: v.keyword, why: v.reason })) } : {}),
    table: resultTable(job, { rule }),
    ...(job.applied?.length ? { applied: job.applied.map((a) => ({ at: new Date(a.at).toISOString(), keywords: a.keywords?.length ?? 0 })) } : {}),
    ...(job.error ? { error: job.error } : {}),
    next: done
      ? passes.length
        ? `${plural(passes.length, "keyword passes", "keywords pass")}: qualify_keywords { project, jobId: "${job.id}", apply: true } shows the cost of tracking them (one total) and applies it with confirm: true on the owner's yes. The ${plural(fails.length, "keyword that fails stays", "keywords that fail stay")} filed.`
        : "Nothing passed: every keyword stays filed."
      : `Still running on the server (Google's standard queue usually answers in 1-5 minutes); every task is paid for and written down, so nothing is lost. Read it again with jobId: "${job.id}".`,
  };
}

export function registerQualifyTools(server) {
  server.registerTool(
    "qualify_keywords",
    {
      title: "Qualify keywords with a live check (and track the ones that pass)",
      description:
        `Phase 6 of the onboarding in one tool: a live Google check of a list of FILED keywords (city keywords, usually), then tracking for the ones that earn it. ` +
        `Rule (default: ${ruleText(DEFAULT_QUALIFY_RULE)}): the keyword is found in the top N on either device (rule.devices "all" = on every device), from its own place (its saved location and where it is checked from, as the schedule would). ` +
        `THREE STEPS. (1) keywords + devices + depth + rule with no confirm: the PRICE (checks × the standard queue's price), what is skipped and what is reused (a check of the same keyword, place, device and depth in the last 12 hours is reused free, not bought again; recheck: true buys it again). Nothing runs. Say the price to the owner. ` +
        `(2) confirm: true starts ONE background job on the server (it survives a restart; every paid answer is stored once and none is lost) and waits up to waitSeconds (default 45): the answer is the compact table (keyword, device, position, ranking page, map pack, pass / fail) or, if Google's queue is still working, the jobId and its progress. A second call for the same client while a job runs returns that job: never a second purchase. Read a job any time with jobId (free). ` +
        `(3) jobId + apply: true: tracks the PASSES through update_tracked_keywords (cadence from the rule): ONE dry run with the total monthly cost of tracking them (the Tracking setup screen's own total), applied with confirm: true after the owner's yes. A keyword that fails stays filed (nothing is deleted); a keyword not yet on the roster is skipped (file it with add_tracked_keywords first). A failed check is never read as "not found". ` +
        `Results are saved as SERP checks (SERP Explorer, serp_snapshot, positions_table). Filing never starts tracking: only apply does, and only on the owner's yes.`,
      inputSchema: {
        project: PROJECT,
        keywords: z.array(ITEM).min(1).max(MAX_KEYWORDS).optional().describe('The keywords to check (strings, or { keyword, location }). Not needed with jobId.'),
        devices: z.enum(["desktop", "mobile", "both"]).optional().describe('Which devices to check: "both" (default: a check on a computer AND on a phone), "desktop" or "mobile".'),
        depth: z.number().int().min(10).max(100).optional().describe("How many Google results to read (10-100 in tens). Default: the rule's topN rounded up to a billed size (50 costs $0.003 a check). Must reach the rule's topN."),
        location: z.string().optional().describe('Override every keyword\'s place ("Canton, GA"). Default: each keyword\'s own saved place.'),
        rule: RULE.optional(),
        recheck: z.boolean().optional().describe("Also re-buy keywords checked in the last 12 hours (default: reuse them)."),
        confirm: z.boolean().optional().describe("Step 2: really run the checks (they cost money). Step 3 (with apply): really track the passes."),
        confirmToken: CONFIRM_TOKEN,
        dryRun: DRY_RUN,
        jobId: z.string().optional().describe("Read a job (the table so far), or with apply: true track its passes."),
        apply: z.boolean().optional().describe("With jobId: track the passes. Without confirm only the cost."),
        waitSeconds: z.number().int().min(0).max(240).optional().describe("How long to wait for the answers before replying with progress (default 45). The job goes on either way."),
      },
    },
    guarded(async ({ project, keywords, devices = "both", depth: depthIn, location, rule: ruleIn, recheck, confirm, confirmToken, dryRun, jobId, apply, waitSeconds }) => {
      const p = await resolveProject(project);

      // ---- reading a job, or applying its passes ---------------------------------------------------------------------
      if (jobId) {
        const job = await readSerpJob(jobId);
        if (job.client !== p.id) throw new Error(`Job ${jobId} belongs to another client.`);
        if (!apply) return json({ project: projectRef(p), ...jobView(job) });
        if (job.kind !== "qualify") throw new Error("Only a qualify_keywords job can be applied: this one is a plain SERP check.");
        if (!settled(job)) throw new Error(`${progressOf(job).open} check(s) of this job are still open: wait for it (read it with jobId) before tracking anything.`);
        const { rule, passes, open } = verdictsOf(job);
        if (!passes.length) return json({ project: projectRef(p), jobId, summary: "Nothing passed, so nothing would be tracked: every keyword stays filed.", dryRun: !!dryRun || !confirm, wrote: false, rule: { ...rule, text: ruleText(rule) }, ...(open.length ? { notJudged: open.map((v) => ({ keyword: v.keyword, why: v.reason })) } : {}) });
        const out = await updateTrackedKeywordsData({ project: p.id, keywords: passes.map((v) => ({ keyword: v.keyword, track: true, cadence: rule.cadence })), confirm: !!confirm && !dryRun, dryRun: !!dryRun });
        if (confirm && !dryRun && out.wrote) await markJobApplied(jobId, passes.map((v) => v.keyword)).catch(() => {});
        return json({
          ...out,
          jobId,
          rule: { ...rule, text: ruleText(rule) },
          passed: passes.length,
          stayFiled: (verdictsOf(job).fails.length),
          ...(open.length ? { notJudged: open.map((v) => ({ keyword: v.keyword, why: v.reason })) } : {}),
          summary: `Tracking the ${plural(passes.length, "keyword that passed", "keywords that passed")} (${rule.cadence}): ${out.summary}`,
        });
      }

      // ---- planning, and running ------------------------------------------------------------------------------------
      if (!keywords?.length) throw new Error("Pass keywords (the list to check), or jobId to read a job.");
      const rule = normalizeRule(ruleIn);
      const depth = normalizeSerpDepth(depthIn ?? Math.ceil(rule.topN / 10) * 10);
      if (depth < rule.topN) throw new Error(`depth ${depth} does not reach the rule's top ${rule.topN}: a keyword at #${rule.topN} would read as "not found". Use depth ${Math.ceil(rule.topN / 10) * 10} or more.`);
      const override = location ? toSerpLocation(location) : null;
      if (location && !override) throw new Error(`Cannot read the location "${location}". Use "City, ST", a state name, or "City,State,United States".`);
      const { tables } = await readTables(["project", "trackedKeyword", "serpCheck"]);
      const client = (tables.project || []).find((x) => x.id === p.id) ?? p;
      const rows = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
      const fallback = clientKeywordLocation(client)?.location;
      const seen = new Set();
      const dup = [];
      const wanted = [];
      for (const it of keywords) {
        const kw = (typeof it === "string" ? it : it.keyword).trim();
        const key = rosterKey(kw);
        if (!key) continue;
        if (seen.has(key)) {
          dup.push(kw);
          continue;
        }
        seen.add(key);
        const row = rows.find((k) => rosterKey(k.query) === key);
        wanted.push({ keyword: kw, location: (typeof it === "string" ? undefined : it.location) ?? row?.location ?? fallback, devices: devicesOf(devices), row });
      }
      const planned = planChecks({ p: client, tables, roster: rows, wanted, override, depth, recheck, reuseFresh: true });
      const notFiled = wanted.filter((w) => !w.row).map((w) => w.keyword);
      const stateOf = (w) => (w.row ? keywordState(w.row, false) : "not on the roster");
      const plan = {
        keywords: wanted.length,
        devices: devicesOf(devices),
        depth,
        checks: planned.count,
        reusedFromLast12Hours: planned.reused,
        costPerCheckUsd: planned.costPerCheckUsd,
        estimatedCostUsd: planned.estimatedCostUsd,
        rule: { ...rule, text: ruleText(rule) },
        groups: planned.groups.map((g) => ({ location: g.location, device: g.device, keywords: g.keywords.length, checkedFrom: [...new Set(Object.values(g.checkedFrom))] })),
        skipped: planned.skipped,
        ...(dup.length ? { listedTwice: dup } : {}),
        ...(notFiled.length ? { notOnTheRoster: notFiled, note: `${plural(notFiled.length, "keyword is", "keywords are")} not on the roster: it can be checked, but apply will not track it until it is filed (add_tracked_keywords).` } : {}),
        alreadyTracking: wanted.filter((w) => stateOf(w) === "tracking").map((w) => w.keyword),
      };
      const spec = {
        client: p.id,
        kind: "qualify",
        action: "Claude: qualify_keywords",
        label: `Claude qualify: ${plural(wanted.length, "keyword", "keywords")}, top ${depth}`,
        depth,
        rule,
        who: whoOf(client),
        source: "claude-mcp",
        entries: planned.entries,
      };
      // Buying something needs the server's signed quote for exactly this job (server/paidConfirm.mjs); reading what is stored does not.
      const mustQuote = planned.count > 0;
      if (!confirm || dryRun || (planned.count === 0 && planned.reused === 0) || (mustQuote && !confirmToken)) {
        const quote = mustQuote ? await quoteSerpJob(spec) : null;
        return json({
          project: projectRef(p),
          dryRun: true,
          ...(quote ? { confirmToken: quote.confirmToken, confirmTokenExpiresAt: quote.expiresAt } : {}),
          ...(confirm && !dryRun && mustQuote && !confirmToken ? { tokenNote: NEEDS_TOKEN } : {}),
          wrote: false,
          needsConfirm: planned.count > 0,
          summary:
            planned.count === 0
              ? planned.reused
                ? `Nothing to buy: all ${plural(planned.reused, "check is", "checks are")} stored from the last 12 hours. confirm: true reads them into the table.`
                : "Nothing to check."
              : `Would run ${planned.count} live check${planned.count === 1 ? "" : "s"} (${plural(wanted.length, "keyword", "keywords")} × ${devicesOf(devices).length === 2 ? "a computer and a phone" : devicesOf(devices)[0] === "mobile" ? "a phone" : "a computer"}, the top ${depth}) for about ${usd(planned.estimatedCostUsd)}${planned.reused ? `; ${planned.reused} more come free from checks of the last 12 hours` : ""}. Rule: ${ruleText(rule)}. Nothing was run: say the price to the owner, then pass confirm: true.`,
          plan,
        });
      }

      // ---- confirmed: one background job -----------------------------------------------------------------------------
      if (planned.count > 0) await assertCanSpend(planned.estimatedCostUsd);
      const { job, already } = await startSerpJob(spec, { confirmToken });
      const waited = await waitForJob(job.id, (waitSeconds ?? 45) * 1000);
      return json({
        project: projectRef(p),
        ...(already ? { note: "A qualify job for this client was already running, so nothing new was bought: this is that job (its keywords, not the ones in this call)." } : { cost: { estimatedUsd: planned.estimatedCostUsd, checks: planned.count } }),
        ...jobView(waited),
      });
    }),
  );
}
