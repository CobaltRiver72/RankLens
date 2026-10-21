// Costs (docs/COSTS-PLAN.md §6): what SEO management costs each month, per client, and what it saves against buying the same tools. The server holds the
// ledger and works every number out (server/costStore.mjs, costApi.mjs); these tools read it and write to it. Nothing here spends money, and nothing is
// ever deleted: a recurring line is stopped, any line voided with a reason, and one month corrected without touching the others.
//   add_cost               one cost, or a recurring one (monthly, or yearly shown as 1/12 a month); createdBy "claude", dryRun, evidence, dedupeKey
//   update_cost            correct one month, stop a recurring line, void a line with a reason, or fix its description
//   list_costs             what cost something in a month or a range, by category / vendor / client, measured and entered; or the ledger lines
//   cost_report            one month: totals, by category / vendor / client, against last month, the 12-month trend, money saved; apiUsage: Ahrefs units, Mangools rows and Semrush units per client
//   api_usage              Ahrefs units, Mangools backlink rows and Semrush units per client and feature, with the logged uses behind them
//   dataforseo_spend       what DataForSEO CHARGED (not the list price), by client, feature and who asked, the red flags and the calls behind them
//   dataforseo_runs        each run (a scheduler pass, a button, an MCP tool, an AI pass) with the account balance before and after it
//   cost_comparison        the tools RankLens and CloudPush stand in for, with price, source and date checked, and the month's saving as a range
//   set_comparison_price   edit a row's price, source or date checked, or add a row (a CloudPush platform's, say)
// The CloudPush platforms (docs/COSTS-PLAN.md §9): a fixed list, and a different amount per client each month, in a client × platform grid.
//   list_platforms         the platforms, and how many amounts each holds
//   set_platforms          add, rename, retire or restore a platform
//   platform_costs         one month's grid: what is entered, the totals and what is missing
//   set_platform_costs     fill many cells of one month from the platforms' billing reports
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { uploadFile } from "../filesSource.mjs";
import { CATEGORY_KEYS } from "../../src/lib/costs/model.ts";
import { PAYMENT_REFUSAL, paymentDetailsIn } from "../../src/lib/costs/guard.ts";
import { DAY, DEDUPE, DRY_RUN, EVIDENCE, MONTH, PROJECT, guarded, json, resolveProject, writeReport } from "../toolkit.mjs";
import { SPEND_SOURCES, STATUS_LABEL, featureName, sourceText } from "../../src/lib/spend/ledger.ts";
import { API_AGENCY, API_SOURCE_NAME, API_UNIT_NAME, API_USE_SOURCES, apiAskedText, apiFeatureName, useText } from "../../src/lib/costs/apiUse.ts";

const q = encodeURIComponent;
const INVOICE_TYPES = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const CATEGORY = z.enum(CATEGORY_KEYS).describe("data-apis (DataForSEO, Serper…), seo-tools (Ahrefs, Semrush, Mangools…), hosting (Hostinger, Cloudflare…), ai (Claude / Anthropic…), publishing (CloudPush platforms…), links (bought links), other (people and the rest).");

/** One client's line of a month's API usage, as the tools answer it: the figures in their own units, never dollars. */
const usageClientView = (c) => ({
  client: c.name,
  ahrefsUnits: c.totals.ahrefs,
  mangoolsBacklinkRows: c.totals.mangools,
  semrushUnits: c.totals.semrush,
  dataforseoChargedUsd: c.dataforseoUsd,
  ...(c.estimated.ahrefs || c.estimated.mangools || c.estimated.semrush ? { estimatedPart: { ahrefsUnits: c.estimated.ahrefs, mangoolsBacklinkRows: c.estimated.mangools, semrushUnits: c.estimated.semrush } } : {}),
  features: c.features.map((f) => ({ feature: f.name, api: API_SOURCE_NAME[f.source], used: f.units, unit: API_UNIT_NAME[f.source].short, uses: f.uses })),
});
const usageTotalsView = (r) => ({ ahrefsUnits: r.total.ahrefs, mangoolsBacklinkRows: r.total.mangools, semrushUnits: r.total.semrush, dataforseoChargedUsd: r.dataforseoUsd });
const USAGE_NOTE = "Units stay units: Ahrefs and Semrush count API units, Mangools counts backlink rows, none is converted to dollars (the plans are paid by the month). Counting began on the day the log's first use was written (startedOn); earlier use is not in it. estimatedPart is the share that is the price list's figure (nothing was read back).";

