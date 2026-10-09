// What links cost across ALL clients (docs/MCP-PARITY-PLAN.md §7): the Link spend screen as one call. Read-only.
// The sums are src/lib/placement/costs.ts's, the same module the app's Link spend view and placement_report use; money is
// summed per currency and never across currencies.
import { z } from "zod";
import { formatMoney, spendBy, spendSummary } from "../../src/lib/placement/costs.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { readTables } from "../vaultWrite.mjs";
import { guarded, json, matchProject } from "../toolkit.mjs";

const RANGE = z.enum(["month", "3m", "12m", "all"]);
const RANGE_LABEL = { month: "This month", "3m": "Last 3 months", "12m": "Last 12 months", all: "All time" };

/** The first month in a range (yyyy-mm, UTC), counting this month: the app's monthsBack. */
export function monthsBack(n, now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  d.setUTCMonth(d.getUTCMonth() - (n - 1));
  return d.toISOString().slice(0, 7);
}
export const rangeStart = (range, now) => (range === "all" ? "0000-00" : monthsBack(range === "month" ? 1 : range === "3m" ? 3 : 12, now));

const showSummary = (s) => ({
  links: s.items,
  committed: s.committed,
  paid: s.paid,
  unpaid: s.unpaid,
  verifiedNow: s.verifiedLinks,
  lostOrWrongTarget: s.lostOrWrong,
  costPerVerifiedLink: s.costPerVerifiedAllIn,
  costPerVerifiedLinkVerifiedOnly: s.costPerVerifiedOnly,
  text: `${formatMoney(s.committed)} committed, ${formatMoney(s.paid)} paid, ${s.verifiedLinks} verified now${s.costPerVerifiedAllIn ? `, ${formatMoney(s.costPerVerifiedAllIn)} per verified link` : ""}`,
});

export function registerLinkSpendTools(server) {
  server.registerTool(
    "link_spend",
    {
      title: "Link spend across all clients",
      description:
        "What links cost and what is working now, for every client at once (the app's Link spend screen): per client and per vendor, for this month, the last 3 or 12 months, or all time (by the month a link is planned for). For each: links bought, committed (ordered or later, price plus fees), paid (a paid date is recorded), unpaid, links verified now (last check found them live, dofollow, on the planned page), lost or wrong-target, and cost per verified link two ways (all-in: every committed dollar ÷ verified links; verified-only). Money is per currency, never added across currencies. Cancelled and not-yet-ordered links are not spend. Read-only; record_cost and update_link_plan_item change the numbers.",
      inputSchema: {
        range: RANGE.optional().describe("Default 3m."),
        by: z.enum(["client", "vendor", "both"]).optional().describe("Default both."),
        project: z.string().optional().describe("Only this client (its vendors, its months). Omit for the fleet."),
      },
    },
    guarded(async ({ range = "3m", by = "both", project }) => {
      const { tables } = await readTables(["linkPlanItem", "project"]);
      const projects = tables.project || [];
      const one = project ? matchProject(projects, project) : null;
      const from = rangeStart(range);
      const live = new Map(projects.map((p) => [p.id, p]));
      const items = (tables.linkPlanItem || []).filter((i) => i.month >= from && live.has(i.projectId) && (!one || i.projectId === one.id));
      const row = (r, extra) => ({ ...extra, ...showSummary(r) });
      const clients = by === "vendor" ? undefined : spendBy(items, "project").map((r) => row(r, { client: { id: r.key, name: live.get(r.key)?.name ?? r.key, domain: projectDomain(live.get(r.key) ?? {}) ?? null } }));
      const vendors = by === "client" ? undefined : spendBy(items, "vendor").map((r) => row(r, { vendor: r.key }));
      return json({
        range: { name: range, label: RANGE_LABEL[range], fromMonth: range === "all" ? null : from, throughMonth: new Date().toISOString().slice(0, 7), basis: "the month each link is planned for" },
        scope: one ? { client: one.name } : { clients: "all" },
        totals: showSummary(spendSummary(items)),
        ...(clients ? { byClient: clients } : {}),
        ...(vendors ? { byVendor: vendors } : {}),
        source: "the Link Plan (linkPlanItem rows): price + fees on links ordered or later. Totals in each currency; nothing is converted.",
      });
    }),
  );
}
