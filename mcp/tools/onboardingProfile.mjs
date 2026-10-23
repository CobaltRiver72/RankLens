// The onboarding profile and the AI prompt builder (docs/ONBOARDING-PLAN.md Part 2 #6 and #7).
//   apply_onboarding_profile  WRITE (dry run first). Sets every switch of Kalraj's saved profile for a client in ONE confirm: Google checks, Maps,
//                             the city keywords' cadence, the map grid's size, Business Profile reading (the chosen map competitors only, a cap, no
//                             backfill), AI Core and AI per keyword, volumes. The dry run lists each switch and the whole monthly cost. Never
//                             connects Search Console or Google Analytics, never starts a backfill, never chooses the grid's keywords or writes prompts.
//   build_ai_prompts          READ. Drafts Kalraj's 16-prompt pattern (6 best / who to hire, 3 cost, 3 near me, 2 compare, 2 brand; 5 starred) from the
//                             client's Core services, cities, brands and competitors, and fills the aliases. A draft for review: saving is set_ai_prompts.
import { z } from "zod";
import { buildAiPrompts, promptInputsOf } from "../../src/lib/ai/builder.ts";
import { sameText } from "../../src/lib/ai/builder.ts";
import { applyProfilePatch, normalizeProfiles, pickProfile, planProfile } from "../../src/lib/onboarding/profile.ts";
import { pageKey } from "../../src/lib/rank/trackedPositions.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const q = encodeURIComponent;

/** Kalraj's saved profiles (Standard and Light), from the server; the shipped ones when the server cannot say. */
async function loadProfiles() {
  try {
    const res = await authedFetch("/api/onboarding/profiles");
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) return { profiles: normalizeProfiles(body.profiles), saved: !!body.saved };
  } catch {
    /* the shipped defaults */
  }
  return { profiles: normalizeProfiles(null), saved: false };
}

/** The measured AI prices for this client (a pilot's real prices replace the estimates), as aiCost takes them. */
async function measuredPrices(id) {
  try {
    const res = await authedFetch(`/api/ai/settings?client=${q(id)}`);
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) return undefined;
    return Object.fromEntries(Object.entries(body.measured ?? {}).map(([k, v]) => [k, v.usd]));
  } catch {
    return undefined;
  }
}

const usd = (n) => `$${Number(n).toFixed(2)}`;

