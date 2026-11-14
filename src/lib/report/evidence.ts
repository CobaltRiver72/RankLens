import {campaignMonthOf} from '../pr/campaignMonth.ts';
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

import { groupedCompletions, type CompletionEvent } from "./completionEvents.ts";
import type { LinkPlanItem, PrRelease } from "../db.ts";
import { ruleBrokenBy } from "../placement/guards.ts";
import { internalWording } from "./clientCopy.ts";
import { isoDay } from "../placement/results.ts";
import { pointsToOf } from "../linkplan/gbpListing.ts";
import { checkerStateOfRow, publicationStateOfRow, publicationObservationDay } from "../pr/syndicationRows.ts";
import { pressClientLine } from "../pr/pressLine.ts";
import { outletDisplayName } from "../pr/outletNames.ts";
import { buildWorkItem, type Clock } from "../work/model.ts";
import type { ProofSource, WorkItem, WorkProof } from "../work/types.ts";

export const PROOF_LABEL: Record<ProofSource, string> = {
  "saved-action": "the saved action log recorded the setup",
  "stored-result": "the monitoring result was stored",
  baseline: "the starting point was saved",
  "recorded-external": "the recorded work evidence confirms it",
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
  if (t && !ruleBrokenBy(t) && !internalWording(t)) return t;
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
  /** A link to the client's own Google listing: never worded as a link to the website (FIX 16). */
  listingPlacement: (l: Pick<LinkPlanItem, "vendorDomain">) => safeLine(`Got a link to your Google listing from ${l.vendorDomain ? hostOf(`https://${l.vendorDomain}`) || l.vendorDomain : "another site"}.`, "Got a link to your Google listing from another site."),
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
type SyndicationLike = Parameters<typeof checkerStateOfRow>[0] & { prReleaseId?: string; firstSeenAt?: number; lastCheckedAt?: number };

export interface EvidenceInput {
  projectId: string;
  startedOn?: string | null;
  timeZone?: string;
  completions?: readonly CompletionEvent[];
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
    puts.set(cur.id, { ...cur, ...extra, status: "done", doneOn: proof.at, doneBy: "evidence", proof, clientLine: cur.kind === "pr" ? clientLine : cur.clientLine || clientLine, updatedAt: i.clock.now, updatedBy: "evidence" });
  };
  const create = (id: string, key: string, kind: string, title: string, subject: { kind: WorkItem["subjectKind"]; value?: string }, proof: WorkProof, clientLine: string, extra: Partial<WorkItem> = {}) => {
    const row = buildWorkItem({ projectId: i.projectId, kind, title, subjectKind: subject.kind, subjectValue: subject.value, status: "done", doneOn: proof.at, plannedFor: proof.at.slice(0, 7), dedupeKey: key, createdBy: "evidence" }, id, i.clock);
    puts.set(id, { ...row, ...extra, doneBy: "evidence", proof, clientLine, updatedBy: "evidence" });
  };

  // 0. Durable saved actions, explicitly recorded external work, and first stored results.
  // Never borrow a current configuration timestamp or infer an operator approval.
  for (const event of groupedCompletions((i.completions ?? []).filter(e => e.projectId===i.projectId && e.ownership==="agency" && e.actor && e.evidence && Number.isFinite(e.at) && e.at>0 && e.at<=i.clock.now),i.timeZone)) {
    const at=event.completedOn??isoDay(event.at);
    if(i.startedOn && at<i.startedOn)continue;
    const key=`ev:completion:${event.id}`;
    const haveEvent=byKey.get(key);
    if(haveEvent){
      if(haveEvent.doneBy==="evidence" && (JSON.stringify(haveEvent.proof?.eventIds)!==JSON.stringify(event.eventIds) || haveEvent.proof?.note!==event.line || haveEvent.doneOn!==at))puts.set(haveEvent.id,{...haveEvent,doneOn:at,proof:{...haveEvent.proof!,at,eventIds:event.eventIds,targets:event.targets,note:event.line},...(haveEvent.clientLine===haveEvent.proof?.note?{clientLine:safeLine(event.line,"Recorded completed work.")} : {}),originalEventIds:event.eventIds,updatedAt:i.clock.now,updatedBy:"evidence"});
      continue;
    }
    const source:ProofSource=event.source==="activity"?"saved-action":event.source==="stored-result"?"stored-result":event.source==="baseline"?"baseline":"recorded-external";
    const proof:WorkProof={source,at,eventId:event.id,eventIds:event.eventIds,targets:event.targets,actor:event.actor,ownership:event.ownership,stage:event.stage,evidence:event.evidence,note:event.line,...(event.url?{url:event.url}:{})};
    const kind=event.source==="baseline"?"baseline-saved":event.stage==="configuration"?"tracking-setup":event.stage==="research"?"keyword-research":event.stage==="first-result"?"tracking-first-result":event.stage==="monitoring"?"monitoring-summary":"audit";
    const extra={completionStage:event.stage,originalEventIds:event.eventIds,owner:event.actor};
    const linked=event.workItemId?current(event.workItemId):undefined;
    if(linked)done(linked,proof,safeLine(event.line,"Recorded completed work."),extra);
    else create(`wi|ev|${i.projectId}|completion|${event.id}`,key,kind,event.line,{kind:event.subjectKind??"site",value:event.subjectValue},proof,safeLine(event.line,"Recorded completed work."),extra);
  }

  // 1. A paid link the placement monitor verified live. A link to the client's Google listing is its own kind of work (gbp-links, its own line): it never
  //    shares a line or an item with a link to the website. A link planned for BOTH is verified only when both sides were found, and is two items.
  for (const lp of i.linkPlan.filter((x) => x.projectId === i.projectId && x.status !== "cancelled")) {
    const verified = lp.status === "verified" || lp.lastCheck?.outcome === "verified";
    if (!verified) continue;
    const recordedAt=lp.verifiedAt ?? lp.lastCheck?.checkedAt;
    if(!lp.liveAt && !recordedAt)continue;
    const at = lp.liveAt ?? isoDay(recordedAt!);
    const kind = pointsToOf(lp);
    const linked = lp.workItemId ? current(lp.workItemId) : undefined;
    const sides: ("website" | "listing")[] = kind === "both" ? ["website", "listing"] : [kind];
    // The linked work item takes the side its own kind says (a Google listing links item the listing side); otherwise the first side.
    const linkedSide = linked ? (linked.kind === "gbp-links" && sides.includes("listing") ? "listing" : sides.includes("website") && linked.kind !== "gbp-links" ? "website" : sides[0]) : null;
    for (const side of sides) {
      const proof: WorkProof = { source: "placement", at, ...(lp.liveUrl ? { url: lp.liveUrl } : {}), after: side === "listing" ? `link to the client's Google listing${lp.anchorText ? ` worded "${lp.anchorText}"` : ""}` : `link to ${lp.targetPage}${lp.anchorText ? ` worded "${lp.anchorText}"` : ""}` };
      const line = side === "listing" ? lines.listingPlacement(lp) : lines.placement(lp);
      if (linked && side === linkedSide) done(linked, proof, line);
      else if (side === "listing") {
        if (!byKey.has(`ev:lpg:${lp.id}`)) create(`wi|ev|${i.projectId}|lpg|${lp.id}`, `ev:lpg:${lp.id}`, "gbp-links", `Google listing link: ${lp.vendorDomain ?? "another site"}`, { kind: "site" }, proof, line);
      } else if (!byKey.has(`ev:lp:${lp.id}`)) create(`wi|ev|${i.projectId}|lp|${lp.id}`, `ev:lp:${lp.id}`, "link-purchase", `Link placed: ${lp.vendorDomain ?? "another site"}`, { kind: "page", value: lp.targetPage }, proof, line);
    }
  }

  // 2. A press release whose copies are live.
  const liveByRelease = new Map<string, { n: number; first: number }>();
  for (const s of i.syndication) {
    if (!s.prReleaseId) continue;
    const state=publicationStateOfRow(s,i.clock.today);
    if (s.projectId!==i.projectId || state.state!=="live" || ['gone','suspect-soft-404','live-unverified','link-missing'].includes(state.checkerState) || state.liveReason==='no-clickable-link') continue;
    const e = liveByRelease.get(s.prReleaseId) ?? { n: 0, first: Infinity };
    e.n++;
    const observed=publicationObservationDay(s,i.clock.today);
    const seenAt=state.checkerState==="live" ? s.firstSeenAt??s.lastCheckedAt : observed?Date.parse(observed+"T12:00:00Z"):undefined;
    if(!seenAt || seenAt>i.clock.now)continue;
    e.first = Math.min(e.first, seenAt);
    liveByRelease.set(s.prReleaseId, e);
  }
  // One work item per press release. A Work Plan "pr" item for the campaign (planned for the campaign month, not yet linked to another release) is completed
  // instead of a second item being made; an item is created only when there is none. The item is linked to the release, starts in the campaign month,
  // finishes on the live day and is shown in the campaign month's report.
  const linkedPr = new Set(mine.map((w) => w.prReleaseId).filter(Boolean) as string[]);
  for (const r of i.prReleases.filter((x) => x.projectId === i.projectId && x.status !== "superseded")) {
    const live = liveByRelease.get(r.id);
    if (!live) continue;
    const key = `ev:pr:${r.id}`;
    const campaignMonth = campaignMonthOf(r,mine);
    const proof: WorkProof = { source: "press", at: isoDay(live.first), note: `${live.n} cop${live.n === 1 ? "y" : "ies"} seen live` };
    const placements = i.syndication
      .filter((s) => s.prReleaseId === r.id && publicationStateOfRow(s,i.clock.today).state === "live" && !["gone","suspect-soft-404","live-unverified","link-missing"].includes(publicationStateOfRow(s,i.clock.today).checkerState) && publicationStateOfRow(s,i.clock.today).liveReason!=="no-clickable-link")
      .map((s) => ({ url: s.url, outlet: outletDisplayName((s as { outletName?: string }).outletName, s.url) }));
    const line = pressClientLine(r, placements);
    const dates = { prReleaseId: r.id, startedMonth: campaignMonth, reportMonth: campaignMonth };
    const matches = mine.filter(w => w.prReleaseId === r.id || w.dedupeKey === key);
    const completedCampaign = matches.find(w => w.status === 'done' && w.reportMonth === campaignMonth);
    const have = completedCampaign ?? matches.find(w => w.status !== 'dropped');
    const campaignPlan=mine.filter(w=>w.kind==='pr' && ['planned','doing'].includes(current(w.id)?.status??'') && !w.prReleaseId && !linkedPr.has(w.id) && w.plannedFor===campaignMonth).sort((a,b)=>Number(b.stepKey==='a5954ad8')-Number(a.stepKey==='a5954ad8')||a.createdAt-b.createdAt)[0];
    if(completedCampaign){
      // Explicit campaign completions retain their identity, dates, proof and saved copy.
      if(campaignPlan)puts.set(campaignPlan.id,{...campaignPlan,status:'dropped',reportEligible:false,notes:`${campaignPlan.notes??''} Satisfied by existing campaign completion ${completedCampaign.id}.`,updatedAt:i.clock.now,updatedBy:'evidence'});
      continue;
    }
    // A deliberately retired item is not evidence to create or resurrect another item.
    if(!have && matches.length)continue;
    if(campaignPlan){
      done(campaignPlan,proof,line,dates); linkedPr.add(campaignPlan.id);
      if(have && have.id!==campaignPlan.id && have.doneBy==='evidence')puts.set(have.id,{...have,status:'dropped',reportEligible:false,notes:`${have.notes??''} Superseded by campaign work item ${campaignPlan.id}.`,updatedAt:i.clock.now,updatedBy:'evidence'});
      continue;
    }
    if (have) {
      if (have.status !== "done") done(have, proof, line, dates);
      else {
        // An item already done keeps everything the owner set. Backfill only what is missing: the link to the release, and (when both are unset and the
        // owner attested a campaign month that differs from the finish month) the start and report month.
        const explicit = r.publicationEvidence?.campaignMonth && r.publicationEvidence.campaignMonth !== (have.doneOn ?? have.doneMonth ?? "").slice(0, 7) ? r.publicationEvidence.campaignMonth : undefined;
        const fill: Partial<WorkItem> = {};
        if (!have.prReleaseId) fill.prReleaseId = r.id;
        if (explicit && have.doneBy==='evidence') Object.assign(fill, { startedMonth: explicit, reportMonth: explicit });
        else if(explicit && !have.reportMonth && !have.startedMonth && !have.startedOn)Object.assign(fill,{startedMonth:explicit,reportMonth:explicit});
        if(have.doneBy==='evidence' && have.clientLine!==line)fill.clientLine=line;
        for(const k of Object.keys(fill) as (keyof WorkItem)[])if(fill[k]===have[k])delete fill[k];
        if (Object.keys(fill).length) puts.set(have.id, { ...have, ...fill, updatedAt: i.clock.now, updatedBy: "evidence" });
      }
      continue;
    }
    const plan = mine
      .filter((w) => w.kind === "pr" && (w.status === "planned" || w.status === "doing") && !w.prReleaseId && !linkedPr.has(w.id) && [campaignMonth, r.month].includes(w.plannedFor ?? ""))
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (plan) {
      done(plan, proof, line, dates);
      linkedPr.add(plan.id);
    } else create(`wi|ev|${i.projectId}|pr|${r.id}`, key, "pr", `Press release: ${r.headline}`, { kind: "site" }, proof, line, { ...dates });
  }

  // 3. A Google Business Profile change the owner logged, seen by the GBP change log.
  if (i.gbp) {
    const own = i.gbp.events.filter((e) => (e.detail as { you?: boolean } | null | undefined)?.you === true && GBP_KIND[e.kind]);
    for (const w of mine) {
      const cur = current(w.id)!;
      if (cur.status === "done" || cur.status === "dropped") continue;
      const hit = own.filter((e) => GBP_KIND[e.kind].work === cur.kind && e.at >= cur.createdAt).sort((a, b) => a.at - b.at)[0];
      if (!hit) continue;
      const ownershipKnown=hit.detail?.agencyOwned===true && typeof hit.detail?.actor==="string" && (hit.detail?.workItemId===cur.id || hit.detail?.actionId===cur.id);
      if (GBP_KIND[hit.kind].unsure || !ownershipKnown) {
        // Said on the item (internal notes, never printed on a report), once; the owner ticks it if they did it.
        const seen = `RankLens saw on ${hit.day}: ${hit.summary}`;
        if (!cur.notes?.includes(seen)) puts.set(cur.id, { ...cur, notes: `${cur.notes ? `${cur.notes}\n` : ""}${seen} It cannot establish agency ownership from a public change. Record who did it and its dated work evidence before claiming completion.`, updatedAt: i.clock.now, updatedBy: "evidence" });
        continue;
      }
      const d = (hit.detail ?? {}) as Record<string, unknown>;
      const before = typeof d.from === "string" || typeof d.from === "number" ? String(d.from) : undefined;
      const after = Array.isArray(d.added) ? (d.added as string[]).join(", ") : typeof d.to === "string" || typeof d.to === "number" ? String(d.to) : undefined;
      const proof: WorkProof = { source: "gbp-change", at: hit.day, ...(before ? { before } : {}), ...(after ? { after } : {}), note: hit.summary, actor:String(d.actor), ownership:"agency", eventId:String(d.actionId??hit.id) };
      const line = hit.kind === "gbp_category" ? lines.gbpCategory(Array.isArray(d.added) ? (d.added as string[]) : after ? [after] : undefined) : lines.gbpPost();
      done(cur, proof, line);
    }
    // 4. A public owner reply does not establish that the agency wrote it.
    // Agency replies require an explicit recorded completion with ownership and proof.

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
