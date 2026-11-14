// Round 7 Session E: costs and results (src/lib/placement/costs.ts, results.ts).
//   record_cost       price, fees, paid date, invoice reference (+ an invoice file) on a planned link
//   placement_report  spend, verified links, cost per verified link, PR spend and independent sources,
//                     and each live link's 28/56/90-day before/after with everything else that happened
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { budgetByMonth, formatMoney, looksLikePaymentDetails, prSpend, spendBy, spendSummary } from "../../src/lib/placement/costs.ts";
import { RESULT_LABEL_TEXT, RESULT_WINDOWS, addDays, isoDay, overlapsFor, resultLabel, windowResult } from "../../src/lib/placement/results.ts";
import { POINTS_TO, POINTS_TO_LABEL, pointsToOf } from "../../src/lib/linkplan/gbpListing.ts";
import { allGoogleUpdates } from "../../src/lib/placement/googleUpdates.ts";
import { monthSyndicationReport } from "../../src/lib/pr/syndicationRows.ts";
import { pageKey } from "../../src/lib/rank/trackedPositions.ts";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { uploadFile } from "../filesSource.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const MONTH = z.string().regex(/^\d{4}-\d{2}$/, "yyyy-mm");
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-mm-dd");
const INVOICE_TYPES = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

/** A page's daily series from the lifetime store, trying the spellings Search Console may have stored it under. */
export async function pageSeries(client, targetPage, start, end) {
  const u = String(targetPage || "").trim();
  if (!u) return { page: null, rows: [] };
  const variants = new Set([u]);
  try {
    const x = new URL(u);
    const path = x.pathname.endsWith("/") ? x.pathname.slice(0, -1) || "/" : `${x.pathname}/`;
    for (const host of [x.host, x.host.startsWith("www.") ? x.host.slice(4) : `www.${x.host}`]) {
      for (const proto of ["https:", "http:"]) {
        variants.add(`${proto}//${host}${x.pathname}${x.search}`);
        variants.add(`${proto}//${host}${path}${x.search}`);
      }
    }
  } catch {
    /* not a URL: try it as given */
  }
  for (const v of variants) {
    const r = await gsc.series(client, start, end, { page: v });
    if (r.rows?.length) return { page: v, rows: r.rows };
  }
  return { page: null, rows: [] };
}

