import {packageCall} from './clientPackages.mjs';
// Link Marketplace (vendors) and the link plan (links bought per client per
// month, against a budget), plus checking that a bought link is really there.
import { z } from "zod";
import { liveAtPatch, linkLiveAnnotation, isoDay } from "../../src/lib/placement/results.ts";
import { LINK_PLAN_STATUSES, PLANNED_PLACEMENTS, PLAN_ANCHOR_TYPES, linkBudgetId, linkPlanItemId, linkPlanTotals } from "../../src/lib/linkplan/model.ts";
import { vendorPriceFill } from "../../src/lib/linkplan/fromVendor.ts";
import { POINTS_TO, POINTS_TO_LABEL, hasOwnListing, listingTargetUrl, matchOwnListing, ownListingOf, parseListingUrl, pointsToCounts, pointsToOf } from "../../src/lib/linkplan/gbpListing.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { vendorIsUntagged, vendorNeedsData } from "../../src/lib/marketplace/types.ts";
import { loadFromVault } from "../vaultSource.mjs";
import { anchorClassifier, linksWithQuarantine } from "../anchors.mjs";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { assertTrackingReady } from "../onboardingLock.mjs";
import { CURSOR, DEDUPE, DRY_RUN, EVIDENCE, MONTH, PAGE_SIZE, PROJECT, allProjects, guarded, json, matchProject, paginate, projectRef, refuseTrashed, resolveProject, writeReport } from "../toolkit.mjs";
import { pageKey } from "./rank.mjs";
import { placementFetch } from "../placementFetch.mjs";
import { anchorMatch, checkPlacement, decodeEntities, extractLinks } from "../../src/lib/placement/checkPlacement.ts";
import { MAX_EXACT_PER_MONTH, MAX_EXACT_SHARE, SHARE_RULE_FROM } from "../../src/lib/placement/checks.ts";
import { planPressure } from "../../src/lib/placement/kit.ts";
import { pageAnchorStats } from "./placement.mjs";

const VENDOR_STATUS = z.enum(["available", "shortlisted", "contacted", "purchased", "rejected"]);
const PLAN_STATUS = z.enum(LINK_PLAN_STATUSES);
const ANCHOR_TYPE = z.enum(PLAN_ANCHOR_TYPES);
const POINTS_TO_ENUM = z.enum(POINTS_TO).describe("What the link points to: website (a page of the client's site), listing (the client's own Google listing, filled from Client → Location) or both. Items made before this field existed are website links.");
const PLANNED_PLACEMENT = z.enum(PLANNED_PLACEMENTS).describe("Where on the page the link is planned to sit (contract §15.2): article, sidebar, footer, author-bio or other. LinkMap reads it with the article.");
const DAY_MS = 86_400_000;
/** Plan statuses whose link is (or will be) on the page, for anchor-mix purposes. */
const COUNTING = ["planned", "ordered", "live", "verified"];

// --- vendors -------------------------------------------------------------------

/** A vendor's numbers, preferring a live Ahrefs check over an import, with how old each is. */
export function vendorView(v, flags, now = Date.now()) {
  const dr = v.liveDomainRating ?? v.importDomainRating ?? null;
  const drAt = v.liveDomainRating != null ? v.liveDrCheckedAt : v.importMetricsAt;
  const traffic = v.liveTraffic ?? v.importTraffic ?? null;
  const trafficAt = v.liveTraffic != null ? v.liveTrafficCheckedAt : v.importMetricsAt;
  const priceAt = v.lastLinkDetectiveCheckAt ?? null;
  const newest = Math.max(drAt ?? 0, trafficAt ?? 0, priceAt ?? 0) || null;
  const flag = flags.get(normalizeDomain(v.domain) ?? v.domain);
  const warnings = [];
  if (v.dnsError) warnings.push("dns-error");
  if (flag === "spam") warnings.push("domain marked spam");
  if (v.status === "rejected") warnings.push("rejected");
  return {
    id: v.id,
    domain: v.domain,
    status: v.status,
    price: v.minPrice ?? v.avgPrice ?? null,
    priceMedian: v.medianPrice ?? null,
    sellers: v.sellersCount ?? null,
    dr,
    traffic,
    refDomains: v.refDomains ?? null,
    topCountry: v.topTrafficCountry ?? null,
    googleNews: !!v.googleNews,
    tags: v.tags ?? [],
    needsData: vendorNeedsData(v),
    untagged: vendorIsUntagged(v),
    metricsAgeDays: newest ? Math.floor((now - newest) / DAY_MS) : null,
    metricsCheckedAt: { dr: drAt ? new Date(drAt).toISOString() : null, traffic: trafficAt ? new Date(trafficAt).toISOString() : null, price: priceAt ? new Date(priceAt).toISOString() : null },
    warnings,
    notes: v.notes ?? null,
  };
}

export async function vendorTables() {
  const { tables } = await readTables(["linkVendor", "domainFlag"]);
  const flags = new Map((tables.domainFlag || []).map((f) => [String(f.id).toLowerCase(), f.flag]));
  return { vendors: tables.linkVendor || [], flags };
}

export function findVendor(vendors, q) {
  const dom = normalizeDomain(q);
  const v = vendors.find((x) => x.id === q) ?? (dom ? vendors.find((x) => normalizeDomain(x.domain) === dom) : null);
  if (!v) throw new Error(`No vendor "${q}" in the Link Marketplace.`);
  return v;
}

