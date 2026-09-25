// Link Marketplace (vendors) and the link plan (links bought per client per
// month, against a budget), plus checking that a bought link is really there.
import { z } from "zod";
import { LINK_PLAN_STATUSES, PLAN_ANCHOR_TYPES, linkBudgetId, linkPlanItemId, linkPlanTotals } from "../../src/lib/linkplan/model.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { loadFromVault } from "../vaultSource.mjs";
import { anchorClassifier, linksWithQuarantine } from "../anchors.mjs";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DEDUPE, DRY_RUN, EVIDENCE, MONTH, PAGE_SIZE, PROJECT, allProjects, guarded, json, matchProject, paginate, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { pageKey } from "./rank.mjs";

const VENDOR_STATUS = z.enum(["available", "shortlisted", "contacted", "purchased", "rejected"]);
const PLAN_STATUS = z.enum(LINK_PLAN_STATUSES);
const ANCHOR_TYPE = z.enum(PLAN_ANCHOR_TYPES);
const DAY_MS = 86_400_000;

// --- vendors -------------------------------------------------------------------

/** A vendor's numbers, preferring a live Ahrefs check over an import, with how old each is. */
function vendorView(v, flags, now = Date.now()) {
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
    metricsAgeDays: newest ? Math.floor((now - newest) / DAY_MS) : null,
    metricsCheckedAt: { dr: drAt ? new Date(drAt).toISOString() : null, traffic: trafficAt ? new Date(trafficAt).toISOString() : null, price: priceAt ? new Date(priceAt).toISOString() : null },
    warnings,
    notes: v.notes ?? null,
  };
}

async function vendorTables() {
  const { tables } = await readTables(["linkVendor", "domainFlag"]);
  const flags = new Map((tables.domainFlag || []).map((f) => [String(f.id).toLowerCase(), f.flag]));
  return { vendors: tables.linkVendor || [], flags };
}

function findVendor(vendors, q) {
  const dom = normalizeDomain(q);
  const v = vendors.find((x) => x.id === q) ?? (dom ? vendors.find((x) => normalizeDomain(x.domain) === dom) : null);
  if (!v) throw new Error(`No vendor "${q}" in the Link Marketplace.`);
  return v;
}

// --- placement check -------------------------------------------------------------

/** Every <a …href…>…</a> on a page, as {href, rel, text}. Linear scan; no regex over the whole tag body. */
export function extractLinks(html) {
  const out = [];
  const lower = html.toLowerCase();
  let i = 0;
  while ((i = lower.indexOf("<a", i)) !== -1) {
    const c = lower[i + 2];
    if (c !== " " && c !== "\n" && c !== "\t" && c !== "\r") {
      i += 2;
      continue;
    }
    const end = lower.indexOf(">", i);
    if (end === -1) break;
    const tag = html.slice(i, end + 1);
    const close = lower.indexOf("</a", end);
    const inner = close === -1 ? "" : html.slice(end + 1, close);
    const attr = (name) => {
      const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
      return m ? (m[2] ?? m[3] ?? m[4] ?? "") : null;
    };
    const href = attr("href");
    if (href !== null) {
      const alt = /<img[^>]*\salt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(inner);
      const text = inner.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
      out.push({ href, rel: attr("rel") ?? "", text: text || (alt ? `[img] ${alt[2] ?? alt[3]}` : "") });
    }
    i = close === -1 ? end + 1 : close + 3;
  }
  return out;
}

function relOf(raw) {
  const r = String(raw || "").toLowerCase();
  if (/\bsponsored\b/.test(r)) return "sponsored";
  if (/\bugc\b/.test(r)) return "ugc";
  if (/\bnofollow\b/.test(r)) return "nofollow";
  return "dofollow";
}

/** Fetch a page and look for links to the client's domain. */
export async function checkPlacement(liveUrl, clientDomain, { fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const checkedAt = Date.now();
  let res;
  try {
    res = await fetchImpl(liveUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "Mozilla/5.0 (compatible; RankLens link check)", accept: "text/html,*/*" },
    });
  } catch (e) {
    return { checkedAt, statusCode: null, found: false, error: `fetch failed: ${e?.message || e}` };
  }
  const raw = await res.text().catch(() => "");
  const html = raw.slice(0, 5 * 1024 * 1024);
  const pageNofollow = /<meta[^>]+name\s*=\s*["']robots["'][^>]*content\s*=\s*["'][^"']*nofollow/i.test(html) || /nofollow/i.test(res.headers.get("x-robots-tag") || "");
  const matches = extractLinks(html).filter((l) => {
    try {
      const host = new URL(l.href, res.url || liveUrl).hostname;
      const d = normalizeDomain(host);
      return d === clientDomain || (d && d.endsWith(`.${clientDomain}`));
    } catch {
      return false;
    }
  });
  const best = matches.find((m) => relOf(m.rel) === "dofollow") ?? matches[0];
  return {
    checkedAt,
    statusCode: res.status,
    finalUrl: res.url && res.url !== liveUrl ? res.url : undefined,
    found: !!best,
    ...(best
      ? { linkUrl: new URL(best.href, res.url || liveUrl).href, rel: pageNofollow ? "nofollow" : relOf(best.rel), relRaw: best.rel || undefined, anchor: best.text, matches: matches.length }
      : {}),
    ...(pageNofollow ? { pageNofollow: true } : {}),
  };
}

