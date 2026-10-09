// Imports and checks that go through the server (docs/MCP-PARITY-PLAN.md §12). Free routes only.
//
//   import_competitor_backlinks   a competitor's Ahrefs / Semrush / Mangools export file → the server's market store
//                                 (the app's Backlinks → Import → "Whose links are these?")
//   run_site_inventory            read a client's robots.txt and sitemaps (plain HTTP, free) → its page inventory, with kinds guessed
//   reguess_page_kinds / set_page_kind / confirm_page_kinds   the Schema screen's page-kind controls
//   trace_redirects               where URLs redirect to (plain HTTP, free) → saved as the app saves them
//   check_domain_dr               Domain Rating from Ahrefs' free endpoint (reads only; nothing saved)
//
// The file is read by the app's own parser (mcp/parseExports.mjs), so what lands is what the app would store from the same
// file. Competitors' links are kept apart from the client's own: the market store is the server's SQLite, never the vault.
// The client's OWN backlink and Search Console files are not imported here: those tables live in the browser and sync through
// the vault, which has to stay small, so they stay an import in the app.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { competitorReportOf } from "../../src/lib/market/backlinks.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { canonicalUrlKey } from "../../src/lib/backlinks/urlKey.ts";
import { classifySite } from "../../src/lib/schema/pageKinds.ts";
import { metricsHost } from "../../src/lib/metricsCore.ts";
import { authedFetch } from "../vaultSource.mjs";
import { parseBacklinkExports } from "../parseExports.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const CHUNK = 4000;
const MAX_BYTES = 300 * 1024 * 1024;
const OK_EXT = new Set([".csv", ".tsv", ".txt", ".xlsx", ".xls", ".zip"]);

/** A parsed row in the market store's shape (src/lib/market/backlinks.ts rowOut). */
const rowOut = (r) => ({
  sourceUrl: r.sourceUrlRaw,
  sourceDomain: r.sourceDomainKey,
  targetUrl: r.targetUrlRaw,
  anchor: r.anchor,
  nofollow: r.nofollow,
  linkType: r.linkType,
  firstSeen: r.firstSeen,
  lastSeen: r.lastSeen,
  lost: r.lost,
  domainRating: r.domainRating,
  domainTraffic: r.domainTraffic,
  linkCount: r.linkCount,
  isSpam: r.isSpam,
});