/**
 * The site a planned link is on: a Marketplace vendor (its id and price), or, like the app, any other site by its domain alone (a
 * link-gap site, a site found by hand). Only something that is neither a vendor nor a domain is refused.
 */
function planVendor(vendors, q) {
  const dom = normalizeDomain(q);
  const v = vendors.find((x) => x.id === q) ?? (dom ? vendors.find((x) => normalizeDomain(x.domain) === dom) : null);
  if (v) return { vendorId: v.id, vendorDomain: v.domain, vendor: v };
  if (dom && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)) return { vendorId: undefined, vendorDomain: dom, vendor: null };
  throw new Error(`"${q}" is neither a vendor in the Link Marketplace nor a web address (e.g. example.com).`);
}

// --- placement check: moved to src/lib/placement/checkPlacement.ts (shared with the server's weekly re-check) ---
export { anchorMatch, checkPlacement, decodeEntities, extractLinks };

// --- link plan -------------------------------------------------------------------

export const showPlanItem = (i) => ({
  id: i.id,
  month: i.month,
  status: i.status,
  pointsTo: pointsToOf(i),
  targetPage: i.targetPage,
  anchorType: i.anchorType,
  anchorText: i.anchorText ?? null,
  plannedPlacement: i.plannedPlacement ?? null,
  vendor: i.vendorDomain ?? null,
  vendorId: i.vendorId ?? null,
  price: i.price ?? null,
  fees: i.fees ?? null,
  currency: i.currency ?? null,
  paidAt: i.paidAt ?? null,
  invoiceRef: i.invoiceRef ?? null,
  hasInvoiceFile: !!i.invoice,
  liveUrl: i.liveUrl ?? null,
  verifiedAt: i.verifiedAt ? new Date(i.verifiedAt).toISOString() : null,
  lastCheck: i.lastCheck ?? null,
  workItemId: i.workItemId ?? null,
  notes: i.notes ?? null,
  createdBy: i.createdBy ?? "operator",
});

/**
 * The "link went live" annotation. An insert, so writing it twice changes
 * nothing (its id is fixed per item); a put when the live date was corrected.
 */
function withLiveAnnotation(ops, item, now, { replace = false } = {}) {
  const a = linkLiveAnnotation(item, CLAUDE, now);
  return a ? [...ops, { op: replace ? "put" : "insert", table: "annotation", row: a }] : ops;
}

async function budgetedWrite(tables,mutate,{dryRun}){
 const preview=await writeTables(tables,mutate,{dryRun:true});const change=preview.changes.find(c=>c.table==='linkPlanItem');
 const packageBudget=await packageCall('/api/client-package/budget',{client:change.after.projectId,month:change.after.month,candidate:change.after});
 // A move to another month: the month it leaves is re-checked too, without the link (a cancelled copy takes it out of that month's sum).
 const moved=!!change.before&&change.before.month!==change.after.month;
 const packageBudgetFrom=moved?await packageCall('/api/client-package/budget',{client:change.before.projectId,month:change.before.month,candidate:{...change.before,status:'cancelled'}}):undefined;
 const increased=!change.before||['price','fees','currency','month','projectId'].some(k=>change.before[k]!==change.after[k])||change.after.status==='ordered'&&change.before.status!=='ordered';
 if(!dryRun&&packageBudget.hardBlocked&&increased)throw Error(packageBudget.warnings.join(' '));
 return {...(dryRun?preview:await writeTables(tables,mutate,{dryRun:false})),packageBudget,...(moved?{packageBudgetFrom}:{})};
}

/**
 * The Link Plan budget of both months a link moved between, read back as the plan stands once the move is made (dry run or not): what is planned and
 * committed in each month, the month's own budget, and what is left. Null for a month when nothing moved.
 */
export function moveBudgets(items, budgets, before, after) {
  if (!before || before.month === after.month) return null;
  const view = (month) => {
    const mi = items.filter((i) => i.projectId === after.projectId && i.month === month && i.id !== after.id).concat(after.month === month ? [after] : []);
    const budget = budgets.find((b) => b.id === linkBudgetId(after.projectId, month));
    const cur = budget?.currency;
    const totals = linkPlanTotals(mi, cur);
    return {
      month,
      links: totals.items,
      plannedTotal: totals.planned,
      committed: totals.committed,
      budget: budget ? { amount: budget.amount, currency: budget.currency } : null,
      remaining: budget ? +(budget.amount - totals.committed).toFixed(2) : null,
      overBudget: budget ? totals.planned > budget.amount : false,
      byPointsTo: totals.byPointsTo,
    };
  };
  return { from: view(before.month), to: view(after.month) };
}

