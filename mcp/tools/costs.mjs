// Costs (docs/COSTS-PLAN.md §6): what SEO management costs each month, per client, and what it saves against buying the same tools. The server holds the
// ledger and works every number out (server/costStore.mjs, costApi.mjs); these tools read it and write to it. Nothing here spends money, and nothing is
// ever deleted: a recurring line is stopped, any line voided with a reason, and one month corrected without touching the others.
//   add_cost               one cost, or a recurring one (monthly, or yearly shown as 1/12 a month); createdBy "claude", dryRun, evidence, dedupeKey
//   update_cost            correct one month, stop a recurring line, void a line with a reason, or fix its description
//   list_costs             what cost something in a month or a range, by category / vendor / client, measured and entered; or the ledger lines
//   cost_report            one month: totals, by category / vendor / client, against last month, the 12-month trend, money saved
//   cost_comparison        the tools RankLens and CloudPush stand in for, with price, source and date checked, and the month's saving as a range
//   set_comparison_price   edit a row's price, source or date checked, or add a row (a CloudPush platform's, say)
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { uploadFile } from "../filesSource.mjs";
import { CATEGORY_KEYS } from "../../src/lib/costs/model.ts";
import { PAYMENT_REFUSAL, paymentDetailsIn } from "../../src/lib/costs/guard.ts";
import { DAY, DEDUPE, DRY_RUN, EVIDENCE, MONTH, PROJECT, guarded, json, resolveProject, writeReport } from "../toolkit.mjs";

const q = encodeURIComponent;
const INVOICE_TYPES = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const CATEGORY = z.enum(CATEGORY_KEYS).describe("data-apis (DataForSEO, Serper…), seo-tools (Ahrefs, Semrush, Mangools…), hosting (Hostinger, Cloudflare…), ai (Claude / Anthropic…), publishing (CloudPush platforms…), links (bought links), other (people and the rest).");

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
        return json({ count: lines.length, lines: lines.map(lineView), corrections: r.overrides, note: "A corrected month is in `corrections`; a voided line is kept and flagged." });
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
        items: r.items.map((i) => ({ month: i.month, source: i.source, vendor: i.vendor, category: i.category, what: i.label, client: i.clientName ?? i.client, amount: i.amount, currency: i.currency, ...(i.how ? { how: i.how } : {}), ...(i.lineId ? { line: i.lineId } : {}) })),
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
        "The same numbers as the Costs screen and the CEO report's 'Costs and savings' section. Internal: never put it in a client's report. A month in progress says so.",
      inputSchema: { month: MONTH.optional().describe("Default: this month."), includeItems: z.boolean().optional().describe("Include every item of the month (default false).") },
    },
    guarded(async ({ month, includeItems = false }) => {
      const r = await api("GET", `/report${month ? `?month=${q(month)}` : ""}`);
      const { items, ...rep } = r.report;
      return json({ report: includeItems ? r.report : rep, ...(r.problems?.length ? { couldNotRead: r.problems } : {}), note: "Internal. Money per currency, never converted. Measured = counted by RankLens; entered = typed from a document." });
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
}
