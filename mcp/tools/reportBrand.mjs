// Whose name a client's reports carry (docs/REPORT-BRAND.md; src/lib/report/brand/brands.ts).
//   list_agencies       READ. Shop Positioner (built in) and the custom agencies a report can carry, with how many clients use each.
//   set_report_brand    WRITE. Choose a client's report brand: Shop Positioner or one of the agencies. A dry run first; `confirm: true` writes it.
// Adding, editing and hiding an agency (its logo, accent colour and website) is done in the app (Reports → Report brand); there is no tool for it.
import { z } from "zod";
import { SP_BRAND, choiceOf, resolveBrand, brandLabel } from "../../src/lib/report/brand/brands.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const view = (a, uses) => ({ id: a.id, name: a.name, website: a.website || null, accent: a.accent || null, hasLogo: !!a.logo, hidden: !!a.hidden, clients: uses });

export function registerReportBrandTools(server) {
  server.registerTool(
    "list_agencies",
    {
      title: "The agencies a client report can carry",
      description:
        "Read-only. Shop Positioner (built in, the default for every client, cannot be edited) and the custom agencies added in the app (Reports → Report brand): each with its name, website, accent colour, whether it has a logo, whether it is hidden from the picker, and how many clients use it. A report is drawn in its client's brand: the agency's own name, logo, website and accent colour on the cover, the logo row and the footer, with no Shop Positioner name, logo or font. Choose a client's with set_report_brand.",
      inputSchema: {},
    },
    guarded(async () => {
      const { tables } = await readTables(["project", "reportAgency"]);
      const projects = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt);
      const using = (id) => projects.filter((p) => choiceOf(p).kind === "agency" && choiceOf(p).agencyId === id).length;
      const sp = projects.filter((p) => choiceOf(p).kind === "sp").length;
      return json({
        agencies: [{ id: "shop-positioner", name: SP_BRAND.name, website: SP_BRAND.website, builtIn: true, clients: sp }, ...(tables.reportAgency || []).filter(Boolean).map((a) => view(a, using(a.id)))],
        note: "Adding, editing or hiding an agency is done in the app (Reports → Report brand). An agency is hidden, never deleted.",
      });
    }),
  );

  server.registerTool(
    "set_report_brand",
    {
      title: "Choose whose name a client's reports carry",
      description:
        "Sets a client's report brand: \"Shop Positioner\" (the default) or one of the custom agencies from list_agencies (by name or id). Every report for that client (monthly, Since we started, Year in review) is then drawn with that brand: a draft is redrawn when it is next opened, an approved report stays as it was. Dry run first: without confirm: true it only says what would change. Nothing is sent to anyone.",
      inputSchema: { project: PROJECT, brand: z.string().describe("\"Shop Positioner\", or an agency's name or id from list_agencies."), confirm: z.boolean().optional().describe("Must be true to write it."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, brand, confirm, dryRun }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["project", "reportAgency"]);
      const want = String(brand ?? "").trim().toLowerCase();
      const agencies = (tables.reportAgency || []).filter(Boolean);
      let choice;
      if (/^(shop[\s-]*positioner|sp|default)$/.test(want)) choice = { kind: "sp" };
      else {
        const hit = agencies.find((a) => a.id === brand || String(a.name ?? "").trim().toLowerCase() === want);
        if (!hit) return json({ project: projectRef(p), wrote: false, summary: `No agency called "${brand}". list_agencies shows the choices; adding one is done in the app (Reports → Report brand).` });
        if (hit.hidden) return json({ project: projectRef(p), wrote: false, summary: `${hit.name} is hidden from the picker. Show it again in the app (Reports → Report brand) before choosing it.` });
        choice = { kind: "agency", agencyId: hit.id };
      }
      const cur = (tables.project || []).find((x) => x.id === p.id) ?? p;
      const before = resolveBrand(choiceOf(cur), agencies);
      const after = resolveBrand(choice, agencies);
      const same = before.kind === after.kind && (before.kind === "sp" || before.id === after.id);
      const detail = { from: brandLabel(before), to: brandLabel(after) };
      if (same) return json({ project: projectRef(p), wrote: false, ...detail, summary: `Already ${after.name}: nothing to change.` });
      if (!confirm || dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, ...detail, summary: `Would change ${p.name}'s report brand from ${before.name} to ${after.name}. Pass confirm: true to write it.` });
      const out = await writeTables(["project"], (t) => {
        const row = (t.project || []).find((x) => x.id === p.id);
        if (!row) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...row, reportBrand: choice, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...detail, ...writeReport(`${p.name}'s reports now carry ${after.name}.`, out) });
    }),
  );
}
