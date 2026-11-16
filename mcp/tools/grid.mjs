// The local map grid (docs/LOCAL-AND-AI-PLAN.md, phase L2): rank at every point around the shop, BrightLocal style.
//   grid_scan           WRITE (spends). Scan keywords over a grid centered on the shop's CONFIRMED pin. Without confirm: true: the cost only.
//   grid_results        READ. A scan: the client's four numbers, the change since the scan before, a text map of the ranks, who owns the map.
//   grid_competitors    READ. Per competitor over the newest scan: their four numbers and where they beat the client.
//   import_grid_scan    WRITE (free). Bring in a scan made in another tool (BrightLocal): dry run by default, confirm: true writes.
//   set_grid_scan_aside WRITE (free, reversible). Set a scan aside (kept, hidden from every read and number) or bring it back. Only when asked. (Deleting a scan is the owner's, in the app only: no MCP tool.)
//   rescore_grid_scans  WRITE (free, undoable). Re-score stored scans so the client is matched by its listing id first, then its website (a listing that links to another site was counted as a competitor). Dry run: before/after %.
//   set_grid_schedule   WRITE (spends over time). The grid's size/spacing/zoom and which keywords are scanned on their own, each weekly,
//                       every 2 weeks or monthly (OFF by default; the old `weekly` list still works).
// A scan takes a few minutes (DataForSEO's standard queue): start it, then read it back with grid_results.
import { z } from "zod";
import { GRID_SIZES, MAX_SPACING, MIN_SPACING, isZoomChoice, savedGrid, scanCost } from "../../src/lib/grid/geometry.ts";
import { GRID_IMPORT_SOURCES, importLabel, isImportedSource, scanLabel } from "../../src/lib/grid/import.ts";
import { GRID_CADENCE_LABEL, gridMonthlyCost, gridSchedule, hasOwnGrid, keywordGridOf, withClientGrid, withGridSchedule, withKeywordGrid } from "../../src/lib/grid/schedule.ts";
import { rankIn, wideningText } from "../../src/lib/grid/metrics.ts";
import { gaveUpText } from "../../src/lib/grid/keywordStatus.ts";
import { NO_BUSINESSES_TEXT, NO_RESULTS_RETRY_DAYS, noResultsClaudeText, noResultsHold } from "../../src/lib/grid/noResults.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteFirst, tokenFields } from "../paidConfirm.mjs";

/** Does a scan belong to the `source` asked for (any | ranklens | an import tool)? */
const fromSource = (s, want) => !want || want === "any" || (want === "ranklens" ? !isImportedSource(s.source) : s.source === want);
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);
const SIZE = z.union(GRID_SIZES.map((n) => z.literal(n)));
/** A scan's source in words: RankLens's own, or "BrightLocal · 9×9 · 2 mi". */
const sourceOf = (s) => (isImportedSource(s.source) ? { source: s.source, imported: true, label: importLabel(s) } : { source: "ranklens", imported: false });
const opts = ({ size, spacing, zoom }) => `${size ? `&size=${size}` : ""}${spacing ? `&spacing=${spacing}` : ""}${zoom ? `&zoom=${zoom}` : ""}`;

const INCLUDE_ASIDE = z.boolean().optional().describe("Also read scans that were SET ASIDE (kept but hidden: a test scan, a wrong grid, a bad run). Default false: they are left out of every number and the answer says how many.");
/** "2 scans set aside were left out", for the answer when set-aside scans exist and were not asked for. */
const asideNote = (list, include) => (!include && list.setAsideCount > 0 ? { setAsideLeftOut: list.setAsideCount, setAsideNote: `${list.setAsideCount} scan${list.setAsideCount === 1 ? " was" : "s were"} set aside for this keyword and left out. Pass includeSetAside: true to read ${list.setAsideCount === 1 ? "it" : "them"}.` } : {});
/** A scan that is set aside says so (and why) wherever it is listed. */
const asideOf = (s) => (s.setAside ? { setAside: { at: iso(s.setAside.at), reason: s.setAside.reason ?? null, by: s.setAside.by } } : {});

/**
 * A keyword whose newest answer is "Google Maps lists no businesses here" (a scan stored `no_results`: kept, never a failure) says so with a clear flag
 * wherever a scan is read: `noBusinessesOnMaps: true`, the day, why, and the day it may be scanned again. null when the newest answer is a real scan.
 * `cut`: only scans on or before this time count (grid_results with a date). Added fields only: nothing that was there is renamed or removed.
 */
const noBusinessesOf = (scans, keyword, cut = Infinity) => {
  const h = noResultsHold(scans.filter((s) => s.startedAt <= cut), Date.now());
  if (!h) return null;
  const sc = scans.find((s) => s.status === "no_results" && s.startedAt === h.at);
  return {
    noBusinessesOnMaps: true,
    noBusinessesOnMapsDetail: { text: `${NO_BUSINESSES_TEXT}: ${noResultsClaudeText(keyword, h.at)}`, checkedAt: iso(h.at), scanId: sc?.id ?? null, why: sc?.error ?? null, scannedAgainAfter: iso(h.until), retryDue: h.expired, notAFailure: true, meaning: `Google Maps lists no businesses for this search around the shop. That is the answer (kept, ranks nothing, not an error): there are no ranks, no averages and no competitors to read for it. The schedule leaves it alone for ${NO_RESULTS_RETRY_DAYS} days; pick another grid keyword, or pass force: true to grid_scan to scan it anyway.` },
  };
};

