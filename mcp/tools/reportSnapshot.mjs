// Frozen snapshots of a client (docs/DATA-PLAN.md §5.2; src/lib/report/snapshot.ts): the baseline written when a start date is saved, the monthly
// summary written on the 1st, and the "now" a "Since we started" draft is compared with. `snapshotFor` is what the SERVER runs (server/reportService.mjs),
// the same way it runs `reportFor` for the monthly report: it reads the stored Search Console days, rank checks, map scans, AI rounds, backlink
// imports, Link Plan and Work Plan, never calls a paid service, and writes nothing.
import { authedFetch } from "../vaultSource.mjs";
import { __splitByProject } from "../vaultSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { linksWithQuarantine } from "../anchors.mjs";
import { usableRange, covers } from "../../src/lib/gsc/coverage.ts";
import { assemble, gscWindow, issuesPart, linksPart, workPart, specAsOf } from "../../src/lib/report/snapshot.ts";
import { gscClientForProject, summaryWithoutExcluded } from "../gscSource.mjs";
import { market } from "./competitors.mjs";
import { readIssueEvents } from "./issues.mjs";

const q = encodeURIComponent;
/** The query string a spec is sent as (server/snapshotData.mjs specFromQuery). */
export const specQuery = (spec) => (spec.kind === "month" ? `kind=month&month=${q(spec.month)}` : `kind=${spec.kind}&day=${q(spec.day)}`);

/** Referring domains the client has, spam left out, with the first day each was seen (null: no backlink data at all). */
async function referringDomains(p, asOf) {
  const names = ["backlinkImport", "verificationResult", "linkVerdict", "backlinkMeta"];
  const { tables } = await readTables(names);
  const mine = (rows) => (rows || []).filter((r) => r && r.projectId === p.id);
  if (!mine(tables.backlinkImport).length) return null; // the rows themselves are read from the backlink store (linksWithQuarantine)
  const [exp] = __splitByProject({
    project: [p],
    backlinkImport: mine(tables.backlinkImport),
    verificationResult: mine(tables.verificationResult),
    linkVerdict: mine(tables.linkVerdict),
    backlinkMeta: (tables.backlinkMeta || []).filter((m) => m?.id === p.id),
  });
  const { links } = await linksWithQuarantine(exp);
  const first = new Map();
  for (const l of links) {
    if (l.quarantined || !l.sourceDomainKey) continue;
    const seen = l.firstSeen || null;
    const cur = first.get(l.sourceDomainKey);
    first.set(l.sourceDomainKey, cur === undefined ? seen : cur && seen ? (seen < cur ? seen : cur) : cur || seen);
  }
  let referring = 0;
  let undated = 0;
  for (const d of first.values()) {
    if (!d) undated++;
    else if (d <= asOf) referring++;
  }
  return { referring, undated };
}

/**
 * One client's snapshot for a spec (start / month / now). `tables` must hold workItem and linkPlanItem. `prefer` lists the (prompt, platform) pairs whose
 * answers to show first, so a "now" shows the same questions as the baseline did.
 * @param {object} p  the project row
 * @param {import("../../src/lib/report/snapshot.ts").SnapshotSpec} spec
 */
