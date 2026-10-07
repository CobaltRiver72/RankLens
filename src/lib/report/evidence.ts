// What was done for a client, filled in by EVIDENCE (docs/REPORTS-PLAN.md §1). Every change becomes a Work Log item that is marked done only
// when RankLens saw it happen, with the day it was seen and what was seen (the proof); nobody has to remember to log it. Each item also
// carries a plain line for the client's report, checked by the hard-rule guard (no agency name, no disavow).
//
// What RankLens sees on its own today: a paid link the placement monitor verified live; a press release whose copies are live; a change to
// the client's Google Business Profile (the GBP change log); the owner's replies to reviews (GBP tracking); a redirect that answers 301 to a
// page that answers 200 (a check RankLens runs itself). What LinkMap's crawl sees comes later (contract §11).
//
// Pure: `reconcileEvidence` takes the tables as they are and returns only the rows that must change (none when nothing is new), so the server,
// the app and the tests agree and a second run changes nothing.

import type { LinkPlanItem, PrRelease } from "../db.ts";
import { ruleBrokenBy } from "../placement/guards.ts";
import { isoDay } from "../placement/results.ts";
import { stateOfRow } from "../pr/syndicationRows.ts";
import { buildWorkItem, type Clock } from "../work/model.ts";
import type { ProofSource, WorkItem, WorkProof } from "../work/types.ts";

export const PROOF_LABEL: Record<ProofSource, string> = {
  placement: "the link checker saw it live",
  press: "the press release copies were seen live",
  "gbp-change": "the Google Business Profile change log saw it",
  "gbp-replies": "Google Business Profile tracking saw the replies",
  redirect: "the redirect was tested",
  crawl: "the site crawl saw it",
};

/** "Done by evidence: the link checker saw it live on Oct 5." */
export function proofText(p: WorkProof): string {
  const d = new Date(`${p.at}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${PROOF_LABEL[p.source] ?? "seen"} on ${d}`;
}

const MAX_LINE = 240;

/**
 * A client line that may be shown: trimmed to one sentence's worth, and never containing the agency's name or "disavow" (read the way a
 * browser would). A line that breaks a rule is replaced by `fallback`; a fallback that breaks one too becomes the neutral "Work completed."
 */
export function safeLine(text: unknown, fallback: string): string {
  const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LINE);
  const t = clean(text);
  if (t && !ruleBrokenBy(t)) return t;
  const f = clean(fallback);
  return f && !ruleBrokenBy(f) ? f : "Work completed.";
}

/** Why an owner's edit to a client line is refused, or null. */
export function lineProblem(text: string): string | null {
  if (!text.trim()) return "A line can't be empty: delete the item's line to use the standard wording.";
  if (text.length > MAX_LINE) return `A line is at most ${MAX_LINE} characters.`;
  if (ruleBrokenBy(text)) return "That text breaks a RankLens rule (the agency's name and the word disavow never go in a client's report).";
  return null;
}

/** "the ceramic coating" for https://x.com/ceramic-coating/ ; "home" for the root. A page label a client can read, never a raw address. */
export function pageLabel(url: string | undefined): string {
  if (!url) return "";
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    /* a bare path */
  }
  const seg = path.split("/").filter(Boolean).pop();
  if (!seg) return "home";
  return seg.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().toLowerCase() || "home";
}
const pageWords = (url?: string) => (pageLabel(url) === "home" ? "home page" : `${pageLabel(url)} page`);

