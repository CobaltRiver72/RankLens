// Competitors per keyword and the rank schedule (docs/COMPETITOR-PLAN.md, Phase 1).
//   suggest_competitors       READ. Per tracked keyword: who is in the latest stored top 10 (the client left out,
//                             directories marked), the competitors already chosen, and the client's position.
//   set_keyword_competitors   WRITE (dryRun first). Choose a keyword's competitors (the user and Claude decide).
//   unchoose_competitor       WRITE (dryRun first). Take one competitor off the client's list AND every keyword's list (its data stays), with the reason.
//   note_competitor           WRITE (dryRun first). Note why a competitor is kept (or why one stays stopped): shown beside it in the app.
//   set_keyword_map_competitors  WRITE (dryRun first). Choose the map-pack businesses compared with the client's Google Business Profile for a keyword.
//   competitor_positions      READ. Our position and each chosen competitor's, check by check, from the market store.
//   rank_schedule             READ. A client's schedule, its monthly cost, what is due now, the last runs.
//   set_maps_schedule         WRITE. Switch a client's map pack top 10 (Google Maps) checks on/off, and how often (the same as the
//                             Google checks, or its own cadence). SPENDS: confirm needed.
//   set_rank_schedule         WRITE. Switch a client's scheduled checks on/off, cadence, depth; a keyword's own cadence.
//                             Switching on or making it more frequent SPENDS: without confirm it only shows the cost.
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { normalizeSerpDepth } from "../../src/lib/serp/depth.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { positionOf, suggestCompetitors, topDomains, topOrganicPick, withCompetitors, withoutCompetitor } from "../../src/lib/rank/competitors.ts";
import { NOTE_MAX, withCompetitorNote } from "../../src/lib/rank/competitorNotes.ts";
import { aiBoxKeywords } from "../../src/lib/rank/aiBox.ts";
import { CADENCE_LABEL, DEVICE_LABEL, effectiveSchedule, monthlyCost, normalizeSchedule, unschedulable } from "../../src/lib/rank/schedule.ts";
import { autoDepthExtra, autoDepthOn, isManualDepth } from "../../src/lib/rank/adaptiveDepth.ts";
import { mapsMonthlyCost, normalizeMapsSchedule } from "../../src/lib/rank/mapsSchedule.ts";
import { finderMonthlyCost } from "../../src/lib/rank/finderSchedule.ts";
import { mapsPositionOf } from "../../src/lib/market/competitorsView.ts";
import { MAX_MAP_COMPETITORS, suggestMapCompetitors, topMapsPick, withMapCompetitors } from "../../src/lib/rank/mapCompetitors.ts";
import { DEFAULT_PULL_SCHEDULE, competitorsOf, monthlyPullCost, normalizePullSchedule } from "../../src/lib/market/pullSchedule.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { clientCid } from "../../src/lib/client/listingId.ts";

const CADENCE = z.enum(["off", "daily", "weekly", "biweekly", "monthly", "custom"]);
const CADENCE_OR_SAME = z.enum(["off", "daily", "weekly", "biweekly", "monthly", "custom", "inherit"]);
/** A map pack or Local Finder check's own cadence; "same" = the same as the client's Google checks (the default). */
export const LIST_CADENCE = z
  .enum(["same", "daily", "weekly", "biweekly", "monthly"])
  .optional()
  .describe('How often: "same" (the default) follows the client\'s Google checks (and stops when they are off); "daily", "weekly", "biweekly" (every 2 weeks) or "monthly" runs that often on its own, Google checks on or not. A keyword still needs a location. Omit to keep the saved one.');
/** "every 2 weeks", or "the same as the Google checks (daily)". */
export const listCadenceText = (own, rank) => (own ? CADENCE_LABEL[own].toLowerCase() : `the same as the Google checks (${CADENCE_LABEL[rank?.cadence ?? "off"].toLowerCase()})`);