export async function snapshotFor(p, spec, { tables, today, takenAt = Date.now(), prefer = [] }) {
  const gaps = [];
  const asOf = specAsOf(spec);
  const client = { id: p.id, name: p.name, ...(p.domain ? { domain: p.domain } : {}) };
  const parts = {};

  // --- Search Console: the stored days only, never a partial window ---
  try {
    const win = gscWindow(spec);
    const gscClient = await gscClientForProject(p.id);
    const range = usableRange(gscClient, today);
    if (!gscClient) gaps.push("Not connected to Search Console, so there are no traffic numbers.");
    else if (!range.ok) gaps.push(range.reason);
    else if (!covers(range, win.start, win.end)) gaps.push(`The stored Search Console history runs ${range.from} to ${range.to}, which doesn't cover ${win.start} to ${win.end}, so there are no traffic numbers for that period.`);
    else {
      // Without the client's excluded pages, as the lists leave them out (audit #11).
      const s = (await summaryWithoutExcluded(gscClient, win.start, win.end)).summary ?? {};
      if ((s.clicks ?? 0) > 0 || (s.impressions ?? 0) > 0) {
        parts.search = { source: "Google Search Console", day: win.start, dayTo: win.end, period: win, clicks: s.clicks ?? 0, impressions: s.impressions ?? 0, ctr: s.ctr ?? 0, position: s.position ? Math.round(s.position * 10) / 10 : null };
      } else gaps.push(`Search Console has no stored clicks or impressions for ${win.start} to ${win.end}.`);
    }
  } catch (e) {
    gaps.push(`Search Console could not be read: ${String(e?.message || e).slice(0, 160)}`);
  }

  // --- rank checks, the shop's rating, map grid scans ---
  try {
    const m = await market(`snapshot?client=${q(p.id)}&${specQuery(spec)}`);
    parts.rankings = m.rankings ?? null;
    parts.gbp = m.gbp ?? null;
    parts.mapGrid = m.mapGrid ?? null;
    if (!m.rankings) gaps.push("No rank checks are stored for the period.");
    if (!m.mapGrid) gaps.push("No map grid scan is stored for the period.");
  } catch (e) {
    gaps.push(`The rank checks could not be read: ${String(e?.message || e).slice(0, 160)}`);
  }

  // --- AI answers ---
  try {
    const pref = prefer.map((x) => `${x.promptId}:${x.platform}`).join(",");
    const res = await authedFetch(`/api/ai/snapshot?client=${q(p.id)}&${specQuery(spec)}${pref ? `&prefer=${q(pref)}` : ""}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) parts.ai = body.ai ?? null;
    if (!parts.ai) gaps.push("No AI answers are stored for the period.");
  } catch (e) {
    gaps.push(`The AI answers could not be read: ${String(e?.message || e).slice(0, 160)}`);
  }

  // --- Google Analytics: visits and leads from Google, only for a client that has it connected (a client without it adds nothing) ---
  if (p.ga4?.propertyId) {
    try {
      const res = await authedFetch(`/api/ga4/screens/snapshot?client=${q(p.id)}&${specQuery(spec)}`);
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok && body.connected) {
        if (body.ga4) parts.ga4 = body.ga4;
        for (const g of body.gaps ?? []) gaps.push(g);
      } else gaps.push(`Google Analytics could not be read: ${String(body?.message || body?.code || `HTTP ${res.status}`).slice(0, 160)}`);
    } catch (e) {
      gaps.push(`Google Analytics could not be read: ${String(e?.message || e).slice(0, 160)}`);
    }
  }

  // --- links and work ---
  try {
    const domains = await referringDomains(p, asOf);
    const plan = (tables.linkPlanItem || []).filter((l) => l.projectId === p.id && l.status !== "cancelled");
    parts.links = linksPart(plan, domains, asOf);
  } catch (e) {
    gaps.push(`The links could not be counted: ${String(e?.message || e).slice(0, 160)}`);
  }
  parts.work = workPart((tables.workItem || []).filter((w) => w.projectId === p.id), asOf);

  // --- site issues: found, fixed, open and set aside as of the day, and the month's own list for a month ---
  try {
    const issues = (tables.issue || []).filter((i) => i.projectId === p.id);
    if (issues.length) {
      const { events, note } = await readIssueEvents(p.id);
      parts.issues = issuesPart(issues, events, spec);
      if (note) gaps.push(`The issue history could not be read, so the issue counts use each issue's own dates. ${note}`);
    }
  } catch (e) {
    gaps.push(`The issues could not be counted: ${String(e?.message || e).slice(0, 160)}`);
  }

  return assemble(spec, client, { ...parts, gaps }, takenAt);
}
