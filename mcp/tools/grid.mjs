// The local map grid (docs/LOCAL-AND-AI-PLAN.md, phase L2): rank at every point around the shop, BrightLocal style.
//   grid_scan           WRITE (spends). Scan keywords over a grid centered on the shop's CONFIRMED pin. Without confirm: true: the cost only.
//   grid_results        READ. A scan: the client's four numbers, the change since the scan before, a text map of the ranks, who owns the map.
//   grid_competitors    READ. Per competitor over the newest scan: their four numbers and where they beat the client.
//   set_grid_schedule   WRITE (spends over time). The grid's size/spacing/zoom and the keywords on the WEEKLY switch (OFF by default).
// A scan takes a few minutes (DataForSEO's standard queue): start it, then read it back with grid_results.
import { z } from "zod";
import { normalizeGrid, scanCost } from "../../src/lib/grid/geometry.ts";
import { rankIn } from "../../src/lib/grid/metrics.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);
const SIZE = z.union([z.literal(5), z.literal(7), z.literal(9)]);
const opts = ({ size, spacing, zoom }) => `${size ? `&size=${size}` : ""}${spacing ? `&spacing=${spacing}` : ""}${zoom ? `&zoom=${zoom}` : ""}`;

/** The ranks as text, north at the top: "1 2 . 3" ("." not found, "x" no usable answer). */
const textMap = (points, size) => {
  const at = new Map(points.map((p) => [`${p.row}:${p.col}`, p]));
  return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => (at.get(`${r}:${c}`)?.suspect ? "x" : at.get(`${r}:${c}`)?.rank == null ? "." : String(at.get(`${r}:${c}`).rank)).padStart(2)).join(" "));
};

