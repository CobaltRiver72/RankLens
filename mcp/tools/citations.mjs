// Citations and the Source Library gap (docs/MCP-PARITY-PLAN.md §9): the Backlinks → Sources checklist and the citation plan that
// shows in Game Plan and Work Plan.
//
//   source_gap         a client's gap: every library source the client should have, present or missing, and queued or not
//   citation_plan      what is queued for the client: status, whether a tool sees the link now, where to go
//   queue_citation     add sources to the client's plan ("Add to plan")
//   set_citation_status  to do / submitted / live
//   unqueue_citation   take a source off the plan
//
// A citation is a linkAction (kind "citation", subject = the source's domain; "indexed" means live/listed), exactly as the app
// writes it (src/lib/backlinks/sources.ts). The Source Library is the agency's global checklist and is read here, never changed.
// Nothing is deleted: unqueue_citation sets status "dismissed", which the app's lists leave out, and queueing it again puts it back.
import { z } from "zod";
import { normalizeDomain } from "../../src/lib/projectDomain.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DRY_RUN, EVIDENCE, PAGE_SIZE, PROJECT, guarded, json, paginate, projectRef, writeReport } from "../toolkit.mjs";

const UNIVERSAL = "universal";
const PRIORITY_RANK = { "must-have": 0, core: 1, recommended: 2, optional: 3 };
const critical = (p) => p === "must-have" || p === "core";
/** Statuses Claude may set on a citation. "indexed" is the app's word for live/listed. */
const CITATION_STATUS = z.enum(["todo", "submitted", "live", "indexed"]);
const LABEL = { todo: "to do", submitted: "submitted", indexed: "live", "gave-up": "gave up", dismissed: "removed from the plan" };
const asStored = (s) => (s === "live" ? "indexed" : s);
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** [domainKey, ...aliases], lowercased and deduped (the app's matchKeys). */
export function matchKeys(entry) {
  const seen = new Set();
  const out = [];
  for (const raw of [entry.domainKey, ...(entry.aliases ?? [])]) {
    const key = String(raw ?? "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** PR syndication sites are not checklist items (the app's inChecklist). */
const inChecklist = (e) => e.inChecklist ?? e.category !== "pr";

/** The representative listing for a domain: followed first, then a real URL, then the highest rating (the app's repLinkScore). */
function repLinkScore(l) {
  let s = 0;
  if (!l.nofollow) s += 1_000_000;
  if (/^https?:\/\//i.test(l.displayUrl ?? "")) s += 100_000;
  return s + Math.round(l.urlRating ?? l.domainRating ?? 0);
}

const safeUrl = (u) => (u && /^https?:\/\//i.test(String(u)) ? String(u) : undefined);

/**
 * The client's gap, as lib/backlinks/sources.ts computeGap works it out.
 * @param {object} project  the client's row
 * @param {object[]} library  the Source Library
 * @param {{links: object[], domains: object[]}} reconciled  the client's reconciled backlinks
 * @param {object[]} actions  the client's linkAction rows
 */
export function computeGap(project, library, reconciled, actions) {
  const industry = new Set((project.industry ?? []).map((t) => String(t).toLowerCase()));
  const entries = library.filter((e) => e.active && inChecklist(e) && (e.industryTags ?? []).some((t) => t === UNIVERSAL || industry.has(String(t).toLowerCase())));
  const byDomain = new Map();
  const byReg = new Map();
  for (const d of reconciled.domains) {
    byDomain.set(d.domainKey, d);
    if (d.regDomain && !byReg.has(d.regDomain)) byReg.set(d.regDomain, d);
  }
  const best = new Map();
  for (const l of reconciled.links) {
    if (!l.displayUrl) continue;
    const cur = best.get(l.sourceDomainKey);
    if (!cur || repLinkScore(l) > repLinkScore(cur)) best.set(l.sourceDomainKey, l);
  }
  const queued = new Map(actions.filter((a) => a.kind === "citation" && a.subjectKind === "domain" && a.status !== "dismissed").map((a) => [a.subjectKey, a]));
  const rows = entries.map((entry) => {
    let matched;
    for (const k of matchKeys(entry)) {
      matched = byDomain.get(k) ?? byReg.get(k);
      if (matched) break;
    }
    return { entry, matched, listing: matched ? best.get(matched.domainKey) : undefined, action: queued.get(entry.domainKey) };
  });
  rows.sort((a, b) => {
    const am = !a.matched && critical(a.entry.priority);
    const bm = !b.matched && critical(b.entry.priority);
    if (am !== bm) return am ? -1 : 1;
    return PRIORITY_RANK[a.entry.priority] - PRIORITY_RANK[b.entry.priority] || a.entry.category.localeCompare(b.entry.category) || a.entry.name.localeCompare(b.entry.name);
  });
  return rows;
}

const toolsOf = (d) => [d.inGsc && "gsc", d.inAhrefs && "ahrefs", d.inSemrush && "semrush", d.inMangools && "mangools", d.inDataforseo && "dataforseo"].filter(Boolean);

const showRow = (r) => ({
  source: r.entry.name,
  domain: r.entry.domainKey,
  category: r.entry.category,
  priority: r.entry.priority,
  appliesTo: r.entry.appliesTo,
  free: r.entry.free ?? null,
  defaultDr: r.entry.defaultDr ?? null,
  status: r.matched ? "present" : "missing",
  present: r.matched ? { domain: r.matched.domainKey, listingUrl: safeUrl(r.listing?.displayUrl) ?? null, foundBy: toolsOf(r.matched), domainRating: r.matched.bestDomainRating ?? null } : null,
  queued: r.action ? { id: r.action.id, status: LABEL[r.action.status] ?? r.action.status, stored: r.action.status, submittedAt: iso(r.action.submittedAt) } : null,
  where: safeUrl(r.listing?.displayUrl) ?? safeUrl(r.entry.submitUrl) ?? safeUrl(r.entry.homepageUrl) ?? `https://${r.entry.domainKey}`,
  submitUrl: r.entry.submitUrl ?? null,
  exampleUrl: r.entry.exampleUrl ?? null,
  notes: r.entry.notes ?? null,
});

/** Find library sources by domain (or alias), id or exact name; unknown or ambiguous is refused, never guessed. */
function findSources(library, inputs) {
  const out = [];
  for (const raw of inputs) {
    const q = String(raw).trim();
    const dom = normalizeDomain(q);
    const hits = library.filter((e) => e.id === q || e.name.toLowerCase() === q.toLowerCase() || (dom && matchKeys(e).includes(dom)));
    if (!hits.length) throw new Error(`"${q}" is not in the Source Library. source_gap lists the sources a client should have.`);
    if (hits.length > 1) throw new Error(`"${q}" matches ${hits.length} sources: ${hits.map((h) => h.name).join(", ")}. Use the domain.`);
    if (!out.includes(hits[0])) out.push(hits[0]);
  }
  return out;
}

const SOURCES = {
  source: z.string().optional().describe("One source: its domain (yelp.com), id or exact name."),
  sources: z.array(z.string()).max(100).optional().describe("Several sources."),
};
const askedSources = (a) => [...new Set([...(a.sources ?? []), ...(a.source ? [a.source] : [])])];

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ resolveExp: (q: string) => Promise<any>, quarantinedLinks: (exp: any) => Promise<any> }} h
 */
export function registerCitationTools(server, h) {
  const actionRows = async (projectId) => {
    const { tables } = await readTables(["linkAction", "sourceLibrary"]);
    return { actions: (tables.linkAction || []).filter((a) => a.projectId === projectId), library: tables.sourceLibrary || [] };
  };

  server.registerTool(
    "source_gap",
    {
      title: "A client's citation / source gap",
      description:
        "The Backlinks → Sources checklist for one client: the curated Source Library (citations, data aggregators, social, directories, reviews, industry sources) against the client's referring domains. For each source: present (a tool sees a link from it; the listing URL and which tools) or missing, whether it is queued on the client's plan and its status, and where to go (the client's listing, else the submit page, else the site). Missing must-have and core sources come first. The client's industry tags (project.industry) decide which niche sources apply. PR syndication sites are not checklist items. Read-only: queue_citation adds the ones to do. Paged.",
      inputSchema: {
        project: PROJECT,
        status: z.enum(["all", "missing", "present", "queued"]).optional().describe("Default all. queued = on the plan, whatever its state."),
        category: z.string().optional().describe("citation, data-aggregator, social, bio, guest-post, news, directory, review, industry, maps, other, or a custom one."),
        priority: z.enum(["must-have", "core", "recommended", "optional"]).optional(),
        free: z.boolean().optional().describe("Only sources obtainable without paying (true) or the paid ones (false)."),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async ({ project, status = "all", category, priority, free, cursor, pageSize }) => {
      const exp = await h.resolveExp(project);
      const { actions, library } = await actionRows(exp.project.id);
      if (!library.length) {
        return json({ project: projectRef(exp.project), total: 0, rows: [], note: "The Source Library is empty. Load the starter set in RankLens → Backlinks → Sources." });
      }
      const reconciled = await h.quarantinedLinks(exp);
      const all = computeGap(exp.project, library, reconciled, actions);
      const counts = { sources: all.length, present: all.filter((r) => r.matched).length, missing: all.filter((r) => !r.matched).length, missingMustHaveOrCore: all.filter((r) => !r.matched && critical(r.entry.priority)).length, queued: all.filter((r) => r.action).length };
      const rows = all
        .filter((r) => (status === "missing" ? !r.matched : status === "present" ? !!r.matched : status === "queued" ? !!r.action : true))
        .filter((r) => !category || r.entry.category.toLowerCase() === category.toLowerCase())
        .filter((r) => !priority || r.entry.priority === priority)
        .filter((r) => free === undefined || (r.entry.free ?? false) === free);
      const page = paginate(rows.map(showRow), cursor, pageSize);
      return json({
        project: projectRef(exp.project),
        industry: exp.project.industry ?? [],
        counts,
        hasBacklinkData: reconciled.hasData,
        ...page,
        note: "Present = a tool found a link from that domain (it may still need claiming or fixing). Queued items are the plan the Game Plan and Work Plan show.",
      });
    }),
  );

  server.registerTool(
    "citation_plan",
    {
      title: "A client's citation plan",
      description:
        "What is queued for the client from the Source Library (what Game Plan and Work Plan show under link building): each source with its status (to do / submitted / live), whether a tool already sees a link from it, where to go, its priority, and when it was queued. Outstanding work first. Removed items are left out unless includeRemoved.",
      inputSchema: { project: PROJECT, includeRemoved: z.boolean().optional() },
    },
    guarded(async ({ project, includeRemoved }) => {
      const exp = await h.resolveExp(project);
      const { actions, library } = await actionRows(exp.project.id);
      const reconciled = await h.quarantinedLinks(exp);
      const gap = new Map(computeGap(exp.project, library, reconciled, actions).map((r) => [r.entry.domainKey, r]));
      const byKey = new Map(library.map((e) => [e.domainKey, e]));
      const cites = actions.filter((a) => a.kind === "citation" && a.subjectKind === "domain" && (includeRemoved || a.status !== "dismissed"));
      const items = cites
        .map((a) => {
          const entry = byKey.get(a.subjectKey);
          const g = gap.get(a.subjectKey);
          return {
            id: a.id,
            source: entry?.name ?? a.notes ?? a.subjectKey,
            domain: a.subjectKey,
            category: entry?.category ?? "other",
            priority: entry?.priority ?? null,
            status: LABEL[a.status] ?? a.status,
            stored: a.status,
            present: g?.matched ? true : false,
            presentAt: g?.matched ? { domain: g.matched.domainKey, listingUrl: safeUrl(g.listing?.displayUrl) ?? null } : null,
            where: safeUrl(g?.listing?.displayUrl) ?? safeUrl(entry?.submitUrl) ?? safeUrl(entry?.homepageUrl) ?? `https://${a.subjectKey}`,
            queuedAt: iso(a.createdAt),
            submittedAt: iso(a.submittedAt),
            createdBy: a.createdBy ?? "operator",
            createdAt: a.createdAt,
          };
        })
        .sort((x, y) => Number(x.present) - Number(y.present) || x.createdAt - y.createdAt)
        .map(({ createdAt: _c, ...rest }) => rest);
      const by = {};
      for (const i of items) by[i.status] = (by[i.status] ?? 0) + 1;
      return json({ project: projectRef(exp.project), total: items.length, byStatus: by, items });
    }),
  );

  // --- writes ---

  /** Shared by the three writes: resolve the sources, run `change` per source on the fresh rows, report each. */
  async function citationWrite({ project, args, dryRun, evidence, change }) {
    const exp = await h.resolveExp(project);
    const p = exp.project;
    const asked = askedSources(args);
    if (!asked.length) throw new Error("Pass source or sources.");
    const lib0 = (await readTables(["sourceLibrary"])).tables.sourceLibrary || [];
    const entries = findSources(lib0.filter((e) => e.active), asked);
    const reconciled = await h.quarantinedLinks(exp);
    const presentKeys = new Set(entries.filter((e) => matchKeys(e).some((k) => reconciled.domains.some((d) => d.domainKey === k || d.regDomain === k))).map((e) => e.domainKey));
    const { now } = clock();
    const out = await writeTables(
      ["linkAction"],
      (t) => {
        const ops = [];
        const result = [];
        for (const e of entries) {
          const cur = (t.linkAction || []).find((a) => a.projectId === p.id && a.kind === "citation" && a.subjectKind === "domain" && a.subjectKey === e.domainKey);
          const r = change({ e, cur, now, p, evidence });
          if (r.row) ops.push({ op: r.op ?? "put", table: "linkAction", row: r.row });
          result.push({ domain: e.domainKey, source: e.name, result: r.result, status: r.row ? (LABEL[r.row.status] ?? r.row.status) : (cur ? (LABEL[cur.status] ?? cur.status) : null), ...(presentKeys.has(e.domainKey) ? { alreadyPresent: true } : {}) });
        }
        return { ops, result };
      },
      { dryRun },
    );
    return { p, out, rows: out.result.map(({ changed: _c, ...r }) => r) };
  }

  server.registerTool(
    "queue_citation",
    {
      title: "Add sources to a client's citation plan",
      description:
        "'Add to plan' for one or more Source Library sources (by domain, id or exact name): each becomes a to-do citation on the client's plan, which the Game Plan and Work Plan show. Idempotent: one already on the plan is left as it is; one taken off the plan (unqueue_citation) comes back with the status it had. A source that is already present is still queued if you ask (it may need claiming or fixing) and is marked alreadyPresent. dryRun shows what would be queued.",
      inputSchema: { project: PROJECT, ...SOURCES, evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun, evidence, ...args }) => {
      const r = await citationWrite({
        project,
        args,
        dryRun,
        evidence,
        change: ({ e, cur, now, p }) => {
          if (cur && cur.status !== "dismissed") return { result: "already on the plan", changed: false };
          if (cur) {
            const back = cur.statusBeforeDismissed && ["todo", "submitted", "indexed"].includes(cur.statusBeforeDismissed) ? cur.statusBeforeDismissed : "todo";
            const { statusBeforeDismissed: _s, dismissedAt: _d, ...rest } = cur;
            return { result: "put back on the plan", changed: true, row: { ...rest, status: back, updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) } };
          }
          return {
            result: "queued",
            changed: true,
            op: "insert",
            row: { id: `la|claude|${p.id}|citation|${e.domainKey}`, projectId: p.id, kind: "citation", subjectKind: "domain", subjectKey: e.domainKey, status: "todo", notes: e.name, createdAt: now, updatedAt: now, createdBy: CLAUDE, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) },
          };
        },
      });
      const n = r.rows.filter((x) => x.result === "queued" || x.result === "put back on the plan").length;
      return json({ project: projectRef(r.p), ...writeReport(n ? `${dryRun ? "Would add" : "Added"} ${n} source${n === 1 ? "" : "s"} to the plan.` : "Nothing to add: already on the plan.", r.out), sources: r.rows });
    }),
  );

  server.registerTool(
    "set_citation_status",
    {
      title: "Set a citation's status",
      description:
        "Move queued citations along: todo, submitted (stamps the day the first time) or live (the app's 'indexed': listed). The source must already be on the plan (queue_citation first). One removed from the plan is put back by queue_citation, not by this.",
      inputSchema: { project: PROJECT, ...SOURCES, status: CITATION_STATUS, evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun, evidence, status, ...args }) => {
      const to = asStored(status);
      const r = await citationWrite({
        project,
        args,
        dryRun,
        evidence,
        change: ({ cur, now }) => {
          if (!cur) return { result: "not on the plan: queue_citation first", changed: false };
          if (cur.status === "dismissed") return { result: "not on the plan (removed): queue_citation puts it back", changed: false };
          if (cur.status === to) return { result: `already ${LABEL[to]}`, changed: false };
          const row = { ...cur, status: to, updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) };
          if (to === "submitted" && cur.submittedAt === undefined) row.submittedAt = now;
          return { result: `now ${LABEL[to]}`, changed: true, row };
        },
      });
      const n = r.rows.filter((x) => x.result.startsWith("now ")).length;
      return json({ project: projectRef(r.p), ...writeReport(n ? `${dryRun ? "Would set" : "Set"} ${n} citation${n === 1 ? "" : "s"} to ${LABEL[to]}.` : "Nothing changed.", r.out), sources: r.rows });
    }),
  );

  server.registerTool(
    "unqueue_citation",
    {
      title: "Take sources off a client's citation plan",
      description:
        "'Remove from plan': the source leaves the client's plan, the Game Plan and Work Plan, and the Sources checklist shows it as not queued. Nothing is deleted: the item is kept as removed and queue_citation puts it back with the status it had. dryRun first.",
      inputSchema: { project: PROJECT, ...SOURCES, evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun, evidence, ...args }) => {
      const r = await citationWrite({
        project,
        args,
        dryRun,
        evidence,
        change: ({ cur, now }) => {
          if (!cur || cur.status === "dismissed") return { result: "not on the plan", changed: false };
          return { result: "taken off the plan", changed: true, row: { ...cur, status: "dismissed", statusBeforeDismissed: cur.status, dismissedAt: now, updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) } };
        },
      });
      const n = r.rows.filter((x) => x.result === "taken off the plan").length;
      return json({ project: projectRef(r.p), ...writeReport(n ? `${dryRun ? "Would take" : "Took"} ${n} source${n === 1 ? "" : "s"} off the plan.` : "Nothing to remove: not on the plan.", r.out), sources: r.rows });
    }),
  );
}