/** The listing side of a new or changed link: refuses when the client has no listing saved, or the address given is not the client's own. */
function listingTarget(p, given) {
  const own = ownListingOf(p);
  if (!hasOwnListing(own)) throw new Error(`${p.name} has no Google listing saved: add its Maps link (or confirm its shop pin) in Client → Location first.`);
  if (given) {
    const g = parseListingUrl(given);
    if (!g.isListing) throw new Error("That is not a Google listing address. Leave targetPage out for a Google listing link: it is filled from the client's saved listing.");
    if (!g.needsResolve && !matchOwnListing(g.ids, own.ids)) throw new Error(`That Google listing is not ${p.name}'s own saved listing. A listing link always points to the client's own listing: leave targetPage out.`);
  }
  return { own, url: listingTargetUrl(own) };
}
/** What a check found, in a sentence, by what the link was planned to point to. */
export function checkSaid(check, item) {
  const kind = pointsToOf(item);
  const both = check.pointsTo === "both" ? ` Website link: ${check.site?.found ? (check.site.ok ? "yes" : "yes, but not the planned page or not dofollow") : "no"}. Google listing link: ${check.listing?.found ? "yes" : "no"}.` : "";
  const other = check.listing?.otherBusiness?.length ? ` FLAGGED: the page also links to ${check.listing.otherBusiness.length} Google listing${check.listing.otherBusiness.length === 1 ? "" : "s"} of another business.` : "";
  if (check.outcome === "unreachable") return `the page could not be fetched (${check.error}); status left as it was`;
  if (kind === "listing") return (check.outcome === "verified" ? `the page links to the client's own Google listing (matched on ${check.listing?.matchedBy})` : check.listing?.note ? check.listing.note : "no link to the client's own Google listing on that page") + other;
  if (kind === "both") return (check.outcome === "verified" ? "the page links to the planned page, dofollow, and to the client's own Google listing" : check.outcome === "lost" ? "no link to the client's site or to its Google listing on that page" : "only one of the two planned links is on that page") + both + other;
  return ({
    verified: "the page links to the target page, dofollow",
    "wrong-target": `the page links to the client, but to ${check.resolvedUrl ?? check.linkUrl}, not ${item?.targetPage}`,
    lost: check.found ? `the only link to the client is ${check.rel}` : "no link to the client on that page",
  }[check.outcome] ?? "") + (check.detected?.listing ? ` (it also links to the client's own Google listing: this link could be tagged ${check.detected.suggestedPointsTo})` : "") + other;
}

