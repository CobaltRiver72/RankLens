// Map grid size from results (Kalraj, 2026-10-23; src/lib/grid/sizePlan.ts, docs/ONBOARDING-PLAN.md Part 2).
//   grid_size_plan  READ by default (free: what to scan next per Core service, with the price). `confirm: true` starts the next step's scans (PAID, price shown first);
//                   `apply: true` writes the sizes the services have settled on (free) and records every service's result on the client (project.onboarding.gridSizing).
// The rule: per Core service scan its top 3 keywords at 7×7; strong (the client in the Maps top 3 at 80% of points or more, the average of the 3; the percentage is a
// profile setting) → the next step (9×9, then wider spacing, then zoom out), one step at a time with its price first; not strong → stop. The service settles on the first
// step where it is not strong (or the widest when it is strong all the way), and that size is used for ALL its keywords on the grid schedule.
import { z } from "zod";
import { pickProfile, normalizeProfiles, isCityKeyword } from "../../src/lib/onboarding/profile.ts";
import { normalizeOnboarding } from "../../src/lib/onboarding/state.ts";
import { savedGrid } from "../../src/lib/grid/geometry.ts";
import { gridSchedule, hasOwnGrid, keywordGridOf } from "../../src/lib/grid/schedule.ts";
import { isImportedSource } from "../../src/lib/grid/import.ts";
import { DEFAULT_STRONG_PCT, ownGridFor, planServiceSize, probeKeywords, recordOf, serviceKeywords, sizeLadder, stepLabel } from "../../src/lib/grid/sizePlan.ts";
import { pageKey } from "../../src/lib/rank/trackedPositions.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { DRY_RUN, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteOf } from "../paidConfirm.mjs";

const q = encodeURIComponent;
const usd = (n) => `$${+Number(n).toFixed(4)}`;

async function loadProfiles() {
  try {
    const res = await authedFetch("/api/onboarding/profiles");
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) return normalizeProfiles(body.profiles);
  } catch {
    /* the shipped profiles */
  }
  return normalizeProfiles(null);
}