const hostOf = (u?: string) => {
  try {
    return u ? new URL(u).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

// --- the plain lines ----------------------------------------------------------------------------------

export const lines = {
  placement: (l: Pick<LinkPlanItem, "vendorDomain" | "targetPage">) => safeLine(`Got a link to your ${pageWords(l.targetPage)} from ${l.vendorDomain ? hostOf(`https://${l.vendorDomain}`) || l.vendorDomain : "another site"}.`, `Got a link to your ${pageWords(l.targetPage)} from another site.`),
  press: (headline: string, live: number) => safeLine(`Published a press release, "${headline}", and it is live on ${live} site${live === 1 ? "" : "s"}.`, `Published a press release, and it is live on ${live} site${live === 1 ? "" : "s"}.`),
  gbpCategory: (added?: string[]) => safeLine(added?.length ? `Added ${added.slice(0, 3).join(", ")} to your Google Business Profile categories.` : "Updated the categories on your Google Business Profile.", "Updated the categories on your Google Business Profile."),
  gbpPost: () => "Posted an update on your Google Business Profile.",
  replies: (n: number, monthName: string) => `Replied to ${n} customer review${n === 1 ? "" : "s"} on Google in ${monthName}.`,
  redirect: (from: string, to: string) => safeLine(`Combined your ${pageWords(from)} into your ${pageWords(to)} and redirected it, so Google sees one strong page instead of two.`, "Redirected an old page to the page that replaces it."),
};

// --- the reconcile ------------------------------------------------------------------------------------

export interface GbpEventLike {
  id: string;
  kind: string;
  at: number;
  day: string;
  summary: string;
  detail?: Record<string, unknown> | null;
}
export interface RedirectResult {
  ok: boolean;
  at: number;
  detail: string;
}
type SyndicationLike = Parameters<typeof stateOfRow>[0] & { prReleaseId?: string; firstSeenAt?: number; lastCheckedAt?: number };

export interface EvidenceInput {
  projectId: string;
  work: readonly WorkItem[];
  linkPlan: readonly LinkPlanItem[];
  prReleases: readonly PrRelease[];
  syndication: readonly SyndicationLike[];
  /** The client's own Google Business Profile: change-log events (detail.you true) and the dates the owner replied to reviews. Null: GBP isn't tracked. */
  gbp: { events: readonly GbpEventLike[]; replies: readonly number[] } | null;
  /** The latest try of each redirect check, by work item id. */
  redirects: Readonly<Record<string, RedirectResult>>;
  clock: Clock;
}

const GBP_KIND: Record<string, { work: string; /** True: the change log sees it, but cannot tell who made it, so it is noted on the item and never marks it done. */ unsure?: boolean }> = {
  gbp_category: { work: "gmb-categories" },
  gbp_post: { work: "gmb-post" },
  // A photo count also goes up when customers upload, and Google edits opening hours itself: neither is proof the owner did the work.
  gbp_photos: { work: "gmb-photos", unsure: true },
  gbp_hours: { work: "gmb-hours", unsure: true },
};

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

/** The rows that must be written: new items and changed ones, nothing for what is already as the evidence says. */
export function reconcileEvidence(i: EvidenceInput): { puts: WorkItem[] } {
  const puts = new Map<string, WorkItem>();
  const mine = i.work.filter((w) => w.projectId === i.projectId);
  const byId = new Map(mine.map((w) => [w.id, w]));
  const byKey = new Map(mine.filter((w) => w.dedupeKey).map((w) => [w.dedupeKey as string, w]));
  const current = (id: string) => puts.get(id) ?? byId.get(id);

  /** Mark an item done by evidence (never one already done: the owner's tick or an earlier proof stands). */
  const done = (cur: WorkItem, proof: WorkProof, clientLine: string, extra: Partial<WorkItem> = {}) => {
    if (cur.status === "done") return;
    puts.set(cur.id, { ...cur, ...extra, status: "done", doneOn: proof.at, doneBy: "evidence", proof, clientLine: cur.clientLine || clientLine, updatedAt: i.clock.now, updatedBy: "evidence" });
  };
  const create = (id: string, key: string, kind: string, title: string, subject: { kind: WorkItem["subjectKind"]; value?: string }, proof: WorkProof, clientLine: string, extra: Partial<WorkItem> = {}) => {
    const row = buildWorkItem({ projectId: i.projectId, kind, title, subjectKind: subject.kind, subjectValue: subject.value, status: "done", doneOn: proof.at, plannedFor: proof.at.slice(0, 7), dedupeKey: key, createdBy: "evidence" }, id, i.clock);
    puts.set(id, { ...row, ...extra, doneBy: "evidence", proof, clientLine, updatedBy: "evidence" });
  };

  // 1. A paid link the placement monitor verified live.
  for (const lp of i.linkPlan.filter((x) => x.projectId === i.projectId && x.status !== "cancelled")) {
    const verified = lp.status === "verified" || lp.lastCheck?.outcome === "verified";
    if (!verified) continue;
    const at = lp.liveAt ?? isoDay(lp.verifiedAt ?? lp.lastCheck?.checkedAt ?? i.clock.now);
    const proof: WorkProof = { source: "placement", at, ...(lp.liveUrl ? { url: lp.liveUrl } : {}), after: `link to ${lp.targetPage}${lp.anchorText ? ` with the anchor "${lp.anchorText}"` : ""}` };
    const line = lines.placement(lp);
    const linked = lp.workItemId ? current(lp.workItemId) : undefined;
    if (linked) done(linked, proof, line);
    else if (!byKey.has(`ev:lp:${lp.id}`)) create(`wi|ev|${i.projectId}|lp|${lp.id}`, `ev:lp:${lp.id}`, "link-purchase", `Link placed: ${lp.vendorDomain ?? "another site"}`, { kind: "page", value: lp.targetPage }, proof, line);
  }

  // 2. A press release whose copies are live.
  const liveByRelease = new Map<string, { n: number; first: number }>();
  for (const s of i.syndication) {
    if (!s.prReleaseId) continue;
    if (stateOfRow(s) !== "live") continue;
    const e = liveByRelease.get(s.prReleaseId) ?? { n: 0, first: Infinity };
    e.n++;
    e.first = Math.min(e.first, s.firstSeenAt ?? s.lastCheckedAt ?? i.clock.now);
    liveByRelease.set(s.prReleaseId, e);
  }
  for (const r of i.prReleases.filter((x) => x.projectId === i.projectId && x.status !== "superseded" && x.status !== "draft")) {
    const live = liveByRelease.get(r.id);
    if (!live) continue;
    const key = `ev:pr:${r.id}`;
    const proof: WorkProof = { source: "press", at: isoDay(live.first), note: `${live.n} cop${live.n === 1 ? "y" : "ies"} seen live` };
    const line = lines.press(r.headline, live.n);
    const have = byKey.get(key);
    if (have) done(have, proof, line);
    else create(`wi|ev|${i.projectId}|pr|${r.id}`, key, "pr", `Press release: ${r.headline}`, { kind: "site" }, proof, line);
  }

  // 3. A Google Business Profile change the owner logged, seen by the GBP change log.
  if (i.gbp) {
    const own = i.gbp.events.filter((e) => (e.detail as { you?: boolean } | null | undefined)?.you === true && GBP_KIND[e.kind]);
    for (const w of mine) {
      const cur = current(w.id)!;
      if (cur.status === "done" || cur.status === "dropped") continue;
      const hit = own.filter((e) => GBP_KIND[e.kind].work === cur.kind && e.at >= cur.createdAt).sort((a, b) => a.at - b.at)[0];
      if (!hit) continue;
      if (GBP_KIND[hit.kind].unsure) {
        // Said on the item (internal notes, never printed on a report), once; the owner ticks it if they did it.
        const seen = `RankLens saw on ${hit.day}: ${hit.summary}`;
        if (!cur.notes?.includes(seen)) puts.set(cur.id, { ...cur, notes: `${cur.notes ? `${cur.notes}\n` : ""}${seen} It can't tell who made that change (customers can add photos and Google edits hours), so tick this done yourself if it was your work.`, updatedAt: i.clock.now, updatedBy: "evidence" });
        continue;
      }
      const d = (hit.detail ?? {}) as Record<string, unknown>;
      const before = typeof d.from === "string" || typeof d.from === "number" ? String(d.from) : undefined;
      const after = Array.isArray(d.added) ? (d.added as string[]).join(", ") : typeof d.to === "string" || typeof d.to === "number" ? String(d.to) : undefined;
      const proof: WorkProof = { source: "gbp-change", at: hit.day, ...(before ? { before } : {}), ...(after ? { after } : {}), note: hit.summary };
      const line = hit.kind === "gbp_category" ? lines.gbpCategory(Array.isArray(d.added) ? (d.added as string[]) : after ? [after] : undefined) : lines.gbpPost();
      done(cur, proof, line);
    }
    // 4. The owner's replies to reviews, a month at a time (the last three months).
    const months = new Map<string, number[]>();
    for (const at of i.gbp.replies) {
      const m = new Date(at).toISOString().slice(0, 7);
      months.set(m, [...(months.get(m) ?? []), at]);
    }
    const floor = new Date(i.clock.now - 100 * 86_400_000).toISOString().slice(0, 7);
    for (const [m, ats] of months) {
      if (m < floor) continue;
      const key = `ev:replies:${m}`;
      const last = isoDay(Math.max(...ats));
      const proof: WorkProof = { source: "gbp-replies", at: last, note: `${ats.length} owner repl${ats.length === 1 ? "y" : "ies"} seen` };
      const line = lines.replies(ats.length, monthName(m));
      const have = byKey.get(key);
      if (!have) create(`wi|ev|${i.projectId}|replies|${m}`, key, "gmb-reviews", `Replied to ${ats.length} review${ats.length === 1 ? "" : "s"} (${monthName(m)})`, { kind: "site" }, proof, line);
      else if (have.doneBy === "evidence" && (have.proof?.note !== proof.note || have.proof?.at !== proof.at)) puts.set(have.id, { ...have, doneOn: last, proof, clientLine: line, title: `Replied to ${ats.length} review${ats.length === 1 ? "" : "s"} (${monthName(m)})`, updatedAt: i.clock.now, updatedBy: "evidence" });
    }
  }

  // 5. A redirect RankLens tested itself.
  for (const w of mine) {
    const cur = current(w.id)!;
    if (cur.check?.kind !== "redirect") continue;
    const r = i.redirects[w.id];
    if (!r) continue;
    const check = { ...cur.check, lastResult: { at: r.at, ok: r.ok, detail: r.detail } };
    if (cur.status !== "done" && r.ok) {
      done(cur, { source: "redirect", at: isoDay(r.at), url: cur.check.from, after: `${cur.check.from} → ${cur.check.to}: ${r.detail}` }, lines.redirect(cur.check.from, cur.check.to), { check });
    } else if (cur.check.lastResult?.ok !== r.ok || cur.check.lastResult?.detail !== r.detail) {
      puts.set(cur.id, { ...cur, check, updatedAt: i.clock.now, updatedBy: "evidence" });
    }
  }

  return { puts: [...puts.values()] };
}