export function registerMarketplaceTools(server) {
  server.registerTool(
    "list_vendors",
    {
      title: "List link vendors",
      description:
        "Search the Link Marketplace directory. Filters: tag (topical category), untagged, needsData (no price on file), DR / traffic / price ranges, status, metrics freshness, country, domain contains. Rejected vendors are hidden unless status asks for them. Each vendor carries price, DR, traffic, tags, how old its metrics are, and warnings (DNS error, domain marked spam). Paged.",
      inputSchema: {
        tag: z.union([z.string(), z.array(z.string())]).optional().describe("Matches ANY of the tags (case-insensitive)."),
        status: z.union([VENDOR_STATUS, z.array(VENDOR_STATUS)]).optional(),
        minDr: z.number().optional(),
        maxDr: z.number().optional(),
        minTraffic: z.number().optional(),
        maxTraffic: z.number().optional(),
        minPrice: z.number().optional(),
        maxPrice: z.number().optional(),
        pricedOnly: z.boolean().optional().describe("Only vendors with a price on file."),
        needsData: z.boolean().optional().describe("true: no price on file (min or avg), as the Marketplace's Needs data badge; false: has a price."),
        untagged: z.boolean().optional().describe("true: no tags; false: has at least one."),
        maxMetricsAgeDays: z.number().int().optional().describe("Only vendors whose newest metric is at most this old."),
        country: z.string().optional().describe("Top traffic country, e.g. US."),
        domainContains: z.string().optional(),
        sort: z.enum(["dr", "traffic", "price", "value"]).optional().describe("value = DR per dollar. Default dr."),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async (a) => {
      const { vendors, flags } = await vendorTables();
      const tags = a.tag ? [a.tag].flat().map((t) => t.toLowerCase()) : null;
      const statuses = a.status ? [a.status].flat() : null;
      const rows = vendors
        .filter((v) => (statuses ? statuses.includes(v.status) : v.status !== "rejected"))
        .map((v) => vendorView(v, flags))
        .filter((v) => !tags || v.tags.some((t) => tags.includes(t.toLowerCase())))
        .filter((v) => a.minDr === undefined || (v.dr ?? -1) >= a.minDr)
        .filter((v) => a.maxDr === undefined || (v.dr != null && v.dr <= a.maxDr))
        .filter((v) => a.minTraffic === undefined || (v.traffic ?? -1) >= a.minTraffic)
        .filter((v) => a.maxTraffic === undefined || (v.traffic != null && v.traffic <= a.maxTraffic))
        .filter((v) => a.minPrice === undefined || (v.price ?? -1) >= a.minPrice)
        .filter((v) => a.maxPrice === undefined || (v.price != null && v.price <= a.maxPrice))
        .filter((v) => !a.pricedOnly || v.price != null)
        .filter((v) => a.needsData === undefined || v.needsData === a.needsData)
        .filter((v) => a.untagged === undefined || v.untagged === a.untagged)
        .filter((v) => a.maxMetricsAgeDays === undefined || (v.metricsAgeDays != null && v.metricsAgeDays <= a.maxMetricsAgeDays))
        .filter((v) => !a.country || (v.topCountry || "").toLowerCase() === a.country.toLowerCase())
        .filter((v) => !a.domainContains || v.domain.includes(a.domainContains.toLowerCase()));
      const val = (v) => (v.dr != null && v.price ? v.dr / v.price : -1);
      const sorters = { dr: (x, y) => (y.dr ?? -1) - (x.dr ?? -1), traffic: (x, y) => (y.traffic ?? -1) - (x.traffic ?? -1), price: (x, y) => (x.price ?? Infinity) - (y.price ?? Infinity), value: (x, y) => val(y) - val(x) };
      rows.sort(sorters[a.sort ?? "dr"]);
      return json({ directory: vendors.length, ...paginate(rows, a.cursor, a.pageSize), note: "Dofollow and language are not recorded per vendor in RankLens." });
    }),
  );

  server.registerTool(
    "vendor_detail",
    {
      title: "Vendor detail",
      description: "One Link Marketplace vendor (by id or domain): metrics with dates, sellers/contacts, tags, notes, and every link plan item that used it.",
      inputSchema: { vendor: z.string().describe("Vendor id or domain.") },
    },
    guarded(async ({ vendor }) => {
      const { vendors, flags } = await vendorTables();
      const v = findVendor(vendors, vendor);
      const { tables } = await readTables(["linkPlanItem"]);
      const used = (tables.linkPlanItem || []).filter((i) => i.vendorId === v.id || normalizeDomain(i.vendorDomain) === normalizeDomain(v.domain));
      return json({
        ...vendorView(v, flags),
        contacts: (v.contacts || []).map((c) => ({ label: c.label ?? null, email: c.email ?? null, url: c.url ?? null, price: c.price ?? null, badge: c.badge ?? null })),
        backlinks: v.backlinksCount ?? null,
        keywords: v.keywordsCount ?? null,
        source: v.source,
        linkPlanItems: used.map(showPlanItem),
      });
    }),
  );

  server.registerTool(
    "update_vendor_status",
    {
      title: "Update a vendor's status",
      description: "Set a Link Marketplace vendor's status (available, shortlisted, contacted, purchased, rejected) with an optional note appended to its notes. Paid metrics on the row are never touched.",
      inputSchema: { vendor: z.string(), status: VENDOR_STATUS, note: z.string().max(1000).optional(), dryRun: DRY_RUN },
    },
    guarded(async ({ vendor, status, note, dryRun }) => {
      const out = await writeTables(
        ["linkVendor"],
        (t) => {
          const v = findVendor(t.linkVendor || [], vendor);
          const { now, today } = clock();
          const notes = note ? `${v.notes ? `${v.notes}\n` : ""}${today} (Claude): ${note}` : v.notes;
          return { ops: [{ op: "put", table: "linkVendor", row: { ...v, status, notes, updatedAt: now } }] };
        },
        { dryRun },
      );
      const after = out.changes[0].after;
      return json({ ...writeReport(`${dryRun ? `Would set ${after.domain} to` : `${after.domain} is now`} ${after.status}.`, { ...out, changes: out.changes.map((c) => ({ ...c, before: pick(c.before), after: pick(c.after) })) }) });
    }),
  );

  const PLAN_FIELDS = {
    pointsTo: POINTS_TO_ENUM,
    targetPage: z.string().min(1).max(2000).optional().describe("The website page. Required for website and both; leave it out for a Google listing link (it is the client's own saved listing)."),
    anchorType: ANCHOR_TYPE,
    anchorText: z.string().max(300).optional(),
    plannedPlacement: PLANNED_PLACEMENT.optional(),
    vendor: z.string().optional().describe("A Link Marketplace vendor (id or domain), or any site's domain (e.g. a link_gap site): kept as the domain, with no vendor price."),
    price: z.number().min(0).optional().describe("Default: the Marketplace vendor's price on file (its lowest, else its average, in the vendor's currency). The answer's priceFrom and notes say where the price came from."),
    currency: z.string().max(8).optional().describe("Default USD."),
    status: PLAN_STATUS.optional().describe("Default planned."),
    liveUrl: z.string().max(2000).optional(),
    workItemId: z.string().optional().describe("Link to an existing work item."),
    createWorkItem: z.boolean().optional().describe("Also create a Paid placement work item for the month and link it."),
    notes: z.string().max(4000).optional(),
    evidence: EVIDENCE,
    dedupeKey: DEDUPE,
  };

  server.registerTool(
    "create_link_plan_item",
    {
      title: "Plan a link",
      description:
        "Plan a link for a client and month: what it points to (pointsTo: website, listing or both), target page (a website page; a Google listing link needs none), anchor type and text, vendor, price, status. Optionally creates and links a Work Plan item. Idempotent with dedupeKey. TRACKING FIRST: refused with \"Tracking isn't ready for <client>: missing X, Y\" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app.",
      inputSchema: { project: PROJECT, month: MONTH, ...PLAN_FIELDS, dryRun: DRY_RUN },
    },
    guarded(async ({ project, month, dryRun, vendor, createWorkItem, ...a }) => {
      const p = await resolveProject(project);
      await assertTrackingReady(p);
      // What it points to: a listing link takes the client's own saved listing as its target; website and both need a page.
      if (a.pointsTo !== "listing" && !a.targetPage) throw new Error(`A ${POINTS_TO_LABEL[a.pointsTo].toLowerCase()} link needs targetPage (the website page).`);
      if (a.pointsTo !== "website") {
        const lt = listingTarget(p, a.pointsTo === "listing" ? a.targetPage : undefined);
        if (a.pointsTo === "listing") a.targetPage = lt.url;
      }
      // Where the price came from (given, the vendor's price on file, or none), and any warning about the vendor, for the answer.
      let fill = null;
      let vendorWarning = null;
      const out = await budgetedWrite(
        ["linkPlanItem", "linkVendor", "workItem", "annotation"],
        (t) => {
          const prior = a.dedupeKey && (t.linkPlanItem || []).find((i) => i.projectId === p.id && i.dedupeKey === a.dedupeKey);
          if (prior) return { ops: [{ op: "insert", table: "linkPlanItem", row: prior }] };
          const site = vendor ? planVendor(t.linkVendor || [], vendor) : null;
          const v = site?.vendor ?? null;
          const { now } = clock();
          fill = vendorPriceFill(v, { price: a.price, currency: a.currency });
          vendorWarning = v?.status === "rejected" ? `${v.domain} is Rejected in the Link Marketplace.` : null;
          const id = linkPlanItemId(p.id, a.dedupeKey, randomId);
          const ops = [];
          let workItemId = a.workItemId;
          if (workItemId && !(t.workItem || []).some((w) => w.id === workItemId && w.projectId === p.id)) throw new Error(`No work item ${workItemId} for ${p.name}.`);
          if (!workItemId && createWorkItem) {
            workItemId = `wi|claude|${p.id}|lp:${id}`;
            ops.push({
              op: "insert",
              table: "workItem",
              row: { id: workItemId, projectId: p.id, area: "offpage", kind: a.pointsTo === "listing" ? "gbp-links" : "link-purchase", title: a.pointsTo === "listing" ? `Google listing link${site ? ` (${site.vendorDomain})` : ""}` : `Paid placement → ${a.targetPage}${site ? ` (${site.vendorDomain})` : ""}`, subjectKind: "domain", subjectValue: site?.vendorDomain, status: "planned", priority: "medium", plannedFor: month, createdBy: CLAUDE, updatedBy: CLAUDE, evidence: a.evidence, createdAt: now, updatedAt: now },
            });
          }
          const row = {
            id,
            projectId: p.id,
            month,
            pointsTo: a.pointsTo,
            targetPage: a.targetPage,
            anchorType: a.anchorType,
            anchorText: a.anchorText,
            ...(a.plannedPlacement ? { plannedPlacement: a.plannedPlacement } : {}),
            vendorId: site?.vendorId,
            vendorDomain: site?.vendorDomain,
            price: fill.price,
            // A price filled in from the vendor comes in the vendor's own currency; one that was given in the one given with it (default USD).
            currency: fill.currency,
            status: a.status ?? "planned",
            liveUrl: a.liveUrl,
            workItemId,
            notes: a.notes,
            evidence: a.evidence,
            dedupeKey: a.dedupeKey,
            createdBy: CLAUDE,
            updatedBy: CLAUDE,
            createdAt: now,
            updatedAt: now,
          };
          Object.assign(row, liveAtPatch(null, row, isoDay(now)));
          ops.unshift({ op: "insert", table: "linkPlanItem", row });
          return { ops: withLiveAnnotation(ops, row, now) };
        },
        { dryRun },
      );
      const ch = out.changes.find((c) => c.table === "linkPlanItem");
      const packageBudget=out.packageBudget;
      const offMarket = ch.status !== "exists" && ch.after.vendorDomain && !ch.after.vendorId;
      const fresh = ch.status !== "exists" && fill;
      const notes = [
        ...(offMarket ? [`${ch.after.vendorDomain} is not in the Link Marketplace: kept as the site's domain, with no vendor price.`] : []),
        ...(fresh && fill.note ? [fill.note] : []),
        ...(fresh && vendorWarning ? [vendorWarning] : []),
      ];
      return json({
        project: projectRef(p),
        ...writeReport(ch.status === "exists" ? "Already planned (same dedupeKey)." : dryRun ? "Would plan the link." : "Link planned.", out),
        item: showPlanItem(ch.after),packageBudget,
        // Where the price came from: given (by you), marketplace (the vendor's price on file) or none.
        ...(fresh ? { priceFrom: fill.from } : {}),
        ...(notes.length ? { notes } : {}),
      });
    }),
  );

  server.registerTool(
    "update_link_plan_item",
    {
      title: "Update a planned link",
      description: "Change a planned link's status (planned, ordered, live, verified, lost, cancelled), live URL, price, anchor, planned placement (article, sidebar, footer, author-bio, other), vendor (a Marketplace vendor or any site's domain), notes, what it points to (pointsTo: website, listing, both), its MONTH (month: yyyy-mm, to move it to another month) or its work item (workItemId; null unlinks it). Moving a link to another month: dry run first (dryRun: true), read the item back, and the answer re-checks the budget of BOTH months (packageBudget for the new month, packageBudgetFrom for the one it leaves, and monthBudgets with what each month has planned, committed and left). Never deleted: cancel instead.",
      inputSchema: {
        id: z.string(),
        vendor: z.string().max(300).optional().describe("A Marketplace vendor (id or domain), or any site's domain (kept as the domain, like the app)."),
        status: PLAN_STATUS.optional(),
        month: MONTH.optional().describe("Move the link to this month (yyyy-mm). Its price counts against that month's budget from then on; the month it leaves gets it back."),
        workItemId: z.string().nullable().optional().describe("Link the planned link to this work item (it must be the same client's). null unlinks it."),
        pointsTo: POINTS_TO_ENUM.optional().describe("Change what the link points to. Listing and both need the client's own Google listing saved (Client → Location); a listing link's target becomes that listing."),
        liveUrl: z.string().max(2000).optional(),
        price: z.number().min(0).optional(),
        anchorType: ANCHOR_TYPE.optional(),
        anchorText: z.string().max(300).optional(),
        plannedPlacement: PLANNED_PLACEMENT.nullable().optional().describe("null clears it (not decided)."),
        targetPage: z.string().max(2000).optional(),
        notes: z.string().max(4000).optional(),
        liveAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("The day it went live, when known and not today (a link recorded after the fact). Otherwise set the first time the status becomes live or verified."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, dryRun, vendor, ...patch }) => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      const projects = await allProjects();
      const out = await budgetedWrite(
        ["linkPlanItem", "linkVendor", "annotation", "workItem"],
        (t) => {
          const cur = (t.linkPlanItem || []).find((i) => i.id === id);
          if (!cur) throw new Error(`No planned link with id ${id}.`);
          const { now } = clock();
          const site = vendor ? planVendor(t.linkVendor || [], vendor) : null;
          const row = { ...cur, ...clean, ...(site ? { vendorId: site.vendorId, vendorDomain: site.vendorDomain } : {}), updatedBy: CLAUDE, updatedAt: now };
          if (row.plannedPlacement === null) delete row.plannedPlacement;
          // Another work item: the same client's, or none.
          if (clean.workItemId === null) delete row.workItemId;
          else if (clean.workItemId && !(t.workItem || []).some((w) => w.id === clean.workItemId && w.projectId === cur.projectId)) throw new Error(`No work item ${clean.workItemId} for this link's client.`);
          // What it points to. A listing link's target is the client's own saved listing; leaving listing takes a website page.
          const was = pointsToOf(cur);
          const now_ = clean.pointsTo ?? was;
          if (clean.pointsTo || (clean.targetPage && now_ !== "website")) {
            const pr = projects.find((x) => x.id === cur.projectId);
            if (!pr) throw new Error("The link's client was not found.");
            if (now_ !== "website") {
              const lt = listingTarget(pr, now_ === "listing" ? clean.targetPage : undefined);
              if (now_ === "listing") row.targetPage = lt.url;
            }
            if (now_ !== "listing" && was === "listing" && !clean.targetPage) throw new Error("This link pointed to the Google listing: give the website page (targetPage) it should point to now.");
          }
          // Its live date the first time it goes live (or the day given), and that date on the client's timeline.
          if (!clean.liveAt) Object.assign(row, liveAtPatch(cur, row, isoDay(now)));
          return { ops: withLiveAnnotation([{ op: "put", table: "linkPlanItem", row }], row, now, { replace: !!clean.liveAt }) };
        },
        { dryRun },
      );
      // Ordering with no placement kit is allowed (vendor-written links exist) but worth saying (round 7, S3).
      const change = out.changes.find((c) => c.table === "linkPlanItem");
      const after = change.after;
      const packageBudget=out.packageBudget;
      const ordering = ["ordered", "live", "verified"].includes(after.status) && !["ordered", "live", "verified", "wrong-target", "lost"].includes(change.before?.status);
      const hasKit = ordering ? ((await readTables(["placementKit"])).tables.placementKit || []).some((k) => k.linkPlanItemId === after.id) : true;
      // A move: both months' budgets, read back as the plan stands with the link moved.
      const moved = change.before && change.before.month !== after.month;
      const monthBudgets = moved ? (({ tables }) => moveBudgets(tables.linkPlanItem || [], tables.linkBudget || [], change.before, after))(await readTables(["linkPlanItem", "linkBudget"])) : null;
      const said = moved ? `${dryRun ? "Would move" : "Moved"} the planned link from ${change.before.month} to ${after.month}` : `${dryRun ? "Would set the planned link to" : "Planned link is now"} ${after.status}`;
      return json({
        ...writeReport(`${said}${moved ? ` (it is ${after.status})` : ""}.`, out),
        item: showPlanItem(after),packageBudget,
        ...(moved ? { movedFrom: change.before.month, packageBudgetFrom: out.packageBudgetFrom, monthBudgets } : {}),
        ...(hasKit ? {} : { warnings: ["No placement kit: no author, copy or checks on record for this link."] }),
      });
    }),
  );

  server.registerTool(
    "link_plan",
    {
      title: "Link plan",
      description: "A client's planned and bought links for a month (or every month), with the month's budget, what each link points to (pointsTo) and the split counts, what is committed (ordered or later) and what is left. Each link carries its price, fees, paid date, invoice reference and its placement kit's status (get_placement_kit reads the kit).",
      inputSchema: { project: PROJECT, month: MONTH.optional(), includeCancelled: z.boolean().optional(), pointsTo: POINTS_TO_ENUM.optional().describe("Only links that point to this: website, listing (the client's Google listing) or both. The month's budget and counts stay the whole month's; `byPointsTo` splits the counts and `shown` says how many rows the filter kept.") },
    },
    guarded(async ({ project, month, includeCancelled, pointsTo }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["linkPlanItem", "linkBudget", "placementKit"]);
      const kits = new Map((tables.placementKit || []).filter((k) => k.projectId === p.id).map((k) => [k.linkPlanItemId, k]));
      const items = (tables.linkPlanItem || []).filter((i) => i.projectId === p.id && (!month || i.month === month));
      const months = month ? [month] : [...new Set(items.map((i) => i.month))].sort();
      const perMonth = months.map((m) => {
        const mi = items.filter((i) => i.month === m);
        const budget = (tables.linkBudget || []).find((b) => b.id === linkBudgetId(p.id, m));
        const totals = linkPlanTotals(mi);
        return {
          month: m,
          budget: budget ? { amount: budget.amount, currency: budget.currency } : null,
          committed: totals.committed,
          plannedTotal: totals.planned,
          remaining: budget ? +(budget.amount - totals.committed).toFixed(2) : null,
          overBudget: budget ? totals.planned > budget.amount : false,
          byStatus: totals.byStatus,
          // FIX 16: links not cancelled, by what they point to (Google listing / Website / Both).
          byPointsTo: totals.byPointsTo,
          ...(pointsTo ? { shown: mi.filter((i) => (includeCancelled || i.status !== "cancelled") && pointsToOf(i) === pointsTo).length, pointsTo } : {}),
          items: mi.filter((i) => (includeCancelled || i.status !== "cancelled") && (!pointsTo || pointsToOf(i) === pointsTo)).map((i) => ({ ...showPlanItem(i), kit: kits.has(i.id) ? { id: kits.get(i.id).id, status: kits.get(i.id).status, checkedAt: kits.get(i.id).checkedAt ? new Date(kits.get(i.id).checkedAt).toISOString() : null } : null })),
        };
      });
      return json({ project: projectRef(p), months: perMonth });
    }),
  );

  server.registerTool(
    "set_link_budget",
    {
      title: "Set a link budget",
      description: "Set a client's link budget for a month (replaces any budget already set for that month).",
      inputSchema: { project: PROJECT, month: MONTH, amount: z.number().min(0), currency: z.string().max(8).optional().describe("Default USD."), notes: z.string().max(1000).optional(), dryRun: DRY_RUN },
    },
    guarded(async ({ project, month, amount, currency, notes, dryRun }) => {
      const p = await resolveProject(project);
      const out = await writeTables(
        ["linkBudget"],
        (t) => {
          const id = linkBudgetId(p.id, month);
          const cur = (t.linkBudget || []).find((b) => b.id === id);
          const { now } = clock();
          const row = { ...(cur ?? { id, projectId: p.id, month, createdAt: now, createdBy: CLAUDE }), amount, currency: currency ?? cur?.currency ?? "USD", notes: notes ?? cur?.notes, updatedAt: now, updatedBy: CLAUDE };
          return { ops: [{ op: "put", table: "linkBudget", row }] };
        },
        { dryRun },
      );
      return json({ project: projectRef(p), ...writeReport(`${dryRun ? "Would set the" : "Set the"} ${month} budget to ${amount} ${currency ?? "USD"}.`, out) });
    }),
  );

  server.registerTool(
    "verify_link_placement",
    {
      title: "Verify a link placement",
      description:
        "Fetch a live URL and check its link to the client: HTTP status, the link's rel (dofollow / nofollow / ugc / sponsored, including a page-level robots nofollow), where it lands after redirects, and its anchor compared with the planned one (anchorMatch). With planItemId (or a plan item whose liveUrl matches) the result is saved on it and the status set to verified (dofollow, reaches the planned target page), wrong-target (dofollow to the client, but another page) or lost (missing, or not dofollow). An unreachable page changes nothing.",
      inputSchema: {
        liveUrl: z.string().url(),
        project: PROJECT.optional().describe("Needed when no plan item is given."),
        planItemId: z.string().optional(),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ liveUrl, project, planItemId, dryRun }) => {
      const { tables } = await readTables(["linkPlanItem"]);
      const scoped = project ? await resolveProject(project) : null;
      const item = planItemId
        ? (tables.linkPlanItem || []).find((i) => i.id === planItemId)
        : (tables.linkPlanItem || []).find((i) => i.liveUrl && pageKey(i.liveUrl) === pageKey(liveUrl) && (!scoped || i.projectId === scoped.id));
      if (planItemId && !item) throw new Error(`No planned link with id ${planItemId}.`);
      const p = item ? refuseTrashed(matchProject(await allProjects(), item.projectId)) : scoped;
      if (!p) throw new Error("Pass project or planItemId so the client's domain is known.");
      const domain = projectDomain(p);
      if (!domain) throw new Error(`${p.name} has no domain on file.`);
      const check = await checkPlacement(liveUrl, domain, { targetPage: item?.targetPage, anchorText: item?.anchorText, pointsTo: pointsToOf(item), ownListing: ownListingOf(p), fetchImpl: placementFetch() });
      if (!item) return json({ project: projectRef(p), liveUrl, check, saved: false, note: "No plan item matched; nothing was saved." });
      const out = await writeTables(
        ["linkPlanItem", "annotation"],
        (t) => {
          const cur = (t.linkPlanItem || []).find((i) => i.id === item.id);
          // An unreachable page proves nothing either way: the status stays.
          const status = check.outcome === "unreachable" ? cur.status : check.outcome;
          const { now } = clock();
          const row = { ...cur, liveUrl, lastCheck: check, status, updatedBy: CLAUDE, updatedAt: now };
          if (check.outcome === "verified") row.verifiedAt = check.checkedAt;
          Object.assign(row, liveAtPatch(cur, row, isoDay(check.checkedAt ?? now)));
          return { ops: withLiveAnnotation([{ op: "put", table: "linkPlanItem", row }], row, now) };
        },
        { dryRun },
      );
      const said = checkSaid(check, item);
      return json({
        project: projectRef(p),
        liveUrl,
        check,
        ...writeReport(`${dryRun ? `Would mark it ${check.outcome === "unreachable" ? item.status : check.outcome}` : `Marked ${check.outcome === "unreachable" ? item.status : check.outcome}`}: ${said}.`, out),
        item: showPlanItem(out.changes[0].after),
      });
    }),
  );

  server.registerTool(
    "anchor_plan_check",
    {
      title: "Anchor plan check",
      description:
        "For a target page: its current anchor mix (live, non-spam backlinks, the app's classifier) plus the links planned for it, and the mix after they land. Warns as the kit check does: exact-match over the threshold (default 20%) of the page's referring domains, or, while it has fewer than 5, more than one exact-match link planned in a month.",
      inputSchema: { project: PROJECT, targetPage: z.string(), maxExactPct: z.number().min(0).max(100).optional() },
    },
    guarded(async ({ project, targetPage, maxExactPct }) => {
      const p = await resolveProject(project);
      const exp = (await loadFromVault()).find((x) => x.project.id === p.id);
      if (!exp) throw new Error(`${p.name} is not in the vault snapshot yet.`);
      const [{ links }, cls, { tables }] = await Promise.all([linksWithQuarantine(exp), anchorClassifier(exp), readTables(["linkPlanItem"])]);
      const key = pageKey(targetPage);
      const current = links.filter((l) => !l.quarantined && l.linkLive !== "lost" && pageKey(l.targetUrlKey) === key);
      const byType = {};
      const seen = new Set();
      for (const l of current) {
        const ty = cls.classify(l.anchor ?? "");
        const k = `${ty}|${l.sourceDomainKey}`;
        if (seen.has(k)) continue;
        seen.add(k);
        byType[ty] = (byType[ty] ?? 0) + 1;
      }
      // Every plan item still on its way to this page counts — planned,
      // ordered, live and verified alike — until a backlink import picks the
      // link up; from then on it is in `current` and is not counted twice.
      const imported = new Set(current.map((l) => pageKey(l.displayUrl || l.sourceUrlKey)));
      const forPage = (tables.linkPlanItem || []).filter((i) => i.projectId === p.id && pageKey(i.targetPage) === key && COUNTING.includes(i.status));
      const planned = forPage.filter((i) => !(i.liveUrl && imported.has(pageKey(i.liveUrl))));
      const alreadyImported = forPage.filter((i) => i.liveUrl && imported.has(pageKey(i.liveUrl)));
      const after = { ...byType };
      for (const i of planned) after[i.anchorType] = (after[i.anchorType] ?? 0) + 1;
      const pct = (n, d) => (d ? +((n / d) * 100).toFixed(1) : 0);
      const limit = maxExactPct ?? MAX_EXACT_SHARE * 100;
      // The share is the kit check's (lib/placement/checks.ts): referring domains linking exact over referring domains, where a
      // planned link adds a domain only when its vendor isn't linking yet and two from one vendor count once.
      const stats = await pageAnchorStats(p, targetPage);
      const pressure = planPressure(tables.linkPlanItem || [], { id: "", projectId: p.id, month: "", targetPage }, stats ?? {});
      const domainsNowK = stats?.referringDomains ?? 0;
      const exactNow = stats?.exactDomains ?? 0;
      const domainsAfter = domainsNowK + pressure.plannedNewDomains;
      const exactAfterDomains = exactNow + pressure.plannedNewExact;
      const exactAfter = pct(exactAfterDomains, domainsAfter);
      // Below SHARE_RULE_FROM referring domains the kit check counts exact-match links per month instead.
      const exactByMonth = {};
      for (const i of forPage) if (i.anchorType === "exact") exactByMonth[i.month] = (exactByMonth[i.month] ?? 0) + 1;
      const crowded = Object.entries(exactByMonth).filter(([, n]) => n > MAX_EXACT_PER_MONTH).map(([m, n]) => `${m}: ${n}`);
      const shareRule = domainsNowK >= SHARE_RULE_FROM;
      return json({
        project: projectRef(p),
        targetPage,
        current: { referringDomains: domainsNowK, exactDomains: exactNow, byType, exactPct: pct(exactNow, domainsNowK) },
        planned: planned.map(showPlanItem),
        ...(alreadyImported.length ? { plannedAlreadyInBacklinks: alreadyImported.map((i) => i.id) } : {}),
        afterPlan: { byType: after, referringDomains: domainsAfter, exactDomains: exactAfterDomains, exactPct: exactAfter },
        rule: shareRule ? `exact-match at most ${limit}% of referring domains` : `${domainsNowK} referring domains (under ${SHARE_RULE_FROM}): at most ${MAX_EXACT_PER_MONTH} exact-match link a month`,
        warning: shareRule
          ? exactAfter > limit
            ? `Exact-match would be ${exactAfter}% of this page's referring domains (${exactAfterDomains} of ${domainsAfter}, over ${limit}%). Plan branded, naked or partial anchors instead.`
            : null
          : crowded.length
            ? `More than ${MAX_EXACT_PER_MONTH} exact-match link a month planned for this page (${crowded.join(", ")}) while it has under ${SHARE_RULE_FROM} referring domains.`
            : null,
        note: "Shares are per referring domain, as the kit check counts them; byType is per referring domain and anchor type. Quarantined (spam) domains and lost links excluded.",
      });
    }),
  );
}

/** The vendor fields worth showing in a before/after (the paid metrics are untouched and noisy). */
function pick(v) {
  return v ? { id: v.id, domain: v.domain, status: v.status, notes: v.notes ?? null } : v;
}
