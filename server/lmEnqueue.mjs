// ---------------------------------------------------------------------------
// What to put in the LinkMap queue, and when (docs/LINKMAP-API-CONTRACT.md §4).
//
// The triggers are changes to a client's records: a kit's article or anchor saved or changed, a link verified live or its live
// version changed, a target page set or changed (or its competitors). Changes are made by the browser, by Claude through the MCP
// and by the placement monitor, so instead of hooking each writer the scanner READS the client's records and derives the jobs
// each should have. Every job carries a dedupe key made from the content (the article's hash, the live version's id and hash),
// so scanning the same state twice queues nothing twice, and a changed article makes a new key (which cancels the older QUEUED
// job for that subject).
//
// Only for a client whose "Send to LinkMap" switch is ON (`project.linkmapSync.on`), and only for records changed since it was
// switched on (`linkmapSync.since`): switching on never floods the queue with the client's whole history. "Score this one now"
// buttons queue a job for one record at the user's request (still only while the switch is on).
//
// Pure functions; the scanner that runs them is in server/index.mjs's startMarket.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { siteSetHash, subjectKeyOf } from "./lmQueue.mjs";
import { projectDomain } from "../src/lib/projectDomain.ts";

const sha = (s) => crypto.createHash("sha256").update(String(s ?? "")).digest("hex");
const short = (s) => sha(s).slice(0, 16);

/** The hash of what a draft score is about: the article, the anchor, the page it links to. */
export function draftSha(item, kit) {
  return short(`${kit?.copyText ?? ""}|${item.anchorText ?? kit?.link?.anchorText ?? ""}|${item.targetPage ?? ""}`);
}

/** The hash of what a live score is about: the live version's text, link, rel. */
export function liveSha(version) {
  const c = version.linkContext;
  return short(`${version.copyText ?? ""}|${c?.href ?? ""}|${c?.anchor ?? ""}|${c?.rel ?? ""}`);
}

/** The hash of what a page score is about: the keyword's chosen competitors (the page's own text is read by LinkMap). */
export function pageHash(keyword) {
  return short((keyword.competitors ?? []).map((c) => c.domain).sort().join(","));
}

/**
 * The CURRENT content hash of every subject a client has (subject key → hash): what a stored result must match to be current.
 * Draft: the article, anchor and target page. Live: the newest live version. Page: the chosen competitors.
 */
export function currentHashes({ project, tables }) {
  const mine = (rows) => (rows || []).filter((r) => r && r.projectId === project.id);
  const out = new Map();
  const kits = new Map(mine(tables.placementKit).map((k) => [k.linkPlanItemId, k]));
  const liveBy = new Map();
  for (const v of mine(tables.placementVersion)) {
    if (v.kind !== "live") continue;
    const cur = liveBy.get(v.linkPlanItemId);
    if (!cur || v.capturedAt > cur.capturedAt) liveBy.set(v.linkPlanItemId, v);
  }
  for (const item of mine(tables.linkPlanItem)) {
    const kit = kits.get(item.id);
    if (kit) out.set(subjectKeyOf("score_placement", project.id, { itemId: item.id, stage: "draft" }), draftSha(item, kit));
    const live = liveBy.get(item.id);
    if (live) out.set(subjectKeyOf("score_placement", project.id, { itemId: item.id, stage: "live" }), liveSha(live));
  }
  for (const k of mine(tables.trackedKeyword)) {
    if (k.pageUrl) out.set(subjectKeyOf("score_page", project.id, { pageUrl: k.pageUrl, keyword: k.query }), pageHash(k));
  }
  return out;
}

/**
 * The jobs a client's records call for.
 * @param {{ project: object, tables: Record<string, any[]>, since?: number }} o `since`: only records changed from then on.
 * @returns {{ kind: string, subject: object, dedupeKey: string, priority: number, trigger: string }[]}
 */
export function plannedJobs({ project, tables, since = 0 }) {
  const mine = (rows) => (rows || []).filter((r) => r && r.projectId === project.id);
  const out = [];
  const kits = new Map(mine(tables.placementKit).map((k) => [k.linkPlanItemId, k]));
  const liveBy = new Map();
  for (const v of mine(tables.placementVersion)) {
    if (v.kind !== "live") continue;
    const cur = liveBy.get(v.linkPlanItemId);
    if (!cur || v.capturedAt > cur.capturedAt) liveBy.set(v.linkPlanItemId, v);
  }
  for (const item of mine(tables.linkPlanItem)) {
    if (item.status === "cancelled") continue;
    const kit = kits.get(item.id);
    const live = liveBy.get(item.id);
    const isLive = item.status === "live" || item.status === "verified";
    // Before the link is live: the planned link, scored on the article as it stands.
    if (!isLive && kit && Math.max(kit.updatedAt ?? 0, item.updatedAt ?? 0) >= since) {
      out.push({ kind: "score_placement", subject: { itemId: item.id, stage: "draft" }, dedupeKey: `placement|${item.id}|draft|${draftSha(item, kit)}`, contentHash: draftSha(item, kit), priority: 5, trigger: "kit-saved" });
    }
    // Once it is live (verified) or its live version changed: scored from what is published.
    if (isLive && live && Math.max(live.capturedAt ?? 0, item.verifiedAt ?? 0) >= since) {
      out.push({ kind: "score_placement", subject: { itemId: item.id, stage: "live" }, dedupeKey: `placement|${item.id}|live|${live.id}|${liveSha(live)}`, contentHash: liveSha(live), priority: 4, trigger: "live-version" });
    }
  }
  // A keyword's target page, set or changed (or its competitors changed): what the page needs.
  for (const k of mine(tables.trackedKeyword)) {
    if (k.status !== "active" || !k.pageUrl) continue;
    if (Math.max(k.updatedAt ?? 0, k.addedAt ?? 0) < since) continue;
    const key = canonicalUrlKey(k.pageUrl);
    if (!key) continue;
    const comps = (k.competitors ?? []).map((c) => c.domain).sort().join(",");
    out.push({ kind: "score_page", subject: { pageUrl: k.pageUrl, keyword: k.query }, dedupeKey: `page|${key}|${String(k.query).toLowerCase()}|${short(comps)}`, contentHash: pageHash(k), priority: 6, trigger: "target-page" });
  }
  return out;
}