export function registerGridTools(server) {
  server.registerTool(
    "grid_scan",
    {
      title: "Scan the local map grid",
      description:
        "Scan keywords over a grid of points around the shop (default 7×7, a mile apart): one Google Maps check from each point, on DataForSEO's standard queue ($0.0006 each, so about $0.029 a keyword for 7×7). It needs the shop's pin CONFIRMED by the user (Client → Location). SPENDS: without confirm: true it returns only the plan and the cost. With it, the scans start at once and finish in a few minutes: read them with grid_results. Agree it with the user first. Never loops: one scan per keyword, and a keyword already being scanned is skipped.",
      inputSchema: {
        project: PROJECT,
        keywords: z.array(z.string().min(1)).min(1).max(20),
        size: SIZE.optional().describe("Points per side (5, 7 or 9). Default: the client's grid, else 7."),
        spacing: z.number().min(0.25).max(10).optional().describe("Miles between neighbouring points. Default: the client's grid, else 1."),
        zoom: z.number().int().min(3).max(21).optional().describe("Maps zoom per point. Default 14."),
        confirm: z.boolean().optional().describe("Must be true to start the scans: they cost money."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keywords, size, spacing, zoom, confirm, dryRun }) => {
      const p = await resolveProject(project);
      const base = `grid/scan?client=${q(p)}&keywords=${encodeURIComponent(keywords.join("|"))}${opts({ size, spacing, zoom })}`;
      const plan = await market(base, { method: "POST" });
      if (!confirm || dryRun) {
        return json({
          project: projectRef(p),
          dryRun: true,
          wrote: false,
          summary: `${plan.keywords.length} keyword(s) × ${plan.cost.points} points = ${plan.cost.checks} map checks, about $${plan.cost.usd} (${plan.cfg.size}×${plan.cfg.spacingMiles}-mile grid around the confirmed shop pin). This spends money: pass confirm: true to start them.`,
          grid: plan.cfg,
          cost: plan.cost,
        });
      }
      const r = await market(`${base}&confirm=1&source=claude`, { method: "POST" });
      return json({ project: projectRef(p), dryRun: false, started: r.started, costUsd: r.costUsd, note: "The scans run in the background and take a few minutes. Read them with grid_results.", ...(r.code === "spend-ceiling" ? { stopped: r.reason } : {}) });
    }),
  );

  server.registerTool(
    "grid_results",
    {
      title: "Map grid results",
      description:
        "Read-only. A keyword's map grid scan (the newest finished one, or the nearest on or before `date`): the client's four numbers (average rank over the points where it was found; average total rank with not-found counting as 21; the share of points in the top 3; the share of points where it is found at all), the change since the scan before, the ranks as a text map (north at the top, \".\" not found), and who owns the map (the businesses with the best share of top 3). Without a scan it says how to start one (grid_scan).",
      inputSchema: { project: PROJECT, keyword: z.string(), date: z.string().optional().describe("yyyy-mm-dd: the scan on or before this day.") },
    },
    guarded(async ({ project, keyword, date }) => {
      const p = await resolveProject(project);
      const list = await market(`grid/scans?client=${q(p)}&keyword=${encodeURIComponent(rosterKey(keyword))}`);
      const cut = date ? Date.parse(`${date}T23:59:59Z`) : Infinity;
      const running = list.scans.filter((s) => s.status === "running");
      /** "34 of 81 points answered, running for 2:10": a running scan's progress, in words. */
      const progressOf = (s) => {
        const pr = s.progress ?? { answered: 0, failed: 0, total: s.size * s.size, elapsedMs: Date.now() - s.startedAt };
        const secs = Math.round(pr.elapsedMs / 1000);
        return { scanId: s.id, status: "running", pointsAnswered: pr.answered, pointsFailed: pr.failed, pointsInGrid: pr.total, percent: pr.total ? Math.round((pr.answered / pr.total) * 100) : 0, running: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`, text: `Scanning: ${pr.answered} of ${pr.total} points answered, running for ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}. Google Maps checks usually take 1-5 minutes and sometimes longer; a server restart does not lose them.` };
      };
      const sc = list.scans.find((s) => (s.status === "done" || s.status === "partial") && s.startedAt <= cut);
      if (!sc) {
        return json({ project: projectRef(p), keyword, found: false, ...(running.length ? { scanning: running.map(progressOf), note: running.map((s) => progressOf(s).text).join(" ") } : { note: "No map grid scan for this keyword yet: grid_scan (about $0.029 for 7×7), after the user confirms the shop's pin." }), history: list.scans.map((s) => ({ id: s.id, status: s.status, startedAt: iso(s.startedAt) })) });
      }
      const d = await market(`grid/scan?client=${q(p)}&id=${sc.id}`);
      const m = d.metrics;
      return json({
        project: projectRef(p),
        keyword: sc.keyword,
        scannedAt: iso(sc.startedAt),
        status: sc.status,
        ...(running.length ? { newerScanRunning: running.map(progressOf) } : {}),
        ...(sc.error ? { problem: sc.error } : {}),
        grid: { size: sc.size, spacingMiles: sc.spacingMiles, zoom: sc.zoom, center: sc.center },
        you: { pointsCounted: m.points, averageRank: m.avgRank, averageTotalRank: m.avgTotalRank, shareOfTop3Percent: m.shareTop3, foundAtPercent: m.foundAt },
        changeSinceLastScan: d.change ? { previousScan: iso(d.previous.scan.startedAt), shareOfTop3Points: d.change.shareTop3, averageTotalRank: d.change.avgTotalRank, foundAtPoints: d.change.foundAt } : null,
        map: textMap(d.points, sc.size),
        mapKey: "Ranks of the client at each point, north at the top. . = not found in the top 20, x = no usable answer.",
        whoOwnsTheMap: d.leaders.slice(0, 8).map((l) => ({ name: l.name, domain: l.domain, shareOfTop3Percent: l.shareTop3, averageTotalRank: l.avgTotalRank, foundAtPercent: l.foundAt })),
        history: list.scans.filter((s) => s.metrics).map((s) => ({ at: iso(s.startedAt), shareOfTop3Percent: s.metrics.shareTop3, averageTotalRank: s.metrics.avgTotalRank })).reverse(),
      });
    }),
  );

  server.registerTool(
    "grid_competitors",
    {
      title: "Who owns the map",
      description:
        "Read-only. For a keyword's newest map grid scan: every competitor's four numbers (average rank, average total rank, share of top 3, found at) and where they beat the client: how many points they rank above it, and in which direction from the shop (north, east, ...). The competitor with the best share of top 3 owns the map.",
      inputSchema: { project: PROJECT, keyword: z.string(), limit: z.number().int().min(1).max(30).optional() },
    },
    guarded(async ({ project, keyword, limit }) => {
      const p = await resolveProject(project);
      const list = await market(`grid/scans?client=${q(p)}&keyword=${encodeURIComponent(rosterKey(keyword))}`);
      const sc = list.scans.find((s) => s.status === "done" || s.status === "partial");
      if (!sc) return json({ project: projectRef(p), keyword, found: false, note: "No finished map grid scan for this keyword: grid_scan first." });
      const d = await market(`grid/scan?client=${q(p)}&id=${sc.id}`);
      const mid = (sc.size - 1) / 2;
      const dir = (r, c) => `${r < mid ? "north" : r > mid ? "south" : ""}${c < mid ? "west" : c > mid ? "east" : ""}` || "center";
      const used = d.points.filter((x) => !x.suspect);
      return json({
        project: projectRef(p),
        keyword: sc.keyword,
        scannedAt: iso(sc.startedAt),
        you: { shareOfTop3Percent: d.metrics.shareTop3, averageTotalRank: d.metrics.avgTotalRank, foundAtPercent: d.metrics.foundAt },
        competitors: d.leaders.slice(0, limit ?? 10).map((l) => {
          const better = used.filter((x) => {
            const theirs = rankIn(x.top, l.key);
            return theirs != null && (x.rank == null || theirs < x.rank);
          });
          const where = {};
          for (const x of better) where[dir(x.row, x.col)] = (where[dir(x.row, x.col)] ?? 0) + 1;
          return { name: l.name, domain: l.domain, shareOfTop3Percent: l.shareTop3, averageTotalRank: l.avgTotalRank, foundAtPercent: l.foundAt, pointsWhereTheyBeatYou: better.length, wherePointsAreFromTheShop: where };
        }),
      });
    }),
  );

  server.registerTool(
    "set_grid_schedule",
    {
      title: "Set the map grid's size and weekly scans",
      description:
        "Set a client's map grid (size 5/7/9, miles between points, zoom) and which keywords are scanned WEEKLY (the weekly switch, OFF for every keyword until set). Each weekly scan spends (about $0.029 a keyword for 7×7, so about $0.13 a month each); without confirm: true it returns only the cost. Needs the shop's pin confirmed by the user. Off (an empty list) needs no confirm. Agree it with the user first.",
      inputSchema: {
        project: PROJECT,
        weekly: z.array(z.string()).max(30).optional().describe("The keywords to scan every week; [] switches them all off. Omit to leave as is."),
        size: SIZE.optional(),
        spacing: z.number().min(0.25).max(10).optional(),
        zoom: z.number().int().min(3).max(21).optional(),
        confirm: z.boolean().optional().describe("Must be true to switch weekly scans on."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, weekly, size, spacing, zoom, confirm, dryRun }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const cfg = normalizeGrid({ ...(p.mapGrid ?? {}), ...(size ? { size } : {}), ...(spacing ? { spacingMiles: spacing } : {}), ...(zoom ? { zoom } : {}) });
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active").map((k) => rosterKey(k.query));
      const nextWeekly = weekly ? [...new Set(weekly.map((k) => rosterKey(k)))] : (p.mapGrid?.weekly ?? []);
      const unknown = nextWeekly.filter((k) => !roster.includes(k));
      if (unknown.length) throw new Error(`Not active tracked keywords for ${p.name}: ${unknown.join(", ")}.`);
      const per = scanCost(cfg, 1).perKeywordUsd;
      const month = +(nextWeekly.length * per * (30 / 7)).toFixed(4);
      // Anything that raises what the weekly scans cost needs confirm: a keyword that is new, or a bigger grid for the keywords already on.
      const before = p.mapGrid?.weekly ?? [];
      const oldMonth = +(before.length * scanCost(normalizeGrid(p.mapGrid), 1).perKeywordUsd * (30 / 7)).toFixed(4);
      const spendsMore = month > oldMonth + 1e-9 || nextWeekly.some((k) => !before.map(rosterKey).includes(k));
      if (dryRun || (spendsMore && !confirm)) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `${nextWeekly.length} keyword(s) scanned weekly on a ${cfg.size}×${cfg.size} grid, ${cfg.spacingMiles} mile(s) apart: $${per} a scan, about $${month} over 30 days.${spendsMore ? " This spends money: pass confirm: true to save it." : ""}`, grid: cfg, weekly: nextWeekly, costOver30Days: month });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, mapGrid: { ...cfg, weekly: nextWeekly }, updatedAt: clock().now } }] };
      });
      return json({ project: projectRef(p), ...writeReport(nextWeekly.length ? `Weekly map grid scans on for ${nextWeekly.length} keyword(s) (about $${month} over 30 days).` : "No weekly map grid scans.", out), grid: cfg, weekly: nextWeekly });
    }),
  );
}