async function marketPost(q, body) {
  const res = await authedFetch(`/api/market/backlinks/${q}`, { method: "POST", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `Market store: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
  return out;
}
async function marketGet(q) {
  const res = await authedFetch(`/api/market/backlinks/${q}`);
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `Market store: HTTP ${res.status}`);
  return out;
}

/** Read and parse the files; a file that can't describe a competitor is listed with the reason, not dropped. */
async function readExports(paths) {
  const inputs = [];
  for (const p of paths) {
    const abs = path.resolve(p);
    if (!OK_EXT.has(path.extname(abs).toLowerCase())) throw new Error(`${p}: only .csv, .tsv, .txt, .xlsx or .zip exports.`);
    let st;
    try {
      st = await stat(abs);
    } catch {
      throw new Error(`${p}: no such file.`);
    }
    if (!st.isFile()) throw new Error(`${p}: not a file.`);
    if (st.size > MAX_BYTES) throw new Error(`${p}: ${Math.round(st.size / 1048576)} MB is over the ${MAX_BYTES / 1048576} MB limit.`);
    inputs.push({ name: path.basename(abs), buffer: await readFile(abs) });
  }
  return (await parseBacklinkExports(inputs)).files;
}

/**
 * Parts of one export (same tool and report) become one upload: the store keeps only the newest import per competitor + tool +
 * report, so uploading the parts one by one would each replace the one before.
 */
function groupFiles(files) {
  const groups = new Map();
  const notUsable = [];
  for (const f of files) {
    const report = competitorReportOf(f);
    if (!report) {
      notUsable.push({
        file: f.fileName,
        problem: f.notBacklinks === "gsc-performance" ? "a Search Console performance report, not a backlinks export" : f.tool === "gsc" || f.tool === "manual" ? "a Search Console / manual export describes the client's own links, not a competitor's" : f.parseNote ?? "not recognised as an Ahrefs, Semrush or Mangools backlinks / referring-domains export",
      });
      continue;
    }
    const key = `${f.tool}|${report}`;
    if (!groups.has(key)) groups.set(key, { tool: f.tool, report, reportType: f.reportType, files: [], rows: new Map(), truncated: false, asOf: undefined, skipped: 0, merged: 0 });
    const g = groups.get(key);
    g.files.push(f.fileName);
    g.truncated ||= !!f.truncated;
    g.skipped += f.skippedRows ?? 0;
    g.merged += f.duplicatesMerged ?? 0;
    if (f.asOf && (!g.asOf || f.asOf > g.asOf)) g.asOf = f.asOf;
    for (const r of f.rows) {
      const k = r.linkKey ?? (r.sourceUrlKey ? `s:${r.sourceUrlKey}` : r.sourceDomainKey ? `d:${r.sourceDomainKey}` : null);
      if (k && !g.rows.has(k)) g.rows.set(k, r);
    }
  }
  return { groups: [...groups.values()], notUsable };
}

/**
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 */
export function registerImportTools(server) {
  server.registerTool(
    "import_competitor_backlinks",
    {
      title: "Import a competitor's backlink export",
      description:
        "Upload a competitor's backlinks or referring-domains export (an Ahrefs, Semrush or Mangools CSV / XLSX / ZIP, from a file on this computer) as that competitor's links: the app's Backlinks → Import → 'Whose links are these?'. The file is read by the app's own parser, so its tool, report and columns are detected the same way; the parts of one export (same tool and report) become one import. The newest import per competitor + tool + report is the current one (the older stays on record). Free: no API is called. Kept apart from the client's own backlinks. dryRun reads the file and shows what would be stored (tool, report, rows, date, and the import it would replace) without uploading. A Search Console file is the client's own and is refused here. link_gap, competitor_backlinks and what_it_takes then use it.",
      inputSchema: {
        project: PROJECT,
        competitor: z.string().min(3).max(300).describe("The competitor's domain whose links these are."),
        files: z.array(z.string().min(1).max(2000)).min(1).max(12).describe("Paths of the export files on this computer (.csv, .tsv, .txt, .xlsx, .zip)."),
        asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("The export's date (default: the newest 'Last seen' in it, else today)."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, competitor, files, asOf, dryRun }) => {
      const p = await resolveProject(project);
      const d = normalizeDomain(competitor);
      if (!d) throw new Error(`"${competitor}" is not a domain.`);
      const own = projectDomain(p);
      if (own && (d === own || d.endsWith(`.${own}`))) throw new Error(`${d} is ${p.name}'s own site: its links are imported in the app (Backlinks → Import), not as a competitor's.`);
      const parsed = await readExports(files);
      const { groups, notUsable } = groupFiles(parsed);
      if (!groups.length) throw new Error(`Nothing in ${files.length === 1 ? "that file" : "those files"} can be imported as a competitor's links: ${notUsable.map((n) => `${n.file} is ${n.problem}`).join("; ")}.`);
      const current = (await marketGet(`summary?client=${encodeURIComponent(p.id)}`)).competitors.find((c) => c.competitor === d)?.imports ?? [];
      const plan = groups.map((g) => {
        const date = asOf ?? g.asOf;
        const replaces = current.find((i) => i.tool === g.tool && i.report === g.report);
        return {
          tool: g.tool,
          report: g.report,
          files: g.files,
          rows: g.rows.size,
          asOf: date ?? null,
          truncated: g.truncated || undefined,
          skippedRows: g.skipped || undefined,
          duplicatesMerged: g.merged || undefined,
          replacesCurrentImport: replaces ? { rows: replaces.rows, asOf: replaces.asOf, fileName: replaces.fileName, source: replaces.source } : null,
          ...(replaces && date && replaces.asOf && date < replaces.asOf ? { warning: `older than the current import (${replaces.asOf}); the newest by date stays current` } : {}),
        };
      });
      if (dryRun) {
        return json({
          project: projectRef(p),
          ...writeReport(`Would import ${plan.map((x) => `${x.rows} ${x.tool} ${x.report} rows`).join(" and ")} as ${d}'s links.`, { dryRun: true, wrote: false, changes: plan }),
          competitor: d,
          ...(notUsable.length ? { notImported: notUsable } : {}),
        });
      }
      const stored = [];
      for (const g of groups) {
        const date = asOf ?? g.asOf;
        const qs = new URLSearchParams({ client: p.id, competitor: d, tool: g.tool ?? "file", report: g.report, fileName: g.files.join(" + ").slice(0, 200), ...(date ? { asOf: date } : {}), source: "claude" });
        const { importId } = await marketPost(`import?${qs}`);
        const rows = [...g.rows.values()];
        let n = 0;
        for (let i = 0; i < rows.length; i += CHUNK) n += (await marketPost(`rows?import=${encodeURIComponent(importId)}`, { rows: rows.slice(i, i + CHUNK).map(rowOut) })).stored;
        await marketPost(`commit?import=${encodeURIComponent(importId)}`);
        stored.push({ tool: g.tool, report: g.report, importId, rows: n });
      }
      const after = (await marketGet(`summary?client=${encodeURIComponent(p.id)}`)).competitors.find((c) => c.competitor === d);
      return json({
        project: projectRef(p),
        ...writeReport(`Imported ${stored.map((s) => `${s.rows} ${s.tool} ${s.report} rows`).join(" and ")} as ${d}'s links.`, { dryRun: false, wrote: true, changes: plan }),
        competitor: d,
        stored,
        now: after ? { referringDomains: after.referringDomains, links: after.links, dofollowShare: after.dofollowShare } : null,
        ...(notUsable.length ? { notImported: notUsable } : {}),
        next: "link_gap, competitor_backlinks and anchor_compare read it; what_it_takes uses it for the keywords this competitor is chosen on.",
      });
    }),
  );
  registerCheckTools(server);
}