export function registerGridSizingTools(server) {
  server.registerTool(
    "grid_size_plan",
    {
      title: "Size the map grid from results, per Core service (price first, step by step)",
      description:
        "Read-only and free by default: for each Core service (or the one named) it says where the sizing stands and what to do next. The rule (Kalraj's): scan the service's top 3 keywords at 7×7 (its main keyword, then money keywords, city keywords left out); STRONG = the client is in the Maps top 3 on at least `strongPct` percent of the grid's points (default 80, a setting of the onboarding profile; the average of the probe keywords); strong → the next step, one at a time (9×9, then miles further apart, then zoomed out one step), each priced first; not strong → stop. The service settles on the first step where it is NOT strong (a service weak at 7×7 stays 7×7: the work is to capture more of that grid), or on the widest step when strong all the way; that size is then used for ALL its keywords on the grid schedule. A scan already stored for a step is reused, never bought twice. With `confirm: true` it STARTS the next step's scans for the services that need them (PAID: each service's price is in the dry run, say the total to Kalraj first; the dry run carries a confirmToken (one signed price per scan) that confirm: true must pass back, or nothing starts; needs the shop's pin confirmed; the scans take a few minutes: call again to read them and go on). With `apply: true` it writes the settled sizes to those services' scheduled keywords (free; no scan) and records every service's result and size on the client (project.onboarding.gridSizing: the size and why), which the Setup tab shows. The grid's KEYWORDS and their cadence stay Kalraj's gate 8: this never schedules a keyword.",
      inputSchema: {
        project: PROJECT,
        service: z.string().optional().describe("Only this service (by name). Default: every Core service."),
        keywords: z.array(z.string()).max(10).optional().describe("With `service`: the keywords to scan instead of its top 3."),
        strongPct: z.number().min(50).max(100).optional().describe("Strong = at least this percent of points in the top 3. Default: the onboarding profile's (80)."),
        confirm: z.boolean().optional().describe("true: start the next step's scans (they spend; price shown in the dry run). Omit: only the plan."),
        confirmToken: CONFIRM_TOKEN,
        apply: z.boolean().optional().describe("true: write the settled sizes to the services' scheduled keywords and record the results on the client. Free."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, service, keywords: only, strongPct, confirm, confirmToken, apply, dryRun }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "servicePage", "trackedKeyword", "sitePage"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const profiles = await loadProfiles();
      const profile = pickProfile(profiles, p.onboarding?.profile?.id) ?? pickProfile(profiles);
      const strong = strongPct ?? profile.gridSizing.strongPct ?? DEFAULT_STRONG_PCT;
      const rows = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id).map((k) => ({ query: k.query, status: k.status, tier: k.tier, priority: k.priority, tags: k.tags, pageUrl: k.pageUrl }));
      const locKeys = new Set((tables.sitePage || []).filter((x) => x.projectId === p.id && x.kind === "location").map((x) => pageKey(x.url)));
      const isCity = (r) => isCityKeyword(r, locKeys);
      const all = (tables.servicePage || []).filter((s) => s.projectId === p.id);
      const picked = service ? all.filter((s) => s.name.trim().toLowerCase() === service.trim().toLowerCase()) : all.filter((s) => s.core);
      if (service && !picked.length) throw new Error(`${p.name} has no service called "${service}": ${all.map((s) => s.name).join(", ") || "none saved"}.`);
      if (!picked.length) throw new Error(`${p.name} has no Core service picked yet (gate 2): pick the Core services first, or name a service.`);
      const ladder = sizeLadder({ spacingMiles: profile.grid.spacingMiles, zoom: profile.grid.zoom });
      const client = savedGrid(p.mapGrid);
      const scheduled = new Set(gridSchedule(p.mapGrid).map((g) => rosterKey(g.keyword)));
      const c = clock();

      const results = [];
      for (const s of picked) {
        const probes = service && only?.length ? only : probeKeywords(s, rows, isCity, profile.gridSizing.probes);
        const scans = [];
        for (const k of probes) {
          const r = await market(`grid/scans?client=${q(p.id)}&keyword=${q(rosterKey(k))}`);
          for (const x of r.scans ?? []) scans.push({ id: x.id, keyword: x.keyword, size: x.size, spacingMiles: x.spacingMiles, zoom: x.zoom, status: x.status, startedAt: x.startedAt, imported: isImportedSource(x.source), metrics: x.metrics ?? null });
        }
        const sizing = planServiceSize({ service: s.name, keywords: probes, scans, ladder, strongPct: strong });
        const every = serviceKeywords(s, rows, isCity);
        results.push({ s, sizing, scheduledKeywords: every.filter((k) => scheduled.has(rosterKey(k))), notScheduled: every.filter((k) => !scheduled.has(rosterKey(k))).length });
      }

      const toScan = results.filter((r) => r.sizing.state === "scan-next");
      const totalNext = +toScan.reduce((n, r) => n + r.sizing.next.usd, 0).toFixed(4);
      const settled = results.filter((r) => r.sizing.state === "settled");
      const view = {
        project: projectRef(p),
        rule: `STRONG = the client in the Maps top 3 at ${strong}% of grid points or more (average of the probe keywords). Steps: ${ladder.map(stepLabel).join(" → ")}.`,
        profile: { id: profile.id, startsAt: stepLabel(ladder[0]) },
        services: results.map(({ s, sizing, scheduledKeywords, notScheduled }) => ({
          service: s.name,
          state: sizing.state,
          probeKeywords: sizing.keywords,
          reason: sizing.reason,
          steps: sizing.steps.map((r) => ({ grid: stepLabel(r.step), averageSharePercentInTop3: r.averagePct, strong: r.strong, keywords: r.probes.map((x) => ({ keyword: x.keyword, state: x.state, sharePercentInTop3: x.sharePct })) })),
          ...(sizing.next ? { next: { grid: stepLabel(sizing.next.step), scan: sizing.next.keywords, checks: sizing.next.checks, costUsd: sizing.next.usd } } : {}),
          ...(sizing.settled ? { settledOn: stepLabel(sizing.settled), appliesTo: scheduledKeywords, ...(notScheduled ? { notOnTheGridSchedule: `${notScheduled} keyword(s) of this service are not on the grid schedule (gate 8): they are not scanned and not changed.` } : {}) } : {}),
        })),
        ...(toScan.length ? { nextStepCostUsd: totalNext, nextStepNote: `Scanning the next step for ${toScan.length} service(s) costs about ${usd(totalNext)} in all (each scan is $0.0006 a point).` } : {}),
      };

      // Each scan is its own paid call with its own grid: the server quotes each one (a free dry run) and the tokens travel as ONE confirmToken, comma-separated, in the plan's order.
      const scanUrl = (n) => `grid/scan?client=${q(p.id)}&keywords=${q(n.keywords.join("|"))}&size=${n.step.size}&spacing=${n.step.spacingMiles}&zoom=${n.step.zoom}`;
      const dryAnswer = (!confirm && !apply) || dryRun;
      const quotes = toScan.length && (confirm || dryAnswer) ? await Promise.all(toScan.map(({ sizing }) => market(scanUrl(sizing.next), { method: "POST" }).catch(() => null))) : [];
      const tokens = quotes.map((x) => quoteOf(x)?.confirmToken ?? "");
      const quoteFirst = !!confirm && !dryRun && !confirmToken && tokens.some(Boolean);
      if (dryAnswer || quoteFirst) {
        return json({
          ...view,
          dryRun: true,
          wrote: false,
          ...(tokens.some(Boolean) ? { confirmToken: tokens.join(","), confirmTokenExpiresAt: Math.min(...quotes.map((x) => quoteOf(x)?.expiresAt).filter(Boolean)) } : {}),
          summary: `${settled.length} of ${results.length} service(s) settled${toScan.length ? `; ${toScan.length} need their next step scanned for about ${usd(totalNext)}` : ""}. Nothing was scanned or written: say the price to Kalraj, then pass confirm: true and the confirmToken to scan${settled.length ? " and apply: true to write the settled sizes" : ""}.${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}`,
        });
      }

      // 1. PAID: start the next step's scans (one call per service: each has its own grid).
      const started = [];
      let spent = 0;
      let stopped = null;
      if (confirm) {
        const given = String(confirmToken ?? "").split(",");
        for (const [i, { s, sizing }] of toScan.entries()) {
          const n = sizing.next;
          const r = await market(`${scanUrl(n)}&confirm=1&source=claude`, { method: "POST", headers: confirmHeaders(given[i]) }).catch((e) => ({ ok: false, reason: String(e?.message || e) }));
          if (r.started?.length) {
            started.push({ service: s.name, grid: stepLabel(n.step), keywords: r.started.map((x) => x.keyword) });
            spent += r.costUsd ?? 0;
          }
          if (r.code === "spend-ceiling" || r.ok === false) {
            stopped = r.reason || r.code || "the scan did not start";
            break;
          }
        }
      }

      // 2. FREE: apply the settled sizes to the services' scheduled keywords, and record every service's result on the client.
      let applied = [];
      let kept = [];
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          const ob = normalizeOnboarding(cur.onboarding);
          const prev = ob.gridSizing?.services ?? {};
          const own = { ...(cur.mapGrid?.keywordGrid ?? {}) };
          const records = { ...prev };
          applied = [];
          kept = [];
          // A keyword whose own grid was set by hand (not by an earlier apply here, or changed since) keeps it: only Kalraj changes that.
          const handSet = (k, name) => {
            if (!hasOwnGrid(cur.mapGrid, k)) return false;
            const was = prev[name];
            if (!was?.settled || !(was.appliedTo ?? []).some((x) => rosterKey(x) === rosterKey(k))) return true;
            const e = keywordGridOf(cur.mapGrid, k);
            return e.size !== was.settled.size || Math.abs(e.spacingMiles - was.settled.spacingMiles) > 0.001 || e.zoom !== was.settled.zoom;
          };
          for (const { s, sizing, scheduledKeywords: allScheduled } of results) {
            const scheduledKeywords = allScheduled.filter((k) => !handSet(k, s.name));
            if (apply && sizing.state === "settled" && sizing.settled && scheduledKeywords.length < allScheduled.length) kept.push(...allScheduled.filter((k) => !scheduledKeywords.includes(k)));
            let keep = prev[s.name] ? { appliedTo: prev[s.name].appliedTo, appliedAt: prev[s.name].appliedAt } : undefined;
            if (apply && sizing.state === "settled" && sizing.settled) {
              const o = ownGridFor(sizing.settled, savedGrid(cur.mapGrid));
              for (const k of scheduledKeywords) {
                if (Object.keys(o).length) own[rosterKey(k)] = o;
                else delete own[rosterKey(k)];
              }
              keep = { appliedTo: scheduledKeywords, appliedAt: c.now };
              applied.push({ service: s.name, grid: stepLabel(sizing.settled), keywords: scheduledKeywords });
            }
            records[s.name] = recordOf(sizing, c.now, keep);
          }
          const mapGrid = apply ? { ...(cur.mapGrid ?? {}), keywordGrid: own } : cur.mapGrid;
          const next = { ...cur, ...(apply ? { mapGrid } : {}), onboarding: { ...ob, gridSizing: { strongPct: strong, updatedAt: c.now, services: records }, override: cur.onboarding?.override ?? null, overrideLog: cur.onboarding?.overrideLog ?? [], updatedAt: c.now }, updatedAt: c.now, updatedBy: CLAUDE };
          return { ops: [{ op: "put", table: "project", row: next }] };
        },
        {},
      );
      forgetProjects();
      return json({
        ...view,
        ...writeReport(`${started.length ? `Started the next step's scans for ${started.length} service(s) (${usd(spent)}). ` : ""}${applied.length ? `Applied the settled size to ${applied.reduce((n, a) => n + a.keywords.length, 0)} scheduled keyword(s) of ${applied.length} service(s). ` : ""}Recorded each service's result on the client.`, { ...out, changes: out.changes.map((x) => ({ table: x.table, key: x.key, status: x.status })) }),
        ...(started.length ? { started, costUsd: +spent.toFixed(4), next: "The scans take a few minutes. Call grid_size_plan again to read them and see the next step." } : {}),
        ...(stopped ? { stopped } : {}),
        ...(applied.length ? { applied } : {}),
        ...(kept.length ? { keptTheirOwnGrid: kept, keptNote: "These keywords already scan on a grid someone set by hand: it was left as it is. Change it with set_grid_schedule (keywordGrid) when Kalraj says." } : {}),
      });
    }),
  );
}