/** The ranks as text, north at the top: "1 2 . 3" ("." not found, "x" no usable answer). */
const textMap = (points, size) => {
  const at = new Map(points.map((p) => [`${p.row}:${p.col}`, p]));
  return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => (at.get(`${r}:${c}`)?.suspect ? "x" : at.get(`${r}:${c}`)?.rank == null ? "." : String(at.get(`${r}:${c}`).rank)).padStart(2)).join(" "));
};

/**
 * Scheduled keywords whose scans gave up for good (two failed scans in a row: the schedule stops buying the same broken scan), with the last
 * error. Nothing said so before except the scheduler's log. A scan by hand that works starts it again. [] when none, or when the store can't say.
 */
async function gaveUpList(p) {
  try {
    const r = await market(`grid/keywords?client=${q(p)}`);
    return (r.keywords ?? []).filter((k) => k.gaveUp).map((k) => ({ keyword: k.keyword, error: k.gaveUpError ?? null, at: iso(k.gaveUpAt), text: gaveUpText(k) }));
  } catch {
    return [];
  }
}

export function registerGridTools(server) {
  server.registerTool(
    "grid_scan",
    {
      title: "Scan the local map grid",
      description:
        "Scan keywords over a grid of points around the shop (3×3 up to 15×15, default 7×7, 0.1 to 10 miles apart): one Google Maps check from each point, on DataForSEO's standard queue ($0.0006 each, so about $0.029 a keyword for 7×7). It needs the shop's pin CONFIRMED by the user (Client → Location). SPENDS: without confirm: true it returns only the plan and the cost. With it, the scans start at once and finish in a few minutes: read them with grid_results. Agree it with the user first. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, and without it nothing is started. Never loops: one scan per keyword, and a keyword already being scanned is skipped. A point where Google lists fewer than 5 businesses (a thin answer: too zoomed in for the area) is asked again a step wider, at most twice and never wider than zoom 10, $0.0006 a point each time (through the spend guard, added to the scan's cost); grid_results lists those points. The client's saved zoom (set_grid_schedule, or Map grid → Scan settings) is used unless zoom is passed.",
      inputSchema: {
        project: PROJECT,
        keywords: z.array(z.string().min(1)).min(1).max(20),
        size: SIZE.optional().describe("Points per side: 3, 5, 7, 9, 11, 13 or 15. Default: the client's grid, else 7. A 15×15 is 225 checks, about $0.135 a keyword."),
        spacing: z.number().min(MIN_SPACING).max(MAX_SPACING).optional().describe("Miles between neighbouring points: 0.1, 0.25, 0.5, then 1 to 10. Default: the client's grid, else 1."),
        zoom: z.number().int().min(3).max(21).optional().describe("Maps zoom per point. Default 12 (at 14 Google lists only the few businesses in a small window, so ranks read wrong)."),
        force: z.boolean().optional().describe("Scan a keyword even though Google Maps lists no businesses for it (its newest answer is stored: not scanned again for 90 days). Default false: such a keyword is skipped, because the same scan would find the same nothing."),
        confirm: z.boolean().optional().describe("Must be true to start the scans: they cost money."),
        confirmToken: CONFIRM_TOKEN,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keywords, size, spacing, zoom, force, confirm, confirmToken, dryRun }) => {
      const p = await resolveProject(project);
      const base = `grid/scan?client=${q(p)}&keywords=${encodeURIComponent(keywords.join("|"))}${opts({ size, spacing, zoom })}${force ? "&force=1" : ""}`;
      // Keywords Google Maps lists no businesses for: said first, never scanned again silently (the server skips them unless force is passed).
      const noResultsOut = (r) => (r.noResults?.length ? { noResults: r.noResults, noBusinessesOnMaps: r.noResults.map((x) => x.keyword), noResultsNote: r.noResultsNote } : {});
      const plan = await market(base, { method: "POST" });
      const asked = new Set(keywords.map((k) => rosterKey(k)));
      const gaveUp = (await gaveUpList(p)).filter((g) => asked.has(rosterKey(g.keyword)));
      const gaveUpOut = gaveUp.length ? { gaveUp, gaveUpNote: "These keywords' scheduled scans gave up after two failed scans in a row; the scan below is the by-hand scan that starts them again." } : {};
      if (!confirm || dryRun || quoteFirst({ confirm, confirmToken }, plan)) {
        return json({
          project: projectRef(p),
          dryRun: true,
          wrote: false,
          summary: `${plan.keywords.length} keyword(s) × ${plan.cost.points} points = ${plan.cost.checks} map checks, about $${plan.cost.usd} (${plan.cfg.size}×${plan.cfg.spacingMiles}-mile grid around the confirmed shop pin). This spends money: pass confirm: true and the confirmToken to start them.${confirm && !dryRun ? ` ${QUOTE_FIRST_NOTE}` : ""}`,
          grid: plan.cfg,
          cost: plan.cost,
          ...tokenFields(plan),
          ...noResultsOut(plan),
          ...gaveUpOut,
        });
      }
      const r = await market(`${base}&confirm=1&source=claude`, { method: "POST", headers: confirmHeaders(confirmToken) });
      return json({ project: projectRef(p), dryRun: false, started: r.started, costUsd: r.costUsd, ...(r.skipped?.length ? { skipped: r.skipped, skippedNote: "Google Maps lists no businesses for these keywords (kept as an answer, not an error): they were not scanned. Pass force: true to scan one anyway." } : {}), ...gaveUpOut, note: "The scans run in the background and take a few minutes. Read them with grid_results.", ...(r.code === "spend-ceiling" ? { stopped: r.reason } : {}) });
    }),
  );

  server.registerTool(
    "grid_results",
    {
      title: "Map grid results",
      description:
        "Read-only. A keyword's map grid scan (the newest finished one, or the nearest on or before `date`): the client's four numbers (average rank over the points where it was found; average total rank with not-found counting as the scan depth + 1; the share of points in the top 3; the share of points where it is found at all), the change since the scan before, the ranks as a text map (north at the top, \".\" not found), and who owns the map (the businesses with the best share of top 3). Includes scans imported from another tool (`source` brightlocal: that tool's own grid, labelled, free): they are never comparable with a RankLens scan; ask for only RankLens's own with source: \"ranklens\". Without a scan it says how to start one (grid_scan). Also says: `isNew` (true when the keyword's newest scan finished after the owner last opened that keyword on the Map grid screen, within the last 7 days; an imported scan is never new; reading it here never marks anything seen), `finishedAt` (when that newest scan finished) and `scanning` ({ answered, total, startedAt } while a scan of this keyword is running, else null).",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        date: z.string().optional().describe("yyyy-mm-dd: the scan on or before this day."),
        includeSetAside: INCLUDE_ASIDE,
        source: z.enum(["any", "ranklens", ...GRID_IMPORT_SOURCES]).optional().describe("Which scans to read: any (default), only RankLens's own, or only one import tool's (brightlocal). An imported scan is a different grid: never compare its numbers with a RankLens scan's."),
      },
    },
    guarded(async ({ project, keyword, date, source, includeSetAside }) => {
      const p = await resolveProject(project);
      const all = await market(`grid/scans?client=${q(p)}&keyword=${encodeURIComponent(rosterKey(keyword))}${includeSetAside ? "&includeSetAside=1" : ""}`);
      const list = { ...all, scans: all.scans.filter((s) => fromSource(s, source)) };
      const cut = date ? Date.parse(`${date}T23:59:59Z`) : Infinity;
      const running = list.scans.filter((s) => s.status === "running");
      /** "34 of 81 points answered, running for 2:10": a running scan's progress, in words. */
      const progressOf = (s) => {
        const pr = s.progress ?? { answered: 0, failed: 0, total: s.size * s.size, elapsedMs: Date.now() - s.startedAt };
        const secs = Math.round(pr.elapsedMs / 1000);
        const widen = s.widening?.state === "asking" ? ` ${wideningText(s.widening, s.zoom)}` : "";
        return { scanId: s.id, status: "running", startedAt: iso(s.startedAt), answered: pr.answered, total: pr.total, pointsAnswered: pr.answered, pointsFailed: pr.failed, pointsInGrid: pr.total, percent: pr.total ? Math.round((pr.answered / pr.total) * 100) : 0, running: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`, ...(s.widening ? { widening: { ...s.widening, text: wideningText(s.widening, s.zoom) } } : {}), text: `Scanning: ${pr.answered} of ${pr.total} points answered, running for ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}.${widen} Google Maps checks usually take 1-5 minutes and sometimes longer; a server restart does not lose them.` };
      };
      const sc = list.scans.find((s) => (s.status === "done" || s.status === "partial") && s.startedAt <= cut);
      const nbNow = noBusinessesOf(list.scans, keyword, cut); // the newest answer (on or before the date) is "no businesses on Maps"
      // Added fields: the keyword's NEWEST finished scan (whatever `date` or `source` asked for), whether the owner has opened it yet (server/marketApi.mjs: the app writes that, this read never does), and a scan of it still running.
      const runningNow = all.scans.find((s) => s.status === "running");
      const freshOut = { isNew: !!all.fresh?.isNew, finishedAt: iso(all.fresh?.finishedAt ?? null) };
      const scanningOut = { scanning: runningNow ? { answered: runningNow.progress?.answered ?? 0, total: runningNow.progress?.total ?? runningNow.size * runningNow.size, startedAt: iso(runningNow.startedAt) } : null };
      if (!sc) {
        // (here `scanning` stays the list of running scans it always was; each now also carries answered, total and startedAt)
        return json({ project: projectRef(p), keyword, found: false, ...freshOut, ...asideNote(all, includeSetAside), ...(running.length ? { scanning: running.map(progressOf), note: running.map((s) => progressOf(s).text).join(" ") } : nbNow ? { note: nbNow.noBusinessesOnMapsDetail.text } : { note: "No map grid scan for this keyword yet: grid_scan (about $0.029 for 7×7), after the user confirms the shop's pin." }), ...(nbNow ?? {}), history: list.scans.map((s) => ({ id: s.id, status: s.status, startedAt: iso(s.startedAt), settings: scanLabel(s) })) });
      }
      const d = await market(`grid/scan?client=${q(p)}&id=${sc.id}`);
      const m = d.metrics;
      return json({
        project: projectRef(p),
        keyword: sc.keyword,
        scannedAt: iso(sc.startedAt),
        status: sc.status,
        ...freshOut,
        ...scanningOut,
        ...asideOf(sc),
        ...asideNote(all, includeSetAside),
        ...(running.length ? { newerScanRunning: running.map(progressOf) } : {}),
        ...(nbNow ? { newestCheckNoBusinessesOnMaps: nbNow.noBusinessesOnMapsDetail, noBusinessesOnMapsNote: `The newest check of this keyword found no businesses on Maps (${nbNow.noBusinessesOnMapsDetail.checkedAt}); the numbers below are from the last scan that did find some.` } : {}),
        ...(sc.error ? { problem: sc.error } : {}),
        ...sourceOf(sc),
        ...(sc.imported ? { note: `Imported from ${importLabel(sc).split(" · ")[0]}: that tool's own grid (${sc.size}×${sc.size}, ${sc.spacingMiles} mi apart), read once, never paid for by RankLens. Do not compare it with a RankLens scan.`, printedAverageRank: sc.printedAverageRank ?? null } : {}),
        grid: { size: sc.size, spacingMiles: sc.spacingMiles, depth: sc.depth ?? 20, ...(sc.imported ? {} : { zoom: sc.zoom }), center: sc.center },
        settings: scanLabel(sc),
        you: { pointsCounted: m.points, averageRank: m.avgRank, averageTotalRank: m.avgTotalRank, shareOfTop3Percent: m.shareTop3, foundAtPercent: m.foundAt },
        changeSinceLastScan: d.change ? { previousScan: iso(d.previous.scan.startedAt), shareOfTop3Points: d.change.shareTop3, averageTotalRank: d.change.avgTotalRank, foundAtPoints: d.change.foundAt } : null,
        map: textMap(d.points, sc.size),
        mapKey: `Ranks of the client at each point, north at the top. . = not found in the top ${sc.depth ?? 20}, x = no usable answer (a failed check, or a thin answer: fewer than 5 businesses even asked wider).`,
        ...(sc.widening ? { askedAgainWider: { ...sc.widening, text: wideningText(sc.widening, sc.zoom) } } : {}),
        ...(d.points.some((x) => x.widenedZoom != null)
          ? { widenedPoints: d.points.filter((x) => x.widenedZoom != null).map((x) => ({ row: x.row + 1, col: x.col + 1, zoom: x.widenedZoom, rank: x.rank, counted: !x.suspect })), widenedNote: `Points where Google listed fewer than 5 businesses at zoom ${sc.zoom} were asked again wider (rows and columns from 1, north-west); their ranks are from that zoom.` }
          : {}),
        whoOwnsTheMap: d.leaders.slice(0, 8).map((l) => (sc.imported ? { name: l.name, averageRank: l.avgRank, reviews: l.reviews, rating: l.rating, primaryCategory: l.primaryCategory, categories: l.categories, links: l.links, authority: l.authority } : { name: l.name, domain: l.domain, shareOfTop3Percent: l.shareTop3, averageTotalRank: l.avgTotalRank, foundAtPercent: l.foundAt })),
        history: list.scans.filter((s) => s.metrics).map((s) => ({ ...sourceOf(s), ...asideOf(s), grid: `${s.size}×${s.size}, ${s.spacingMiles} mi`, ...(s.imported ? {} : { zoom: s.zoom }), settings: scanLabel(s), at: iso(s.startedAt), shareOfTop3Percent: s.metrics.shareTop3, averageTotalRank: s.metrics.avgTotalRank })).reverse(),
      });
    }),
  );

  server.registerTool(
    "grid_competitors",
    {
      title: "Who owns the map",
      description:
        "Read-only. For a keyword's newest map grid scan: every competitor's four numbers (average rank, average total rank, share of top 3, found at) and where they beat the client: how many points they rank above it, and in which direction from the shop (north, east, ...). The competitor with the best share of top 3 owns the map.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        limit: z.number().int().min(1).max(30).optional(),
        includeSetAside: INCLUDE_ASIDE,
        source: z.enum(["any", "ranklens", ...GRID_IMPORT_SOURCES]).optional().describe("any (default), only RankLens's own scans, or only one import tool's (brightlocal)."),
      },
    },
    guarded(async ({ project, keyword, limit, source, includeSetAside }) => {
      const p = await resolveProject(project);
      const list = await market(`grid/scans?client=${q(p)}&keyword=${encodeURIComponent(rosterKey(keyword))}${includeSetAside ? "&includeSetAside=1" : ""}`);
      const sc = list.scans.find((s) => (s.status === "done" || s.status === "partial") && fromSource(s, source));
      const nbNow = noBusinessesOf(list.scans, keyword); // the newest answer is "no businesses on Maps": no competitors exist to list
      if (!sc) return json({ project: projectRef(p), keyword, found: false, ...asideNote(list, includeSetAside), note: nbNow ? `${nbNow.noBusinessesOnMapsDetail.text}. There are no competitors to list.` : "No finished map grid scan for this keyword: grid_scan first.", ...(nbNow ?? {}) });
      const d = await market(`grid/scan?client=${q(p)}&id=${sc.id}`);
      if (sc.imported) {
        // The tool's own competitor table: what it printed per competitor (no per-point ranks, so no "where they beat you").
        return json({ project: projectRef(p), keyword: sc.keyword, scannedAt: iso(sc.startedAt), ...sourceOf(sc), ...asideOf(sc), ...asideNote(list, includeSetAside), you: { shareOfTop3Percent: d.metrics.shareTop3, averageTotalRank: d.metrics.avgTotalRank, foundAtPercent: d.metrics.foundAt, printedAverageRank: sc.printedAverageRank ?? null }, competitors: d.leaders.slice(0, limit ?? 10).map((l) => ({ name: l.name, averageRank: l.avgRank, reviews: l.reviews, rating: l.rating, primaryCategory: l.primaryCategory, categories: l.categories, links: l.links, authority: l.authority })), note: `Imported from ${importLabel(sc).split(" · ")[0]}: the competitors are the tool's table for that scan (average rank over its ${sc.size}×${sc.size} grid), not points RankLens read.` });
      }
      const mid = (sc.size - 1) / 2;
      const dir = (r, c) => `${r < mid ? "north" : r > mid ? "south" : ""}${c < mid ? "west" : c > mid ? "east" : ""}` || "center";
      const used = d.points.filter((x) => !x.suspect);
      return json({
        project: projectRef(p),
        keyword: sc.keyword,
        scannedAt: iso(sc.startedAt),
        ...sourceOf(sc),
        ...asideOf(sc),
        ...asideNote(list, includeSetAside),
        ...(nbNow ? { newestCheckNoBusinessesOnMaps: nbNow.noBusinessesOnMapsDetail } : {}),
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
    "import_grid_scan",
    {
      title: "Import a map grid scan from another tool",
      description:
        "Bring ONE keyword's map grid scan from another tool (source: brightlocal, from a BrightLocal Local Search Grid PDF) into RankLens, so the client's old history sits beside RankLens's own scans. FREE: it never spends and is never posted to DataForSEO. ALWAYS call it twice: first WITHOUT confirm (a dry run: it checks everything and returns what it would write, writes nothing), read the summary and the warnings, then again with confirm: true and the SAME arguments. Never confirm if the dry run refused or warned about the average: re-read the grid instead; never guess a number. " +
        "Arguments: depth: 20 (default) or 100, matching the report; project (the client); source: \"brightlocal\"; scannedOn: the day the scan was made, yyyy-mm-dd; keyword: the search as the tool printed it; size: points per side (3, 5, 7, 9, 11, 13 or 15); spacingMiles (or spacingMeters): the distance between neighbouring points (BrightLocal: 0.1, 0.25, 0.5, then 1 to 10 miles; ask the owner if you do not know it); center: { lat, lng } only if the PDF states the grid's centre, else the client's confirmed pin is used; " +
        "points: an array of `size` rows, NORTH row first, each an array of `size` numbers, WEST first: the client's rank at that point, 1 to depth (20 or 100), depth+1 when the tool shows it as not found (\"20+\" or a grey dot), null for a point you could not read (it is left out of every number). The row count and each row's length must equal size or it is refused. averageRank: the average map rank the tool printed for that keyword (BrightLocal counts a point shown as \"-\", not found, as depth+1), or null if it printed a dash; competitors: the tool's competitor table, each { name, averageRank, reviews, rating, primaryCategory, categories: [extra categories], links, authority } (every field but name may be null). " +
        "Refused: a size not on the list, rows that do not match the size, a rank outside 1–(depth+1), a date that is not a real day, in the future or before 2012, no keyword or spacing, no pin and no centre. The same client + keyword + day + source is the same scan: importing it again REPLACES it (its points and competitors), nothing else is touched and nothing is ever deleted. Imported scans show on Local → Map grid labelled \"BrightLocal · 9×9 · 2 mi\", and in Market and the reports; they never join a RankLens average or a change since the last scan, because the grid differs. Needs the vault's confirmed pin (Client → Location) unless center is given.",
      inputSchema: {
        project: PROJECT,
        depth: z.union([z.literal(20), z.literal(100)]).optional().describe("Results read per point: 20 (default, not found = 21) or 100 (not found = 101). Use the report depth."),
        source: z.enum(GRID_IMPORT_SOURCES).describe("The tool the scan came from: brightlocal."),
        scannedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("The day the tool made the scan, yyyy-mm-dd (BrightLocal: the selected timeline date, also \"Generated:\" on page 1)."),
        keyword: z.string().min(1).describe("The search term as the tool printed it (\"Results for '…'\")."),
        size: SIZE.describe("Points per side: 3, 5, 7, 9, 11, 13 or 15."),
        spacingMiles: z.number().min(MIN_SPACING).max(MAX_SPACING).optional().describe("Miles between neighbouring points."),
        spacingMeters: z.number().positive().optional().describe("The same in meters, if the tool gave meters. Give miles or meters, not both."),
        center: z.object({ lat: z.number(), lng: z.number() }).optional().describe("The grid's centre if the PDF states it; leave out to use the client's confirmed pin."),
        points: z.array(z.array(z.number().int().min(1).max(101).nullable())).min(3).max(15).describe("size rows, north first, each size entries, west first: rank 1-depth, depth+1 = not found, null = could not be read."),
        averageRank: z.number().min(1).max(101).nullable().optional().describe("The average map rank the tool printed for this keyword (not found counted as depth+1); null when it printed a dash."),
        competitors: z
          .array(
            z.object({
              name: z.string().min(1),
              averageRank: z.number().min(1).max(101).nullable().optional(),
              reviews: z.number().min(0).nullable().optional(),
              rating: z.number().min(0).max(5).nullable().optional(),
              primaryCategory: z.string().nullable().optional(),
              categories: z.array(z.string()).optional(),
              links: z.number().min(0).nullable().optional(),
              authority: z.number().min(0).nullable().optional(),
            }),
          )
          .max(60)
          .optional()
          .describe("The tool's top competitors for this keyword."),
        confirm: z.boolean().optional().describe("Must be true to write. Without it: a dry run that writes nothing."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, confirm, dryRun, ...scan }) => {
      const p = await resolveProject(project);
      const write = confirm === true && !dryRun;
      let r;
      try {
        r = await market(`grid/import?client=${q(p)}${write ? "&confirm=1" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(scan) });
      } catch (e) {
        // A refusal is a normal answer here: say what to fix, write nothing.
        return json({ project: projectRef(p), dryRun: !write, wrote: false, refused: true, problem: String(e?.message || e) });
      }
      return json({
        project: projectRef(p),
        dryRun: !write,
        wrote: !!r.wrote,
        replaced: r.replaced ?? r.replaces,
        summary: r.summary,
        ...(r.warnings?.length ? { warnings: r.warnings } : {}),
        scan: r.scan,
        ...(write ? { id: r.id, next: "Imported. It shows on GMB → Map grid for this keyword. Import the next keyword the same way (dry run first)." } : { next: r.warnings?.length ? "Dry run only: nothing written. Check the warnings against the PDF; if the grid is right, run it again with confirm: true." : "Dry run only: nothing written. If the summary is right, run it again with the same arguments and confirm: true." }),
      });
    }),
  );

  server.registerTool(
    "set_grid_scan_aside",
    {
      title: "Set a map grid scan aside, or bring it back",
      description:
        "Set a map grid scan ASIDE, or bring it back. Claude never deletes a scan (the owner alone can delete one, in the app, by typing DELETE; there is no MCP tool for it): a set-aside scan is kept in the store with its reason, but hidden from the Map grid's default list, every comparison and trend, the reports, the share-of-market snapshots, onboarding readiness and every MCP read (grid_results and grid_competitors say how many were left out, and take includeSetAside: true to read them). Use it for a scan that should not count: a test scan, one made with the wrong grid, a bad run. FREE and reversible (aside: false brings it back). It is the owner's choice: use it ONLY when the owner asks you to, for the scan they name (scanId from grid_results history). A scan that is still running cannot be set aside. Logged in the Change Log as made by Claude. Arguments: project, scanId, aside (true sets it aside, false brings it back), reason (optional, a short plain sentence, kept with the scan).",
      inputSchema: {
        project: PROJECT,
        scanId: z.string().min(1).describe("The scan's id (grid_results lists it)."),
        aside: z.boolean().describe("true: set it aside. false: bring it back."),
        reason: z.string().max(300).optional().describe("Why, in a short plain sentence (kept with the scan; ignored when bringing it back)."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, scanId, aside, reason, dryRun }) => {
      const p = await resolveProject(project);
      if (dryRun) {
        const d = await market(`grid/scan?client=${q(p)}&id=${encodeURIComponent(scanId)}`);
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `Would ${aside ? "set aside" : "bring back"} the ${scanLabel(d.scan)} scan of “${d.scan.keyword}” from ${iso(d.scan.startedAt)}. Nothing is deleted either way.` });
      }
      const r = await market(`grid/aside?client=${q(p)}&id=${encodeURIComponent(scanId)}&aside=${aside ? 1 : 0}${aside && reason ? `&reason=${encodeURIComponent(reason)}` : ""}`, { method: "POST" });
      return json({ project: projectRef(p), dryRun: false, wrote: !!r.changed, aside: !!r.aside, scan: { id: r.scan.id, keyword: r.scan.keyword, at: iso(r.scan.startedAt), ...sourceOf(r.scan), ...asideOf(r.scan) }, setAsideForThisKeyword: r.setAsideCount, note: r.changed ? (aside ? "Set aside: kept in the store, hidden from the numbers, comparisons, trends and reports. Bring it back with aside: false." : "Brought back: it counts again.") : `It was already ${aside ? "set aside" : "in use"}: nothing changed.` });
    }),
  );

  server.registerTool(
    "rescore_grid_scans",
    {
      title: "Re-score stored map grid scans for the right 'you'",
      description:
        "FREE (nothing is asked of Google or DataForSEO: it re-reads what is stored). When a shop's Google listing links to a DIFFERENT website than the client's (DecoTinting: listing → tintamerica.com), the scan could not tell which pin was the shop's own: it was counted as a competitor and the scan read 0% where the real figures were 96% and 24%. This matches the client by its listing id first (the cid from the client's Maps link, or a place id you pass), then by its website, and rewrites the client's rank at each point from the businesses each point stored. The old ranks are kept (a log), so it can be undone. Without confirm: true this is a DRY RUN: it lists each scan with the share of the top 3, found-at %, average rank and total rank BEFORE and AFTER, how many points change, how it matched and the website the matched listing has. With confirm: true it applies. undo: true puts a scan back to the ranks it had before its last re-score. A sister branch on the same website is not 'you' when the listing id is known. BrightLocal imports are left alone (they hold no businesses per point). A scan set aside or still running is not listed. Arguments: project; scanIds or keyword (default: every scan of the client); cid / placeId (default: the client's cid from its pin or Maps link); confirm; undo.",
      inputSchema: {
        project: PROJECT,
        scanIds: z.array(z.string().min(1)).max(500).optional().describe("Only these scans (grid_results lists the ids). Default: every scan of the client (or of `keyword`)."),
        keyword: z.string().min(1).optional().describe("Only this grid keyword's scans."),
        cid: z.string().min(3).max(40).optional().describe("The client's Google cid (digits), when the project has none saved. Default: the client's pin or Maps link."),
        placeId: z.string().min(3).max(80).optional().describe("The client's Google place id (ChIJ…), for scans that keyed businesses by it."),
        confirm: z.boolean().optional().describe("true: really rewrite the ranks. Without it only the before/after is shown."),
        undo: z.boolean().optional().describe("true: put the named scans back to the ranks they had before their last re-score (needs scanIds)."),
      },
    },
    guarded(async ({ project, scanIds, keyword, cid, placeId, confirm, undo }) => {
      const p = await resolveProject(project);
      const body = { ...(scanIds ? { scanIds } : {}), ...(cid ? { cid } : {}), ...(placeId ? { placeId } : {}) };
      if (undo) {
        if (!scanIds?.length) throw new Error("undo needs the scanIds to put back.");
        const r = await market(`grid/rescore?client=${q(p)}&undo=1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return json({ project: projectRef(p), undo: true, restored: r.restored, scans: r.scans, summary: `${r.restored} scan${r.restored === 1 ? "" : "s"} put back to the ranks they had before the re-score.` });
      }
      const r = await market(`grid/rescore?client=${q(p)}${keyword ? `&keyword=${encodeURIComponent(rosterKey(keyword))}` : ""}${confirm ? "&confirm=1" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const word = r.dryRun ? "would change" : "changed";
      return json({
        project: projectRef(p),
        dryRun: !!r.dryRun,
        wrote: !r.dryRun && r.scansChanged > 0,
        matchedClientBy: { cid: r.who.cid, placeId: r.who.placeId, domain: r.who.domain },
        scansRead: r.scansRead,
        scansChanged: r.scansChanged,
        noMatch: r.skippedNoMatch,
        scans: r.scans,
        summary: `${r.scansRead} scan${r.scansRead === 1 ? "" : "s"} read, ${r.scansChanged} ${word}${r.skippedNoMatch ? `, ${r.skippedNoMatch} with no business matching the client` : ""}.${r.dryRun && r.scansChanged ? " Nothing was changed. Call again with confirm: true to apply (undo: true with scanIds puts them back)." : ""}`,
      });
    }),
  );

  server.registerTool(
    "set_grid_schedule",
    {
      title: "Set the map grid's size and scheduled scans",
      description:
        "Set a client's map grid (size 3 to 15, miles between points, zoom) and which keywords are scanned on their own, each weekly, biweekly (every 2 weeks) or monthly (OFF for every keyword until set). `schedule` changes the keywords it names and leaves the others (cadence \"off\" takes one off); `weekly` (the old way) replaces the whole schedule with those keywords, weekly ([] switches every scan off). A GRID PER KEYWORD: a keyword can scan on a grid of its own instead of the client's: `keywordGrid: { \"ppf near me\": { size: 9, spacingMiles: 2 } }` (a field left out is the client's now; null puts the keyword back on the client's grid), or `keyword` with `size`/`spacing`/`zoom`, which then set THAT keyword's grid and not the client's. Changing the client's own size, spacing or zoom (no `keyword`) never moves a keyword that has a grid of its own; `keepExisting: true` also gives every keyword on the schedule now its current grid as its own first, so the new size reaches only keywords added later (the way to say \"new keywords start at 7×7, the ones already on keep their 9×9\"). The dry run says each keyword's grid and the cost over 30 days before and after. Each scan spends (about $0.029 a keyword for 7×7: about $0.13 a month weekly, $0.06 every 2 weeks, $0.03 monthly; 9×9 is about $0.049 a scan); anything that costs more, or a keyword new to the schedule, needs confirm: true (without it, only the cost). Needs the shop's pin confirmed by the user. Less, or off, needs no confirm. A one-time scan is grid_scan. Agree it with the user first.",
      inputSchema: {
        project: PROJECT,
        schedule: z
          .array(z.object({ keyword: z.string().min(1), cadence: z.enum(["weekly", "biweekly", "monthly", "off"]) }))
          .max(30)
          .optional()
          .describe("Keywords and how often each is scanned; \"off\" takes a keyword off. Keywords not named keep their cadence."),
        weekly: z.array(z.string()).max(30).optional().describe("The old way: the keywords to scan every week, replacing the whole schedule; [] switches every scan off. Omit to leave as is."),
        size: SIZE.optional().describe("The client's grid size, or this `keyword`'s when `keyword` is given."),
        spacing: z.number().min(MIN_SPACING).max(MAX_SPACING).optional().describe("Miles between points: the client's, or this `keyword`'s when `keyword` is given."),
        zoom: z.number().int().refine(isZoomChoice, "Zoom must be 13 (neighbourhood), 12 (town, the default), 11 (wide area) or 10 (rural).").optional().describe("Maps zoom per point, as on Map grid → Scan settings: 13 neighbourhood, 12 town (default), 11 wide area, 10 rural. Free; scans at different zooms are not compared. The client's, or this `keyword`'s when `keyword` is given."),
        keyword: z.string().min(1).optional().describe("With size / spacing / zoom: give THIS keyword a grid of its own (the client's grid is not changed). Same as keywordGrid with one keyword."),
        keywordGrid: z
          .record(z.string().min(1), z.object({ size: SIZE.optional(), spacingMiles: z.number().min(MIN_SPACING).max(MAX_SPACING).optional(), zoom: z.number().int().refine(isZoomChoice, "Zoom must be 13, 12, 11 or 10.").optional() }).nullable())
          .optional()
          .describe("Grids of their own, by keyword: { \"ppf near me\": { size: 9, spacingMiles: 2 } }. A field left out is the client's grid now. null puts the keyword back on the client's grid."),
        keepExisting: z.boolean().optional().describe("With a new client size / spacing / zoom: first give every keyword on the schedule now its current grid as its own, so only keywords added later start at the new one."),
        confirm: z.boolean().optional().describe("Must be true to save a schedule that costs more, or puts a new keyword on it."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, schedule, weekly, size, spacing, zoom, keyword, keywordGrid, keepExisting, confirm, dryRun }) => {
      if (schedule && weekly) throw new Error("Pass schedule or weekly, not both.");
      if (keyword && keywordGrid) throw new Error("Pass keyword or keywordGrid, not both.");
      if (keyword && size == null && spacing == null && zoom == null) throw new Error("`keyword` needs a size, spacing or zoom for its grid.");
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active").map((k) => rosterKey(k.query));
      const before = gridSchedule(p.mapGrid);
      let next = before;
      if (weekly) next = [...new Set(weekly.map((k) => rosterKey(k)))].map((keyword) => ({ keyword, cadence: "weekly" }));
      if (schedule) {
        const by = new Map(before.map((x) => [rosterKey(x.keyword), x]));
        for (const x of schedule) {
          const k = rosterKey(x.keyword);
          if (x.cadence === "off") by.delete(k);
          else by.set(k, { keyword: by.get(k)?.keyword ?? k, cadence: x.cadence });
        }
        next = [...by.values()];
      }
      const unknown = next.map((x) => rosterKey(x.keyword)).filter((k) => !roster.includes(k) && !before.some((b) => rosterKey(b.keyword) === k));
      if (unknown.length) throw new Error(`Not active tracked keywords for ${p.name}: ${unknown.join(", ")}.`);
      // The grids of their own asked for: { keyword: { size?, spacingMiles?, zoom? } | null }.
      const ownAsk = keywordGrid ?? (keyword ? { [keyword]: { ...(size != null ? { size } : {}), ...(spacing != null ? { spacingMiles: spacing } : {}), ...(zoom != null ? { zoom } : {}) } } : {});
      const unknownOwn = Object.keys(ownAsk).filter((k) => !roster.includes(rosterKey(k)) && !before.some((b) => rosterKey(b.keyword) === rosterKey(k)) && !hasOwnGrid(p.mapGrid, k));
      if (unknownOwn.length) throw new Error(`Not active tracked keywords for ${p.name}: ${unknownOwn.join(", ")}.`);
      const clientPatch = keyword ? {} : { ...(size != null ? { size } : {}), ...(spacing != null ? { spacingMiles: spacing } : {}), ...(zoom != null ? { zoom } : {}) };
      // The setting after: the client's grid changed first (keywords with a grid of their own are kept as they are; keepExisting adds every scheduled one), then each keyword's own grid.
      const build = (mapGrid) => {
        let g = Object.keys(clientPatch).length || keepExisting ? withClientGrid(mapGrid, clientPatch, keepExisting ? before.map((x) => x.keyword) : []) : mapGrid;
        for (const [k, v] of Object.entries(ownAsk)) g = withKeywordGrid(g, k, v);
        return withGridSchedule(g, next);
      };
      const after = build(p.mapGrid);
      const cfg = savedGrid(after);
      const per = scanCost(cfg, 1).perKeywordUsd;
      const costOf = (g, list) => gridMonthlyCost({ ...savedGrid(g), keywordGrid: g?.keywordGrid }, list).usd;
      const month = costOf(after, next);
      // Anything that raises what the scheduled scans cost needs confirm: a keyword that is new, more often, or a bigger grid for the keywords already on.
      const oldMonth = costOf(p.mapGrid, before);
      const added = next.filter((x) => !before.some((b) => rosterKey(b.keyword) === rosterKey(x.keyword)));
      const spendsMore = month > oldMonth + 1e-9 || added.length > 0;
      const gridOut = (k) => {
        const g = keywordGridOf(after, k);
        return { size: g.size, spacingMiles: g.spacingMiles, zoom: g.zoom, own: hasOwnGrid(after, k), perScanUsd: scanCost(g, 1).perKeywordUsd };
      };
      const gaveUpBy = new Map((await gaveUpList(p)).map((g) => [rosterKey(g.keyword), g]));
      const listOut = next.map((x) => {
        const g = gaveUpBy.get(rosterKey(x.keyword));
        return { keyword: x.keyword, cadence: x.cadence, howOften: GRID_CADENCE_LABEL[x.cadence].toLowerCase(), grid: gridOut(x.keyword), ...(g ? { status: g.text, gaveUp: true, gaveUpError: g.error } : {}) };
      });
      const weeklyOut = next.filter((x) => x.cadence === "weekly").map((x) => x.keyword);
      const owns = Object.keys(after.keywordGrid ?? {}).map((k) => ({ keyword: k, ...gridOut(k) }));
      const gridText = (x) => `${x.keyword}: ${x.howOften}, ${x.grid.size}×${x.grid.size} ${x.grid.spacingMiles} mi${x.grid.own ? " (its own grid)" : ""}`;
      if (dryRun || (spendsMore && !confirm)) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `${next.length} keyword(s) scanned on a schedule (${listOut.map(gridText).join("; ") || "none"}); the client's grid is ${cfg.size}×${cfg.size}, ${cfg.spacingMiles} mile(s) apart: $${per} a scan, about $${month} over 30 days (now $${oldMonth}).${spendsMore ? " This spends money: pass confirm: true to save it." : ""}`, grid: cfg, keywordGrids: owns, schedule: listOut, weekly: weeklyOut, costOver30Days: month, costBefore30Days: oldMonth, ...(gaveUpBy.size ? { gaveUp: [...gaveUpBy.values()] } : {}) });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, mapGrid: build(cur.mapGrid), updatedAt: clock().now } }] };
      });
      return json({ project: projectRef(p), ...writeReport(next.length ? `Map grid scans on a schedule for ${next.length} keyword(s) (about $${month} over 30 days).` : "No scheduled map grid scans.", out), grid: cfg, keywordGrids: owns, schedule: listOut, weekly: weeklyOut, costOver30Days: month, costBefore30Days: oldMonth, ...(gaveUpBy.size ? { gaveUp: [...gaveUpBy.values()] } : {}) });
    }),
  );
}