export function registerOnboardingProfileTools(server) {
  server.registerTool(
    "apply_onboarding_profile",
    {
      title: "Apply Kalraj's onboarding profile to a client (one dry run, one total, one confirm)",
      description:
        "Write (always call WITHOUT confirm first, say the total to Kalraj, apply only on his yes). Sets, in one go, the switches of a saved onboarding profile: Google checks (cadence, depth, computer and phone), Google Maps checks (the same schedule), the city keywords' own cadence (every 2 weeks; a keyword that already has its own cadence keeps it), the map grid's starting size, spacing and zoom (sizing it from results is grid_size_plan), Business Profile reading (reviews and posts weekly; ONLY the client and the map competitors chosen for main keywords, up to the profile's cap, no nearby fill-ins, NO backfill), AI visibility Core weekly and AI per keyword, and keyword volumes (read ONCE, no monthly refresh: a one-time cost shown apart from the monthly total). The dry run lists every switch (now → set to, with what each costs a month) and the whole monthly cost, which is the sum of what the screens show for those switches; `whenFilled` adds what it comes to once the filed keywords are tracked and the 16 prompts are saved. It NEVER connects Search Console or Google Analytics (only Kalraj does, in Imports), never starts a backfill or a one-off paid read, never switches a filed keyword on, never chooses the grid's keywords (his gate 8) and never writes AI prompts (build_ai_prompts drafts them; set_ai_prompts saves them). `profile`: \"standard\" (default) or \"light\" (for small clients); the profiles are Kalraj's and are edited in the app (Client → Setup). A switch that cannot be set yet (Business Profile reading needs stored Google Maps checks) is left as it is and said so. The use is recorded on the client (onboarding_status shows which profile, when, by whom).",
      inputSchema: {
        project: PROJECT,
        profile: z.string().optional().describe('The profile: "standard" (default) or "light". By id or name.'),
        confirm: z.boolean().optional().describe("true: apply every switch. Omit: only the dry run (the list and the total)."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, profile: want, confirm, evidence, dryRun }) => {
      const p0 = await resolveProject(project);
      const { profiles, saved } = await loadProfiles();
      const prof = pickProfile(profiles, want);
      if (!prof) throw new Error(`No profile called "${want}": the profiles are ${profiles.map((x) => `"${x.id}" (${x.name})`).join(" and ")}.`);
      const { tables } = await readTables(["project", "trackedKeyword", "sitePage", "servicePage"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const rows = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
      const locationPageKeys = new Set((tables.sitePage || []).filter((x) => x.projectId === p.id && x.kind === "location").map((x) => pageKey(x.url)));

      // Who Business Profile reading would read for this list and cap (a read; nothing is bought). Not asked when the profile leaves it off.
      let gbp = null;
      let gbpError = null;
      if (prof.gbp.on) {
        try {
          const pl = await market(`gbp/plan?client=${q(p.id)}&reviews=${prof.gbp.reviews ? 1 : 0}&posts=${prof.gbp.posts ? 1 : 0}&backfill=0&list=chosen&cap=${prof.gbp.cap}`);
          gbp = { hasMaps: !!pl.hasMaps, businesses: pl.businesses.length, chosenTotal: pl.chosenTotal ?? pl.chosen ?? 0, chosen: pl.chosen ?? 0 };
        } catch (e) {
          gbpError = String(e?.message || e);
        }
      }
      const measured = await measuredPrices(p.id);
      const c = clock();
      const plan = planProfile({
        profile: prof,
        project: p,
        keywords: rows.map((k) => ({ id: k.id, query: k.query, status: k.status, stoppedAt: k.stoppedAt, location: k.location, device: k.device, schedule: k.schedule, depth: k.depth, pageUrl: k.pageUrl, tags: k.tags, tier: k.tier, priority: k.priority })),
        services: (tables.servicePage || []).filter((s) => s.projectId === p.id).map((s) => ({ name: s.name, core: !!s.core, url: s.url, mainKeyword: s.mainKeyword })),
        locationPageKeys,
        gbp,
        measured,
        now: c.now,
      });

      const view = {
        project: projectRef(p),
        profile: { id: plan.profile.id, name: plan.profile.name, savedByKalraj: saved },
        switches: plan.lines.map((l) => ({ switch: l.label, now: l.before, setTo: l.after, changes: l.changes, monthlyUsdNow: l.beforeUsd, monthlyUsdAfter: l.afterUsd, ...(l.oneTimeUsd != null ? { oneTimeUsd: l.oneTimeUsd } : {}), ...(l.skipped ? { notSet: l.skipped } : {}), ...(l.note ? { note: l.note } : {}) })),
        monthlyCost: {
          now: plan.beforeTotalUsd,
          after: plan.totalUsd,
          change: plan.deltaUsd,
          bySwitch: plan.costs,
          whenFilled: { total: plan.whenFilled.totalUsd, filedKeywords: plan.whenFilled.filedKeywords, promptsAssumed: plan.whenFilled.promptsAssumed, note: "If every filed keyword were tracked and the AI prompts of the pattern (16) were saved. Tracking them is a separate step and costs this much more." },
          note: "Per 30 days, from the helpers the screens use: the sum of the lines in switches is the total. Nothing is read or bought now.",
        },
        oneTimeCost: { now: plan.oneTimeUsd, whenFilled: plan.whenFilled.oneTimeUsd, note: "Spent ONCE, not a month: the read-once keyword volumes, and the first map grid scans if you size the grid (grid_size_plan shows each step's price and scans only on a confirm). Not in monthlyCost." },
        cityKeywords: { setToOwnCadence: plan.keywordSchedules.length, cadence: prof.city.cadence },
        notDone: plan.notDone,
        ...(plan.notes.length ? { notes: plan.notes } : {}),
        ...(gbpError ? { gbpNote: `Could not ask who Business Profile reading would read (${gbpError}), so it was left as it is.` } : {}),
        otherProfiles: profiles.filter((x) => x.id !== prof.id).map((x) => ({ id: x.id, name: x.name, summary: x.summary })),
      };

      if (!plan.changes) return json({ ...view, dryRun: !!dryRun, wrote: false, summary: `Already set: ${p.name}'s switches match the ${prof.name} profile (${usd(plan.totalUsd)} a month). Nothing was written.` });
      if (!confirm || dryRun) {
        return json({
          ...view,
          dryRun: true,
          wrote: false,
          summary: `Would set ${plan.lines.filter((l) => l.changes).length} switch(es) for ${p.name} from the ${prof.name} profile: ${usd(plan.beforeTotalUsd)} → ${usd(plan.totalUsd)} a month as the roster stands (${usd(plan.whenFilled.totalUsd)} once the ${plan.whenFilled.filedKeywords} filed keyword(s) are tracked and 16 AI prompts are saved). Nothing was written: say the total to Kalraj and pass confirm: true after his yes.`,
        });
      }

      const out = await writeTables(
        ["project", "trackedKeyword"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          const next = applyProfilePatch(cur, plan, { by: CLAUDE, now: c.now });
          // The override is carried over exactly as it is: applying a profile never unlocks a client.
          next.onboarding = { ...next.onboarding, override: cur.onboarding?.override ?? null, overrideLog: cur.onboarding?.overrideLog ?? [] };
          const ops = [{ op: "put", table: "project", row: { ...next, updatedBy: CLAUDE } }];
          for (const s of plan.keywordSchedules) {
            const row = (t.trackedKeyword || []).find((k) => k.id === s.id);
            if (row && !row.schedule?.cadence) ops.push({ op: "put", table: "trackedKeyword", row: { ...row, schedule: s.schedule, updatedAt: c.now, updatedBy: CLAUDE } });
          }
          return { ops };
        },
        {},
      );
      forgetProjects();
      return json({
        ...view,
        ...writeReport(`Applied the ${prof.name} profile to ${p.name}: ${plan.lines.filter((l) => l.changes).length} switch(es) set, ${usd(plan.totalUsd)} a month as the roster stands (${usd(plan.whenFilled.totalUsd)} once the filed keywords are tracked and 16 prompts saved).`, { ...out, changes: out.changes.map((x) => ({ table: x.table, key: x.key, status: x.status })) }),
        ...(evidence ? { evidence } : {}),
        next: "Read it back: onboarding_status (the cost per switch and the profile used) and tracking_cost_summary where it exists. Choosing the grid's keywords, the AI prompts (build_ai_prompts) and tracking the filed keywords are still Kalraj's gates.",
      });
    }),
  );

  server.registerTool(
    "build_ai_prompts",
    {
      title: "Draft Kalraj's 16 AI prompts for a client, for review",
      description:
        "Read-only and free: nothing is saved or sent. Drafts the hand-written pattern Kalraj uses instead of the mechanical suggestions: 16 prompts, 6 best / who to hire (3 in the home city for the Core services, 3 asking who to hire in the other cities served), 3 cost, 3 near me, 2 compare (service against service, brand against brand), 2 brand (about the client by name; not counted in share of voice), with the 5 highest-value starred (run daily). Built from the client's Core services (the first three), its home city and the cities it serves, the brands its services use and the competitors chosen for it; it also fills the aliases (the names that count as the client and as each competitor). Returns the prompts with why each is there, the mix, the aliases it would add, what it was built from and what was missing. Show the draft to Kalraj; on his yes save it with set_ai_prompts (use `saveWith`: the prompts, and `aliases`). It never switches AI tracking on.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "servicePage", "brand", "trackedKeyword"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const services = (tables.servicePage || []).filter((s) => s.projectId === p.id);
      const brandNames = new Map((tables.brand || []).map((b) => [b.id, b.name]));
      const keywords = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
      const draft = buildAiPrompts(promptInputsOf({ project: p, services, brandNames, keywords }));
      const saved = (p.aiPrompts ?? []).filter((x) => x?.active !== false);
      const have = draft.prompts.filter((d) => saved.some((s) => sameText(s.text, d.text))).length;
      return json({
        project: projectRef(p),
        summary: `${draft.prompts.length} prompts drafted (${Object.entries(draft.mix).map(([k, n]) => `${n} ${k}`).join(", ")}; ${draft.starred} starred).${have ? ` ${have} are already saved.` : ""} Nothing was saved.`,
        mix: draft.mix,
        starred: draft.starred,
        prompts: draft.prompts.map((d, i) => ({ n: i + 1, kind: d.kind, starred: d.starred, text: d.text, why: d.why, ...(saved.some((s) => sameText(s.text, d.text)) ? { alreadySaved: true } : {}) })),
        builtFrom: draft.focus,
        aliasesToAdd: draft.aliasesAdded,
        ...(draft.notes.length ? { notes: draft.notes } : {}),
        savedNow: saved.length,
        saveWith: { tool: "set_ai_prompts", note: "Replaces the saved list with this one (dry run first; saving never switches AI tracking on or off). Pass `aliases` too to save the names.", args: { project: p.id, prompts: draft.prompts.map((d) => ({ text: d.text, kind: d.kind, starred: d.starred })), aliases: draft.aliases } },
      });
    }),
  );
}
