// ---------------------------------------------------------------------------
// Competitor research (docs/COMPETITOR-RESEARCH.md): plan, price, ask and store the four paid reads, and read them back.
//
//   gap        the competitors' keywords       DataForSEO Labs (ranked_keywords | domain_intersection) or Ahrefs organic-keywords
//   pages      the competitors' top pages      DataForSEO Labs relevant_pages or Ahrefs top-pages
//   authority  Domain Rating and traffic       Ahrefs *-history or DataForSEO historical_rank_overview + backlinks history, a MONTH a site, once
//   broken     links to dead pages (404, 410)  Ahrefs broken-backlinks or DataForSEO backlinks (is_broken)
//
// The standing money rule: every read has a price shown first. `plan()` is that price and writes nothing; `pull()` without `confirm`
// IS `plan()`. With `confirm` every request is reserved through the daily spend ceiling (server/companionMount.mjs createSpendGuard)
// before it is made, DataForSEO's own `cost` and Ahrefs' units read back from the account are recorded on the read, and the DataForSEO
// ledger (server/dfsClient.mjs) sees the run. At the ceiling a read stops, keeps what it has, and says so. Nothing runs on its own except
// the monthly authority switch, which is OFF until the owner turns it on (server/researchScheduler.mjs).
// ---------------------------------------------------------------------------

import { runScope } from "./dfsClient.mjs";
import { logApiUse } from "./apiUseSink.mjs";
import { host as hostOf, gapAhrefs, gapDataforseo, pagesAhrefs, pagesDataforseo, authorityAhrefs, authorityDataforseo, brokenAhrefs, brokenDataforseo, ahrefsUsage } from "./researchProviders.mjs";
import { AUTHORITY_BACKFILL_MONTHS, BROKEN_DEFAULT_ROWS, GAP_DEFAULT_ROWS, PAGES_DEFAULT_ROWS, RESEARCH_FEATURES, RESEARCH_SOURCES, estimateAuthority, estimateAuthorityMonthly, estimateBroken, estimateGap, estimatePages } from "../src/lib/research/prices.ts";
import { monthsBetween, readFrom } from "../src/lib/research/authority.ts";
import { reclaimRows } from "../src/lib/research/broken.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";

const DAY = 86_400_000;
const FEATURE_LABEL = { gap: "Keyword gap", pages: "Top pages", authority: "Authority history", broken: "Broken backlinks" };
/** The name each read goes by in the usage log (src/lib/costs/apiUse.ts). */
const USE_FEATURE = { gap: "keyword-gap", pages: "top-pages", authority: "authority", broken: "broken-backlinks" };

export const sourcesOf = (env = process.env) => ({ dataforseo: !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD), ahrefs: !!env.AHREFS_API_KEY });

/**
 * A failure that will repeat for every competitor (a refused login or key, no funds, a spent limit): the rest of the run stops. Any other failure
 * (a network error, a bad answer for one site) is that competitor's alone: the others are still read.
 */
const ACCOUNT_LEVEL = /invalid token|unauthori[sz]ed|authenticat|forbidden|api key|invalid (login|credentials)|payment|insufficient|funds|balance|credit|limit reached|\(40[0-3]\d\d\)|HTTP 40[123]\b/i;

const noKey = (source) => `No ${source === "ahrefs" ? "Ahrefs API key" : "DataForSEO login"} is saved on the server (Imports → API connections), so it can't read from ${source === "ahrefs" ? "Ahrefs" : "DataForSEO"}.`;

/**
 * @param {{
 *   store: ReturnType<import("./researchStore.mjs").createResearchStore>,
 *   spend: { reserve(c: object): Promise<{ ok: boolean, reason?: string }>, record?(c: object): Promise<void> },
 *   readProject: (id: string) => Promise<object | null>,
 *   readTables?: (names: string[]) => Promise<Record<string, object[]>>,
 *   fetchImpl?: typeof fetch, env?: Record<string, string | undefined>, now?: () => number,
 * }} deps
 */
