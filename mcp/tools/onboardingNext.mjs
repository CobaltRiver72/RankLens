// The onboarding pipeline's "what next?" (docs/ONBOARDING-PLAN.md §2.1).
//   onboarding_next   READ, free. From onboarding_status and the stored data: the phase (0 to 12), what is done, the exact calls to make now
//                     (with their arguments), the gate that needs Kalraj's answer and the ONE question to ask him, and the price of the next paid
//                     step. A session that stops and restarts calls this first and resumes at the right place.
// It prices the next paid step itself, with the tools' own free dry runs (no confirm is ever passed from here): nothing is spent or written.
import { rosterKey } from "../../src/lib/rank/types.ts";
import { pageKey } from "../../src/lib/rank/trackedPositions.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { startedDay } from "../../src/lib/report/startDate.ts";
import { keywordState } from "../../src/lib/rank/keywordState.ts";
import { planNext } from "../../src/lib/onboarding/next.ts";
import { describeState } from "../../src/lib/onboarding/state.ts";
import { authedFetch } from "../vaultSource.mjs";
import { gscClientForProject } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

/** Kinds that are a real guess a person should look at: a page with no kind, or one the guesser itself could not place. */
const UNPLACED = new Set(["", "other", "custom", "unknown"]);

/** The first number found at one of these paths of a tool's answer: the price a dry run states. */
function priceIn(obj, paths) {
  for (const path of paths) {
    let v = obj;
    for (const k of path.split(".")) v = v?.[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

/** A hook for dry walks and tests: change the snapshot (what the stored data says) before the plan is made. Never set by the server. */
export const nextHooks = { tweak: null };

export function registerOnboardingNextTools(server) {
  /** A free dry run of another tool, parsed. Never passes confirm, always dryRun. Null when the tool refuses or says nothing usable. */
  async function dry(name, args) {
    const t0 = Date.now();
    try {
      const reg = server._registeredTools?.[name];
      if (!reg?.handler) return null;
      const r = await reg.handler({ ...args, confirm: undefined, dryRun: true }, {});
      if (r?.isError) return null;
      return JSON.parse(r.content?.[0]?.text ?? "null");
    } catch {
      return null;
    } finally {
      if (process.env.ONBOARDING_TRACE) console.error(`[onboarding_next] priced ${name} in ${Date.now() - t0} ms`);
    }
  }

  server.registerTool(
    "onboarding_next",
    {
      title: "Onboarding: where is this client, and what is the next step?",
      description:
        "Read-only, free. READ THIS FIRST when onboarding or continuing a client; after every phase and every gate answer, call it again. From onboarding_status and the stored data it returns: the phase (0 to 12) and what is done (a phase is done when its data is there or a session recorded it done); `actions`: the exact calls to make now, in order, with their arguments (kind read | write | dry-run: free; paid: the confirm call, never before Kalraj's yes to the cost shown; `fill` names the arguments you work out yourself); `gate`: when a decision is Kalraj's, the ONE question to ask him, the free `bring` calls that give it its evidence, what to show him, the price he is saying yes to, the `record` call (onboarding_set, by: Kalraj) and the `ifYes` calls to make after his answer; `needsKalraj`: what only he can do (connect Search Console, confirm the shop pin); `nextPaid`: the price of the next paid step (read from the tools' own dry runs); `recordWhenDone`: the onboarding_set call that records the phase done; `outside`: steps outside RankLens (the live site, the client's hub files). It never spends, writes or unlocks anything. A restarted session resumes exactly where the stored state says.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p0 = await resolveProject(project);
      const res = await authedFetch(`/api/onboarding/status?client=${encodeURIComponent(p0.id)}&fresh=1`);
      const st = await res.json().catch(() => null);
      if (!res.ok || !st?.ok) throw new Error(`Onboarding status: HTTP ${res.status}${st?.code ? ` (${st.code})` : ""}`);
      const { tables } = await readTables(["project", "servicePage", "trackedKeyword", "sitePage"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const services = (tables.servicePage || []).filter((x) => x.projectId === p.id);
      const rows = (tables.trackedKeyword || []).filter((x) => x.projectId === p.id);
      const pages = (tables.sitePage || []).filter((x) => x.projectId === p.id);

      // Search Console: connected, the first and last stored day.
      let gsc = { connected: !!p.gscProperty, firstDay: null, lastDay: null, days: 0 };
      try {
        const c = await gscClientForProject(p.id);
        if (c) gsc = { connected: true, firstDay: c.stored?.firstDay ?? null, lastDay: c.stored?.lastDay ?? null, days: Number(c.stored?.daysWithData) || 0 };
      } catch {
        /* the store is not reachable: the item below says what it knows */
      }
      const gscItem = st.items.find((i) => i.key === "gsc");
      if (gscItem?.status === "missing") gsc.connected = false;

      const locKeys = new Set(pages.filter((x) => x.kind === "location").map((x) => pageKey(x.url)));
      const isCity = (k) => (k.pageUrl && locKeys.has(pageKey(k.pageUrl))) || (k.tags ?? []).some((t) => String(t).toLowerCase() === "location");
      const stateOf = (k) => keywordState(k);
      const tracking = rows.filter((k) => stateOf(k) === "tracking");
      const filed = rows.filter((k) => stateOf(k) === "filed");
      const roster = {
        tracking: tracking.length,
        filed: filed.length,
        serviceTracking: tracking.filter((k) => !isCity(k)).length,
        cityFiled: filed.filter(isCity).length,
        cityTracking: tracking.filter(isCity).length,
        cityFiledNames: filed.filter(isCity).map((k) => k.query),
      };

      // The newest live-check (qualify) job for this client.
      let qualify = null;
      try {
        const { jobs } = await market(`serp-jobs?client=${encodeURIComponent(p.id)}`);
        const j = (jobs || []).filter((x) => x.kind === "qualify").sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
        if (j) qualify = { id: j.id, status: j.status, keywords: Array.isArray(j.entries) ? j.entries.length : Number(j.entries) || 0, applied: !!j.appliedAt };
      } catch {
        /* no job store on this server */
      }

      // Pages: how many, which kinds are only guesses, which guesses look wrong.
      const serviceUrls = new Set(services.filter((s) => s.url).map((s) => pageKey(s.url)));
      const unconfirmed = pages.filter((x) => !x.kindConfirmed);
      const suspect = unconfirmed.filter((x) => UNPLACED.has(String(x.kind ?? "").toLowerCase()) || (serviceUrls.has(pageKey(x.url)) && x.kind !== "service" && x.kind !== "serviceshub" && x.kind !== "location")).map((x) => ({ url: x.url, kind: x.kind ?? null }));

      // The grid's candidates: each Core service's main keyword and its near-me forms among the tracked keywords (at most 5).
      const core = services.filter((s) => s.core);
      const gridCandidates = [];
      for (const s of core) {
        const names = new Set([s.name.toLowerCase(), ...(s.synonyms ?? []).map((x) => String(x).toLowerCase())]);
        const mine = tracking.filter((k) => !isCity(k) && ((k.tags ?? []).some((t) => names.has(String(t).toLowerCase())) || (s.mainKeyword && rosterKey(k.query) === rosterKey(s.mainKeyword))));
        const pick = [s.mainKeyword, ...mine.filter((k) => /near me/i.test(k.query)).map((k) => k.query)].filter(Boolean);
        for (const q of pick) if (!gridCandidates.some((g) => rosterKey(g) === rosterKey(q)) && gridCandidates.length < 5) gridCandidates.push(q);
      }

      // The site's own address, when it is not plain https://<domain> (an http-only site, another port): the inventory reads it.
      let siteUrl;
      try {
        const u = new URL(p.client || p.business?.website || "");
        const dom = projectDomain(p);
        if (dom && !(u.protocol === "https:" && u.host.replace(/^www\./, "") === dom)) siteUrl = u.origin;
      } catch {
        /* no usable site address on file */
      }
      const state = describeState(p.onboarding);
      const items = Object.fromEntries(st.items.map((i) => [i.key, { status: i.status, detail: i.detail, ...(i.monthlyCost != null ? { monthlyCost: i.monthlyCost } : {}) }]));
      const b = p.business ?? {};
      const home = p.homePoint;
      const input = {
        project: {
          id: p.id,
          name: p.name,
          domain: projectDomain(p) ?? "",
          ...(siteUrl ? { siteUrl } : {}),
          startedOn: startedDay(p),
          hasAddress: !!(b.streetAddress || b.addressLocality),
          hasPhone: !!b.telephone,
          pinConfirmed: !!home?.confirmedAt,
          pinSuggested: !!home,
          ...(home ? { pinLabel: home.title || home.address || (home.lat != null ? `${(+home.lat).toFixed(4)}, ${(+home.lng).toFixed(4)}` : undefined) } : {}),
        },
        gsc,
        items,
        ready: !!st.ready,
        doneCount: st.doneCount,
        total: st.total,
        missing: (st.missing || []).map((m) => m.label),
        recorded: {
          phase: state.phase,
          phases: Object.fromEntries(state.phases.map((x) => [x.n, { status: x.status, ...(x.note ? { note: x.note } : {}), ...(x.at ? { at: x.at } : {}) }])),
          gates: Object.fromEntries(state.gates.map((g) => [g.n, { decided: g.decided, ...(g.decision ? { decision: g.decision } : {}), ...(g.by ? { by: g.by } : {}), ...(g.at ? { at: g.at } : {}), ...(g.costUsd != null ? { costUsd: g.costUsd } : {}) }])),
          profile: state.profile ? { id: state.profile.id, name: state.profile.name, ...(state.profile.monthlyUsd != null ? { monthlyUsd: state.profile.monthlyUsd } : {}) } : null,
        },
        unlocked: !!st.unlocked,
        services: services.map((x) => ({ id: x.id, name: x.name, ...(x.url ? { url: x.url } : {}), ...(x.core ? { core: true } : {}), ...(x.mainKeyword ? { mainKeyword: x.mainKeyword } : {}) })),
        pages: { total: pages.length, location: pages.filter((x) => x.kind === "location").length, unconfirmed: unconfirmed.length, suspect },
        roster,
        switches: {
          rankOn: !!p.rankSchedule && p.rankSchedule.cadence !== "off",
          mapsOn: !!p.mapsSchedule?.on,
          gbpOn: !!p.gbpTracking?.on,
          aiOn: !!p.aiTracking?.on,
          aiKeywordsOn: !!p.aiTracking?.keywords,
          volumesOn: !!p.keywordVolumes?.on,
          aiPrompts: (p.aiPrompts ?? []).filter((x) => x && x.active !== false).length,
          gridScheduled: Number(items.grid?.detail?.match(/(\d+) keyword/)?.[1]) || 0,
        },
        qualify,
        gridCandidates,
        today: new Date().toISOString().slice(0, 10),
      };

      nextHooks.tweak?.(input);
      // The price of the step the pipeline is about to ask about, from the tools' own free dry runs.
      const first = planNext(input);
      const prices = {};
      const n = first.phase.n;
      if (n === 5 && !first.actions.length) {
        for (const [key, profile] of [["profileStandard", "standard"], ["profileLight", "light"]]) {
          const r = await dry("apply_onboarding_profile", { project: p.id, profile });
          if (r?.monthlyCost) prices[key] = { usd: r.monthlyCost.after ?? null, per: "month", wholeMonthlyUsd: r.monthlyCost.whenFilled?.total, source: "apply_onboarding_profile dry run" };
          // The first round of Google and Maps checks is about a week of the weekly schedule.
          if (key === "profileStandard" && r?.monthlyCost?.bySwitch) prices.firstChecks = { usd: +(((r.monthlyCost.bySwitch.rankings ?? 0) + (r.monthlyCost.bySwitch.maps ?? 0)) * (7 / 30)).toFixed(4), per: "once", note: "about one week of the weekly Google and Maps checks", source: "apply_onboarding_profile dry run" };
        }
        if (!input.switches.volumesOn) {
          const v = await dry("set_keyword_volumes", { project: p.id, on: true });
          const usd = priceIn(v, ["cost.usd"]);
          if (usd != null) prices.volumes = { usd, per: "month", source: "set_keyword_volumes dry run" };
        }
      }
      if (n === 6 && !qualify && gsc.connected) {
        // The candidates, the live check's price, and what tracking them all would cost a month at the most (free reads and dry runs).
        let kws = roster.cityFiledNames.map((k) => ({ keyword: k }));
        let rowsForAdd = null;
        if (roster.cityFiled === 0 && gsc.firstDay) {
          const c = await dry("city_keyword_candidates", { project: p.id, start: gsc.firstDay });
          const cands = (c?.cities ?? []).flatMap((ci) => (ci.candidates ?? []).filter((k) => !k.onRoster).map((k) => ({ keyword: k.keyword, location: `${ci.city}, ${ci.region ?? ""}`.replace(/, $/, ""), service: k.service, targetPage: k.targetPage })));
          kws = cands.map((k) => ({ keyword: k.keyword, location: k.location }));
          rowsForAdd = cands.map((k) => ({ keyword: k.keyword, tier: "supporting", priority: "low", tags: [k.service, "location"].filter(Boolean), location: k.location, ...(k.targetPage ? { targetPage: k.targetPage } : {}), cadence: "biweekly" }));
        }
        if (kws.length) {
          const r = await dry("qualify_keywords", { project: p.id, keywords: kws, devices: "both" });
          const usd = priceIn(r, ["plan.estimatedCostUsd", "estimatedCostUsd", "cost.estimatedUsd", "cost.usd", "costUsd"]);
          if (usd != null) prices.qualify = { usd, per: "once", source: "qualify_keywords price" };
          if (rowsForAdd?.length) {
            const a = await dry("add_tracked_keywords", { project: p.id, keywords: rowsForAdd, defaults: { track: true } });
            const max = priceIn(a, ["cost.over30Days.added", "cost.added", "monthlyCost.added"]);
            if (max != null) prices.qualifyMaxMonthly = { usd: max, per: "month", source: "add_tracked_keywords dry run, every candidate tracked" };
          }
        }
      }
      if (n === 8 && gridCandidates.length) {
        const r = await dry("grid_scan", { project: p.id, keywords: gridCandidates });
        const usd = priceIn(r, ["estimatedCostUsd", "cost.usd", "costUsd", "totalCostUsd", "totalUsd"]);
        const month = priceIn(r, ["monthlyUsd", "monthlyCostUsd"]);
        if (usd != null) prices.grid = { usd, per: "once", ...(month != null ? { wholeMonthlyUsd: month } : {}), source: "grid_scan plan" };
      }
      if (n === 9) {
        const m = await dry("set_gbp_tracking", { project: p.id, on: true, list: "chosen", cap: 25 });
        const mu = priceIn(m, ["costOver30Days.usd"]);
        if (mu != null) prices.gbp = { usd: mu, per: "month", source: "set_gbp_tracking dry run" };
        const bn = Array.isArray(m?.businesses) ? m.businesses.length : 0;
        // The first read: a profile, reviews and posts of each business, about $0.0015 each.
        if (bn) prices.gbpRead = { usd: +(bn * 3 * 0.0015).toFixed(4), per: "once", source: `${bn} businesses × profile, reviews and posts at about $0.0015` };
      }

      const out = Object.keys(prices).length ? planNext({ ...input, prices }) : first;
      return json({
        project: projectRef(p),
        source: "the server's stored data, read now; nothing was written or spent",
        ...out,
        howToUse: "Make `actions` in order (a `paid` one only after Kalraj's yes to its price). At a `gate`: make its `bring` calls, show him the evidence, ask ONE question (nothing else in the same message), then record his answer with the gate's `record` call (by: Kalraj) and make `ifYes`. When the phase's work is done make `recordWhenDone`. Then call onboarding_next again. Only Kalraj connects Search Console or Analytics, confirms the pin, and unlocks a client.",
      });
    }),
  );
}

