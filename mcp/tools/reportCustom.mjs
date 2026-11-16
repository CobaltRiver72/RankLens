// Making a monthly report fit one client (docs/REPORTS-PLAN.md, "Customising a report"; src/lib/report/custom.ts, goals.ts; server/reportService.mjs).
//   report_layout           READ.  The fixed note (source agency/client/draft), final-text glossary, and sections of a client's report with their ids (what can be moved, hidden or annotated), the client's preferences, the draft's
//                                  edits and blocks, the goals, a suggestion for next month's goals, a text outline and (optionally) the rendered page.
//   set_report_preferences  WRITE. The client's preferences for EVERY month: the order of sections, which are hidden, the client's requirements as notes, the pictures.
//   report_searches         READ.  FIX 24: the client's report searches (the one list the report SHOWS), the draft's own list and the tracked total.
//   suggest_report_searches READ.  FIX 24: the list RankLens suggests (each core service's main search, the strongest clean results, 2 or 3 weak ones), with why each.
//   set_report_searches     WRITE. FIX 24: save (or clear) the client's report searches; every search must be a tracked search. Dry run until confirm: true.
//   edit_report_draft       WRITE. One DRAFT: its order, sections hidden or shown again, a note under a section, custom text blocks placed after a section.
//   set_report_goals        WRITE. The goals for next month (overall and per place), each with an optional one-line note.
// Rules kept by the server, not only here: a write on an approved report is refused (409); every client text passes the report's plain-words rules; nothing is deleted
// (a section is hidden, a block or a note is switched off, a replaced preference or goal is kept in history); the honest part cannot be hidden. Approving and
// sending a report are the owner's; there is no tool for either.
import { z } from "zod";
import { withoutAssets } from "../../src/lib/report/brand/skin.ts";
import { DRY_RUN, MONTH, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { layoutSummary } from "./reportLayoutSummary.mjs";

const q = encodeURIComponent;
const lastMonth = () => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};
async function api(method, pathAndQuery, body) {
  if (method === "POST" && pathAndQuery.startsWith("/edits?")) body = { ...body, includeLayout: false };
  const editWrite = method === "POST" && pathAndQuery.startsWith("/edits?") && !body?.dryRun;
  let res;
  try {
    res = await authedFetch(`/api/reports${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }, editWrite ? {waitOn429:false, retryAuth:false} : undefined);
  } catch (e) {
    if (editWrite) throw new Error("The draft edit response was lost; it may have been saved. Read report_layout before trying again, especially before adding a block. " + String(e?.message || e));
    throw e;
  }
  const out = await res.json().catch(() => null);
  if (editWrite && (res.status >= 500 || (res.ok && (!out || !out.before || !out.after)))) throw new Error("The draft edit response is uncertain; it may have been saved. Read report_layout before trying again, especially before adding a block.");
  if (!res.ok || out?.ok === false) {
    const e = new Error(out?.message || `Reports: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
    e.code = out?.code;
    throw e;
  }
  return out;
}

const WINS = z.array(z.object({number:z.string().min(1).max(80),title:z.string().min(1).max(400),sentence:z.string().min(1).max(400)})).max(3).nullable().optional().describe("Up to three green win cards. Measured numbers only. null reverts to auto.");
const DROPS = z.array(z.object({title:z.string().min(1).max(400),why:z.string().min(1).max(400),whatWeDo:z.string().min(1).max(400)})).max(100).nullable().optional().describe("Amber cards: title, why, whatWeDo. Explain every visible drop; do not invent causes. null reverts to auto.");
const EXTRA_WORK = z.array(z.object({text:z.string().min(1).max(400),date:z.string().min(1).max(80)})).max(12).nullable().optional().describe('Lines this draft adds to "Progress We Made For You": {text, date}, for example date "October 2026". A line whose words already appear in the list is shown once. null removes them.');
const PRIORITIES = z.array(z.object({text:z.string().min(1).max(400),date:z.string().min(1).max(80)})).length(3).nullable().optional().describe("Three priorities with date pills. Dates must be agreed, never invented. null reverts to auto.");
const SECTION = z.string().min(1).max(40).describe("A section id from report_layout (for example marketShare, rankings, ai, links, next).");
const SELECTION = z
  .record(SECTION, z.record(z.string(), z.unknown()).nullable())
  .describe(
    "Choices per section: { sectionId: { include?, exclude?, pin?, limit?, devices?, compare?, items?, size?, text? } }. include/exclude/pin: lists of the section's items (keywords, platform names, work item ids, link keys); limit: how many; devices: [desktop|mobile] (rankings); compare: { vs: previous-month|start|year-ago } or { before: yyyy-mm-dd, after: yyyy-mm-dd } (rankings); items: PER ITEM choices keyed by keyword: { before, after } as days for rankings (days a check was made) or as scan ids for mapGrid (the same grid size, spacing and source, or it is refused); size: small|medium|large (mapGrid pictures); text: { intro: \"your own words\" } replaces the built intro, { intro: null } puts it back. A field set to null is cleared; a section set to null is cleared. For pr, all eligible saved placements across campaigns are shown by default; include chooses only listed release IDs or publication URLs, exclude hides IDs or URLs, pin orders URLs/release IDs, limit optionally sets a maximum, and logos maps eligible URLs to report_layout logoOptions or the value none. Set include and exclude to empty lists and limit to 0 to show all even over client defaults; clearing selection.pr inherits those defaults. report_layout lists eligible publications and their actual campaign months. report_layout lists every section's choices and what is available.",
  );
const CONTENT = z.record(z.string().max(800), z.object({text:z.string().max(6000).optional(), hidden:z.boolean().optional(), auto:z.boolean().optional()}).nullable()).describe("Per-item copy: { editableId: {text?, hidden?} | null }. Use report_layout editable ids. Text supports **bold** and numbered lines. hidden hides a line, sub-part, stat, row or whole column. auto:true reverts to auto even over a client default; null removes this draft override and uses the client default. Labels, captions, honest lines, closing and competitor names all use this. Measured numbers cannot be invented.");
const KPIS = z
  .array(
    z.object({
      id: z.string().max(10).optional().describe("Omit for a new chart block; give it to edit or switch one off."),
      metric: z.string().optional().describe("share.overall, share.organic|mapPack|grid|ai|aiOverview, grid.top3, grid.avgRank, ai.mention, gsc.clicks, gsc.impressions, ga4.leads."),
      after: z.string().max(40).optional().describe("A section id or \"short\"."),
      period: z.string().nullable().optional().describe("The month the number is for, yyyy-mm (default: the report month)."),
      compare: z.unknown().optional().describe("{ vs: previous-month|year-ago } or { month: yyyy-mm }."),
      title: z.string().max(80).nullable().optional(),
      caption: z.string().max(300).nullable().optional().describe("Your own caption in plain words; omit for the built one."),
      on: z.boolean().optional(),
    }),
  )
  .max(4);
const TARGET = z.object({ target: z.number().min(0).max(100).describe("0 to 100"), note: z.string().max(140).optional().describe("One line, plain words.") });

export function registerReportCustomTools(server) {
  server.registerTool("report_publication_library", {title:"Read saved publisher library",description:"Read-only fleet inventory of saved publisher domains, host-matched bundled logo options and plain-name fallbacks. An outlet in the library does not establish publication; use report_layout for a client's eligible evidence.",inputSchema:{}},guarded(async()=>json(await api("GET","/publication-library"))));

  server.registerTool(
    "report_layout",
    {
      title: "How a client's monthly report is laid out",
      description: "Read-only. Discover the approved v2 monthly section order, all editable copy IDs, hidden sections, notes, blocks, selections, settings and number-strip choices. cards lists automatic, effective and draft wins/drops/priorities. Opening note and final-text glossary have dedicated controls. Every sentence, label, table column/cell, caption, legend, source and competitor name can be edited, hidden or reverted with content. Each card field accepts null to revert to automatic. No approval, sending, paid checks or email.",
      inputSchema: { project: PROJECT, month: MONTH.optional().describe("The report month (default: last month)."), includeHtml: z.boolean().optional().describe("Include the rendered page (default false)."), summary: z.boolean().optional().describe("true: the SHAPE only, not the whole layout (one client's layout can run to 800K characters and make every edit slow): the sections and whether each is shown, the keys of each selection with their sizes, the number of editable items and the size of every top-level part. Read one part afterwards with the full call. includeHtml is ignored."), },
    },
    guarded(async ({ project, month, includeHtml = false, summary = false }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const layout = await api("GET", `/layout?client=${q(p.id)}&month=${q(m)}`);
      if (summary) return json({ project: projectRef(p), summary: true, ...layoutSummary(layout), more: "This is the shape only. Call report_layout without summary to read everything (it can be very long)." });
      const { ok, ...rest } = layout;
      let html;
      if (includeHtml && layout.status !== "none") html = withoutAssets((await api("GET", `/one?client=${q(p.id)}&month=${q(m)}`)).report?.html ?? "");
      return json({
        project: projectRef(p),
        ...rest,
        ...(html ? { html } : {}),
        how: layout.locked
          ? "This report is APPROVED and locked: no edit or goal can change it. Preferences you set now apply to next month's draft."
          : "Preferences (set_report_preferences) apply every month. Edits (edit_report_draft) change only this draft. Goals (set_report_goals) are for the month after this one. Every write takes dryRun: true first. Approving stays the owner's click.",
      });
    }),
  );

  server.registerTool(
    "set_report_preferences",
    {
      title: "Set a client's report preferences (every month)",
      description: "Set a client's reusable report preferences: order, hidden sections, requirements (internal notes), charts, selection, settings, note, generic content and numberStrip. Existing calls remain compatible. Drafts redraw; approved reports stay locked; prior values remain in history. content edits/hides/reverts all copy IDs from report_layout, with the same plain-words and measured-number checks. numberStrip defaults to clicks, leads, visibility and AI; unavailable reviews stay suppressed. Monthly wins/drops/priorities belong to edit_report_draft. Null copy inherits; auto:true reverts to auto. No approval, sending, paid runs or email.",
      inputSchema: {
        project: PROJECT,
        content: CONTENT.optional(),
        note: z.union([z.object({text:z.string().min(1).max(2000)}), z.object({off:z.literal(true)})]).nullable().optional().describe("Opening CEO note for this client; off:true hides it; null reverts to the shared agency default. Pinned before the short version."),
        numberStrip: z.array(z.enum(["visibility","clicks","page1","reviews","ai","leads","links","impressions","work"])).max(4).optional().describe("The measured numbers to show in the top strip, in order. Empty hides it. Unavailable or suppressed review numbers stay out."),
        order: z.array(SECTION).max(30).optional().describe("Section ids to lead with, in order."),
        hidden: z.array(SECTION).max(30).optional().describe("Section ids to leave out every month."),
        requirements: z.array(z.string().min(1).max(200)).max(12).optional().describe("The client's requirements, one short note each."),
        settings: z.record(z.string(), z.unknown()).optional().describe("Client report settings: device mobile|desktop|both, sources, markets core|all|pick, marketIds, profiles."),
        charts: z.object({ donut: z.boolean().optional(), bars: z.boolean().optional() }).optional(),
        selection: SELECTION.optional().describe("The client's DEFAULT choices for every report (include, exclude, pin, limit, devices, compare.vs, size, text). Dates and scans for one keyword belong to a draft, not here."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, order, hidden, requirements, charts, selection, settings, content, numberStrip, note, dryRun }) => {
      const p = await resolveProject(project);
      const prefs = Object.fromEntries(Object.entries({ order, hidden, requirements, charts, selection, settings, content, numberStrip, note }).filter(([, v]) => v !== undefined));
      if (!Object.keys(prefs).length) throw new Error("Nothing to set: give order, hidden, requirements, charts or selection.");
      const r = await api("POST", `/prefs?client=${q(p.id)}`, { prefs, by: "claude", dryRun: !!dryRun });
      const same = JSON.stringify(r.before) === JSON.stringify(r.after);
      const changes = Object.keys(prefs).filter((k) => JSON.stringify(r.before[k]) !== JSON.stringify(r.after[k])).map((k) => ({ field: k, before: r.before[k], after: r.after[k] }));
      if (same) return json({ project: projectRef(p), ...writeReport(`Nothing to change: ${p.name}'s preferences already say this.`, { dryRun: !!dryRun, wrote: false, changes: [] }) });
      if (dryRun) return json({ project: projectRef(p), ...writeReport(`Would change ${p.name}'s report preferences (${changes.map((c) => c.field).join(", ")}). Drafts of this client would be redrawn; approved reports stay as they are.`, { dryRun: true, wrote: false, changes }), drafts: r.drafts });
      return json({ project: projectRef(p), ...writeReport(`${p.name}'s report preferences saved. Drafts redrawn: ${r.redrawn?.join(", ") || "none"}. Approved reports are untouched.`, { dryRun: false, wrote: true, changes }), preferences: r.after });
    }),
  );

  server.registerTool(
    "report_searches",
    {
      title: "Read a client's report searches",
      description: "Read-only. The client's report searches: the one list of searches the monthly report SHOWS (the rankings table, Your core services, Results by service and city, the wins and the Google pictures read only these; the headline numbers keep reading every tracked search). Also this month's draft override, if any, and how many searches are tracked. An empty list means every section picks its own searches, as before.",
      inputSchema: { project: PROJECT, month: MONTH.optional().describe("The report month (default: last month).") },
    },
    guarded(async ({ project, month }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const r = await api("GET", `/searches?client=${q(p.id)}&month=${q(m)}`);
      return json({ project: projectRef(p), month: m, searches: r.saved, count: r.saved.length, draftOverride: r.draft, tracked: r.tracked, how: r.saved.length ? "The report shows only these searches in the sections above. set_report_searches changes the list; searches: [] clears it." : "No list is set: every section picks its own searches. suggest_report_searches proposes one." });
    }),
  );

  server.registerTool(
    "suggest_report_searches",
    {
      title: "Suggest a client's report searches",
      description: "Read-only, free. The list RankLens suggests the report show: each core service's main search first, then the strongest clean results (best Google or map rank, from checks not set aside), then two or three weak ones (tracked, clean reading, low or not found) so the report is honest. size 10 to 50 (default 15). Each search says why it was picked (main search of <service> / strong: Google #3 / weak: not in top 20), and the tracked total is given. Nothing is saved: set_report_searches saves a list the owner has agreed.",
      inputSchema: { project: PROJECT, month: MONTH.optional().describe("The report month whose readings pick the strong and weak ones (default: last month)."), size: z.number().int().min(10).max(50).optional().describe("How many searches (10 to 50, default 15).") },
    },
    guarded(async ({ project, month, size }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const r = await api("GET", `/searches?client=${q(p.id)}&month=${q(m)}${size ? `&size=${size}` : ""}`);
      return json({ project: projectRef(p), month: m, size: r.suggestion.size, tracked: r.suggestion.tracked, saved: r.saved, searches: r.suggestion.searches, notes: [...r.suggestion.notes, ...(r.note ? [r.note] : [])], next: "Nothing was saved. Show the owner this list; with his yes, set_report_searches { project, searches: [...] } (a dry run first, then confirm: true)." });
    }),
  );

  server.registerTool(
    "set_report_searches",
    {
      title: "Set a client's report searches (every month)",
      description: "Write, free. Save the client's report searches: the one list of tracked searches the monthly report SHOWS, kept every month until changed (10 to 50 searches; a draft may override it with edit_report_draft searches). Every search must be a tracked search of this client: unknown ones are listed and the whole call is refused. searches: [] clears the list (back to today's behaviour). A dry run (the default) shows before and after; confirm: true writes. Drafts of this client are redrawn; approved reports are never changed.",
      inputSchema: { project: PROJECT, searches: z.array(z.string().min(1).max(200)).max(50).describe("The tracked searches to show, in the order to show them. [] clears the list."), confirm: z.boolean().optional().describe("true writes. Without it the call is a dry run.") },
    },
    guarded(async ({ project, searches, confirm }) => {
      const p = await resolveProject(project);
      const r = await api("POST", `/searches?client=${q(p.id)}`, { searches, by: "claude", dryRun: confirm !== true });
      const same = JSON.stringify(r.before) === JSON.stringify(r.after);
      const small = r.after.length > 0 && r.after.length < 10 ? ` It lists ${r.after.length} searches; the owner's rule is 10 to 50.` : "";
      if (same) return json({ project: projectRef(p), ...writeReport(`Nothing to change: ${p.name}'s report searches already say this.`, { dryRun: confirm !== true, wrote: false, changes: [] }), searches: r.after });
      if (confirm !== true) return json({ project: projectRef(p), ...writeReport(`Would ${r.after.length ? `set ${p.name}'s report searches to ${r.after.length}` : `clear ${p.name}'s report searches`}.${small} Drafts would be redrawn; approved reports stay as they are. Call again with confirm: true to write.`, { dryRun: true, wrote: false, changes: [{ field: "searches", before: r.before, after: r.after }] }) });
      return json({ project: projectRef(p), ...writeReport(`${p.name}'s report searches ${r.after.length ? `saved (${r.after.length})` : "cleared"}.${small} Drafts redrawn: ${r.redrawn?.join(", ") || "none"}. Approved reports are untouched.`, { dryRun: false, wrote: true, changes: [{ field: "searches", before: r.before, after: r.after }] }), searches: r.after });
    }),
  );

  server.registerTool(
    "edit_report_draft",
    {
      title: "Edit one draft report: order, hide, notes, custom blocks",
      description: "Edit ONE built monthly DRAFT; use dryRun to preview. Existing order/hide/show/blocks/notes/selection/kpis/content/numberStrip/resyncNumbers/note/glossary calls still work. New wins:[{number,title,sentence}] (up to 3), drops:[{title,why,whatWeDo}], priorities:[{text,date}] (exactly 3), extraWork:[{text,date}] (up to 12 lines added to \"Progress We Made For You\"). Each new field accepts null to revert to auto. Cards use measured report numbers, known causes only and agreed dates. Plain words, short card sentences, no agency name, long dash, jargon, invented numbers or promised results. content uses report_layout.editable IDs: null inherits, auto:true restores automatic copy. Edits retain history and survive rebuilds; approved reports are locked. Opening note precedes Part 1; final-text glossary precedes closing. Never approves, sends or emails.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The report month (default: last month)."),
        wins: WINS,
        drops: DROPS,
        priorities: PRIORITIES,
        extraWork: EXTRA_WORK,
        content: CONTENT.optional(),
        note: z.object({text:z.string().min(1).max(2000)}).nullable().optional().describe("This draft opening note. null reverts to the client or agency. Plain paragraphs and a **bold title**; always before the short version."),
        glossary: z.record(z.string().max(100), z.union([z.string().min(1).max(600), z.null(), z.literal(false)])).optional().describe("{ term: definition | null | false }: override a definition for this draft, revert to shared, or hide. Terms from report_layout.glossary. Final visible words choose entries automatically; glossary is before the closing panel."),
        numberStrip: z.array(z.enum(["visibility","clicks","page1","reviews","ai","leads","links","impressions","work"])).max(4).nullable().optional().describe("Numbers to show, in order; null uses the client default."),
        resyncNumbers: z.boolean().optional().describe("Refresh recognized ranking, traffic and AI counts in edited headline lines from the current sections, preserving the rest of the wording."),
        order: z.array(SECTION).max(30).nullable().optional().describe("This draft's section order (the listed ones first), or null for the client's usual order."),
        hide: z.array(SECTION).max(30).optional(),
        show: z.array(SECTION).max(30).optional().describe("Show again a section the client's preferences or an earlier edit hid."),
        blocks: z
          .array(z.object({ id: z.string().max(20).optional().describe("Omit for a new block; give it to edit or switch off one."), title: z.string().min(1).max(80).optional(), text: z.string().min(1).max(6000).optional(), after: z.string().max(40).optional().describe("A section id or \"short\"."), on: z.boolean().optional().describe("false switches the block off (it is kept).") }))
          .max(40)
          .optional(),
        notes: z.record(z.string().max(40), z.string().max(300).nullable()).optional().describe("{ sectionId: note }; null switches a note off."),
        selection: SELECTION.optional().describe("This draft's choices (laid over the client's defaults): which keywords, platforms or items a section shows, per-item before and after days or scan ids, the section's comparison, picture size, and your own intro text. A date must be a day a check exists for; a map grid before and after must be the same grid. Changing what is read rebuilds the draft."),
        searches: z.array(z.string().min(1).max(200)).max(50).nullable().optional().describe("FIX 24: this draft's own report searches (tracked searches the report shows); [] turns the list off for this draft; null goes back to the client's list (set_report_searches)."),
        kpis: KPIS.optional().describe("Chart / KPI blocks built from stored data (never bought): a metric, a month and a comparison, drawn as a KPI card and a small chart with a plain-words caption, placed after a section. on: false switches one off."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, month, order, hide, show, blocks, notes, selection, searches, kpis, content, numberStrip, resyncNumbers, note, glossary, wins, drops, priorities, extraWork, dryRun }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const patch = Object.fromEntries(Object.entries({ order, hide, show, blocks, notes, selection, searches, kpis, content, numberStrip, resyncNumbers, note, glossary, wins, drops, priorities, extraWork }).filter(([, v]) => v !== undefined));
      if (!Object.keys(patch).length) throw new Error("Nothing to edit: give order, hide, show, blocks, notes, selection or kpis.");
      const r = await api("POST", `/edits?client=${q(p.id)}&month=${q(m)}`, { patch, by: "claude", dryRun: !!dryRun });
      const changes = ["order", "hide", "show", "blocks", "notes", "selection", "searches", "kpis", "content", "numberStrip", "note", "glossary", "wins", "drops", "priorities", "extraWork"].filter((k) => JSON.stringify(r.before[k]) !== JSON.stringify(r.after[k])).map((k) => ({ field: k, before: r.before[k], after: r.after[k] }));
      if (resyncNumbers && JSON.stringify(r.headlineBefore) !== JSON.stringify(r.headlineAfter)) changes.push({field:"headline",before:r.headlineBefore,after:r.headlineAfter});
      const warningsLoaded = r.warningsLoaded ?? !!r.layout;
      const warnings = [...(r.layout?.warnings ?? []), ...(r.warning ? [r.warning] : []), ...(r.layoutWarning ? [r.layoutWarning] : []), ...(!warningsLoaded && !r.layoutWarning ? ["Detailed report warnings were not loaded. Read report_layout for review."] : [])];
      if (!changes.length && !r.saved) return json({ project: projectRef(p), month: m, ...writeReport("Nothing to change: the draft already has this.", { dryRun: !!dryRun, wrote: false, changes: [] }), blocks: r.after?.blocks ?? [], warningsLoaded, warnings });
      if (dryRun) return json({ project: projectRef(p), month: m, blocks: r.after?.blocks ?? [], warningsLoaded, warnings, ...writeReport(`Would change the ${m} draft (${changes.map((c) => c.field).join(", ")}). It stays a draft: the owner reviews and approves it.`, { dryRun: true, wrote: false, changes }) });
      return json({ project: projectRef(p), month: m, ...writeReport(`The ${m} draft edits were saved${changes.length ? ` (${changes.map((c) => c.field).join(", ")})` : ""}. It is still a draft: the owner reviews and approves it; nothing was sent.`, { dryRun: false, wrote: true, changes }), outline: r.layout?.outline, blocks: r.after?.blocks ?? [], warningsLoaded, warnings });
    }),
  );

  server.registerTool("report_defaults", {
    title:"Read shared report words",
    description:"Read the agency-wide opening CEO note, its built-in text and the shared glossary terms/forms/definitions. Used by every monthly client report unless overridden. Nothing is bought, approved or sent.",
    inputSchema:{},
  }, guarded(async () => json(await api("GET", "/editorial"))));
  server.registerTool("set_report_defaults", {
    title:"Edit the shared opening report note",
    description:"Write (dryRun true first). Agency-wide default opening note, stored once for all clients. note:{text} replaces it; note:null reverts to the verbatim CEO note. Maximum 2000 characters, plain paragraphs, optional **bold title**. Same report plain-words checks. Redraws drafts; approved reports remain locked. Does not approve or send.",
    inputSchema:{note:z.object({text:z.string().min(1).max(2000)}).nullable(), dryRun:DRY_RUN},
  }, guarded(async ({note,dryRun}) => json(await api("POST", "/editorial", {patch:{note}, by:"claude", dryRun:!!dryRun}))));
  server.registerTool("set_report_glossary", {
    title:"Edit shared report glossary words",
    description:"Write (dryRun true first). Add/edit shared agency glossary entries by term, optional forms, definition and off. Existing fields left out stay as saved. off:true switches off; off:false restores. revert:true restores a seed term's exact starter definition/forms, or switches an added term off. Previous versions remain in history. Definitions use the report plain-words check. Reports include only terms in final visible text, ordered by first occurrence; hidden sections never contribute. Redraws drafts, never approved reports. Nothing is bought, approved or sent.",
    inputSchema:{entries:z.array(z.object({term:z.string().min(1).max(100), forms:z.array(z.string().min(1).max(100)).max(30).optional(), definition:z.string().min(1).max(600).optional(), off:z.boolean().optional(), revert:z.boolean().optional()})).min(1).max(100), dryRun:DRY_RUN},
  }, guarded(async ({entries,dryRun}) => json(await api("POST", "/editorial", {patch:{entries}, by:"claude", dryRun:!!dryRun}))));

  server.registerTool(
    "set_report_goals",
    {
      title: "Set the goals for next month",
      description:
        "Write (dryRun: true first, show the owner). The goals for the month AFTER the report month (default report month: last month), kept with the client's report data: an overall share of the market goal and, if wanted, a goal per place (organic = Google results, mapPack = Google map, grid = Map grid, ai = AI answers, aiOverview = Google's AI box), each a whole number 0 to 100 with an optional one-line note in plain words. The report of that month shows them as \"our goal for next month\"; the next month's report shows them against where the client landed (hit when reached, close within 5 points, missed). What you give REPLACES that month's goals (the replaced version is kept). Goals are only ever set when a person or you do it here: report_layout's `suggested` is a proposal, never saved. REFUSED once the report of that month (or the goals' own month) is approved. Nothing is sent.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The REPORT month (default: last month). The goals are for the month after it."),
        overall: TARGET.optional(),
        places: z.object({ organic: TARGET.optional(), mapPack: TARGET.optional(), grid: TARGET.optional(), ai: TARGET.optional(), aiOverview: TARGET.optional() }).optional(),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, month, overall, places, dryRun }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const goals = Object.fromEntries(Object.entries({ overall, places }).filter(([, v]) => v !== undefined));
      const r = await api("POST", `/goals?client=${q(p.id)}&month=${q(m)}`, { goals, by: "claude", dryRun: !!dryRun });
      const change = { field: `goals for ${r.month}`, before: r.before, after: r.after };
      if (JSON.stringify(r.before) === JSON.stringify(r.after)) return json({ project: projectRef(p), reportMonth: m, goalsFor: r.month, ...writeReport("Nothing to change: those goals are already set.", { dryRun: !!dryRun, wrote: false, changes: [] }) });
      if (dryRun) return json({ project: projectRef(p), reportMonth: m, goalsFor: r.month, ...writeReport(`Would set the goals for ${r.month}. They show in the ${m} report as next month's goals.`, { dryRun: true, wrote: false, changes: [change] }) });
      return json({ project: projectRef(p), reportMonth: m, goalsFor: r.month, ...writeReport(`Goals for ${r.month} saved. The ${m} draft shows them (if it is a draft); nothing was sent.`, { dryRun: false, wrote: true, changes: [change] }), shown: r.layout?.goals?.shown ?? null });
    }),
  );
}