/**
 * The `gbp_decide` jobs for a client's main keywords (contract §14.3). `gaps` come from server/gbpTracker.mjs `gapJobs`: one per money
 * keyword with chosen map competitors, each with a fingerprint of what the gap says. The dedupe key holds the fingerprint, so the same
 * gap is never queued twice, and a gap that changed (a competitor chosen, a category added, a rating moved) is a new job that replaces an
 * older queued one for the keyword.
 */
export function gbpDecideJobs({ project, gaps }) {
  return (gaps || []).map((g) => ({ kind: "gbp_decide", subject: { keyword: g.keyword, gap: g.payload }, dedupeKey: `gbp|${project.id}|${String(g.keyword).toLowerCase()}|${g.fingerprint}`, contentHash: g.fingerprint, priority: 6, trigger: "gap-changed" }));
}

/** "Ask Jev again": the owner's request for one main keyword's gap, now (a new job even when the gap is unchanged). `gap` is gapJobs' entry for it. */
export function manualGbpJob({ project, gap, nonce }) {
  return { kind: "gbp_decide", subject: { keyword: gap.keyword, gap: gap.payload }, dedupeKey: `manual|gbp|${project.id}|${String(gap.keyword).toLowerCase()}|${nonce}`, contentHash: gap.fingerprint, priority: 2, trigger: "manual" };
}

/** One record, at the user's request: the job for a Link Plan item at a stage, or for a page. */
export function manualJob({ project, tables, kind, subject, nonce }) {
  const mine = (rows) => (rows || []).filter((r) => r && r.projectId === project.id);
  if (kind === "score_placement") {
    const item = mine(tables.linkPlanItem).find((i) => i.id === subject?.itemId);
    if (!item) throw Object.assign(new Error("No such Link Plan item for this client."), { status: 404, code: "not-found" });
    const stage = subject.stage === "live" ? "live" : "draft";
    const hash = currentHashes({ project, tables }).get(subjectKeyOf("score_placement", project.id, { itemId: item.id, stage })) ?? null;
    return { kind, subject: { itemId: item.id, stage }, dedupeKey: `manual|${item.id}|${stage}|${nonce}`, contentHash: hash, priority: 2, trigger: "manual" };
  }
  if (kind === "score_page") {
    const url = String(subject?.pageUrl ?? "");
    if (!canonicalUrlKey(url)) throw Object.assign(new Error("pageUrl must be a page address."), { status: 400, code: "bad-request" });
    const kw = subject.keyword ? mine(tables.trackedKeyword).find((k) => String(k.query).toLowerCase() === String(subject.keyword).trim().toLowerCase()) : null;
    return { kind, subject: { pageUrl: url, ...(subject.keyword ? { keyword: String(subject.keyword) } : {}) }, dedupeKey: `manual|page|${canonicalUrlKey(url)}|${nonce}`, contentHash: kw ? pageHash(kw) : null, priority: 2, trigger: "manual" };
  }
  if (kind === "site_plan") {
    // The owner's "Plan these pages": a set of pages and/or a pattern, all on the client's own site.
    const own = projectDomain(project);
    const bad = (m) => Object.assign(new Error(m), { status: 400, code: "bad-request" });
    const pages = Array.isArray(subject?.pages) ? subject.pages.map((u) => String(u).trim()).filter(Boolean) : undefined;
    const pattern = typeof subject?.pattern === "string" && subject.pattern.trim() ? subject.pattern.trim() : undefined;
    if (!own) throw bad("This client has no domain set, so its pages can't be planned.");
    for (const u of pages ?? []) {
      let h = null;
      try {
        h = new URL(u).hostname.toLowerCase().replace(/^www\./, "");
      } catch {
        /* handled below */
      }
      if (h !== own) throw bad(`${u} is not on ${own}.`);
    }
    const subj = { ...(pages ? { pages } : {}), ...(pattern ? { pattern } : {}), ...(typeof subject?.reason === "string" && subject.reason.trim() ? { reason: subject.reason.trim().slice(0, 500) } : {}) };
    return { kind, subject: subj, dedupeKey: `manual|site_plan|${siteSetHash(subj)}|${nonce}`, priority: 2, trigger: "manual" };
  }
  if (kind === "compare_options") {
    const item = mine(tables.linkPlanItem).find((i) => i.id === subject?.itemId);
    if (!item) throw Object.assign(new Error("No such Link Plan item for this client."), { status: 404, code: "not-found" });
    return { kind, subject: { itemId: item.id, options: subject.options }, dedupeKey: `manual|compare|${item.id}|${nonce}`, priority: 2, trigger: "manual" };
  }
  throw Object.assign(new Error(`unknown job kind "${kind}"`), { status: 400, code: "bad-request" });
}
