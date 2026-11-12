// Saved report templates (src/lib/report/template.ts; server/reportService.mjs): a named set of section order, hidden sections, pictures, the sections' default choices and text / chart
// blocks ("Detailing shop monthly", "AI first", "Short 2 page"), applied to a client's defaults or to one draft.
//   report_templates       READ.  The saved templates (and, with archived, the archived ones).
//   save_report_template   WRITE. Create or update a template, or archive one (dryRun first). Never deleted.
//   apply_report_template  WRITE. Set a template as a client's default (every month) or apply it to one DRAFT (dryRun first). Refused on an approved report.
// Claude never approves or sends a report; client text in a template passes the plain-words check.
import { z } from "zod";
import { DRY_RUN, MONTH, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";

const q = encodeURIComponent;
const lastMonth = () => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};
async function api(method, pathAndQuery, body) {
  const res = await authedFetch(`/api/reports${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || out?.ok === false) throw Object.assign(new Error(out?.message || `Reports: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`), { code: out?.code });
  return out;
}
const SEL = z.record(z.string(), z.record(z.string(), z.unknown()).nullable());

export function registerReportTemplateTools(server) {
  server.registerTool(
    "report_templates",
    {
      title: "Saved report templates",
      description: "Read-only. The saved report templates: each with its id, name, a one-line description, what it sets (section order, hidden sections, pictures, the sections' default choices) and the text and chart blocks it adds, and when it was last changed. archived: true includes archived ones. Apply one with apply_report_template.",
      inputSchema: { archived: z.boolean().optional() },
    },
    guarded(async ({ archived }) => {
      const { templates } = await api("GET", `/templates${archived ? "?archived=1" : ""}`);
      return json({ count: templates.length, templates });
    }),
  );

  server.registerTool(
    "save_report_template",
    {
      title: "Create, update or archive a report template",
      description:
        "Write (dryRun: true first, show the owner). Saves a named template: `order` (section ids to lead with), `hidden` (section ids left out), `charts` ({ donut, bars }), `selection` (the sections' default choices: include, exclude, pin, limit, devices, compare.vs, size, text; no dates of one month), `content` (per-item copy defaults), `numberStrip` (up to four measured numbers), `blocks` ([{ title, text, after }] up to 40 blocks, 6000 characters each, **bold** and numbered lines) and `kpis` (chart blocks: [{ metric, after, period?, compare?, title?, caption? }]). A field you leave out is not part of the template (applying it leaves that alone). Without `id` it creates; with `id` it updates (the version replaced is kept) or, with archived: true, archives it. Names are unique. Client text passes the plain-words check. Nothing is deleted; no client or report is changed by saving a template.",
      inputSchema: {
        id: z.string().max(40).optional().describe("Omit to create; give it to update or archive."),
        name: z.string().min(1).max(60),
        about: z.string().max(160).optional().describe("One line: what this template is for."),
        order: z.array(z.string().max(40)).max(30).optional(),
        hidden: z.array(z.string().max(40)).max(30).optional(),
        settings: z.record(z.string(), z.unknown()).optional().describe("Client report settings: device mobile|desktop|both, sources, markets core|all|pick, marketIds, profiles."),
        content: z.record(z.string(),z.unknown()).optional().describe("Reusable per-item copy edits from report_layout.editable."),
        numberStrip: z.array(z.string()).max(4).optional(),
        charts: z.object({ donut: z.boolean().optional(), bars: z.boolean().optional() }).optional(),
        selection: SEL.optional(),
        blocks: z.array(z.object({ title: z.string().min(1).max(80), text: z.string().min(1).max(6000), after: z.string().max(40) })).max(40).optional(),
        kpis: z.array(z.object({ metric: z.string(), after: z.string().max(40), period: z.string().optional(), compare: z.unknown().optional(), title: z.string().max(80).optional(), caption: z.string().max(300).optional() })).max(4).optional(),
        archived: z.boolean().optional().describe("true archives (hides) the template; false brings it back."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, name, about, order, hidden, charts, selection, settings, content, numberStrip, blocks, kpis, archived, dryRun }) => {
      const template = Object.fromEntries(Object.entries({ name, about, order, hidden, charts, selection, settings, content, numberStrip, blocks, kpis }).filter(([, v]) => v !== undefined));
      const r = await api("POST", "/templates", { id, template, archived, by: "claude", dryRun: !!dryRun });
      if (dryRun) return json(writeReport(`Would ${id ? "update" : "create"} the template "${name}".`, { dryRun: true, wrote: false, changes: [{ field: "template", before: r.before ?? null, after: r.after }] }));
      return json({ ...writeReport(`Template "${r.template.name}" ${id ? "saved" : "created"}${r.template.archived ? " (archived)" : ""}. No client or report was changed.`, { dryRun: false, wrote: true, changes: [{ field: "template", before: null, after: { id: r.template.id, name: r.template.name, versions: r.template.versions } }] }), template: r.template });
    }),
  );

  server.registerTool(
    "apply_report_template",
    {
      title: "Apply a report template to a client or a draft",
      description:
        "Write (dryRun: true first, show the owner). mode \"client\": the template becomes the client's DEFAULT for every report (its order, hidden sections, pictures and section choices replace the fields it sets; the client's drafts are redrawn; approved reports are not touched). mode \"draft\": applies it to ONE DRAFT (default month: last month): the same, plus the text and chart blocks it has that the draft does not already have. REFUSED on an approved report (draft mode). Nothing is sent; approving stays the owner's.",
      inputSchema: { project: PROJECT, template: z.string().describe("A template id or its name (report_templates)."), mode: z.enum(["client", "draft", "all-clients"]), month: MONTH.optional().describe("Draft mode: the report month (default: last month)."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, template, mode, month, dryRun }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const { templates } = await api("GET", "/templates");
      const t = templates.find((x) => x.id === template || x.name.toLowerCase() === String(template).toLowerCase());
      if (!t) throw new Error(`No template "${template}". report_templates lists them.`);
      const r = await api("POST", `/templates/apply?client=${q(p.id)}&month=${q(m)}`, { id: t.id, mode, by: "claude", dryRun: !!dryRun });
      if (mode === "all-clients") return json({ template: r.template, results: r.results, dryRun: !!dryRun, wrote: !dryRun });
      const changes = Object.keys(r.after ?? {}).filter((k) => JSON.stringify(r.before?.[k]) !== JSON.stringify(r.after[k])).map((k) => ({ field: k, before: r.before?.[k], after: r.after[k] }));
      const where = mode === "client" ? `${p.name}'s defaults (every month)` : `the ${m} draft`;
      if (!changes.length) return json({ project: projectRef(p), template: r.template, ...writeReport(`Nothing to change: ${where} already has this template's choices.`, { dryRun: !!dryRun, wrote: false, changes: [] }) });
      if (dryRun) return json({ project: projectRef(p), template: r.template, ...writeReport(`Would apply "${t.name}" to ${where} (${changes.map((c) => c.field).join(", ")}).`, { dryRun: true, wrote: false, changes }) });
      return json({ project: projectRef(p), template: r.template, ...writeReport(`Applied "${t.name}" to ${where}. ${mode === "draft" ? "It is still a draft: the owner reviews and approves it." : "Drafts of this client were redrawn; approved reports are untouched."} Nothing was sent.`, { dryRun: false, wrote: true, changes }), outline: r.layout?.outline });
    }),
  );
}