// --- link plan -------------------------------------------------------------------

export const showPlanItem = (i) => ({
  id: i.id,
  month: i.month,
  status: i.status,
  targetPage: i.targetPage,
  anchorType: i.anchorType,
  anchorText: i.anchorText ?? null,
  vendor: i.vendorDomain ?? null,
  vendorId: i.vendorId ?? null,
  price: i.price ?? null,
  currency: i.currency ?? null,
  liveUrl: i.liveUrl ?? null,
  verifiedAt: i.verifiedAt ? new Date(i.verifiedAt).toISOString() : null,
  lastCheck: i.lastCheck ?? null,
  workItemId: i.workItemId ?? null,
  notes: i.notes ?? null,
  createdBy: i.createdBy ?? "operator",
});

export function registerMarketplaceTools(server) {
  server.registerTool(
    "list_vendors",
    {
      title: "List link vendors",
      description:
        "Search the Link Marketplace directory. Filters: tag (topical category), DR / traffic / price ranges, status, metrics freshness, country, domain contains. Rejected vendors are hidden unless status asks for them. Each vendor carries price, DR, traffic, tags, how old its metrics are, and warnings (DNS error, domain marked spam). Paged.",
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
      return json({ ...writeReport(`${after.domain} is now ${after.status}.`, { ...out, changes: out.changes.map((c) => ({ ...c, before: pick(c.before), after: pick(c.after) })) }) });
    }),
  );

  const PLAN_FIELDS = {
    targetPage: z.string().min(1).max(2000),
    anchorType: ANCHOR_TYPE,
    anchorText: z.string().max(300).optional(),
    vendor: z.string().optional().describe("Link Marketplace vendor id or domain."),
    price: z.number().min(0).optional().describe("Default: the vendor's price on file."),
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
        "Plan a link for a client and month: target page, anchor type and text, vendor, price, status. Optionally creates and links a Work Plan item. Idempotent with dedupeKey.",
      inputSchema: { project: PROJECT, month: MONTH, ...PLAN_FIELDS, dryRun: DRY_RUN },
    },
    guarded(async ({ project, month, dryRun, vendor, createWorkItem, ...a }) => {
      const p = await resolveProject(project);
      const out = await writeTables(
        ["linkPlanItem", "linkVendor", "workItem"],
        (t) => {
          const prior = a.dedupeKey && (t.linkPlanItem || []).find((i) => i.projectId === p.id && i.dedupeKey === a.dedupeKey);
          if (prior) return { ops: [{ op: "insert", table: "linkPlanItem", row: prior }] };
          const v = vendor ? findVendor(t.linkVendor || [], vendor) : null;
          const { now } = clock();
          const id = linkPlanItemId(p.id, a.dedupeKey, randomId);
          const ops = [];
          let workItemId = a.workItemId;
          if (workItemId && !(t.workItem || []).some((w) => w.id === workItemId && w.projectId === p.id)) throw new Error(`No work item ${workItemId} for ${p.name}.`);
          if (!workItemId && createWorkItem) {
            workItemId = `wi|claude|${p.id}|lp:${id}`;
            ops.push({
              op: "insert",
              table: "workItem",
              row: { id: workItemId, projectId: p.id, area: "offpage", kind: "link-purchase", title: `Paid placement → ${a.targetPage}${v ? ` (${v.domain})` : ""}`, subjectKind: "domain", subjectValue: v?.domain, status: "planned", priority: "medium", plannedFor: month, createdBy: CLAUDE, updatedBy: CLAUDE, evidence: a.evidence, createdAt: now, updatedAt: now },
            });
          }
          const row = {
            id,
            projectId: p.id,
            month,
            targetPage: a.targetPage,
            anchorType: a.anchorType,
            anchorText: a.anchorText,
            vendorId: v?.id,
            vendorDomain: v?.domain,
            price: a.price ?? (v ? (v.minPrice ?? v.avgPrice) : undefined),
            currency: a.currency ?? "USD",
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
          ops.unshift({ op: "insert", table: "linkPlanItem", row });
          return { ops };
        },
        { dryRun },
      );
      const ch = out.changes.find((c) => c.table === "linkPlanItem");
      return json({ project: projectRef(p), ...writeReport(ch.status === "exists" ? "Already planned (same dedupeKey)." : "Link planned.", out), item: showPlanItem(ch.after) });
    }),
  );

  server.registerTool(
    "update_link_plan_item",
    {
      title: "Update a planned link",
      description: "Change a planned link's status (planned, ordered, live, verified, lost, cancelled), live URL, price, anchor, vendor or notes. Never deleted: cancel instead.",
      inputSchema: {
        id: z.string(),
        status: PLAN_STATUS.optional(),
        liveUrl: z.string().max(2000).optional(),
        price: z.number().min(0).optional(),
        anchorType: ANCHOR_TYPE.optional(),
        anchorText: z.string().max(300).optional(),
        targetPage: z.string().max(2000).optional(),
        notes: z.string().max(4000).optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, dryRun, ...patch }) => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      const out = await writeTables(
        ["linkPlanItem"],
        (t) => {
          const cur = (t.linkPlanItem || []).find((i) => i.id === id);
          if (!cur) throw new Error(`No planned link with id ${id}.`);
          return { ops: [{ op: "put", table: "linkPlanItem", row: { ...cur, ...clean, updatedBy: CLAUDE, updatedAt: clock().now } }] };
        },
        { dryRun },
      );
      return json({ ...writeReport(`Planned link is ${out.changes[0].after.status}.`, out), item: showPlanItem(out.changes[0].after) });
    }),
  );

  server.registerTool(
    "link_plan",
    {
      title: "Link plan",
      description: "A client's planned and bought links for a month (or every month), with the month's budget, what is committed (ordered or later) and what is left.",
      inputSchema: { project: PROJECT, month: MONTH.optional(), includeCancelled: z.boolean().optional() },
    },
    guarded(async ({ project, month, includeCancelled }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["linkPlanItem", "linkBudget"]);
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
          items: mi.filter((i) => includeCancelled || i.status !== "cancelled").map(showPlanItem),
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
      return json({ project: projectRef(p), ...writeReport(`${month} budget: ${amount} ${currency ?? "USD"}.`, out) });
    }),
  );

  server.registerTool(
    "verify_link_placement",
    {
      title: "Verify a link placement",
      description:
        "Fetch a live URL and confirm it links to the client: records HTTP status, whether the link was found, its rel (dofollow / nofollow / ugc / sponsored, including a page-level robots nofollow) and anchor. With planItemId (or a plan item whose liveUrl matches) the result is saved on it and its status set to verified — or lost when the link is gone or not dofollow.",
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
      const p = item ? matchProject(await allProjects(), item.projectId) : scoped;
      if (!p) throw new Error("Pass project or planItemId so the client's domain is known.");
      const domain = projectDomain(p);
      if (!domain) throw new Error(`${p.name} has no domain on file.`);
      const check = await checkPlacement(liveUrl, domain);
      if (!item) return json({ project: projectRef(p), liveUrl, check, saved: false, note: "No plan item matched; nothing was saved." });
      const ok = check.found && check.rel === "dofollow";
      const out = await writeTables(
        ["linkPlanItem"],
        (t) => {
          const cur = (t.linkPlanItem || []).find((i) => i.id === item.id);
          const status = ok ? "verified" : check.statusCode === null ? cur.status : cur.status === "verified" || cur.status === "live" ? "lost" : cur.status;
          return { ops: [{ op: "put", table: "linkPlanItem", row: { ...cur, liveUrl, lastCheck: check, status, ...(ok ? { verifiedAt: check.checkedAt } : {}), updatedBy: CLAUDE, updatedAt: clock().now } }] };
        },
        { dryRun },
      );
      return json({ project: projectRef(p), liveUrl, check, ...writeReport(ok ? "Verified: the page links to the client, dofollow." : check.found ? `Found, but ${check.rel}.` : "No link to the client on that page.", out), item: showPlanItem(out.changes[0].after) });
    }),
  );

  server.registerTool(
    "anchor_plan_check",
    {
      title: "Anchor plan check",
      description:
        "For a target page: its current anchor mix (live, non-spam backlinks, the app's classifier) plus the links planned for it, and the mix after they land. Warns when exact-match would exceed the threshold (default 20% of referring domains).",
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
      const domainsNow = new Set(current.map((l) => l.sourceDomainKey)).size;
      const planned = (tables.linkPlanItem || []).filter((i) => i.projectId === p.id && pageKey(i.targetPage) === key && !["cancelled", "lost", "verified"].includes(i.status));
      const after = { ...byType };
      for (const i of planned) after[i.anchorType] = (after[i.anchorType] ?? 0) + 1;
      const totalNow = Object.values(byType).reduce((a, b) => a + b, 0);
      const totalAfter = Object.values(after).reduce((a, b) => a + b, 0);
      const pct = (n, d) => (d ? +((n / d) * 100).toFixed(1) : 0);
      const limit = maxExactPct ?? 20;
      const exactAfter = pct(after.exact ?? 0, totalAfter);
      return json({
        project: projectRef(p),
        targetPage,
        current: { referringDomains: domainsNow, byType, exactPct: pct(byType.exact ?? 0, totalNow) },
        planned: planned.map(showPlanItem),
        afterPlan: { byType: after, exactPct: exactAfter },
        warning: exactAfter > limit ? `Exact-match would be ${exactAfter}% of this page's anchors (over ${limit}%). Plan branded, naked or partial anchors instead.` : null,
        note: "Counted per referring domain and anchor type; quarantined (spam) domains and lost links excluded.",
      });
    }),
  );
}

/** The vendor fields worth showing in a before/after (the paid metrics are untouched and noisy). */
function pick(v) {
  return v ? { id: v.id, domain: v.domain, status: v.status, notes: v.notes ?? null } : v;
}