async function api(method, pathAndQuery, body) {
  const res = await authedFetch(`/api/costs${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `Costs: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
  return out;
}

/** An invoice file (a local PDF or image) stored in the file store; only its reference goes on the cost. */
async function storeInvoice(invoicePath) {
  const type = INVOICE_TYPES[path.extname(invoicePath).toLowerCase()];
  if (!type) throw new Error("The invoice must be a .pdf, .png, .jpg or .webp file.");
  return uploadFile(await fs.readFile(invoicePath), type, path.basename(invoicePath));
}
const refuse = (...texts) => {
  for (const t of texts) {
    const found = paymentDetailsIn(t);
    if (found) throw new Error(`${PAYMENT_REFUSAL} (It looks like ${found}.)`);
  }
};
const lineView = (l) => ({
  id: l.id,
  vendor: l.vendor,
  category: l.category,
  amount: l.amount,
  currency: l.currency,
  recurrence: l.recurrence,
  month: l.month,
  ...(l.endMonth ? { endMonth: l.endMonth } : {}),
  client: l.client,
  note: l.note,
  ...(l.invoiceRef ? { invoiceRef: l.invoiceRef } : {}),
  ...(l.invoiceFile ? { invoiceFile: l.invoiceFile.name ?? l.invoiceFile.sha256 } : {}),
  createdBy: l.createdBy,
  ...(l.voidedAt ? { voided: true, voidReason: l.voidReason } : {}),
});
const plain = (m) => Object.entries(m ?? {}).map(([c, v]) => `${c === "USD" ? "$" : `${c} `}${v}`).join(" + ") || "nothing";

export function registerCostTools(server) {
  server.registerTool(
    "add_cost",
    {
      title: "Add a cost to the ledger",
      description:
        "Adds one cost: a vendor (DataForSEO, Ahrefs, Semrush, Hostinger, Cloudflare, Claude, a CloudPush platform…), a category, an amount and the month. A recurring cost (recurrence monthly, or yearly: shown as 1/12 a month) runs from `month` until it is stopped. Leave `project` out for a SHARED cost (Ahrefs, hosting, a platform): it is split evenly across the active clients; give a project for one client's own cost. " +
        "Only record an amount from a document the owner points to (an invoice, a billing page: put it in `evidence`); never guess one. DataForSEO's daily usage, AI-visibility runs, LinkMap jobs and the Link Plan's links are MEASURED by RankLens itself: do not enter them again (enter DataForSEO only for a fixed fee). " +
        "A card or bank number anywhere in the text is refused; only an invoice or receipt number goes in `invoiceRef`. `dedupeKey` makes a repeat call return the same line instead of a second one (use one, e.g. 'cloudpush|<platform>|<yyyy-mm>'). " +
        "CloudPush: read its spending through the CloudPush MCP (`cp_get_generation_spending`) and record it here with vendor 'CloudPush: <platform>' and category publishing. dryRun shows the line without saving it.",
      inputSchema: {
        vendor: z.string().min(1).max(80).describe("Who is paid: DataForSEO, Ahrefs, Hostinger, 'CloudPush: Medium'…"),
        category: CATEGORY,
        amount: z.number().min(0).describe("The amount for ONE period: a month for monthly, the whole year for yearly, the single payment for once."),
        currency: z.string().regex(/^[A-Za-z]{3}$/).optional().describe("Default USD. Never converted: a currency is shown on its own."),
        recurrence: z.enum(["once", "monthly", "yearly"]).optional().describe("Default once."),
        month: MONTH.optional().describe("yyyy-mm: the month of a one-off cost, or the first month of a recurring one. Default: this month."),
        endMonth: MONTH.optional().describe("A recurring cost's last month, if it has already ended."),
        project: PROJECT.optional().describe("Leave out for a shared cost."),
        note: z.string().max(300).optional(),
        invoiceRef: z.string().max(120).optional().describe("The vendor's invoice or receipt number. Never a card or bank number."),
        invoicePath: z.string().max(1000).optional().describe("A local invoice: .pdf, .png, .jpg, .webp (10 MB max); stored in the RankLens file store."),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, invoicePath, dryRun, ...fields }) => {
      refuse(fields.vendor, fields.note, fields.invoiceRef, fields.evidence);
      const p = project ? await resolveProject(project) : null;
      const invoiceFile = invoicePath && !dryRun ? await storeInvoice(invoicePath) : undefined;
      const body = { ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), client: p?.id ?? null, ...(invoiceFile ? { invoiceFile } : {}), createdBy: "claude", dryRun: !!dryRun };
      const r = await api("POST", "/lines", body);
      const said = r.deduped ? "Already recorded (same dedupeKey): nothing was added." : `${dryRun ? "Would add" : "Added"} ${plain({ [r.line.currency]: r.line.amount })} ${r.line.recurrence === "once" ? `for ${r.line.month}` : `${r.line.recurrence} from ${r.line.month}`}: ${r.line.vendor}${p ? ` (${p.name})` : " (shared across the active clients)"}.`;
      return json({
        ...writeReport(said, { dryRun: !!dryRun, wrote: !dryRun && !r.deduped, changes: [{ status: r.deduped ? "exists" : "inserted", before: null, after: lineView(r.line) }] }),
        line: lineView(r.line),
        ...(invoicePath ? { invoice: dryRun ? "would be stored" : "stored" } : {}),
      });
    }),
  );

  server.registerTool(
    "update_cost",
    {
      title: "Correct, stop or void a cost",
      description:
        "Changes a ledger line without ever deleting it. Give the line `id` and exactly ONE kind of change: (1) `correctMonth` + `amount`: that month's amount only (the other months keep the line's own); (2) `stopAfter`: the last month a recurring line is charged for (a price change is: stop the old line, add a new one); (3) `voidReason`: the line stops counting everywhere but stays on record with the reason; (4) the description fields (vendor, category, project, note, invoiceRef, invoicePath, evidence). " +
        "Use `list_costs` with ledger: true to find a line's id. A card or bank number is refused. dryRun shows the result without saving it.",
      inputSchema: {
        id: z.string().describe("The cost line's id (cl_…)."),
        correctMonth: MONTH.optional().describe("With `amount`: the month whose amount is corrected."),
        amount: z.number().min(0).optional().describe("The month's corrected amount, with correctMonth."),
        correctionNote: z.string().max(300).optional(),
        stopAfter: MONTH.optional().describe("The last month a recurring line is charged for."),
        voidReason: z.string().min(3).max(300).optional().describe("Why the line is void (a duplicate, entered in error…)."),
        vendor: z.string().min(1).max(80).optional(),
        category: CATEGORY.optional(),
        project: PROJECT.optional().describe("Re-assign to this client; the word 'shared' makes it a shared cost."),
        note: z.string().max(300).optional(),
        invoiceRef: z.string().max(120).optional(),
        invoicePath: z.string().max(1000).optional().describe("A local invoice file to attach (.pdf, .png, .jpg, .webp)."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, correctMonth, amount, correctionNote, stopAfter, voidReason, project, invoicePath, dryRun, ...desc }) => {
      const edit = Object.fromEntries(Object.entries(desc).filter(([, v]) => v !== undefined));
      if (project !== undefined) edit.client = /^shared$/i.test(project.trim()) ? null : (await resolveProject(project)).id;
      if (invoicePath && !dryRun) edit.invoiceFile = await storeInvoice(invoicePath);
      refuse(edit.vendor, edit.note, edit.invoiceRef, edit.evidence, correctionNote, voidReason);
      const kinds = [correctMonth !== undefined || amount !== undefined ? "correct" : null, stopAfter !== undefined ? "stop" : null, voidReason !== undefined ? "void" : null, Object.keys(edit).length || invoicePath ? "edit" : null].filter(Boolean);
      if (kinds.length !== 1) throw new Error("Give exactly one kind of change: correctMonth + amount, stopAfter, voidReason, or description fields.");
      const body = { createdBy: "claude", dryRun: !!dryRun };
      if (kinds[0] === "correct") {
        if (correctMonth === undefined || amount === undefined) throw new Error("correctMonth and amount go together.");
        body.correctMonth = { month: correctMonth, amount, ...(correctionNote ? { note: correctionNote } : {}) };
      } else if (kinds[0] === "stop") body.stopAfter = stopAfter;
      else if (kinds[0] === "void") body.void = { reason: voidReason };
      else body.edit = edit;
      const r = await api("POST", `/lines/update?id=${q(id)}`, body);
      const what = { correct: `${correctMonth}'s amount ${dryRun ? "would be" : "is now"} ${plain({ [r.line.currency]: amount })}`, stop: `${dryRun ? "would be stopped" : "stopped"} after ${stopAfter}`, void: `${dryRun ? "would be voided" : "voided"} (${voidReason})`, edit: `${dryRun ? "would be updated" : "updated"}` }[kinds[0]];
      return json({ ...writeReport(`${dryRun ? "Would change" : "Changed"} ${r.line.vendor}: ${what}.`, { dryRun: !!dryRun, wrote: !dryRun, changes: [{ status: "updated", before: lineView(r.before), after: lineView(r.line) }] }), line: lineView(r.line), ...(r.override ? { correction: r.override } : {}) });
    }),
  );

  server.registerTool(
    "list_costs",
    {
      title: "List costs",
      description:
        "What cost something in a month or a range of months, typed (entered) and counted by RankLens (measured), each with its vendor, category, client and amount; filter by category, vendor, project or source, and group by category, vendor, client or month. Money is per currency, never added across currencies. A shared cost has no client. " +
        "With ledger: true it lists the ledger LINES instead (every cost that was entered, voided ones too, with their ids, for update_cost).",
      inputSchema: {
        month: MONTH.optional().describe("One month. Default: this month."),
        from: MONTH.optional(),
        to: MONTH.optional(),
        category: CATEGORY.optional(),
        vendor: z.string().optional(),
        project: PROJECT.optional().describe("One client's costs; 'shared' for the shared ones."),
        source: z.enum(["entered", "measured"]).optional(),
        groupBy: z.enum(["category", "vendor", "client", "month"]).optional(),
        ledger: z.boolean().optional().describe("List the ledger lines (ids, recurring runs, voided ones) instead of a month's costs."),
      },
    },
    guarded(async ({ month, from, to, category, vendor, project, source, groupBy, ledger }) => {
      if (ledger) {
        const r = await api("GET", "/lines");
        let lines = r.lines;
        if (vendor) lines = lines.filter((l) => l.vendor.toLowerCase() === vendor.trim().toLowerCase());
        if (category) lines = lines.filter((l) => l.category === category);
        if (project) {
          const id = /^shared$/i.test(project.trim()) ? null : (await resolveProject(project)).id;
          lines = lines.filter((l) => l.client === id);
        }
        return json({ count: lines.length, lines: lines.map(lineView), corrections: r.overrides, ...(r.gridLines ? { platformGridCells: r.gridLines } : {}), note: `A corrected month is in \`corrections\`; a voided line is kept and flagged.${r.gridLines ? ` The ${r.gridLines} CloudPush platform amounts are not listed here: read them with platform_costs.` : ""}` });
      }
      const id = project ? (/^shared$/i.test(project.trim()) ? "shared" : (await resolveProject(project)).id) : undefined;
      const qs = new URLSearchParams(Object.entries({ from: from ?? month, to: to ?? month, category, vendor, client: id, source, groupBy }).filter(([, v]) => v !== undefined));
      const r = await api("GET", `/items?${qs}`);
      return json({
        from: r.from,
        to: r.to,
        count: r.count,
        total: r.total,
        measured: r.measured,
        entered: r.entered,
        ...(r.groups ? { groups: r.groups } : {}),
        ...(r.items.length > 500 ? { itemsShown: 500, truncatedNote: "Only the first 500 items are listed (the totals and groups cover all of them): narrow it with vendor, project or category, or read the CloudPush platforms with platform_costs." } : {}),
        items: r.items.slice(0, 500).map((i) => ({ month: i.month, source: i.source, vendor: i.vendor, category: i.category, what: i.label, client: i.clientName ?? i.client, amount: i.amount, currency: i.currency, ...(i.how ? { how: i.how } : {}), ...(i.lineId ? { line: i.lineId } : {}) })),
        ...(r.problems?.length ? { couldNotRead: r.problems } : {}),
        note: "Measured = counted by RankLens from its own records; entered = typed from a document. Shared costs are split evenly across the active clients in the report, not here.",
      });
    }),
  );

  server.registerTool(
    "cost_report",
    {
      title: "The month's cost report",
      description:
        "One month's costs: the total, measured against entered, by category, vendor and client (each client's own costs plus its share of the shared ones, split evenly across the clients active that month), DataForSEO split by feature (rank checks, map pack, grids, AI…), against last month, the 12-month trend, and money saved against the comparison tools as a RANGE (never an exact figure). " +
        "The same numbers as the Costs screen and the CEO report's 'Costs and savings' section. Also `apiUsage`: each client's Ahrefs units, Mangools backlink rows and Semrush units for the month (units, never dollars; see api_usage for the uses behind them). Internal: never put it in a client's report. A month in progress says so.",
      inputSchema: { month: MONTH.optional().describe("Default: this month."), includeItems: z.boolean().optional().describe("Include every item of the month (default false).") },
    },
    guarded(async ({ month, includeItems = false }) => {
      const r = await api("GET", `/report${month ? `?month=${q(month)}` : ""}`);
      const { items, ...rep } = r.report;
      // DataForSEO: what it CHARGED against what RankLens expected (the spend ledger). Absent before the ledger exists.
      const spend = await api("GET", `/spend/month?month=${q(r.report.month)}`).then((x) => x, () => null);
      const charged = spend
        ? { month: spend.summary.month, calls: spend.summary.calls, expected: spend.summary.expected, charged: spend.summary.charged, overExpected: spend.summary.overExpected, flaggedCalls: spend.summary.flaggedCalls, balanceDrop: spend.summary.drop, unexplained: spend.summary.unexplained, topUps: spend.summary.topUps, flags: spend.summary.flags.map((f) => f.text), note: "DataForSEO's own charge against RankLens's list price. See dataforseo_spend for the calls." }
        : undefined;
      // Ahrefs units, Mangools backlink rows and Semrush units per client (the API usage log). Absent when the log is not up yet.
      const use = await api("GET", `/usage/month?month=${q(r.report.month)}`).then((x) => x, () => null);
      const apiUsage = use ? { month: use.month, startedOn: use.startedOn, thisMonthAcrossClients: usageTotalsView(use), byClient: use.clients.map(usageClientView), note: USAGE_NOTE } : undefined;
      return json({ report: includeItems ? r.report : rep, ...(charged ? { dataforseoChargedVsExpected: charged } : {}), ...(apiUsage ? { apiUsage } : {}), ...(r.problems?.length ? { couldNotRead: r.problems } : {}), note: "Internal. Money per currency, never converted. Measured = counted by RankLens (DataForSEO: what it charged, from the day the spend ledger began); entered = typed from a document." });
    }),
  );

  server.registerTool(
    "api_usage",
    {
      title: "Ahrefs, Mangools and Semrush use, per client",
      description:
        "How much of the Ahrefs, Mangools and Semrush plans each client used in a month: Ahrefs API units, Mangools backlink rows and Semrush API units (never converted to dollars), by client and by feature (backlinks pull, Domains traffic, keyword difficulty, keyword gap, top pages, authority history, broken backlinks, the monthly re-pulls), with what DataForSEO charged the client beside them, and this month across all clients. " +
        "Ask 'how many Ahrefs units did <client> use this month' here. Give `project`, `source` or `feature` to also list the logged uses behind the numbers (newest first). A figure marked estimated is the price list's, with nothing read back. Nothing here spends anything.",
      inputSchema: {
        month: MONTH.optional().describe("Default: this month."),
        project: PROJECT.optional().describe("One client; omit for all clients and the across-clients total. 'agency' is the uses that belong to no client."),
        source: z.enum(API_USE_SOURCES).optional().describe("One API: ahrefs, mangools or semrush."),
        feature: z.string().max(40).optional().describe("One feature: backlinks-pull, backlinks-monthly, domain-traffic, keyword-difficulty, keyword-gap, top-pages, authority, authority-monthly, broken-backlinks."),
        uses: z.boolean().optional().describe("List the logged uses behind the numbers (implied by any filter). Default false."),
        limit: z.number().int().min(1).max(500).optional().describe("Uses to list (default 100)."),
      },
    },
    guarded(async ({ month, project, source, feature, uses, limit }) => {
      const m = month ?? new Date().toISOString().slice(0, 7);
      const id = project ? (/^agency$/i.test(project.trim()) ? API_AGENCY : (await resolveProject(project)).id) : null;
      const r = await api("GET", `/usage/month?month=${q(m)}`);
      let clients = id ? r.clients.filter((c) => c.client === id) : r.clients;
      // A filter narrows the features, and the client's figures follow it (the across-clients total stays the whole month).
      if (source || feature) {
        clients = clients
          .map((c) => {
            const features = c.features.filter((f) => (!source || f.source === source) && (!feature || f.feature === feature));
            const totals = { ahrefs: 0, mangools: 0, semrush: 0 };
            const estimated = { ahrefs: 0, mangools: 0, semrush: 0 };
            for (const f of features) (totals[f.source] += f.units), (estimated[f.source] += f.estimatedUnits);
            return { ...c, features, totals, estimated };
          })
          .filter((c) => c.features.length);
      }
      const wantUses = uses || !!(project || source || feature);
      let list = null;
      if (wantUses) {
        const qs = [`month=${q(m)}`, id ? `client=${q(id)}` : "", source ? `source=${q(source)}` : "", feature ? `feature=${q(feature)}` : "", `limit=${limit ?? 100}`].filter(Boolean).join("&");
        const c = await api("GET", `/usage/uses?${qs}`);
        list = { total: c.total, shown: c.rows.length, rows: c.rows.map((x) => ({ at: new Date(x.at).toISOString(), client: x.clientName, api: API_SOURCE_NAME[x.source], feature: apiFeatureName(x.feature), used: x.units, unit: API_UNIT_NAME[x.source].short, how: x.basis === "read" ? "read back from the account" : x.basis === "counted" ? "counted from the rows returned" : "estimated (price list)", what: x.what, askedBy: apiAskedText(x.askedBy, x.askedDetail), run: x.runId })) };
      }
      const t = r.total;
      return json({
        month: m,
        startedOn: r.startedOn,
        summary: `${m}, across clients: ${useText("ahrefs", t.ahrefs)}, ${useText("mangools", t.mangools)}, ${useText("semrush", t.semrush)}; DataForSEO charged $${r.dataforseoUsd.toFixed(4)}.${r.startedOn ? ` Counting began ${r.startedOn}.` : " Nothing is logged yet."}`,
        thisMonthAcrossClients: usageTotalsView(r),
        byClient: clients.map(usageClientView),
        ...(list ? { uses: list } : {}),
        note: USAGE_NOTE,
      });
    }),
  );

  server.registerTool(
    "dataforseo_spend",
    {
      title: "What DataForSEO really charged",
      description:
        "What DataForSEO CHARGED for a month (its own `cost` on every answer), next to what RankLens expected from the list price, and the account balance read before and after each run. By client (with what its switches should cost a month), by feature and by who asked (schedule, a person in the app, Claude through the MCP with the tool's name, LinkMap asking RankLens, or LinkMap's own calls it reported). " +
        "Red flags: a call or run charged over expected by more than 10% (and $0.0005); a run whose balance fell more than $0.002 beyond what its calls charged; a day with more than $0.01 unexplained (money that left the account that no call accounts for: another tool or a script on the same login; shown by the hour); a client's month over its plan by more than 15%. " +
        "Give `client`, `feature`, `source` or `flaggedOnly` to also list the calls behind the numbers (newest first). Nothing here spends money. Months before the ledger began have the counted expected figure only.",
      inputSchema: {
        month: MONTH.optional().describe("Default: this month."),
        project: PROJECT.optional().describe("One client; omit for all (and for the account-wide numbers)."),
        feature: z.string().max(40).optional().describe(`One feature: ${Object.keys({ "google-check": 1, "map-pack": 1, "local-finder": 1, "map-grid": 1, "ai-questions": 1, "ai-keyword": 1, "ai-overview": 1, volumes: 1, screenshots: 1, "gbp-read": 1, "backlinks-pull": 1, "shops-nearby": 1, "index-check": 1 }).join(", ")}…`),
        source: z.enum(SPEND_SOURCES).optional().describe("Who asked: schedule, person, claude-mcp, linkmap-request, linkmap-reported."),
        flaggedOnly: z.boolean().optional().describe("Only the calls charged over expected."),
        calls: z.boolean().optional().describe("List the calls behind the numbers (implied by any filter). Default false."),
        limit: z.number().int().min(1).max(500).optional().describe("Calls to list (default 100)."),
      },
    },
    guarded(async ({ month, project, feature, source, flaggedOnly, calls, limit }) => {
      const p = project ? await resolveProject(project) : null;
      const m = month ?? new Date().toISOString().slice(0, 7);
      const r = await api("GET", `/spend/month?month=${q(m)}`);
      const clients = p ? r.clients.filter((c) => c.client === p.id) : r.clients;
      const wantCalls = calls || !!(p || feature || source || flaggedOnly);
      let list = null;
      if (wantCalls) {
        const qs = [`month=${q(m)}`, p ? `client=${q(p.id)}` : "", feature ? `feature=${q(feature)}` : "", source ? `source=${q(source)}` : "", flaggedOnly ? "flaggedOnly=1" : "", `limit=${limit ?? 100}`].filter(Boolean).join("&");
        const c = await api("GET", `/spend/calls?${qs}`);
        list = { total: c.total, charged: c.charged, expected: c.expected, shown: c.rows.length, rows: c.rows.map((x) => ({ at: new Date(x.at).toISOString(), client: x.clientName, feature: featureName(x.feature), what: x.what, depth: x.depth, source: sourceText(x.source, x.sourceDetail), expected: x.expected, charged: x.charged, overExpected: x.expected != null && !x.estimate && x.charged - x.expected >= 0.0005 && x.charged > x.expected * 1.1, status: STATUS_LABEL[x.status] ?? x.status, taskId: x.taskId, run: x.runId })) };
      }
      const s = r.summary;
      return json({
        month: m,
        summary: `${m}: DataForSEO charged $${s.charged.toFixed(4)} for ${s.calls} call(s) against $${s.expected.toFixed(4)} expected; the balance fell $${s.drop.toFixed(4)}, $${s.unexplained.toFixed(4)} of it unexplained${s.topUps ? `, and $${s.topUps.toFixed(2)} was topped up` : ""}. ${s.flags.length ? `${s.flags.length} red flag(s).` : "No red flags."}`,
        totals: { calls: s.calls, expected: s.expected, charged: s.charged, overExpected: s.overExpected, flaggedCalls: s.flaggedCalls, balanceDrop: s.drop, unexplained: s.unexplained, topUps: s.topUps },
        flags: s.flags,
        byClient: clients.map((c) => ({ client: c.name, calls: c.calls, expected: c.expected, charged: c.charged, flaggedCalls: c.flagged, ...(c.plan ? { plan: { perMonth: c.plan.usd, chargedOnPlanLines: c.plan.chargedOnPlanLines, overPlan: c.plan.overPlan } } : {}), features: c.features.map((f) => ({ feature: f.name, calls: f.calls, expected: f.expected, charged: f.charged, flaggedCalls: f.flagged })) })),
        byFeature: r.features.map((f) => ({ feature: f.name, calls: f.calls, expected: f.expected, charged: f.charged, flaggedCalls: f.flagged })),
        bySource: r.sources.map((x) => ({ source: sourceText(x.source, x.sourceDetail), calls: x.calls, expected: x.expected, charged: x.charged })),
        ...(list ? { calls: list } : {}),
        note: r.note,
      });
    }),
  );

  server.registerTool(
    "dataforseo_runs",
    {
      title: "DataForSEO runs, with the balance before and after",
      description:
        "Each run (a scheduler pass, a Check now, a map grid scan, a keyword-volume pull, an AI pass, an MCP tool) with the DataForSEO account balance read just before its first paid call and just after it, the drop, what its calls charged, what was expected, and its red flag. A run marked shared overlapped another run's calls, so its balance drop is not judged. Newest first. Nothing here spends money.",
      inputSchema: {
        month: MONTH.optional().describe("Default: this month."),
        project: PROJECT.optional(),
        source: z.enum(SPEND_SOURCES).optional(),
        flaggedOnly: z.boolean().optional().describe("Only runs with a red flag."),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    guarded(async ({ month, project, source, flaggedOnly, limit }) => {
      const p = project ? await resolveProject(project) : null;
      const m = month ?? new Date().toISOString().slice(0, 7);
      const qs = [`month=${q(m)}`, p ? `client=${q(p.id)}` : "", source ? `source=${q(source)}` : "", flaggedOnly ? "flaggedOnly=1" : "", `limit=${limit ?? 100}`].filter(Boolean).join("&");
      const r = await api("GET", `/spend/runs?${qs}`);
      const rows = r.runs.map((x) => ({
        run: x.id,
        label: x.label,
        client: x.clientName,
        source: sourceText(x.source, x.sourceDetail),
        startedAt: new Date(x.startedAt).toISOString(),
        endedAt: x.endedAt ? new Date(x.endedAt).toISOString() : null,
        calls: x.calls,
        expected: x.expected,
        charged: x.charged,
        balanceBefore: x.balanceBefore,
        balanceAfter: x.balanceAfter,
        balanceDrop: x.balanceBefore != null && x.balanceAfter != null ? +Math.max(0, x.balanceBefore - x.balanceAfter).toFixed(6) : null,
        shared: x.shared,
        flags: x.flags.reasons,
      }));
      return json({ month: m, summary: `${rows.length} run(s)${rows.filter((x) => x.flags.length).length ? `, ${rows.filter((x) => x.flags.length).length} flagged` : ""}.`, runs: rows, note: "The drop is judged against what the run's calls charged unless the run was shared. A balance that rose was a top-up." });
    }),
  );

  server.registerTool(
    "cost_comparison",
    {
      title: "The comparison prices and what they save",
      description:
        "The table of tools RankLens and CloudPush stand in for (BrightLocal, Local Falcon, an AI visibility tool, a rank tracker, AgencyAnalytics, and any CloudPush rows): how each is priced, its price, where it came from and the day it was checked, and which of our costs stand against it. Also the month's saving as a range. The seeded prices are from review sites (research of 2026-10-09), not the vendors' pages: check them before relying on them.",
      inputSchema: { month: MONTH.optional().describe("The month to work the saving out for. Default: this month.") },
    },
    guarded(async ({ month }) => {
      const [c, r] = await Promise.all([api("GET", "/comparison"), api("GET", `/report${month ? `?month=${q(month)}` : ""}`)]);
      return json({ rows: c.rows, savings: r.report.savings, month: r.report.month, note: r.report.savings.note });
    }),
  );

  server.registerTool(
    "set_comparison_price",
    {
      title: "Edit a comparison price, or add a row",
      description:
        "Edits one comparison row (give its `id`: price, where it came from, the day it was checked) or adds a new one (give a `tool`; a CloudPush platform's row, for instance, with kind cloudpush). Every edit keeps the row as it was. `low` and `high` are the monthly price per unit (the same number when there is one price); `per` says what the unit is (client, location, keyword, or flat). `matches` names the costs that stand against it: 'feature:grid', 'vendor:Ahrefs', 'category:publishing'. Set `source` and `checkedOn` every time a price is checked. dryRun shows the row without saving it.",
      inputSchema: {
        id: z.string().optional().describe("An existing row's id (cmp_…); leave out to add a row."),
        tool: z.string().max(100).optional().describe("The tool or service it stands in for (required for a new row)."),
        kind: z.enum(["ranklens", "cloudpush"]).optional(),
        per: z.enum(["client", "location", "keyword", "flat"]).optional(),
        low: z.number().min(0).optional(),
        high: z.number().min(0).optional(),
        currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
        quantity: z.number().min(0).nullable().optional().describe("How many units to price; null counts them (active clients, tracked keywords, or 1 for flat)."),
        matches: z.array(z.string().max(80)).max(20).optional(),
        replaces: z.string().max(300).optional().describe("Which of our features it replaces, in plain words."),
        note: z.string().max(400).optional(),
        source: z.string().max(400).optional().describe("Where the price came from (the vendor's pricing page and its URL)."),
        checkedOn: DAY.optional().describe("yyyy-mm-dd the price was checked."),
        active: z.boolean().optional().describe("false leaves the row out of the saving (it is kept)."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ dryRun, ...fields }) => {
      const body = { ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), createdBy: "claude", dryRun: !!dryRun };
      const r = await api("POST", "/comparison", body);
      return json({ ...writeReport(`${dryRun ? "Would " : ""}${r.created ? (dryRun ? "add" : "Added") : (dryRun ? "update" : "Updated")} the comparison row for ${r.row.tool}.`, { dryRun: !!dryRun, wrote: !dryRun, changes: [{ status: r.created ? "inserted" : "updated", before: r.before, after: r.row }] }), row: r.row });
    }),
  );

  // --- the CloudPush platforms --------------------------------------------------------------------------------------------------------------

  server.registerTool(
    "list_platforms",
    {
      title: "The CloudPush platforms",
      description:
        "The fixed list of cloud platforms CloudPush publishes every client on (seeded with AWS, Azure, DigitalOcean, Vultr, Wasabi, Linode, Oracle, Backblaze, Bunny, IBM, OVHcloud, UpCloud, Scaleway and Netlify), with how many amounts each holds. A retired platform stays on the list, with its history. The amounts differ per client and per month: see platform_costs and set_platform_costs.",
      inputSchema: {},
    },
    guarded(async () => {
      const r = await api("GET", "/platforms");
      return json({ count: r.platforms.length, platforms: r.platforms.map((p) => ({ id: p.id, name: p.name, retired: p.retired, amountsEntered: p.cells })) });
    }),
  );

  server.registerTool(
    "set_platforms",
    {
      title: "Add, rename, retire or restore a platform",
      description:
        "Changes the CloudPush platform list: add a platform, rename one (its amounts take the new name), retire one that is no longer used, or restore a retired one. Nothing is ever deleted: a retired platform keeps every amount it holds, and a name that is already on the list (whatever the case or spacing) is refused, never duplicated. dryRun shows what would change.",
      inputSchema: {
        add: z.array(z.string().min(1).max(60)).max(20).optional().describe("Names of platforms to add."),
        rename: z.array(z.object({ platform: z.string().describe("The platform's id or its current name."), name: z.string().min(1).max(60) })).max(20).optional(),
        retire: z.array(z.string()).max(20).optional().describe("Platforms (id or name) no longer used."),
        restore: z.array(z.string()).max(20).optional().describe("Retired platforms (id or name) to bring back."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ dryRun, ...ops }) => {
      if (!ops.add?.length && !ops.rename?.length && !ops.retire?.length && !ops.restore?.length) throw new Error("Give at least one of add, rename, retire or restore.");
      const r = await api("POST", "/platforms", { ...ops, createdBy: "claude", dryRun: !!dryRun });
      const n = r.changes.length;
      return json({
        ...writeReport(`${dryRun ? "Would change" : "Changed"} the platform list: ${n ? r.changes.map((c) => `${c.kind} ${c.platform}`).join(", ") : "nothing to change"}.`, { dryRun: !!dryRun, wrote: !dryRun && n > 0, changes: r.changes }),
        platforms: r.platforms.map((p) => ({ id: p.id, name: p.name, retired: p.retired })),
      });
    }),
  );

  server.registerTool(
    "platform_costs",
    {
      title: "One month of CloudPush platform costs",
      description:
        "The month's client × platform grid: for each active client the amount entered on each platform (a platform with nothing entered is simply absent: 'not entered' is never $0), the shared row (a bill that is not per client), the totals per client and per platform and for the month, 'N of M entered', and what is missing, by platform. Use it to see what is left to fill before set_platform_costs. Money is per currency, never added across currencies.",
      inputSchema: {
        month: MONTH.describe("The month to read (yyyy-mm). Not a month that has not started."),
        platform: z.string().optional().describe("Only this platform (id or name)."),
        missingNames: z.number().int().min(0).max(200).optional().describe("How many client names to list per platform under `missing` (default 40)."),
      },
    },
    guarded(async ({ month, platform, missingNames = 40 }) => {
      const { grid } = await api("GET", `/platforms/grid?month=${q(month)}`);
      const only = platform ? grid.platforms.find((p) => p.id === platform || p.name.toLowerCase() === platform.trim().toLowerCase() || p.name.toLowerCase().replace(/[^a-z0-9]/g, "") === platform.toLowerCase().replace(/[^a-z0-9]/g, "")) : null;
      if (platform && !only) throw new Error(`No platform "${platform}" this month. The platforms: ${grid.platforms.map((p) => p.name).join(", ")}.`);
      const cols = only ? [only] : grid.platforms;
      const inUse = cols.filter((p) => !p.retired);
      const clients = grid.rows
        .filter((r) => !r.shared)
        .map((r) => ({
          client: r.client?.name ?? r.key,
          id: r.key,
          ...(r.active ? {} : { note: "not an active client this month" }),
          total: r.total,
          cells: Object.fromEntries(cols.filter((p) => r.cells[p.id]).map((p) => [p.name, `${r.cells[p.id].currency === "USD" ? "$" : `${r.cells[p.id].currency} `}${r.cells[p.id].amount}`])),
        }))
        .filter((c) => !only || Object.keys(c.cells).length || !c.note);
      const shared = grid.rows.find((r) => r.shared);
      const missing = inUse
        .map((p) => {
          const names = grid.rows.filter((r) => r.active && !r.cells[p.id]).map((r) => r.client?.name ?? r.key);
          return { platform: p.name, count: names.length, clients: names.slice(0, missingNames), ...(names.length > missingNames ? { more: names.length - missingNames } : {}) };
        })
        .filter((m) => m.count);
      return json({
        month: grid.month,
        entered: grid.entered,
        expected: grid.expected,
        summary: `${grid.entered} of ${grid.expected} entered${grid.extra ? ` (plus ${grid.extra} outside that count: the shared row, a retired platform or a client not active this month)` : ""}.`,
        monthTotal: grid.total,
        platformTotals: Object.fromEntries(cols.map((p) => [p.name, grid.columnTotals[p.id] ?? {}])),
        clients,
        shared: shared ? Object.fromEntries(cols.filter((p) => shared.cells[p.id]).map((p) => [p.name, shared.cells[p.id]])) : {},
        missing,
        note: "A platform with no amount for a client is 'not entered', never $0: a $0 must be sent as 0.",
      });
    }),
  );

  server.registerTool(
    "set_platform_costs",
    {
      title: "Fill CloudPush platform costs for a month",
      description:
        "Sets many cells of one month's client × platform grid from the platforms' official billing reports. Each row is {platform, client, amount, currency?}: the platform by name or id, the client by name, domain or id (or 'shared' for a bill that is not per client), and the amount that client was billed on that platform that month (0 must be sent as 0; null clears a cell). Up to 1,000 rows. " +
        "Safe to repeat: a cell is found by platform, client and month, so sending the same report twice changes nothing; a different figure corrects the cell and keeps the history. A platform or client that cannot be matched is listed in `skipped`, never guessed, and two rows for one cell with different figures are listed in `conflicts` and not applied. Name the report file in `evidence`. " +
        "Use dryRun first: it lists every cell, before → after. Read CloudPush's own spending through the CloudPush MCP only where the owner points to it; never invent an amount.",
      inputSchema: {
        month: MONTH.describe("The month the report covers (yyyy-mm), not one that has not started."),
        rows: z
          .array(z.object({ platform: z.string().min(1).max(60), client: z.string().min(1).max(200), amount: z.number().min(0).nullable(), currency: z.string().regex(/^[A-Za-z]{3}$/).optional() }))
          .min(1)
          .max(1000),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ month, rows, evidence, dryRun }) => {
      refuse(evidence);
      const r = await api("POST", "/platforms/costs", { month, rows, evidence, createdBy: "claude", dryRun: !!dryRun });
      const c = r.counts;
      const said = `${dryRun ? "Would set" : "Set"} ${r.results.length} cells for ${month}: ${c.added} added, ${c.corrected} corrected, ${c.replaced} in a new currency, ${c.unchanged} unchanged, ${c.cleared} cleared${c.empty ? `, ${c.empty} already empty` : ""}.${r.skipped.length ? ` ${r.skipped.length} rows skipped (not matched).` : ""}${r.conflicts.length ? ` ${r.conflicts.length} rows in conflict.` : ""}`;
      return json({
        ...writeReport(said, {
          dryRun: !!dryRun,
          wrote: !dryRun && c.added + c.corrected + c.replaced + c.cleared > 0,
          changes: r.results.map((x) => ({ platform: x.platform, client: x.client, status: x.status, before: x.before, after: x.after })),
        }),
        counts: c,
        skipped: r.skipped,
        conflicts: r.conflicts,
        ...(r.skipped.length || r.conflicts.length ? { note: "Nothing was guessed. Fix the names in the skipped rows (list_platforms, list_projects) and send them again: the rows already applied will not change." } : {}),
      });
    }),
  );
}
