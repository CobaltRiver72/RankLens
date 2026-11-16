// Stored Google checks, FIX 21 (server/serpAside.mjs; src/lib/serp/aside.ts, goto.ts, suspect.ts). Nothing here asks Google or DataForSEO anything: free, reversible, dry run first.
//   set_serp_check_aside      WRITE (free). Set ONE stored Google check (organic or map) aside, or bring it back. Like set_grid_scan_aside: kept, left out of every number.
//   set_broken_checks_aside   WRITE (free). Find the broken checks of a date range (shop not in the results, 5+ of the top 10 over 60 miles from the shop pin; FIX 23) and set them aside, or apply an exact checkIds list.
//   reread_goto_results       WRITE (free). Re-read stored results wrapped as google.com/goto?url=... as the site they point to; shows the client's rank before and after.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { DAY, PROJECT, allProjects, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const q = encodeURIComponent;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const startOf = (d) => Date.parse(`${d}T00:00:00Z`);
const endOf = (d) => Date.parse(`${d}T23:59:59.999Z`);
const asideOut = (c) => (c?.asideAt != null ? { at: iso(c.asideAt), reason: c.asideReason ?? null, by: c.asideBy ?? null } : null);
const CONFIRM = z.boolean().optional().describe("true: really do it. Without it this is a DRY RUN: it lists what it would do and changes nothing.");

/** Client names for a list of project ids (a fleet run lists the clients by name). */
async function namesOf() {
  const all = await allProjects().catch(() => []);
  const by = new Map(all.map((p) => [p.id, p.name]));
  return (id) => by.get(id) ?? id;
}
const range = ({ from, to }) => {
  const f = startOf(from);
  const t = endOf(to);
  if (!(f <= t)) throw new Error("from must be on or before to.");
  if (t - f > 120 * 86_400_000) throw new Error("A range is at most 120 days: run it in parts.");
  return `from=${f}&to=${t}`;
};

/** The dry run as a readable file for review before anything is set aside: a Markdown file (or CSV when the path ends in .csv) with totals by client, then Would set aside and Held. Returns the path written. */
function writeReview(file, { from, to, scanned, found, heldBack, alreadyAside, keepResultsCount }, name) {
  const target = file || path.join(os.tmpdir(), `ranklens-broken-checks-${from}_${to}.md`);
  const csv = /\.csv$/i.test(target);
  const cell = (v) => (csv ? `"${String(v ?? "").replace(/"/g, '""')}"` : String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " "));
  const cols = (r) => [name(r.client), r.keyword, r.device, r.day, r.outOfArea ?? "", r.farthest ?? "", r.pin ?? "", r.resultsCount ?? "", r.checkId];
  const row = (r, kind) => (csv ? [kind, ...cols(r), r.why].map(cell).join(",") : `| ${[...cols(r), ...(kind === "held" ? [r.why] : [])].map(cell).join(" | ")} |`);
  const totals = new Map();
  for (const r of found) totals.set(r.client, { keep: (totals.get(r.client)?.keep ?? 0) + 1, held: totals.get(r.client)?.held ?? 0 });
  for (const r of heldBack) totals.set(r.client, { keep: totals.get(r.client)?.keep ?? 0, held: (totals.get(r.client)?.held ?? 0) + 1 });
  const head = "| Client | Keyword | Device | Day | Out of area (top 10) | Farthest places | Pin used | Google result count | Check id |";
  const text = csv
    ? ["status,client,keyword,device,day,out of area (top 10),farthest places,pin used,google result count,checkId,why", ...found.map((r) => row(r, "would set aside")), ...heldBack.map((r) => row(r, "held"))].join("\n") + "\n"
    : [
        `# Broken Google checks by distance, ${from} to ${to} (DRY RUN: nothing has been set aside)`,
        "",
        `${scanned} checks read (${alreadyAside} more in the range were already set aside and are left out). ${found.length} would be set aside; ${heldBack.length} held for a person.`,
        `Rule: the shop is not in the results AND at least 5 of the top 10 results name a place more than 60 miles from the shop pin. Of the ${found.length} to set aside, ${keepResultsCount?.zero ?? 0} had Google result count 0 and ${keepResultsCount?.notZero ?? 0} did not (the count is not used by the rule).`,
        "",
        "## Totals by client",
        "",
        "| Client | Would set aside | Held |",
        "|---|---|---|",
        ...[...totals].sort((a, b) => b[1].keep - a[1].keep).map(([id, t]) => `| ${cell(name(id))} | ${t.keep} | ${t.held} |`),
        "",
        "## Would set aside",
        "",
        head,
        "|---|---|---|---|---|---|---|---|---|",
        ...found.map((r) => row(r, "keep")),
        "",
        "## Held for a person",
        "",
        `${head} Why |`,
        "|---|---|---|---|---|---|---|---|---|---|",
        ...heldBack.map((r) => row(r, "held")),
        "",
      ].join("\n");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  return target;
}