export function createResearch(deps) {
  const { store, spend, readProject, readTables = async () => ({}), now = Date.now } = deps;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const envOf = () => deps.env ?? process.env;
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const thisMonth = () => today().slice(0, 7);
  /** Authority reads in flight (feature|domain|source|month): two clients sharing a competitor, or a person and the monthly pass, never both buy it. */
  const inflight = new Set();

  const competitorsOf = (project) => {
    const own = projectDomain(project);
    return [...new Set((project.competitorDomains ?? []).map(hostOf).filter((d) => d && d !== own))];
  };

  function checkInputs(o) {
    if (!RESEARCH_FEATURES.includes(o.feature)) throw Object.assign(new Error(`feature must be one of ${RESEARCH_FEATURES.join(", ")}`), { status: 400 });
    if (!RESEARCH_SOURCES.includes(o.source)) throw Object.assign(new Error(`source must be one of ${RESEARCH_SOURCES.join(", ")}`), { status: 400 });
  }

  /** What a read would be and cost. Free: nothing is called and nothing is written. */
  async function plan(o) {
    checkInputs(o);
    const project = o.project ?? (await readProject(o.client));
    if (!project) throw Object.assign(new Error("No such client."), { status: 404 });
    const client = project.id;
    const own = projectDomain(project) ?? null;
    const env = envOf();
    const source = o.source;
    const method = source === "dataforseo" && o.method === "intersection" ? "intersection" : "ranked";
    const targets = [];
    let estimate;
    let note = null;
    if (o.feature === "gap" || o.feature === "pages") {
      const chosen = o.competitors?.length ? o.competitors.map(hostOf).filter(Boolean) : competitorsOf(project);
      const rows = o.rows ?? (o.feature === "gap" ? GAP_DEFAULT_ROWS : PAGES_DEFAULT_ROWS);
      for (const d of chosen) {
        const last = store.reads({ feature: o.feature, client, domain: d, source, limit: 1 })[0];
        targets.push({ domain: d, action: "read", lastRead: last ? { at: last.at, rows: last.rows } : null });
      }
      if (o.feature === "gap" && method === "intersection" && !own) note = "The client has no website domain on file, so the DataForSEO intersection read can't be made.";
      estimate = o.feature === "gap" ? estimateGap({ source, competitors: targets.length, rows, method, env }) : estimatePages({ source, competitors: targets.length, rows, env });
      if (!targets.length) note = "No competitors are chosen for this client yet (Competitors → choose them), so there is nothing to read.";
    } else if (o.feature === "authority") {
      const domains = [...(own ? [own] : []), ...competitorsOf(project)];
      const month = thisMonth();
      let reading = 0;
      let maxMonths = 1;
      for (const d of domains) {
        const have = store.authorityReadFor(d, source, month);
        if (have) targets.push({ domain: d, action: "skip", reason: `already read in ${month} (${new Date(have.at).toISOString().slice(0, 10)}): a site's month is bought once`, lastRead: { at: have.at, rows: have.rows } });
        else {
          const from = readFrom(store.authorityMonths(d, source), today(), AUTHORITY_BACKFILL_MONTHS);
          const months = monthsBetween(from.slice(0, 7), month);
          maxMonths = Math.max(maxMonths, months);
          reading++;
          targets.push({ domain: d, action: "read", from, months });
        }
      }
      // Each site's own span is priced separately and summed.
      const parts = targets.filter((t) => t.action === "read").map((t) => estimateAuthority({ source, domains: 1, months: t.months, env }));
      estimate = sumEstimates(parts, source, `${reading} site${reading === 1 ? "" : "s"} to read`);
      if (!domains.length) note = "The client has no website domain on file and no competitors are chosen.";
      else if (!reading) note = `Every site was already read in ${month}: nothing to buy until next month.`;
    } else {
      if (!own) note = "The client has no website domain on file.";
      const last = own ? store.reads({ feature: "broken", client, domain: own, source, limit: 1 })[0] : null;
      if (own) targets.push({ domain: own, action: "read", lastRead: last ? { at: last.at, rows: last.rows } : null });
      estimate = estimateBroken({ source, rows: o.rows ?? BROKEN_DEFAULT_ROWS, env });
    }
    const keys = sourcesOf(env);
    return { feature: o.feature, label: FEATURE_LABEL[o.feature], source, ownDomain: own, ...(o.feature === "gap" && source === "dataforseo" ? { method } : {}), client, clientName: project.name ?? client, targets, estimate, keyOnServer: keys[source], keysOnServer: keys, ...(note ? { note } : {}) };
  }

  const dfsLedgerOpts = (project, o) => ({ client: project.id, feature: "competitor-research", action: FEATURE_LABEL[o.feature], label: `${FEATURE_LABEL[o.feature]}: ${project.name ?? project.id}`.slice(0, 120), source: o.trigger === "schedule" ? "schedule" : "person" });

  /** Make the read (when `confirm`), store it, say what it cost. Without `confirm` it is only `plan()`. */
  async function pull(o) {
    const p = await plan(o);
    const readable = p.targets.filter((t) => t.action === "read");
    if (!o.confirm) return { ok: true, dryRun: true, wrote: false, ...p };
    if (!p.keyOnServer) return { ok: false, code: "no-key", message: noKey(o.source), ...p, dryRun: false, wrote: false };
    if (o.feature === "gap" && p.method === "intersection" && !p.ownDomain) return { ok: false, code: "no-domain", message: "The client has no website domain on file, so the DataForSEO intersection read can't be made.", ...p, dryRun: false, wrote: false };
    if (!readable.length) return { ok: true, dryRun: false, wrote: false, reads: [], spent: {}, ...p };
    const project = o.project ?? (await readProject(o.client));
    const env = envOf();
    const trigger = o.trigger === "schedule" ? "schedule" : "person";
    const reads = [];
    /** Failures that did not stop the run: a competitor whose read failed while the others were still read. */
    const errors = [];
    let stopped = null;
    let spentUsd = 0;
    let spentUnits = 0;
    let anyUnits = false;
    const rows = o.rows;
    await runScope(dfsLedgerOpts(project, o), async () => {
      for (const t of readable) {
        const flightKey = o.feature === "authority" ? `${t.domain}|${o.source}|${thisMonth()}` : null;
        if (flightKey) {
          // Checked again here: another read may have stored or started this site's month since the plan was made.
          if (inflight.has(flightKey) || store.authorityReadFor(t.domain, o.source, thisMonth())) {
            reads.push({ domain: t.domain, ok: false, rows: 0, skipped: "already read or being read this month" });
            continue;
          }
          inflight.add(flightKey);
        }
        try {
          // The ceiling counts the estimate reserved for each request; `extra` is what Ahrefs charged beyond it.
          let reserved = 0;
          const ctx = {
            fetchImpl,
            env,
            today,
            reserve: async (c) => {
              const v = await spend.reserve(c);
              if (v.ok) reserved += c.ahrefsUnits ?? 0;
              return v;
            },
          };
          const before = o.source === "ahrefs" ? await ahrefsUsage({ fetchImpl, env }) : null;
          let got;
          try {
            got = await readOne(ctx, o, t, p);
          } catch (e) {
            const why = String(e?.message || e);
            store.addRead({ feature: o.feature, client: project.id, domain: t.domain, source: o.source, status: "failed", note: why.slice(0, 300), trigger, period: o.feature === "authority" ? thisMonth() : null, at: now() });
            reads.push({ domain: t.domain, ok: false, error: why });
            errors.push({ domain: t.domain, error: why });
            // A refused login or key would fail every competitor the same way: stop. A network error or a bad answer for one site is that site's alone.
            if (ACCOUNT_LEVEL.test(why)) {
              stopped = why;
              break;
            }
            continue;
          }
          let units = null;
          if (o.source === "ahrefs") {
            const after = await ahrefsUsage({ fetchImpl, env });
            units = before != null && after != null ? Math.max(0, after - before) : null;
            // Book what Ahrefs really charged beyond what was reserved, so the daily ceiling stays true.
            if (units != null && units > reserved) await spend.record?.({ ahrefsUnits: units - reserved });
            if (units != null) {
              spentUnits += units;
              anyUnits = true;
            }
            // The usage log (server/apiUse.mjs): the client's own read, in Ahrefs units (read back, or the reserved estimate when the counter could not be read).
            if (got.requests !== 0) {
              const feature = USE_FEATURE[o.feature] + (o.feature === "authority" && trigger === "schedule" ? "-monthly" : "");
              if (units != null) logApiUse({ source: "ahrefs", feature, units, basis: "read", client: project.id, what: t.domain });
              else if (reserved) logApiUse({ source: "ahrefs", feature, units: reserved, basis: "estimated", client: project.id, what: t.domain });
            }
          }
          const usd = o.source === "dataforseo" ? got.spent?.dataforseoUsd ?? 0 : null;
          if (usd) spentUsd += usd;
          const stoppedHere = got.stopped ?? null;
          // `error`: the read failed part way (a later request failed after earlier ones were paid for); `stopped` alone is the spend ceiling.
          const failedHere = got.error ?? null;
          const empty = got.requests === 0;
          if (!empty) {
            const read = store.addRead({ feature: o.feature, client: project.id, domain: t.domain, source: o.source, usd, units, request: { method: p.method, rows: rows ?? null, from: t.from ?? null }, status: "ok", note: stoppedHere, trigger, period: o.feature === "authority" ? thisMonth() : null, at: now() });
            const full = { ...read, client: project.id, domain: t.domain, source: o.source };
            const stored = storeRows(o.feature, full, got);
            reads.push({ domain: t.domain, ok: true, rows: stored, readId: read.id, costUsd: usd, units, ...(stoppedHere ? { stopped: stoppedHere } : {}) });
          } else reads.push({ domain: t.domain, ok: false, rows: 0, stopped: stoppedHere });
          if (failedHere) {
            // What was fetched is kept and says so; the other competitors are still read (unless the failure is the account's).
            errors.push({ domain: t.domain, error: failedHere });
            if (ACCOUNT_LEVEL.test(failedHere)) {
              stopped = failedHere;
              break;
            }
          } else if (stoppedHere) {
            stopped = stoppedHere;
            break;
          }
        } finally {
          if (flightKey) inflight.delete(flightKey);
        }
      }
    });
    return { ok: reads.some((r) => r.ok) || (!stopped && !errors.length), dryRun: false, wrote: reads.some((r) => r.ok), ...p, reads, ...(errors.length ? { errors } : {}), spent: { ...(o.source === "dataforseo" ? { dataforseoUsd: +spentUsd.toFixed(4) } : {}), ...(o.source === "ahrefs" ? { ahrefsUnits: anyUnits ? spentUnits : null } : {}) }, ...(stopped ? { stopped } : {}) };
  }

  async function readOne(ctx, o, t, p) {
    const dfs = o.source === "dataforseo";
    if (o.feature === "gap") {
      const own = p.ownDomain;
      return dfs ? gapDataforseo(ctx, { domain: t.domain, clientDomain: own, rows: o.rows ?? GAP_DEFAULT_ROWS, method: p.method }) : gapAhrefs(ctx, { domain: t.domain, rows: o.rows ?? GAP_DEFAULT_ROWS });
    }
    if (o.feature === "pages") return dfs ? pagesDataforseo(ctx, { domain: t.domain, rows: o.rows ?? PAGES_DEFAULT_ROWS }) : pagesAhrefs(ctx, { domain: t.domain, rows: o.rows ?? PAGES_DEFAULT_ROWS });
    if (o.feature === "authority") return dfs ? authorityDataforseo(ctx, { domain: t.domain, from: t.from }) : authorityAhrefs(ctx, { domain: t.domain, from: t.from });
    return dfs ? brokenDataforseo(ctx, { domain: t.domain, rows: o.rows ?? BROKEN_DEFAULT_ROWS }) : brokenAhrefs(ctx, { domain: t.domain, rows: o.rows ?? BROKEN_DEFAULT_ROWS });
  }
  
  function storeRows(feature, read, got) {
    if (feature === "gap") return store.addKeywords(read, got.rows);
    if (feature === "pages") return store.addPages(read, got.rows);
    if (feature === "authority") return store.addAuthority(read, got.points);
    return store.addBroken(read, got.rows);
  }

  // --- reading back (free) -----------------------------------------------------------------------------------------------------

  async function ownDomain(client) {
    const p = await readProject(client);
    return { project: p, domain: p ? (projectDomain(p) ?? null) : null };
  }

  /** Stored competitor keywords for the gap (the client's own positions are added by the caller: lib/research/gap.ts). */
  async function gapView(client, { source = null } = {}) {
    const { project, domain } = await ownDomain(client);
    if (!project) throw Object.assign(new Error("No such client."), { status: 404 });
    const { reads, rows } = store.gapRows(client, { source });
    return { client, clientName: project.name ?? client, domain, chosen: competitorsOf(project), cities: citiesOf(project), reads, rows };
  }

  async function pagesView(client, { source = null } = {}) {
    const { project, domain } = await ownDomain(client);
    if (!project) throw Object.assign(new Error("No such client."), { status: 404 });
    const { reads, rows } = store.pageRows(client, { source });
    // A page's keywords: the stored keyword-gap rows that rank on that very page (so a page links into the gap). Labs names no top keyword: it is the page's biggest.
    const gap = store.gapRows(client).rows;
    const byUrl = new Map();
    for (const g of gap) {
      if (!g.url) continue;
      const k = `${g.domain}|${urlKey(g.url)}`;
      (byUrl.get(k) ?? byUrl.set(k, []).get(k)).push(g);
    }
    const pages = rows.map((r) => {
      const kws = (byUrl.get(`${r.domain}|${urlKey(r.url)}`) ?? []).slice().sort((a, b) => (b.traffic ?? 0) - (a.traffic ?? 0) || (b.volume ?? 0) - (a.volume ?? 0));
      const top = r.topKeyword ? null : kws[0];
      return { ...r, topKeyword: r.topKeyword ?? top?.keyword ?? null, topPosition: r.topPosition ?? top?.position ?? null, topVolume: r.topVolume ?? top?.volume ?? null, keywordsInGap: kws.map((k) => k.keyword) };
    });
    return { client, clientName: project.name ?? client, domain, chosen: competitorsOf(project), reads, pages };
  }

  async function authorityView(client) {
    const { project, domain } = await ownDomain(client);
    if (!project) throw Object.assign(new Error("No such client."), { status: 404 });
    const comps = competitorsOf(project);
    const domains = [...(domain ? [domain] : []), ...comps];
    const sw = store.getSwitch(client, "authority");
    const source = sw.source ?? "ahrefs";
    const reads = store.reads({ feature: "authority", client, limit: 50 });
    return { client, clientName: project.name ?? client, domain, competitors: comps, rows: store.authoritySeries(domains), reads, switch: { on: sw.on, source: sw.source, since: sw.since, monthly: estimateAuthorityMonthly({ source, domains: domains.length, env: envOf() }), domains: domains.length }, thisMonth: thisMonth() };
  }

  async function brokenView(client) {
    const { project, domain } = await ownDomain(client);
    if (!project) throw Object.assign(new Error("No such client."), { status: 404 });
    const { read, rows } = store.brokenRows(client);
    const t = await readTables(["sitePage"]);
    const pages = (t.sitePage ?? []).filter((s) => s.projectId === client).map((s) => ({ url: s.url, kind: s.kind ?? null }));
    return { client, clientName: project.name ?? client, domain, read, pages: pages.length, rows: reclaimRows(rows, pages) };
  }

  /** The monthly authority switch. Switching ON spends every month: without `confirm` it only shows the monthly price. Off needs no confirm. */
  async function setAuthoritySwitch(o) {
    const project = o.project ?? (await readProject(o.client));
    if (!project) throw Object.assign(new Error("No such client."), { status: 404 });
    const source = o.source && RESEARCH_SOURCES.includes(o.source) ? o.source : "ahrefs";
    const domains = [...(projectDomain(project) ? [projectDomain(project)] : []), ...competitorsOf(project)];
    const monthly = estimateAuthorityMonthly({ source, domains: domains.length, env: envOf() });
    const cur = store.getSwitch(project.id, "authority");
    if (!o.on) return { ok: true, wrote: cur.on, switch: cur.on ? store.setSwitch(project.id, "authority", { on: false }) : cur, monthly };
    if (!o.confirm) return { ok: true, dryRun: true, wrote: false, switch: cur, source, domains: domains.length, monthly, keyOnServer: sourcesOf(envOf())[source], note: `Switching on reads ${domains.length} site${domains.length === 1 ? "" : "s"} once a month from ${source}: ${monthly.label}. Nothing runs until you confirm.` };
    return { ok: true, dryRun: false, wrote: true, switch: store.setSwitch(project.id, "authority", { on: true, source }), source, domains: domains.length, monthly };
  }

  return { plan, pull, gapView, pagesView, authorityView, brokenView, setAuthoritySwitch, competitorsOf, sources: () => sourcesOf(envOf()), thisMonth };
}

function sumEstimates(parts, source, label) {
  const sum = (k) => parts.reduce((n, p) => n + (p[k] ?? 0), 0);
  const e = { requests: sum("requests"), rows: sum("rows"), label: parts.length ? `${parts[0].label.replace(/^(up to |about )/, "")} …` : "nothing to read" };
  if (source === "dataforseo") e.dataforseoUsd = +sum("dataforseoUsd").toFixed(4);
  else e.ahrefsUnits = sum("ahrefsUnits");
  e.label = parts.length ? (source === "dataforseo" ? `about $${e.dataforseoUsd.toFixed(2)} on DataForSEO` : `about ${Math.round(e.ahrefsUnits).toLocaleString("en-US")} Ahrefs units`) + ` (${label}; the real figure is read back after)` : "nothing to read this month";
  return e;
}

const urlKey = (u) => String(u ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");

/** The cities a keyword can name for this client: its cities, its planned places, and the business address's city. */
export function citiesOf(project) {
  const out = [...(project.cities ?? []), ...(project.localPlaces ?? []).map((p) => p?.name), project.business?.addressLocality];
  return [...new Set(out.filter((c) => typeof c === "string" && c.trim()).map((c) => c.trim()))];
}