export async function market(pathAndQuery, init) {
  const res = await authedFetch(`/api/market/${pathAndQuery}`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Market store: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
  return body;
}

/** The client's row as it is now (resolveProject's list is cached for a while; a schedule just set must read back). */
async function freshProject(project, more = []) {
  const p = await resolveProject(project);
  const { tables } = await readTables(["project", "trackedKeyword", ...more]);
  return { p: (tables.project || []).find((x) => x.id === p.id) ?? p, tables };
}

/** The keywords whose computer checks also ask for the Google AI Overview (+$0.0006 each; lib/rank/aiBox.ts), read from the client's stored checks, for the 30-day costs. */
const aiBoxOf = (p, tables, roster) => aiBoxKeywords(roster, (tables.serpCheck || []).filter((c) => c.projectId === p.id));

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** Who the client is in a map check (its listing by cid, website or exact name): the same identity the Business profiles tab uses. */
export const mapIdentity = (p) => ({ domain: projectDomain(p) ?? null, names: [p.business?.gmbName, p.business?.legalName, p.name].filter(Boolean), cid: clientCid(p) });

export function registerCompetitorTools(server) {
  server.registerTool(
    "suggest_competitors",
    {
      title: "Suggest competitors per keyword",
      description:
        "Read-only. For a client's tracked keywords (or one): who ranks in the latest stored Google check (top 10; the client's own site left out; directories and social sites marked and listed last), topOrganic5 (the first 5 real businesses, as the app's Use-the-top-5-organic button picks them), topMaps5 (the first 5 businesses of the newest map pack check, the client's own listing left out, each with its Google cid: as the app's Use-the-top-5-in-the-map-pack button picks them; choose them with set_keyword_map_competitors), which competitors are already chosen, the client's own position, and the domains already chosen for the client's other keywords. Competitors are never assumed: show these to the user and choose with set_keyword_competitors. A keyword with no check yet says so (run_serp_check, or switch its schedule on).",
      inputSchema: { project: PROJECT, keyword: z.string().optional().describe("One tracked keyword (default: all active ones).") },
    },
    guarded(async ({ project, keyword }) => {
      const { p, tables } = await freshProject(project);
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active" && (!keyword || rosterKey(k.query) === rosterKey(keyword)));
      if (!roster.length) throw new Error(keyword ? `"${keyword}" is not an active tracked keyword for ${p.name}.` : `${p.name} has no active tracked keywords.`);
      // 100 results: the client's own position is read from the same rows, and a check that read 50 deep had it cut to 20 (a client at #34 read "not found").
      const { checks } = await market(`latest?client=${encodeURIComponent(p.id)}&items=100`);
      // The map pack's newest good check per keyword: the top businesses to compare the client's Google Business Profile with.
      const maps = (await market(`latest?client=${encodeURIComponent(p.id)}&items=20&kind=maps`).catch(() => ({ checks: [] }))).checks;
      const domain = projectDomain(p);
      const mapsOf = (k) => {
        const chosenMaps = (k.mapCompetitors ?? []).map((c) => ({ cid: c.cid, name: c.name, domain: c.domain ?? null, chosenBy: c.chosenBy }));
        const mc = maps.filter((c) => c.keyword === rosterKey(k.query)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
        if (!mc) return { mapsChecked: false, mapsNote: "No map pack check is stored for this keyword (set_maps_schedule): no map suggestions yet.", chosenMaps };
        const { suggestions, skippedNoCid } = suggestMapCompetitors(mc.items, mapIdentity(p));
        return { mapsChecked: true, mapsCheckedAt: iso(mc.checkedAt), chosenMaps, mapSuggestions: suggestions, topMaps5: topMapsPick(suggestions, 5), ...(skippedNoCid ? { mapsNote: `${skippedNoCid} listing(s) in the top 10 have no Google id and can't be read.` } : {}) };
      };
      const out = roster.map((k) => {
        const mine = checks.filter((c) => c.keyword === rosterKey(k.query)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
        if (!mine) return { keyword: k.query, checked: false, note: "No Google check stored for this keyword yet.", chosen: (k.competitors ?? []).map((c) => c.domain), ...mapsOf(k) };
        const sug = suggestCompetitors(mine.items, { clientDomain: domain, chosen: k.competitors, clientCompetitors: p.competitorDomains });
        return {
          keyword: k.query,
          checked: true,
          checkedAt: iso(mine.checkedAt),
          location: mine.location,
          device: mine.device,
          clientPosition: domain ? positionOf(mine.items, domain) : null,
          chosen: (k.competitors ?? []).map((c) => ({ domain: c.domain, position: positionOf(mine.items, c.domain), chosenBy: c.chosenBy })),
          suggestions: sug,
          // The app's "Use the top 5 organic" button: the first 5 real businesses (no directory or social site, not the client).
          topOrganic5: topOrganicPick(sug, 5),
          ...mapsOf(k),
        };
      });
      return json({ project: projectRef(p), clientDomain: domain ?? null, alreadyChosenForClient: p.competitorDomains ?? [], keywords: out });
    }),
  );

  server.registerTool(
    "set_keyword_competitors",
    {
      title: "Choose a keyword's competitors",
      description:
        "Set exactly which competitor domains are tracked for one keyword (3–4 is what the plans read; at most 10). Replaces the keyword's list; a domain already on it keeps its date and who chose it. Each new domain is also added to the client's competitor list, so it is offered for its other keywords. A domain left out comes off THIS keyword only and stays on the client's list (the Competitors screens still show it): to drop a competitor, use unchoose_competitor. The client's own domain is refused. Use suggest_competitors first and agree the choice with the user. dryRun first.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        domains: z.array(z.string().min(3).max(300)).max(10).describe('Domains or URLs, e.g. ["rival.com", "https://other.com/"]. [] clears the list.'),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keyword, domains, evidence, dryRun }) => {
      const p0 = await resolveProject(project);
      const out = await writeTables(
        ["trackedKeyword", "project"],
        (t) => {
          const p = (t.project || []).find((x) => x.id === p0.id);
          const cur = (t.trackedKeyword || []).find((k) => k.projectId === p0.id && rosterKey(k.query) === rosterKey(keyword));
          if (!cur) throw new Error(`"${keyword}" is not tracked for ${p0.name}. Use add_tracked_keyword first.`);
          const { now } = clock();
          const competitors = withCompetitors(cur.competitors, domains, "claude", now, projectDomain(p ?? p0));
          const ops = [{ op: "put", table: "trackedKeyword", row: { ...cur, competitors, ...(evidence ? { evidence } : {}), updatedAt: now, updatedBy: CLAUDE } }];
          const known = new Set(p?.competitorDomains ?? []);
          const added = competitors.map((c) => c.domain).filter((d) => !known.has(d));
          if (p && added.length) ops.push({ op: "put", table: "project", row: { ...p, competitorDomains: [...known, ...added], updatedAt: now } });
          return { ops, result: { competitors, addedToClient: added } };
        },
        { dryRun },
      );
      return json({
        project: projectRef(p0),
        ...writeReport(dryRun ? "Would set the keyword's competitors." : "Competitors set.", out),
        keyword,
        competitors: out.result.competitors.map((c) => ({ domain: c.domain, chosenBy: c.chosenBy, since: iso(c.since) })),
        addedToClientList: out.result.addedToClient,
      });
    }),
  );

  server.registerTool(
    "unchoose_competitor",
    {
      title: "Stop watching a competitor",
      description:
        "Take one competitor OFF the client's competitor list and off EVERY tracked keyword's competitor list, in one write: what the app's Competitors → Your chosen competitors → Stop watching does. Use it whenever the user says to remove, drop or stop tracking a competitor: set_keyword_competitors only changes ONE keyword's list and never takes a domain off the client's list, so a competitor 'removed' that way still shows on every Competitors screen. Nothing is deleted: its Google checks, imported backlinks and history stay, and choose_competitor brings it back. Only on the user's word. dryRun first: it lists the keywords it comes off.",
      inputSchema: {
        project: PROJECT,
        domain: z.string().min(3).max(300).describe("The competitor's domain or URL."),
        reason: z.string().min(3).max(NOTE_MAX).describe('Why it is removed, in plain words, shown beside it in the app\'s "Stopped watching" list: "San Jose shop, not in the client\'s area", "the client\'s own sister business". Say who decided if it was the owner.'),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, domain, reason, evidence, dryRun }) => {
      const p0 = await resolveProject(project);
      const want = normalizeDomain(domain);
      if (!want) throw new Error(`"${domain}" is not a domain.`);
      const out = await writeTables(
        ["trackedKeyword", "project"],
        (t) => {
          const p = (t.project || []).find((x) => x.id === p0.id);
          if (!p) throw new Error(`${p0.name} was not found.`);
          const kws = (t.trackedKeyword || []).filter((k) => k.projectId === p0.id);
          const r = withoutCompetitor(p.competitorDomains, kws, want);
          if (!r.wasListed && !r.keywords.length) return { ops: [], result: { wasListed: false, keywords: [] } };
          const { now } = clock();
          const ops = r.keywords.map(({ keyword, competitors }) => ({ op: "put", table: "trackedKeyword", row: { ...keyword, competitors, ...(evidence ? { evidence } : {}), updatedAt: now, updatedBy: CLAUDE } }));
          // The reason goes on the client record with the list, in the same write: the app's "Stopped watching" list shows it.
          ops.push({ op: "put", table: "project", row: { ...p, competitorDomains: r.clientList, competitorNotes: withCompetitorNote(p.competitorNotes, want, "stopped", reason, "claude", now), updatedAt: now } });
          return { ops, result: { wasListed: r.wasListed, keywords: r.keywords.map((k) => k.keyword.query), clientList: r.clientList } };
        },
        { dryRun },
      );
      const none = !out.result.wasListed && !out.result.keywords.length;
      return json({
        project: projectRef(p0),
        ...writeReport(none ? `${want} is not one of ${p0.name}'s competitors: nothing to change.` : dryRun ? "Would stop watching it." : "Stopped watching it.", out),
        domain: want,
        offClientList: out.result.wasListed,
        offKeywords: out.result.keywords,
        ...(out.result.clientList ? { clientListNow: out.result.clientList } : {}),
        reason,
        note: "Its checks, imported backlinks and history are kept, and the reason shows in the app's Stopped watching list; choose_competitor brings it back.",
      });
    }),
  );

  server.registerTool(
    "note_competitor",
    {
      title: "Note why a competitor is kept",
      description:
        "Leave a short note on one of the client's competitors: why it is KEPT (\"same 3 services, #2 on the map for every tint keyword\") or, for one already stopped, why it stays stopped. Shown beside it in the app (Competitors → Your chosen competitors), with who wrote it and when; the newest note replaces the last. To remove a competitor use unchoose_competitor (it takes the reason). Only notes the user agreed with, or your own reasons labelled as yours. dryRun first.",
      inputSchema: { project: PROJECT, domain: z.string().min(3).max(300), note: z.string().min(3).max(NOTE_MAX), dryRun: DRY_RUN },
    },
    guarded(async ({ project, domain, note, dryRun }) => {
      const p0 = await resolveProject(project);
      const want = normalizeDomain(domain);
      if (!want) throw new Error(`"${domain}" is not a domain.`);
      const out = await writeTables(
        ["project"],
        (t) => {
          const p = (t.project || []).find((x) => x.id === p0.id);
          if (!p) throw new Error(`${p0.name} was not found.`);
          const watching = (p.competitorDomains ?? []).includes(want);
          const was = p.competitorNotes?.[want];
          if (!watching && was?.status !== "stopped") throw new Error(`${want} is not one of ${p0.name}'s competitors. Choose it first (choose_competitor), or note a stopped one.`);
          const { now } = clock();
          return { ops: [{ op: "put", table: "project", row: { ...p, competitorNotes: withCompetitorNote(p.competitorNotes, want, watching ? "watching" : "stopped", note, "claude", now), updatedAt: now } }], result: { status: watching ? "watching" : "stopped" } };
        },
        { dryRun },
      );
      return json({ project: projectRef(p0), ...writeReport(dryRun ? "Would save the note." : "Note saved.", out), domain: want, status: out.result.status, note });
    }),
  );

  server.registerTool(
    "set_keyword_map_competitors",
    {
      title: "Choose a keyword's map-pack competitors",
      description:
        "Set exactly which map-pack businesses are compared with the client's Google Business Profile for one keyword (suggest_competitors gives topMaps5 and mapSuggestions). Replaces the keyword's list (at most 10; 5 is what the profile gap reads); a business already on it keeps its date and who chose it. Give each as {cid} (the Google listing id; its name and website are filled from the newest map check) or {cid, name, domain}. The client's own listing is refused. The OWNER picks: RankLens suggests, so agree the choice with the user first. The chosen businesses of the main (money) keywords are read first when GBP tracking is on (set_gbp_tracking shows the new monthly cost); choosing them spends nothing. dryRun first.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        businesses: z.array(z.object({ cid: z.string().min(1).max(40), name: z.string().max(200).optional(), domain: z.string().max(300).optional() })).max(MAX_MAP_COMPETITORS).describe("The businesses, e.g. [{cid:\"11667390703357363861\"}]. [] clears the list."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keyword, businesses, evidence, dryRun }) => {
      const p0 = await resolveProject(project);
      const maps = (await market(`latest?client=${encodeURIComponent(p0.id)}&items=20&kind=maps`).catch(() => ({ checks: [] }))).checks.filter((c) => c.keyword === rosterKey(keyword)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
      const known = new Map((maps?.items ?? []).filter((i) => i.cid).map((i) => [String(i.cid), i]));
      const picks = businesses.map((b) => {
        const k = known.get(b.cid);
        return { cid: b.cid, name: b.name ?? k?.title, domain: b.domain ?? k?.domain ?? k?.url };
      });
      const out = await writeTables(
        ["trackedKeyword"],
        (t) => {
          const cur = (t.trackedKeyword || []).find((k) => k.projectId === p0.id && rosterKey(k.query) === rosterKey(keyword));
          if (!cur) throw new Error(`"${keyword}" is not tracked for ${p0.name}. Use add_tracked_keyword first.`);
          const { now } = clock();
          const mapCompetitors = withMapCompetitors(cur.mapCompetitors, picks, "claude", now, mapIdentity(p0));
          return { ops: [{ op: "put", table: "trackedKeyword", row: { ...cur, mapCompetitors, ...(evidence ? { evidence } : {}), updatedAt: now, updatedBy: CLAUDE } }], result: { mapCompetitors, main: cur.tier === "money" } };
        },
        { dryRun },
      );
      return json({
        project: projectRef(p0),
        ...writeReport(dryRun ? "Would set the keyword's map competitors." : "Map competitors set.", out),
        keyword,
        mapCompetitors: out.result.mapCompetitors.map((c) => ({ cid: c.cid, name: c.name, domain: c.domain ?? null, chosenBy: c.chosenBy, since: iso(c.since) })),
        ...(out.result.main ? { note: "A main (money) keyword: GBP tracking, when on, reads these businesses first, and gbp_gap compares them with the client's profile." } : { note: "This is not a main (money) keyword: GBP tracking reads the chosen businesses of money keywords first, so these are compared by gbp_gap but not read first." }),
      });
    }),
  );

  server.registerTool(
    "competitor_positions",
    {
      title: "Our position vs the chosen competitors, over time",
      description:
        "Read-only, from the market store (every Google check, by hand or scheduled): for one keyword, the client's position and each chosen competitor's (or the domains you name) in every check over the last `days`, plus who holds the top 4 in the latest check. null = not in the results read (a check reads its depth, e.g. the top 20).",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        domains: z.array(z.string()).max(10).optional().describe("Compare these instead of the chosen competitors."),
        days: z.number().int().min(1).max(730).optional().describe("Default 90."),
      },
    },
    guarded(async ({ project, keyword, domains, days = 90 }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["trackedKeyword"]);
      const k = (tables.trackedKeyword || []).find((x) => x.projectId === p.id && rosterKey(x.query) === rosterKey(keyword));
      const own = projectDomain(p);
      const rivals = (domains?.length ? domains.map((d) => normalizeDomain(d)).filter(Boolean) : (k?.competitors ?? []).map((c) => c.domain));
      const list = [...new Set([own, ...rivals].filter(Boolean))];
      if (!list.length) throw new Error("No client domain and no competitors to compare: choose competitors with set_keyword_competitors, or pass domains.");
      const { points } = await market(`positions?client=${encodeURIComponent(p.id)}&keyword=${encodeURIComponent(rosterKey(keyword))}&domains=${encodeURIComponent(list.join(","))}&days=${days}`);
      const { checks } = await market(`latest?client=${encodeURIComponent(p.id)}&items=10`);
      const latest = checks.filter((c) => c.keyword === rosterKey(keyword)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
      // The map pack (Google Maps' businesses), when the client tracks it: the same people, their map positions, over time.
      let mapPack = null;
      try {
        const hist = await market(`history?client=${encodeURIComponent(p.id)}&keyword=${encodeURIComponent(rosterKey(keyword))}&days=${days}&kind=maps`);
        const good = hist.checks.filter((c) => !c.suspect);
        if (good.length) {
          const names = [p.name];
          const at = (items, d) => mapsPositionOf(items, d, d === own ? names : []);
          const lastMaps = good[good.length - 1];
          mapPack = {
            note: "Positions in the map pack (Google Maps' businesses); null = not in the businesses read.",
            checks: good.map((c) => ({ checkedAt: iso(c.checkedAt), depth: c.depth, positions: Object.fromEntries(list.map((d) => [d, at(c.items, d)])) })),
            topNow: { checkedAt: iso(lastMaps.checkedAt), top: lastMaps.items.filter((i) => i.type === "maps").slice(0, 10).map((i) => ({ position: i.rankGroup, name: i.title ?? null, domain: i.domain ?? null, rating: i.ratingValue ?? null, reviews: i.ratingVotes ?? null })) },
          };
        }
      } catch {
        /* no map pack checks, or the store is unavailable: the organic answer stands */
      }
      return json({
        project: projectRef(p),
        keyword: rosterKey(keyword),
        clientDomain: own ?? null,
        compared: rivals,
        ...(rivals.length ? {} : { note: "No competitors chosen for this keyword yet: suggest_competitors, then set_keyword_competitors." }),
        checks: points.map((x) => ({ checkedAt: iso(x.checkedAt), location: x.location, device: x.device, depth: x.depth, positions: x.positions })),
        topNow: latest ? { checkedAt: iso(latest.checkedAt), top: topDomains(latest.items, 4) } : null,
        mapPack,
      });
    }),
  );

  server.registerTool(
    "rank_schedule",
    {
      title: "A client's rank-check schedule",
      description:
        "Read-only: a client's schedule (off until switched on), the cost over 30 days, each keyword's effective cadence, how deep its checks read and whether that depth is the client's, set by hand (manual) or set by the app (auto: depthAuto says from → to, when and why), whether \"Adjust depth automatically\" is on and what it adds a month, and why any can't be checked (no location), what is due right now and its cost, and the scheduler's last runs on the server. summary: true replaces the one row per keyword with counts (how many keywords are checked how often, on which devices, how deep) and lists only the keywords that cannot be checked: use it on a big client (120 keywords is 120 rows).",
      inputSchema: { project: PROJECT, summary: z.boolean().optional().describe("true: counts instead of one row per keyword. The schedule, costs, due-now and server blocks are the same.") },
    },
    guarded(async ({ project, summary }) => {
      const { p, tables } = await freshProject(project, ["serpCheck"]);
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      const aiBox = aiBoxOf(p, tables, roster);
      const [status, preview] = await Promise.all([market("status").catch((e) => ({ error: e.message })), market(`preview?client=${encodeURIComponent(p.id)}`).catch((e) => ({ error: e.message }))]);
      const keywordRows = roster.map((k) => {
        const e = effectiveSchedule(p, k);
        return {
          keyword: k.query,
          everyDays: e?.everyDays ?? null,
          ...(e ? { devices: e.devices } : {}),
          ...(k.schedule ? { ownCadence: k.schedule } : {}),
          // How deep its checks read, and whether the app set that (auto: found deeper, or climbed back) or a person did (manual).
          depth: e?.depth ?? normalizeSerpDepth(k.depth ?? p.rankSchedule?.depth ?? 20),
          depthSetBy: k.depth == null ? "client" : isManualDepth(k) ? "manual" : "auto",
          ...(k.depthAuto ? { depthAuto: { from: k.depthAuto.from, to: k.depthAuto.to, at: iso(k.depthAuto.at), reason: k.depthAuto.reason } } : {}),
          ...(e && unschedulable(k) ? { cannotCheck: unschedulable(k) } : {}),
        };
      });
      // The counts the summary gives instead of the rows: how often, on which devices, how deep, and the few that cannot be checked.
      const bump = (m, key) => ((m[key] = (m[key] ?? 0) + 1), m);
      const keywordSummary = () => {
        const every = {};
        const devs = {};
        const depth = {};
        for (const k of roster) {
          const e = effectiveSchedule(p, k);
          bump(every, e ? `every ${e.everyDays} day${e.everyDays === 1 ? "" : "s"}${k.schedule ? " (its own)" : ""}` : "not scheduled");
          bump(devs, e ? e.devices.map((d) => (d === "mobile" ? "phone" : "computer")).join(" + ") : "not scheduled");
          bump(depth, `top ${e?.depth ?? p.rankSchedule?.depth ?? 20}`);
        }
        return { tracking: roster.length, checkedEvery: every, devices: devs, depth, cannotCheck: keywordRows.filter((r) => r.cannotCheck).map((r) => ({ keyword: r.keyword, why: r.cannotCheck })) };
      };
      return json({
        project: projectRef(p),
        schedule: p.rankSchedule ?? { cadence: "off" },
        // "Adjust depth automatically" (on unless switched off): keywords found deeper than their depth are read deeper, and step back down when they climb.
        autoDepth: { on: autoDepthOn(p.rankSchedule), keywordsRaised: autoDepthExtra(p, roster).keywords, addsOver30Days: autoDepthExtra(p, roster).usd },
        costOver30Days: monthlyCost(p, roster, { aiBox }),
        mapsSchedule: { on: !!p.mapsSchedule?.on, depth: normalizeMapsSchedule(p.mapsSchedule).depth, cadence: normalizeMapsSchedule(p.mapsSchedule).cadence ?? "same", howOften: listCadenceText(normalizeMapsSchedule(p.mapsSchedule).cadence, p.rankSchedule), costOver30Days: mapsMonthlyCost({ ...p, mapsSchedule: { ...normalizeMapsSchedule(p.mapsSchedule), on: true } }, roster) },
        ...(summary ? { keywordSummary: keywordSummary() } : { keywords: keywordRows }),
        dueNow: preview.error ? { error: preview.error } : { keywords: preview.due, costUsd: preview.costUsd },
        // Checks that keep failing and are held back (a day after a failure, a week after three): what failed, how often, the error, when it is tried again.
        ...(Array.isArray(preview.failing) && preview.failing.length ? { failing: preview.failing.map((f) => ({ kind: f.kind === "organic" ? "google" : f.kind, keyword: f.keyword, device: f.device === "mobile" ? "phone" : "computer", failedTimes: f.failedTimes, lastFailed: iso(f.lastFailedAt), error: f.error, triedAgain: iso(f.retryAt) })) } : {}),
        competitorPulls: (() => {
          const ps = p.competitorPulls ?? DEFAULT_PULL_SCHEDULE;
          const comps = competitorsOf(p, tables.trackedKeyword || []);
          return { ...ps, competitors: comps, mostPerMonth: monthlyPullCost({ ...ps, cadence: "monthly" }, comps.length).label };
        })(),
        server: status.error ? { error: status.error } : { on: status.on, lastRunAt: iso(status.lastRunAt), lastRun: status.lastRun, lastError: status.lastError },
      });
    }),
  );

  server.registerTool(
    "set_rank_schedule",
    {
      title: "Set a client's rank-check schedule",
      description:
        'Switch a client\'s scheduled Google checks on or off and set the cadence (daily / weekly / biweekly = every 2 weeks / monthly / custom every N days) and depth (results read, 10–100; default 20). Or, with `keyword`, set one keyword\'s own cadence over the client\'s (a FILED keyword too: it waits there until tracking is switched on), or cadence: "inherit" to reset it to "same as client" (the keyword\'s own cadence is removed). The server then checks due keywords on its own, inside the daily DataForSEO spend ceiling. Switching on or checking more often SPENDS money: without confirm: true it returns only the plan and the cost over 30 days. Switching off needs no confirm. Keywords without a location are listed and not checked.',
      inputSchema: {
        project: PROJECT,
        cadence: CADENCE_OR_SAME.describe('"inherit" (with keyword only): reset the keyword to the client\'s own cadence.'),
        everyDays: z.number().int().min(1).max(90).optional().describe('For "custom".'),
        depth: z.number().int().min(10).max(100).optional().describe("Results read per check (client schedule only). Default 20. This is the client's depth: with autoDepth on, a keyword found deeper is read deeper by itself (see set_keyword_depth)."),
        autoDepth: z.boolean().optional().describe('"Adjust depth automatically" (client schedule only, on unless switched off): after each Google check a keyword found below its depth is read deeper (top 50 or 100), and steps back down when it climbs back for two scheduled checks, never below the client\'s depth. A depth set by hand is never changed. The extra checks cost more: rank_schedule says what it adds. Omit to keep the saved choice.'),
        device: z.enum(["desktop", "mobile", "both"]).optional().describe('For keywords with no device of their own (client schedule only): a computer, a phone, or "both" (a check on each: twice the checks and twice the cost, Maps and More businesses checks follow).'),
        keyword: z.string().optional().describe("Set this keyword's own cadence instead of the client's."),
        confirm: z.boolean().optional().describe("Must be true to save a schedule that spends."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, cadence, everyDays, depth, autoDepth, device, keyword, confirm, dryRun }) => {
      const { p: p0, tables } = await freshProject(project, ["serpCheck"]);
      if (cadence === "inherit" && !keyword) throw new Error('cadence "inherit" resets one keyword to the client\'s schedule: pass keyword.');
      const inherit = cadence === "inherit";
      // What isn't passed keeps the client's saved value (a cadence change alone used to reset depth and device to the defaults).
      const was = keyword ? {} : p0.rankSchedule ?? {};
      const sched = normalizeSchedule({ cadence: inherit ? "off" : cadence, everyDays: everyDays ?? was.everyDays, depth: depth ?? was.depth, device: device ?? was.device, autoDepth: autoDepth ?? was.autoDepth });
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p0.id && k.status === "active");
      const aiBox = aiBoxOf(p0, tables, roster);
      const beforeCost = monthlyCost(p0, roster, { aiBox });
      let after;
      // The client and the roster as the change leaves them: what the Maps and More businesses checks (which follow them) are priced on too.
      let afterProject = p0;
      let afterRoster = roster;
      if (keyword) {
        const k = roster.find((x) => rosterKey(x.query) === rosterKey(keyword));
        // A FILED (or retired) keyword takes its own cadence too: it waits on the row and costs nothing until tracking is switched on.
        const filed = k ? null : (tables.trackedKeyword || []).find((x) => x.projectId === p0.id && rosterKey(x.query) === rosterKey(keyword));
        if (!k && !filed) throw new Error(`"${keyword}" is not on ${p0.name}'s list of keywords: add_tracked_keyword (track: false) files it first.`);
        const own = { cadence: sched.cadence, ...(sched.everyDays ? { everyDays: sched.everyDays } : {}) };
        afterRoster = k ? roster.map((x) => (x === k ? (inherit ? (({ schedule: _drop, ...rest }) => rest)(x) : { ...x, schedule: own }) : x)) : roster;
        after = monthlyCost(p0, afterRoster, { aiBox });
      } else {
        afterProject = { ...p0, rankSchedule: sched };
        after = monthlyCost(afterProject, roster, { aiBox });
      }
      // A device change moves the Maps and More businesses checks too (they follow the keyword's devices): said apart, for the owner.
      const followers = [
        ...(p0.mapsSchedule?.on ? [["googleMaps", mapsMonthlyCost]] : []),
        ...(p0.finderSchedule?.on ? [["moreBusinesses", finderMonthlyCost]] : []),
      ].map(([name, cost]) => [name, cost(p0, roster).usd, cost(afterProject, afterRoster).usd]);
      const spendsMore = after.usd > beforeCost.usd || followers.some(([, b, a]) => a > b);
      const plan = {
        before: beforeCost,
        after,
        ...(device && !keyword ? { devices: device === "both" ? "computer and phone (each check is made on both)" : DEVICE_LABEL[device].toLowerCase() } : {}),
        ...(followers.length ? { followingChecksOver30Days: Object.fromEntries(followers.map(([n, b, a]) => [n, { before: b, after: a }])) } : {}),
        ...(p0.rankSchedule || keyword ? {} : { note: "This client's schedule is off today." }),
      };
      if (dryRun || (spendsMore && !confirm)) {
        return json({
          project: projectRef(p0),
          dryRun: true,
          wrote: false,
          summary: `${keyword ? `"${keyword}"` : p0.name}: ${inherit ? "same as the client" : CADENCE_LABEL[sched.cadence]}${!inherit && sched.cadence === "custom" ? ` (every ${sched.everyDays} days)` : ""}. About $${after.usd} over 30 days (now $${beforeCost.usd}).${spendsMore ? " This spends money: pass confirm: true to save it." : ""}`,
          plan,
        });
      }
      const out = await writeTables(
        keyword ? ["trackedKeyword"] : ["project"],
        (t) => {
          const { now } = clock();
          if (keyword) {
            const cur = (t.trackedKeyword || []).find((k) => k.projectId === p0.id && rosterKey(k.query) === rosterKey(keyword));
            if (!cur) throw new Error(`"${keyword}" is not tracked for ${p0.name}.`);
            if (inherit) {
              const { schedule: _own, ...rest } = cur;
              return { ops: [{ op: "put", table: "trackedKeyword", row: { ...rest, updatedAt: now, updatedBy: CLAUDE } }] };
            }
            return { ops: [{ op: "put", table: "trackedKeyword", row: { ...cur, schedule: { cadence: sched.cadence, ...(sched.everyDays ? { everyDays: sched.everyDays } : {}) }, updatedAt: now, updatedBy: CLAUDE } }] };
          }
          const cur = (t.project || []).find((x) => x.id === p0.id);
          if (!cur) throw new Error(`${p0.name} was not found.`);
          return { ops: [{ op: "put", table: "project", row: { ...cur, rankSchedule: sched, updatedAt: now, updatedBy: CLAUDE } }] };
        },
        {},
      );
      return json({ project: projectRef(p0), ...writeReport(keyword ? (inherit ? "The keyword follows the client's schedule." : "The keyword's cadence is set.") : `Schedule is ${sched.cadence === "off" ? "off" : "on"}.`, out), plan });
    }),
  );

  server.registerTool(
    "set_maps_schedule",
    {
      title: "Switch a client's map pack top 10 checks on or off, and how often",
      description:
        "Switch a client's Google Maps checks (the map pack's top 10 businesses per keyword, read up to 100 deep: DataForSEO's Google Maps SERP, $0.0006 a check on the standard queue) on or off, and set how often. By default (cadence \"same\") they follow the client's Google check schedule (cadence, device), so that must be on; with a cadence of their own (daily / weekly / biweekly / monthly) they run that often whether the Google checks are on or not. Off until the user turns it on. Switching on, or a change that costs more, SPENDS: without confirm: true it only returns the cost over 30 days. Off, or a change that costs less, needs no confirm but takes effect at once: preview it with dryRun: true. Agree either with the user first.",
      inputSchema: {
        project: PROJECT,
        on: z.boolean(),
        depth: z.number().int().min(10).max(100).optional().describe("Businesses read per check (default 100: one SERP is billed up to 100). Omit to keep the saved one."),
        cadence: LIST_CADENCE,
        confirm: z.boolean().optional().describe("Must be true to switch on, or to save a change that costs more."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, on, depth, cadence, confirm, dryRun }) => {
      const { p, tables } = await freshProject(project);
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      // What isn't passed keeps the saved value (depth, zoom, "search places", the cadence).
      const was = p.mapsSchedule ?? {};
      const own = cadence === undefined ? was.cadence : cadence === "same" ? undefined : cadence;
      const sched = normalizeMapsSchedule({ ...was, on, depth: depth ?? was.depth, cadence: own });
      const before = mapsMonthlyCost(p, roster);
      const cost = mapsMonthlyCost({ ...p, mapsSchedule: { ...sched, on: true } }, roster);
      const needsGoogle = on && !sched.cadence && (!p.rankSchedule || p.rankSchedule.cadence === "off");
      const spendsMore = on && (!was.on || cost.usd > before.usd + 1e-9);
      const how = listCadenceText(sched.cadence, p.rankSchedule);
      if (needsGoogle || (spendsMore && (!confirm || dryRun))) {
        return json({
          project: projectRef(p),
          dryRun: true,
          wrote: false,
          summary: needsGoogle
            ? `${p.name}'s Google checks are off, and map checks follow that schedule: switch them on first (set_rank_schedule), or give the map checks a cadence of their own (cadence: "weekly", "biweekly", ...).`
            : `Map pack checks for ${p.name}, ${how}: ${cost.keywords} keyword(s) at $${cost.perCheck} a check, about $${cost.usd} over 30 days (now $${before.usd}).${spendsMore ? " This spends money: pass confirm: true to switch them on." : ""}`,
          cadence: sched.cadence ?? "same",
          costOver30Days: cost,
        });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, mapsSchedule: sched, updatedBy: "claude", updatedAt: clock().now } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(dryRun ? `Would switch map pack checks ${on ? `on, ${how}` : "off"}.` : on ? `Map pack checks on, ${how} (about $${cost.usd} over 30 days).` : "Map pack checks off.", out), cadence: sched.cadence ?? "same", costOver30Days: cost });
    }),
  );

  server.registerTool(
    "set_competitor_pulls",
    {
      title: "Keep a client's competitors fresh (monthly backlink pulls)",
      description:
        'Switch a client\'s monthly re-pull of competitor backlinks on or off: once a month the server pulls every competitor chosen on the client\'s active tracked keywords from the chosen API (dataforseo / ahrefs / semrush / mangools), up to `limit` rows each, inside the daily spend limit. Mangools has no dollars: it draws on the plan\'s monthly Backlink rows (500 a request) and the cost shown is those rows. Switching on SPENDS: without confirm: true it only returns the competitors and the most a month can cost. Off needs no confirm but stops the pulls at once: preview it with dryRun: true. Agree either with the user first.',
      inputSchema: {
        project: PROJECT,
        cadence: z.enum(["off", "monthly"]),
        source: z.enum(["dataforseo", "ahrefs", "semrush", "mangools"]).optional().describe("Default dataforseo. mangools draws on the plan's monthly Backlink rows (no dollar cost)."),
        limit: z.number().int().min(1).max(20000).optional().describe("Rows per competitor per pull (default 1000)."),
        perDomain: z.boolean().optional(),
        confirm: z.boolean().optional(),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, cadence, source, limit, perDomain, confirm, dryRun }) => {
      const { p, tables } = await freshProject(project);
      const sched = normalizePullSchedule({ cadence, source, limit, perDomain });
      const comps = competitorsOf(p, tables.trackedKeyword || []);
      const cost = monthlyPullCost({ ...sched, cadence: "monthly" }, comps.length);
      if (sched.cadence === "monthly" && !confirm) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `Would re-pull ${comps.length} competitor(s) monthly from ${sched.source}: ${cost.label}. Pass confirm: true to save.`, competitors: comps });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, competitorPulls: sched, updatedBy: "claude", updatedAt: clock().now } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(dryRun ? `Would switch monthly competitor pulls ${sched.cadence === "monthly" ? "on" : "off"}.` : sched.cadence === "monthly" ? `Monthly competitor pulls on (${cost.label}).` : "Monthly competitor pulls off.", out), competitors: comps });
    }),
  );
}
