// Onboarding state and the "tracking first" lock (docs/ONBOARDING-PLAN.md Part 1 and Part 2 #1).
//   onboarding_status  READ.  Is tracking ready for this client? The 14 items (done / missing / waiting for the first result / not needed), what each
//                             costs a month, what is missing, the pipeline phase (0-12), the gate decisions, and whether Kalraj unlocked the client.
//                             A new session reads this FIRST ("continue the onboarding").
//   onboarding_set     WRITE (dryRun first). Records the phase the pipeline is at and Kalraj's gate decisions. It can NEVER unlock a client:
//                             only Kalraj does that, in the app (Client → Setup → Unlock anyway), and the server refuses any tool write that tries.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { PHASES, GATES, PHASE_STATUSES, describeState, recordedState } from "../../src/lib/onboarding/state.ts";
import { CLAUDE, clock, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const UNLOCK_REFUSAL = z.unknown().optional().describe("NOT ACCEPTED. Only Kalraj unlocks a client, in the app (Client → Setup → Unlock anyway, with a reason). Passing this is refused.");

export function registerOnboardingTools(server) {
  server.registerTool(
    "onboarding_status",
    {
      title: "Is tracking ready for this client? And where is its onboarding?",
      description:
        "Read-only, free. READ THIS FIRST when onboarding or continuing a client. Returns whether tracking is ready (all required items done) and the 14 items, each done | missing | waiting_first_data | not_needed with one plain line and what it costs a month as set: Search Console, start date and baseline, shop pin, services and Core, Google rankings, Google Maps, city keywords (not_needed when the site has no location pages), competitors, map grid, Business Profile, AI visibility, AI per keyword, demand (volumes), Google Analytics (recommended, not required). Measured from stored data, never ticked by hand: 'switched on' is not enough, a first stored result is required. `missing` is what to do next. `locked` is true while tracking is not ready and Kalraj has not unlocked the client: then Monthly PR, the Link Plan, placement kits and website, Business Profile and link work in the Work Plan are refused (create_pr_release, approve_pr_release, create_link_plan_item, create_placement_kit, create_work_item and bulk_create_work_items for those kinds, apply_playbook, apply_linkmap_decision). Setup, research, reports, imports and urgent fixes stay open. Also returns the pipeline `phase` (0 to 12) with each phase's status, the ten `gates` (Kalraj's decisions: who, when, what), the onboarding `profile` last applied (which, by whom, when; null when none), the map grid `gridSizing` per service (the size it settled on and why) and the override if Kalraj unlocked the client.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const res = await authedFetch(`/api/onboarding/status?client=${encodeURIComponent(p.id)}&fresh=1`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(`Onboarding status: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
      const costTotal = +body.items.reduce((n, i) => n + (i.monthlyCost ?? 0), 0).toFixed(2);
      return json({
        project: projectRef(p),
        source: "the server's stored data, read now",
        ready: body.ready,
        locked: body.locked,
        unlocked: body.unlocked,
        ...(body.override ? { override: body.override } : {}),
        ...(body.readySince ? { readySince: new Date(body.readySince).toISOString() } : {}),
        summary: body.ready ? `Tracking is ready (${body.doneCount} of ${body.total}).` : `${body.doneCount} of ${body.total} done. ${body.message}${body.unlocked ? " Kalraj has unlocked this client anyway." : ""}`,
        doneCount: body.doneCount,
        total: body.total,
        items: body.items.map((i) => ({ n: i.n, key: i.key, label: i.label, status: i.status, detail: i.detail, required: i.required, ...(i.monthlyCost != null ? { monthlyCost: i.monthlyCost } : {}) })),
        monthlyCostTotal: costTotal,
        missing: body.missing,
        phase: body.phase,
        phaseLabel: body.phaseLabel,
        // The onboarding profile last applied (apply_onboarding_profile, or Setup → Apply profile): which, by whom, when, what it came to a month.
        // Map grid size from results (grid_size_plan): per Core service the size it settled on and why.
        gridSizing: body.gridSizing ?? null,
        profile: body.profile ? { id: body.profile.id, name: body.profile.name, by: body.profile.by, at: new Date(body.profile.at).toISOString(), ...(body.profile.monthlyUsd != null ? { monthlyUsd: body.profile.monthlyUsd } : {}) } : null,
        phases: body.phases,
        gates: body.gates,
        next: body.ready
          ? "Tracking is ready: PR, links and site work are open for this client."
          : "Finish the missing items (they are the setup: nothing paid without Kalraj's yes after the cost is shown). Only Kalraj can unlock the client anyway, in the app. Record where you are with onboarding_set.",
      });
    }),
  );

  server.registerTool(
    "onboarding_set",
    {
      title: "Record the onboarding phase and Kalraj's gate decisions",
      description:
        `Write (dryRun: true first). Records, on the client's record: the phase the pipeline is at (0 to 12: ${PHASES.map((x) => `${x.n} ${x.label}`).join("; ")}) with its status (${PHASE_STATUSES.join(" | ")}) and a note; and a gate decision (1 to 10: ${GATES.map((x) => `${x.n} ${x.label}`).join("; ")}) with who decided, what, and the monthly cost approved. A gate is Kalraj's: pass his name in by and what he decided; Claude is refused as the decider. This records where onboarding is so a new session can continue; it changes nothing else, spends nothing, and can NEVER unlock a client (only Kalraj, in the app: Client → Setup → Unlock anyway). Read it back with onboarding_status.`,
      inputSchema: {
        project: PROJECT,
        phase: z.number().int().min(0).max(12).optional().describe("The phase now (0 to 12)."),
        status: z.enum(PHASE_STATUSES).optional().describe("That phase's status (needs phase). Default: what it was, else not_started."),
        note: z.string().max(1000).optional().describe("A line for the phase: what was done and what is next."),
        phases: z
          .array(z.object({ phase: z.number().int().min(0).max(12), status: z.enum(PHASE_STATUSES).optional(), note: z.string().max(1000).optional() }))
          .max(13)
          .optional()
          .describe("Record several phases in this one call (each with its status and note); `phase` above is the same for one. Used to catch the record up with what the stored data already shows done."),
        gate: z
          .object({
            n: z.number().int().min(1).max(10).describe("The gate number (1 to 10)."),
            decision: z.string().min(1).max(1000).describe("What was decided."),
            by: z.string().min(1).max(100).describe("Who decided: Kalraj. Never Claude."),
            note: z.string().max(1000).optional(),
            costUsd: z.number().min(0).max(100000).optional().describe("What was approved to spend a month at this gate."),
          })
          .optional(),
        unlock: UNLOCK_REFUSAL,
        override: UNLOCK_REFUSAL,
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, phase, status, note, phases, gate, unlock, override, evidence, dryRun }) => {
      if (unlock !== undefined || override !== undefined) throw new Error("Only Kalraj unlocks a client, in the app (Client → Setup → Unlock anyway, with a reason). onboarding_set records the phase and the gates; it cannot unlock. Nothing was written.");
      if (phase === undefined && !gate && !phases?.length) throw new Error("Pass a phase (and its status), phases, or a gate decision.");
      const p = await resolveProject(project);
      const c = clock();
      let before;
      let after;
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          before = describeState(cur.onboarding);
          let next = cur.onboarding;
          for (const x of phases ?? []) next = recordedState(next, { phase: x.phase, status: x.status, note: x.note }, c.now);
          next = recordedState(next, { phase, status, note, ...(gate ? { gate } : {}) }, c.now);
          // The override is carried over exactly as it is: this tool never touches it.
          next.override = cur.onboarding?.override ?? null;
          next.overrideLog = cur.onboarding?.overrideLog ?? [];
          after = describeState(next);
          return { ops: [{ op: "put", table: "project", row: { ...cur, onboarding: next, updatedAt: c.now, updatedBy: CLAUDE } }] };
        },
        { dryRun },
      );
      forgetProjects();
      const bits = [phases?.length ? `phases ${phases.map((x) => x.phase).join(", ")}` : null, phase !== undefined ? `phase ${phase}${status ? ` ${status}` : ""}` : null, gate ? `gate ${gate.n} decided by ${gate.by}` : null].filter(Boolean).join(", ");
      return json({
        project: projectRef(p),
        ...writeReport(dryRun ? `Would record ${bits}.` : `Recorded ${bits}.`, { ...out, changes: out.changes.map((x) => ({ table: x.table, key: x.key, status: x.status })) }),
        ...(evidence ? { evidence } : {}),
        before: { phase: before.phase, gates: before.gates.filter((g) => g.decided).map((g) => g.n) },
        after: { phase: after.phase, phaseLabel: after.phaseLabel, gates: after.gates.filter((g) => g.decided).map((g) => g.n) },
        locked: "unchanged: only Kalraj unlocks a client, in the app",
      });
    }),
  );
}