export function registerPlacementReportTools(server) {
  server.registerTool(
    "record_cost",
    {
      title: "Record what a link cost",
      description:
        "Price, fees, currency, paid date and the vendor's invoice/receipt reference on a planned link, and optionally the invoice file (a local PDF or image, stored in the RankLens file store; only its reference goes on the record). Never a card number or bank account: an invoice reference that looks like one is refused. Use dryRun first.",
      inputSchema: {
        id: z.string().describe("The link plan item."),
        price: z.number().min(0).optional(),
        fees: z.number().min(0).optional(),
        currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
        paidAt: DAY.optional(),
        invoiceRef: z.string().max(120).optional(),
        invoicePath: z.string().max(1000).optional().describe("A local file: .pdf, .png, .jpg, .webp (10 MB max)."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, invoicePath, dryRun, evidence, ...fields }) => {
      if (fields.invoiceRef && looksLikePaymentDetails(fields.invoiceRef)) throw new Error("That looks like a card number or bank account. Only the vendor's invoice or receipt number goes on record.");
      let invoice;
      if (invoicePath) {
        const type = INVOICE_TYPES[path.extname(invoicePath).toLowerCase()];
        if (!type) throw new Error("The invoice must be a .pdf, .png, .jpg or .webp file.");
        if (!dryRun) invoice = await uploadFile(await fs.readFile(invoicePath), type, path.basename(invoicePath));
      }
      const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (clean.currency) clean.currency = clean.currency.toUpperCase();
      const out = await writeTables(
        ["linkPlanItem"],
        (t) => {
          const cur = (t.linkPlanItem || []).find((i) => i.id === id);
          if (!cur) throw new Error(`No planned link with id ${id}.`);
          const { now } = clock();
          return { ops: [{ op: "put", table: "linkPlanItem", row: { ...cur, ...clean, ...(invoice ? { invoice } : {}), updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) } }] };
        },
        { dryRun },
      );
      const after = out.changes[0]?.after ?? {};
      return json({
        ...writeReport(`${dryRun ? "Would record" : "Recorded"} ${formatMoney({ [(after.currency || "USD").toUpperCase()]: (after.price ?? 0) + (after.fees ?? 0) })}${after.paidAt ? `, paid ${after.paidAt}` : ", not paid yet"}${invoicePath ? (dryRun ? " (the invoice would be stored)" : ", invoice stored") : ""}.`, out),
      });
    }),
  );

  server.registerTool(
    "placement_report",
    {
      title: "Placement report",
      description:
        "What a client's links and press releases cost and did, for a month or a range of months: spend (committed, paid, unpaid) against the budget, by vendor; links verified now; cost per verified link (all-in: every committed dollar ÷ verified links; and verified-only); PR distribution spend with total placements beside independent sources; and for each link live in the range, the target page's (and its tracked keywords') clicks, impressions and position 28/56/90 days before vs after going live, with every Google update, annotation and piece of work on the same page in that window — labelled 'indicative, not proof' when anything overlaps.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional(),
        from: MONTH.optional().describe("First month of a range."),
        to: MONTH.optional().describe("Last month of a range."),
        results: z.boolean().optional().describe("Include before/after results (default true)."),
      },
    },
    guarded(async ({ project, month, from, to, results = true }) => {
      const p = await resolveProject(project);
      const lo = month ?? from ?? "0000-00";
      const hi = month ?? to ?? "9999-99";
      const inRange = (m) => m >= lo && m <= hi;
      const { tables } = await readTables(["linkPlanItem", "linkBudget", "prRelease", "syndication", "annotation", "workItem", "trackedKeyword", "googleUpdate"]);
      const items = (tables.linkPlanItem || []).filter((i) => i.projectId === p.id && inRange(i.month));
      const budgets = (tables.linkBudget || []).filter((b) => b.projectId === p.id && inRange(b.month));
      const releases = (tables.prRelease || []).filter((r) => r.projectId === p.id && inRange(r.month));
      const synd = (tables.syndication || []).filter((s) => s.projectId === p.id);

      const spend = spendSummary(items);
      const prMonths = [...new Set(releases.map((r) => r.month))].sort();
      const pr = prMonths.map((m) => {
        const rel = releases.filter((r) => r.month === m);
        const rep = monthSyndicationReport(rel, synd);
        return { month: m, releases: rel.length, spend: formatMoney(prSpend(rel)), summary: rep.summary };
      });

      let linkResults = [];
      if (results) {
        const client = await gscClientForProject(p.id);
        const today = isoDay(Date.now());
        const updates = allGoogleUpdates(tables.googleUpdate || []);
        // A link to the Google listing has no website page to read in Search Console: it is left out of the page results (FIX 16).
        for (const item of items.filter((i) => i.liveAt && pointsToOf(i) !== "listing")) {
          const widest = Math.max(...RESULT_WINDOWS);
          const start = addDays(item.liveAt, -widest);
          const end = addDays(item.liveAt, widest) < today ? addDays(item.liveAt, widest) : today;
          const overlaps = overlapsFor({ item, start, end, googleUpdates: updates, annotations: tables.annotation || [], workItems: tables.workItem || [], pageKey, today });
          let page = { page: null, rows: [] };
          const keywords = [];
          if (client) {
            page = await pageSeries(client, item.targetPage, start, end);
            const kws = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active" && k.pageUrl && pageKey(k.pageUrl) === pageKey(item.targetPage)).slice(0, 5);
            for (const k of kws) {
              const s = await gsc.series(client, start, end, { query: k.query });
              keywords.push({ query: k.query, windows: RESULT_WINDOWS.map((d) => windowResult(s.rows || [], item.liveAt, d, today)) });
            }
          }
          const windows = RESULT_WINDOWS.map((d) => windowResult(page.rows, item.liveAt, d, today));
          const label = resultLabel(windows, overlaps);
          linkResults.push({
            item: { id: item.id, pointsTo: pointsToOf(item), targetPage: item.targetPage, liveUrl: item.liveUrl ?? null, vendor: item.vendorDomain ?? null, anchor: item.anchorText ?? null, status: item.status, liveAt: item.liveAt, cost: formatMoney({ [(item.currency || "USD").toUpperCase()]: (item.price ?? 0) + (item.fees ?? 0) }) },
            searchConsole: client ? (page.page ? { page: page.page } : { note: "No stored Search Console rows for this page in the window." }) : { note: "This client isn't connected to Search Console (the user connects it on Imports)." },
            windows,
            keywords,
            overlaps,
            label,
            labelText: RESULT_LABEL_TEXT[label],
          });
        }
      }

      return json({
        project: projectRef(p),
        range: { from: lo === "0000-00" ? null : lo, to: hi === "9999-99" ? null : hi },
        spend: {
          committed: formatMoney(spend.committed),
          paid: formatMoney(spend.paid),
          unpaid: formatMoney(spend.unpaid),
          links: spend.items,
          verifiedLinks: spend.verifiedLinks,
          lostOrWrongTarget: spend.lostOrWrong,
          costPerVerifiedAllIn: formatMoney(spend.costPerVerifiedAllIn),
          costPerVerifiedOnly: formatMoney(spend.costPerVerifiedOnly),
          // FIX 16: the same sums split by what the links point to; a `both` link counts under Both only, never twice.
          byPointsTo: Object.fromEntries(POINTS_TO.map((k) => { const g = items.filter((i) => pointsToOf(i) === k); const sp = spendSummary(g); return [k, { label: POINTS_TO_LABEL[k], links: sp.items, committed: formatMoney(sp.committed), verifiedLinks: sp.verifiedLinks, lostOrWrongTarget: sp.lostOrWrong }]; })),
          byMonth: budgetByMonth(items, budgets),
          byVendor: spendBy(items, "vendor").map((v) => ({ vendor: v.key, committed: formatMoney(v.committed), verifiedLinks: v.verifiedLinks, costPerVerifiedAllIn: formatMoney(v.costPerVerifiedAllIn) })),
        },
        pr,
        results: results ? linkResults : undefined,
        note: "Before/after is correlation: read it with the overlaps listed beside it.",
      });
    }),
  );
}