/** A row of a dry run in words the owner reads: client, keyword, device, day, out of area, farthest places, pin, why. */
const line = (name) => (r) => ({ client: name(r.client), clientId: r.client, keyword: r.keyword, device: r.device, day: r.day, checkId: r.checkId, ...(r.outOfArea ? { outOfArea: r.outOfArea, farthest: r.farthest, pin: r.pin } : {}), resultsCount: r.resultsCount ?? null, why: r.why });

export function registerSerpAsideTools(server) {
  server.registerTool(
    "set_serp_check_aside",
    {
      title: "Set a stored Google check aside, or bring it back",
      description:
        "Set ONE stored Google check ASIDE (organic or map), or bring it back. Claude never deletes a check: a set-aside check is kept with who set it aside and why, but left out of every read and number: list_serp_checks, rank_history, positions_table, the SERP Tracker, the Competitors tab's tiles, the page-1 % and map top-3 % and the monthly reports (each says how many were left out and takes includeSetAside: true to read them). Use it for a check that should not count: a broken one (Google reported 0 results, other states' shops), a test, one run from the wrong place. FREE and reversible (aside: false brings it back). It is the owner's choice: use it ONLY when the owner asks, for the check they name (checkId from list_serp_checks). Without confirm: true it is a DRY RUN (the check and what would change). Logged in the Change Log as made by Claude. A check that failed (an error) has no answer to count and cannot be set aside. Arguments: project, checkId, aside (true sets it aside, false brings it back), reason (a short plain sentence, kept with the check), confirm.",
      inputSchema: {
        project: PROJECT,
        checkId: z.string().min(1).max(400).describe("The stored check's id (list_serp_checks lists it)."),
        aside: z.boolean().describe("true: set it aside. false: bring it back."),
        reason: z.string().max(300).optional().describe("Why, in a short plain sentence (kept with the check; ignored when bringing it back)."),
        confirm: CONFIRM,
      },
    },
    guarded(async ({ project, checkId, aside, reason, confirm }) => {
      const p = await resolveProject(project);
      const one = await market(`checks/one?client=${q(p.id)}&id=${q(checkId)}`);
      const c = one.check;
      const what = `${c.kind === "maps" ? "map" : c.kind === "finder" ? "More businesses" : "Google"} check of “${c.keyword}” (${c.device === "mobile" ? "phone" : "computer"}, ${iso(c.checkedAt)})`;
      const already = (c.asideAt != null) === !!aside;
      const base = { project: projectRef(p), check: { id: c.id, keyword: c.keyword, kind: c.kind ?? "organic", device: c.device, location: c.location, checkedAt: iso(c.checkedAt), ...(asideOut(c) ? { setAside: asideOut(c) } : {}), ...(c.suspect ? { suspect: c.suspect } : {}) } };
      if (c.error) return json({ ...base, dryRun: !confirm, wrote: false, summary: `The ${what} failed (${String(c.error).slice(0, 120)}) and has no answer to count: there is nothing to set aside.` });
      if (!confirm) {
        return json({ ...base, dryRun: true, wrote: false, summary: already ? `The ${what} is already ${aside ? "set aside" : "in use"}: nothing would change.` : `Would ${aside ? "set aside" : "bring back"} the ${what}. Nothing is deleted either way. Call again with confirm: true to do it.` });
      }
      const r = await market(`checks/aside?client=${q(p.id)}&id=${q(checkId)}&aside=${aside ? 1 : 0}${aside && reason ? `&reason=${q(reason)}` : ""}`, { method: "POST" });
      return json({
        project: projectRef(p),
        dryRun: false,
        wrote: !!r.changed,
        aside: !!aside,
        check: { id: r.check.id, keyword: r.check.keyword, kind: r.kind ?? "organic", device: r.check.device, checkedAt: iso(r.check.checkedAt), ...(asideOut(r.check) ? { setAside: asideOut(r.check) } : {}) },
        setAsideForThisClient: r.setAsideForClient,
        ...(r.vault ? { vault: r.vault } : {}),
        note: r.changed ? (aside ? "Set aside: kept in the store, left out of the numbers, the SERP Tracker and the reports. Bring it back with aside: false." : "Brought back: it counts again.") : `It was already ${aside ? "set aside" : "in use"}: nothing changed.`,
      });
    }),
  );

  server.registerTool(
    "set_broken_checks_aside",
    {
      title: "Find broken Google checks in a date range and set them aside",
      description:
        "FREE. Finds the BROKEN stored Google checks of a date range and sets them aside (kept, hidden from every number, brought back one by one with set_serp_check_aside aside: false). RULE (FIX 23, by distance): a check is broken when the shop is NOT in its organic results (a google.com/goto-wrapped result is read as the site it points to; subdomains count) AND at least 5 of the top 10 organic results name a place MORE THAN 60 MILES from the shop pin (the confirmed home point, else the centre of the client's map grid, else a not-yet-confirmed home point, said in each row). Places are read from the offline US places database ('Dallas, TX', 'Los Angeles California', 'in Plano', /dallas-tx/); metro neighbours across a state line are local (Vancouver WA and Portland OR, Pennsauken NJ and Philadelphia PA). Google's reported result count is NOT used (it is 0 on nearly every phone check); the answer says how many of the would-set-aside rows reported 0 and how many did not. HELD for a person (never set aside by the range run): 3 or 4 of the top 10 out of area; results that name only a state or a place that cannot be found (out of area plus unclear reaching 5); a client with no shop pin or no website. Checks already set aside are left out (the answer says how many). Days are UTC: a check run on the evening of 31 Oct in Florida is stamped 1 Nov, so for October use from 2026-10-01 to 2026-11-01. At most 120 days. DRY RUN (no confirm): lists every would-set-aside and held check with client, keyword, device, day, out of area ('7 of 10'), farthest places with miles, pin used, Google's result count and check id, writes the same as a review file, and changes nothing. confirm: true with the range sets aside the would-set-aside checks (asideBy auto); running it again sets nothing twice. APPLY AN EXACT LIST: pass checkIds (the ids a person reviewed; from and to may then be left out). Each id is read from the store directly, not through the detector, so an id the detector no longer finds is still handled. Without confirm it is a dry run that says per id: would set aside / shop found / already aside / not in store / failed. With confirm: true it sets EXACTLY those aside, except a check whose result list holds the client's own site (the SHOP FOUND guard: it is skipped and returned in skippedShopFound with the rank). The answer reconciles: setAside + alreadyAside + skippedShopFound + notInStore + failed = ids given. `reason` (a short sentence) is kept with each; default 'Broken check reviewed by SEO-Main PM (FIX-21 apply list)'. project: one client, or leave out for every client. The OWNER decides: run it only after his yes. Only organic Google checks.",
      inputSchema: {
        project: PROJECT.optional().describe("One client. Omit for every client."),
        from: DAY.optional().describe("First day (UTC), e.g. 2026-10-01. Needed unless checkIds is given."),
        to: DAY.optional().describe("Last day (UTC), included, e.g. 2026-11-01. At most 120 days after from."),
        checkIds: z.array(z.string()).max(2000).optional().describe("An EXACT list of check ids to apply (a reviewed dry run). With confirm: sets aside exactly these, except where the shop is found; without confirm: says what each would do."),
        reason: z.string().max(300).optional().describe("With checkIds and confirm: the short sentence kept with each check. Default 'Broken check reviewed by SEO-Main PM (FIX-21 apply list)'."),
        file: z.string().max(500).optional().describe("Range dry run: where to write the list as a readable file for review (an absolute path; .md, or .csv). Default: a file in the temp folder; the answer says the path."),
        confirm: CONFIRM,
      },
    },
    guarded(async ({ project, from, to, checkIds, reason, file, confirm }) => {
      const p = project ? await resolveProject(project) : null;
      const name = await namesOf();
      const clients = (byClient) => Object.entries(byClient ?? {}).map(([id, n]) => ({ client: name(id), checks: n }));
      if (checkIds?.length) {
        const qs = `${p ? `client=${q(p.id)}&` : ""}${confirm ? "confirm=1" : ""}`;
        const r = await market(`checks/aside-broken?${qs}`, { method: "POST", body: JSON.stringify({ ids: checkIds, ...(reason ? { reason } : {}) }), headers: { "content-type": "application/json" } });
        const row = (x) => ({ client: name(x.client), clientId: x.client, keyword: x.keyword, device: x.device, day: x.day, checkId: x.checkId, ...(x.rank != null ? { rank: x.rank } : {}), ...(x.why ? { why: x.why } : {}) });
        const answer = { given: r.given, ...(r.duplicatesIgnored ? { duplicatesIgnored: r.duplicatesIgnored } : {}), [r.dryRun ? "wouldSetAside" : "setAside"]: r.setAside, alreadyAside: r.alreadyAside, skippedShopFound: r.skippedShopFound.map(row), notInStore: r.notInStore.map((x) => x.checkId), failed: r.failed.map(row), reconciled: r.reconciled };
        return json({
          dryRun: !!r.dryRun,
          wrote: !r.dryRun && r.setAside > 0,
          ...(p ? { project: projectRef(p) } : { project: "every client" }),
          ...answer,
          ...(r.vault ? { vault: r.vault } : {}),
          summary: `${r.given} id${r.given === 1 ? "" : "s"} given: ${r.setAside} ${r.dryRun ? "would be" : ""} set aside, ${r.alreadyAside} already aside, ${r.skippedShopFound.length} skipped because the shop is in the results, ${r.notInStore.length} not in the store, ${r.failed.length} failed.${r.dryRun ? " Nothing was changed. Call again with confirm: true to apply." : " Kept, not deleted; bring one back with set_serp_check_aside."}`,
        });
      }
      if (!from || !to) throw new Error("Give from and to (UTC days), or checkIds.");
      const qs = `${p ? `client=${q(p.id)}&` : ""}${range({ from, to })}${confirm ? "&confirm=1" : ""}`;
      const r = await market(`checks/aside-broken?${qs}`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
      if (r.dryRun) {
        const reviewFile = writeReview(file, { from, to, scanned: r.scanned, found: r.found, heldBack: r.heldBack, alreadyAside: r.alreadyAside, keepResultsCount: r.keepResultsCount }, name);
        return json({
          dryRun: true,
          reviewFile,
          wrote: false,
          ...(p ? { project: projectRef(p) } : { project: "every client" }),
          range: `${from} to ${to}`,
          scanned: r.scanned,
          alreadyAsideLeftOut: r.alreadyAside,
          wouldSetAside: r.wouldSetAside,
          wouldSetAsideByGoogleResultCount: { reported0: r.keepResultsCount?.zero ?? 0, reportedMore: r.keepResultsCount?.notZero ?? 0 },
          byClient: clients(r.byClient),
          heldByClient: clients(r.heldByClient),
          checks: r.found.map(line(name)),
          checkIds: r.found.map((f) => f.checkId),
          heldBack: r.heldBack.map(line(name)),
          summary: `${r.wouldSetAside} broken check${r.wouldSetAside === 1 ? "" : "s"} of ${r.scanned} read would be set aside (shop not in the results, 5+ of the top 10 more than 60 miles away); ${r.heldBack.length} held for a person; ${r.alreadyAside} already set aside and left out. Nothing was changed. The list is written to ${reviewFile}. Call again with confirm: true (and checkIds) only after it has been checked.`,
        });
      }
      return json({
        dryRun: false,
        wrote: r.setAside > 0,
        ...(p ? { project: projectRef(p) } : { project: "every client" }),
        range: `${from} to ${to}`,
        setAside: r.setAside,
        alreadyAside: r.alreadyAside,
        notFound: r.notFound,
        checks: (r.rows ?? []).map(line(name)),
        heldBack: (r.heldBack ?? []).length,
        ...(r.vault ? { vault: r.vault } : {}),
        summary: `${r.setAside} broken check${r.setAside === 1 ? "" : "s"} set aside (kept; bring one back with set_serp_check_aside).`,
      });
    }),
  );

  server.registerTool(
    "reread_goto_results",
    {
      title: "Re-read stored results wrapped as google.com/goto",
      description:
        "FREE (no new Google or DataForSEO call: it re-reads what is stored). Some Google results are wrapped as google.com/goto?url=… and were stored as the domain google.com, so the shop looked absent from the results ('Not in top 20' where it ranked: Fick's 'window tinting auburn mi', SpeedEFX 'paint protection film centennial', Buffalo 'windshield protection film near me', 808's computer checks). This reads the site each wrapped result points to and stores it as the result's domain (the old domain is kept in a log). New checks are matched the same way already. Without confirm: true this is a DRY RUN: it lists every check it would change with the client's rank before and after (clientRankBefore / clientRankAfter; rankChanged marks where the place moves), how many results are already read and how many wrapped addresses name no site (unreadable). With confirm: true it applies. Running it twice changes nothing twice. project: one client, or leave out for every client. Reports read the same way afterwards.",
      inputSchema: {
        project: PROJECT.optional().describe("One client. Omit for every client."),
        from: DAY.optional().describe("First day (UTC). Default: 120 days ago."),
        to: DAY.optional().describe("Last day (UTC), included. Default: today."),
        confirm: CONFIRM,
      },
    },
    guarded(async ({ project, from, to, confirm }) => {
      const p = project ? await resolveProject(project) : null;
      const name = await namesOf();
      const today = new Date().toISOString().slice(0, 10);
      const f = from ?? new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
      const qs = `${p ? `client=${q(p.id)}&` : ""}from=${startOf(f)}&to=${endOf(to ?? today)}${confirm ? "&confirm=1" : ""}`;
      const r = await market(`checks/reread-goto?${qs}`, { method: "POST" });
      const rows = r.checks.map((c) => ({ client: name(c.client), clientId: c.client, keyword: c.keyword, device: c.device, day: c.day, checkId: c.checkId, resultsWrapped: c.resultsWrapped, pointsTo: c.pointsTo, clientRankBefore: c.clientRankBefore, clientRankAfter: c.clientRankAfter, ...(c.rankChanged ? { rankChanged: true } : {}) }));
      return json({
        dryRun: !!r.dryRun,
        wrote: !r.dryRun && (r.resultsChanged ?? 0) > 0,
        ...(p ? { project: projectRef(p) } : { project: "every client" }),
        range: `${f} to ${to ?? today}`,
        checksAffected: r.checksAffected,
        resultsToRead: r.resultsToRead,
        alreadyRead: r.alreadyRead,
        unreadable: r.unreadable,
        ...(r.googleDomainNotGoto ? { googleDomainNotGoto: r.googleDomainNotGoto, googleDomainNote: `${r.googleDomainNotGoto} stored result(s) sit under a Google domain but their address is not a goto wrapper: they were not touched. Look at one before relying on this.` } : {}),
        clientRankChanges: r.clientRankChanges,
        ...(r.resultsChanged != null ? { resultsChanged: r.resultsChanged } : {}),
        ...(r.note ? { note: r.note } : {}),
        checks: rows,
        summary: r.dryRun
          ? `${r.checksAffected} check${r.checksAffected === 1 ? "" : "s"} ${r.checksAffected === 1 ? "holds" : "hold"} ${r.resultsToRead} goto-wrapped result${r.resultsToRead === 1 ? "" : "s"}; the client's rank would change in ${r.clientRankChanges}. Nothing was changed. Call again with confirm: true to apply.`
          : `${r.resultsChanged} wrapped result${r.resultsChanged === 1 ? "" : "s"} re-read in ${r.checksAffected} check${r.checksAffected === 1 ? "" : "s"}; the client's rank changed in ${r.clientRankChanges}.`,
      });
    }),
  );
}