// --- free checks through the companion ------------------------------------------------------------

const PAGE_KINDS = ["home", "faq", "about", "serviceshub", "service", "location", "locindex", "blog", "blogpost", "contact", "gallery", "reviews", "legal", "forms", "resource", "custom", "other"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run one companion job (plain HTTP or Ahrefs' free endpoint) and wait for it; what came back before a failure is kept. */
async function runCompanionJob(kind, items, { settings, provider, maxMs = 8 * 60 * 1000 } = {}) {
  const post = await authedFetch("/api/companion/v1/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, items, ...(settings ? { settings } : {}), ...(provider ? { provider } : {}) }) });
  const started = await post.json().catch(() => null);
  if (!post.ok || !started?.jobId) throw new Error(`The ${kind} check could not start: HTTP ${post.status}${started?.error ? ` — ${started.error}` : ""}`);
  const deadline = Date.now() + maxMs;
  for (;;) {
    await sleep(1500);
    const r = await authedFetch(`/api/companion/v1/jobs/${encodeURIComponent(started.jobId)}`);
    const body = await r.json().catch(() => null);
    if (r.status === 404) throw new Error(`The ${kind} job was lost (the server restarted).`);
    if (r.ok && body && body.status !== "running") {
      if (body.status === "error") throw Object.assign(new Error(`The ${kind} check failed: ${body.error ?? "unknown error"}`), { results: body.results ?? [] });
      return { jobId: started.jobId, results: body.results ?? [], cancelled: body.status === "cancelled" };
    }
    if (Date.now() > deadline) throw Object.assign(new Error(`The ${kind} check is still running after ${Math.round(maxMs / 60000)} minutes (job ${started.jobId}); try again shortly.`), { results: body?.results ?? [] });
  }
}

const SITE_ID = (projectId, urlKey) => `${projectId}|${urlKey}`;
const WRITE_CHUNK = 2000;

/** The URL a path or full address names on a client's site. */
function siteUrlFor(p, input) {
  const raw = String(input).trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  const dom = projectDomain(p);
  if (raw.startsWith("/")) {
    if (!dom) throw new Error(`${p.name} has no domain on file, so "${raw}" can't be turned into an address. Pass the full URL.`);
    return `https://${dom}${raw}`;
  }
  return raw;
}

/** Write rows in patches of WRITE_CHUNK (the route takes at most 5,000 ops) and report what happened to each. */
async function putRows(table, rows, dryRun) {
  const changes = [];
  for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
    const part = rows.slice(i, i + WRITE_CHUNK);
    const out = await writeTables([table], () => ({ ops: part.map((row) => ({ op: "put", table, row })) }), { dryRun });
    if (out.refused?.length) throw new Error(`Not written: ${out.refused.slice(0, 3).join("; ")} — the app deleted ${out.refused.length === 1 ? "it" : "them"} and a deletion record is still held.`);
    changes.push(...out.changes);
  }
  return changes;
}

function registerCheckTools(server) {
  server.registerTool(
    "run_site_inventory",
    {
      title: "Read a client's sitemap (page inventory)",
      description:
        "Discover every page a client's site lists: reads robots.txt and the sitemaps it names (plain HTTP, free; the pages themselves are not fetched) and stores the URLs as the client's page inventory, each with a page kind guessed from the whole set (home, service, location, blog, blogpost …). The Schema screen and list_site_pages read it. Like the app's crawl, a page the sitemap no longer lists is left alone, a re-crawl never overwrites a kind a person confirmed, and the first-seen date is kept. dryRun does the (free) read and shows the pages that would be added or changed without storing anything.",
      inputSchema: {
        project: PROJECT,
        siteUrl: z.string().max(500).optional().describe("The site's address when it isn't https://<domain> (an http-only site, another port). Its host must be the client's own domain."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, siteUrl, evidence, dryRun }) => {
      const p = await resolveProject(project);
      const dom = projectDomain(p);
      if (!dom) throw new Error(`${p.name} has no domain on file: set it first (set_project_domain).`);
      let root = `https://${dom}`;
      if (siteUrl) {
        let u;
        try {
          u = new URL(siteUrl);
        } catch {
          throw new Error(`"${siteUrl}" is not a web address.`);
        }
        const host = u.hostname.replace(/^www\./, "").toLowerCase();
        if (!/^https?:$/.test(u.protocol) || (host !== dom && !host.endsWith(`.${dom}`))) throw new Error(`siteUrl must be on ${p.name}'s own domain (${dom}).`);
        root = `${u.protocol}//${u.host}`;
      }
      const job = await runCompanionJob("site-inventory", [{ id: p.id, pageUrl: root }], { settings: { perHostDelayMs: 300 } });
      const r = job.results[0];
      if (!r) throw new Error("The crawl returned nothing at all.");
      const found = [];
      const seen = new Set();
      for (const pg of r.pages ?? []) {
        const urlKey = canonicalUrlKey(pg.url) ?? pg.urlKey;
        if (!urlKey || seen.has(urlKey)) continue;
        seen.add(urlKey);
        found.push({ ...pg, urlKey });
      }
      const sitemaps = (r.sitemaps ?? []).map((m) => ({ url: m.url, status: m.status, urls: m.urls, index: m.index, ...(m.error ? { error: m.error } : {}) }));
      const base = { project: projectRef(p), site: root, found: found.length, sitemaps, robotsSitemaps: r.robotsSitemaps ?? 0, offSite: r.offSite ?? 0, truncated: !!r.truncated, ...(r.error ? { problem: r.error } : {}) };
      if (!found.length) return json({ ...base, wrote: false, summary: `No pages found for ${root}${r.error ? `: ${r.error}` : "."} Nothing was stored.` });
      const { tables } = await readTables(["sitePage"]);
      const prior = new Map((tables.sitePage || []).filter((x) => x.projectId === p.id).map((x) => [x.id, x]));
      const kinds = classifySite(found.map((f) => f.url));
      const { now } = clock();
      const rows = [];
      let added = 0;
      let changed = 0;
      for (const f of found) {
        const id = SITE_ID(p.id, f.urlKey);
        const was = prior.get(id);
        const confirmed = !!was?.kindConfirmed;
        const row = { id, projectId: p.id, urlKey: f.urlKey, url: f.url, lastmod: f.lastmod, sitemap: f.sitemap, kind: confirmed ? was.kind : kinds.get(f.url), kindConfirmed: confirmed, discoveredAt: was?.discoveredAt ?? now };
        if (was && ["url", "lastmod", "sitemap", "kind", "kindConfirmed"].every((k) => JSON.stringify(was[k] ?? null) === JSON.stringify(row[k] ?? null))) continue;
        if (was?.kindSetBy) row.kindSetBy = was.kindSetBy;
        Object.assign(row, { updatedBy: CLAUDE, updatedAt: now, ...(evidence ? { evidence } : {}) });
        was ? changed++ : added++;
        rows.push(row);
      }
      const changes = rows.length ? await putRows("sitePage", rows, !!dryRun) : [];
      const tally = {};
      for (const f of found) tally[kinds.get(f.url) ?? "unknown"] = (tally[kinds.get(f.url) ?? "unknown"] ?? 0) + 1;
      return json({
        ...base,
        ...writeReport(rows.length ? `${dryRun ? "Would store" : "Stored"} ${added} new and ${changed} changed page${added + changed === 1 ? "" : "s"} (${found.length} listed; ${found.length - added - changed} unchanged).` : `Nothing to store: all ${found.length} pages are already in the inventory.`, { dryRun: !!dryRun, wrote: !dryRun && changes.some((c) => c.status === "inserted" || c.status === "updated"), changes: changes.slice(0, 20).map((c) => ({ page: c.after?.url, status: c.status, kind: c.after?.kind })) }),
        kindsGuessed: tally,
        notListedAnyMore: [...prior.values()].filter((x) => !seen.has(x.urlKey)).length,
        note: "Kinds are this app's guess until someone confirms them (confirm_page_kinds, set_page_kind). The first 20 changes are shown.",
      });
    }),
  );

  server.registerTool(
    "reguess_page_kinds",
    {
      title: "Re-guess a client's unconfirmed page kinds",
      description: "The Schema screen's 'Re-guess': classify the client's inventory pages again from the whole set of URLs, changing only pages whose kind a person has not confirmed. A confirmed kind is never touched. Free, no fetching. dryRun shows which pages would change.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun }) => {
      const p = await resolveProject(project);
      const out = await writeTables(
        ["sitePage"],
        (t) => {
          const all = (t.sitePage || []).filter((x) => x.projectId === p.id);
          const kinds = classifySite(all.map((x) => x.url));
          const { now } = clock();
          const ops = [];
          let skipped = 0;
          for (const x of all) {
            if (x.kindConfirmed) {
              skipped++;
              continue;
            }
            const next = kinds.get(x.url);
            if (next && next !== x.kind) ops.push({ op: "put", table: "sitePage", row: { ...x, kind: next, kindConfirmed: false, updatedBy: CLAUDE, updatedAt: now } });
          }
          return { ops, result: { examined: all.length, skipped } };
        },
        { dryRun },
      );
      const n = out.changes.filter((c) => c.status === "update").length || out.changes.filter((c) => c.status === "updated").length;
      return json({
        project: projectRef(p),
        ...writeReport(n ? `${dryRun ? "Would change" : "Changed"} the kind of ${n} page${n === 1 ? "" : "s"} (${out.result.examined} examined, ${out.result.skipped} confirmed and left alone).` : `No kind changes (${out.result.examined} examined, ${out.result.skipped} confirmed).`, out),
        examined: out.result.examined,
        confirmedLeftAlone: out.result.skipped,
        pages: out.changes.slice(0, 25).map((c) => ({ page: c.after?.url, from: c.before?.kind ?? null, to: c.after?.kind })),
      });
    }),
  );

  server.registerTool(
    "set_page_kind",
    {
      title: "Set a page's kind",
      description: `The Schema screen's kind dropdown: set the kind of one or more inventory pages and mark it confirmed (a decision, not a guess). Pages are full URLs or paths on the client's site ("/ceramic-coating/"); they must already be in the inventory (run_site_inventory). Kinds: ${PAGE_KINDS.join(", ")}. dryRun first.`,
      inputSchema: { project: PROJECT, pages: z.array(z.string().min(1).max(2000)).min(1).max(200), kind: z.enum(PAGE_KINDS), evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(async ({ project, pages, kind, evidence, dryRun }) => {
      const p = await resolveProject(project);
      const wanted = pages.map((u) => ({ input: u, key: canonicalUrlKey(siteUrlFor(p, u)) }));
      const out = await writeTables(
        ["sitePage"],
        (t) => {
          const byId = new Map((t.sitePage || []).filter((x) => x.projectId === p.id).map((x) => [x.id, x]));
          const { now } = clock();
          const ops = [];
          const result = [];
          for (const w of wanted) {
            const row = w.key ? byId.get(SITE_ID(p.id, w.key)) : undefined;
            if (!row) {
              result.push({ page: w.input, result: "not in the page inventory" });
              continue;
            }
            if (row.kind === kind && row.kindConfirmed) {
              result.push({ page: row.url, result: `already ${kind} (confirmed)` });
              continue;
            }
            ops.push({ op: "put", table: "sitePage", row: { ...row, kind, kindConfirmed: true, kindSetBy: CLAUDE, updatedBy: CLAUDE, updatedAt: now, ...(evidence ? { evidence } : {}) } });
            result.push({ page: row.url, result: `${row.kind ?? "no kind"}${row.kindConfirmed ? " (confirmed)" : ""} → ${kind} (confirmed)` });
          }
          return { ops, result };
        },
        { dryRun },
      );
      const n = out.result.filter((r) => r.result.includes("→")).length;
      return json({ project: projectRef(p), ...writeReport(n ? `${dryRun ? "Would set" : "Set"} ${n} page${n === 1 ? "" : "s"} to ${kind}.` : "Nothing changed.", out), pages: out.result });
    }),
  );

  server.registerTool(
    "confirm_page_kinds",
    {
      title: "Confirm the guessed page kinds",
      description:
        "The Schema screen's 'Confirm': accept this app's guessed kinds as they stand, so nothing downstream treats a guess as a fact only until someone agrees. Only pages that HAVE a guess and aren't confirmed yet are touched. Pass urls (full URLs or paths) for those pages, or confirm: true to accept every guess for the client, optionally narrowed with kinds. Review first (list_site_pages, or dryRun): a confirmed kind survives every later crawl. Marked as confirmed by Claude.",
      inputSchema: {
        project: PROJECT,
        urls: z.array(z.string().min(1).max(2000)).max(500).optional().describe("Only these pages."),
        kinds: z.array(z.enum(PAGE_KINDS)).optional().describe("Only pages guessed as these kinds."),
        confirm: z.boolean().optional().describe("Required to confirm every guess when no urls are given."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, urls, kinds, confirm, evidence, dryRun }) => {
      const p = await resolveProject(project);
      if (!urls?.length && !confirm && !dryRun) throw new Error("Pass urls for the pages to confirm, or confirm: true to accept every guess (dryRun shows what that would be).");
      const keys = urls?.length ? new Set(urls.map((u) => canonicalUrlKey(siteUrlFor(p, u))).filter(Boolean)) : null;
      const out = await writeTables(
        ["sitePage"],
        (t) => {
          const { now } = clock();
          const ops = (t.sitePage || [])
            .filter((x) => x.projectId === p.id && x.kind && !x.kindConfirmed && (!keys || keys.has(x.urlKey)) && (!kinds || kinds.includes(x.kind)))
            .map((x) => ({ op: "put", table: "sitePage", row: { ...x, kindConfirmed: true, kindSetBy: CLAUDE, updatedBy: CLAUDE, updatedAt: now, ...(evidence ? { evidence } : {}) } }));
          return { ops };
        },
        { dryRun },
      );
      const tally = {};
      for (const c of out.changes) tally[c.after?.kind] = (tally[c.after?.kind] ?? 0) + 1;
      const n = out.changes.length;
      return json({ project: projectRef(p), ...writeReport(n ? `${dryRun ? "Would confirm" : "Confirmed"} ${n} guessed kind${n === 1 ? "" : "s"}.` : "Nothing to confirm: no unconfirmed guesses match.", out), byKind: tally, pages: out.changes.slice(0, 25).map((c) => ({ page: c.after?.url, kind: c.after?.kind })) });
    }),
  );

  server.registerTool(
    "trace_redirects",
    {
      title: "Trace where URLs redirect to",
      description:
        "Follow each URL's redirects hop by hop (plain HTTP, free; at most 4 at once, polite to each host): the chain with every status, the final URL and status, loops and errors. Saved the way the app saves a trace (one result per URL, replaced by the next trace), so links_to_page and redirect_results see it. dryRun traces and shows the result without saving. Up to 100 URLs.",
      inputSchema: { urls: z.array(z.string().min(4).max(2000)).min(1).max(100), evidence: EVIDENCE, dryRun: DRY_RUN },
    },
    guarded(async ({ urls, evidence, dryRun }) => {
      const items = [];
      const seen = new Set();
      for (const raw of urls) {
        const key = canonicalUrlKey(raw);
        if (!key) throw new Error(`"${raw}" is not a web address.`);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ id: key, pageUrl: /^https?:\/\//i.test(raw) ? raw : `https://${raw}` });
      }
      const job = await runCompanionJob("redirect-trace", items, { settings: { concurrency: 4, perHostDelayMs: 500 } });
      const { now } = clock();
      const rows = job.results.map((r) => ({
        id: r.id,
        url: r.url,
        chain: Array.isArray(r.chain) ? r.chain : [],
        finalUrl: r.finalUrl,
        finalStatus: r.finalStatus,
        loop: r.loop,
        checkedAt: r.checkedAt ?? now,
        error: r.error,
        updatedBy: CLAUDE,
        ...(evidence ? { evidence } : {}),
      }));
      const changes = rows.length && !dryRun ? await putRows("redirectResult", rows, false) : [];
      const hops = (r) => r.chain.filter((h) => h.status >= 300 && h.status < 400).length;
      const view = rows.map((r) => ({ url: r.url, hops: hops(r), finalUrl: r.finalUrl ?? null, finalStatus: r.finalStatus ?? null, ...(r.loop ? { loop: true } : {}), ...(r.error ? { error: r.error } : {}), chain: r.chain.map((h) => `${h.status} ${h.url}${h.location ? ` → ${h.location}` : ""}`), ...(r.error || r.loop || (r.finalStatus && (r.finalStatus < 200 || r.finalStatus >= 300)) ? { problem: true } : {}) }));
      return json({
        ...writeReport(`${dryRun ? "Traced" : "Traced and saved"} ${rows.length} URL${rows.length === 1 ? "" : "s"}: ${view.filter((v) => v.problem).length} with a problem, ${view.filter((v) => v.hops > 1).length} with a chain.${dryRun ? " Nothing saved (dry run)." : ""}`, { dryRun: !!dryRun, wrote: changes.some((c) => c.status === "inserted" || c.status === "updated"), changes: [] }),
        results: view,
        ...(job.cancelled ? { stopped: "The server stopped the check early." } : {}),
      });
    }),
  );

  server.registerTool(
    "check_domain_dr",
    {
      title: "Domain Rating of a few sites (Ahrefs free)",
      description:
        "Ahrefs' free Domain Rating for up to 50 sites, one request each, using the server's Ahrefs key (counts no API units). READS ONLY: nothing is saved to the app's DR cache or the Marketplace (the app's own 'Check DR' stores and shares it). For a quick look at a vendor or a linking site. Errors per site are shown, not hidden.",
      inputSchema: { domains: z.array(z.string().min(3).max(300)).min(1).max(50) },
    },
    guarded(async ({ domains }) => {
      const items = [];
      const seen = new Set();
      for (const d of domains) {
        const host = metricsHost(d);
        if (!host) throw new Error(`"${d}" is not a domain.`);
        if (seen.has(host)) continue;
        seen.add(host);
        items.push({ id: host, domain: host });
      }
      const job = await runCompanionJob("domain-dr-free", items, { provider: { name: "ahrefs" } });
      return json({
        source: "Ahrefs free domain-rating endpoint, live",
        results: job.results.map((r) => ({ domain: r.domain ?? r.id, domainRating: r.domainRating ?? null, checkedAt: r.checkedAt ? new Date(r.checkedAt).toISOString() : null, ...(r.error ? { error: r.error } : {}) })),
        saved: false,
      });
    }),
  );
}
