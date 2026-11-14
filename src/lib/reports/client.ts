// The app's calls to the stored client reports (server/reportService.mjs). docs/REPORTS-PLAN.md §3.

import type { ClientReport } from "@/lib/report/monthly";

/** Where the owner's "prepared by" is remembered in this browser (a convenience; never sent anywhere on its own). */
export const PREPARED_KEY = "ranklens.report.preparedBy";

export type ReportStatus = "none" | "draft" | "approved";
export interface ReportListRow {
  client: string;
  name: string;
  month: string;
  status: ReportStatus;
  eligibility?: { included: boolean; reason: string | null };
  builtAt?: number;
  approvedAt?: number | null;
  headlineEdited?: boolean;
  hasShare?: boolean;
  /** The owner's star ("good to send") for this client and month. Not an approval; nothing is sent. */
  starred?: boolean;
  /** FIX 17: where this draft's sections disagree (null: not checked yet). */
  consistency?: import("@/lib/report/consistency").Consistency | null;
}
export interface ApprovedReportVersion {
  id: number;
  client: string;
  month: string;
  approvedAt: number | null;
  approvedBy: string | null;
  preparedBy: string | null;
  reopenedAt: number;
  reopenedBy: string | null;
}
export interface StoredReport {
  client: string;
  month: string;
  status: "draft" | "approved";
  builtAt: number;
  builds: number;
  approvedAt: number | null;
  approvedVersions: ApprovedReportVersion[];
  preparedBy: string | null;
  headlineEdited: boolean;
  hasShare: boolean;
  /** `slim` (what the app asks for): only the fields the screen reads; `identityReview` is the count and the top rows of the unclassified business-name searches. */
  report: (ClientReport & { builtHeadline?: string[]; slim?: true; identityReview?: { total: number; rows: { query: string; clicks: number; impressions: number }[] } }) | null;
  html: string;
  /** Set when the page was sent without its fonts and logos (`slim`): `withPageAssets` puts them back. */
  assetsHash?: string;
  share: { token: string; path: string } | null;
  /** Whose name the page on screen carries (an approved report keeps the brand it was approved with). */
  brand?: { kind: "sp" | "agency"; agencyId?: string; name: string } | null;
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/reports${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store", signal });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !out?.ok) throw Object.assign(new Error(out?.message || `Reports: HTTP ${res.status}`), { code: out?.code });
  return out;
}
const q = encodeURIComponent;
// Bound reads, including the response body, so an unavailable server cannot leave the screen loading forever.
const readSignal = (signal?: AbortSignal) => AbortSignal.any([AbortSignal.timeout(45_000), ...(signal ? [signal] : [])]);
export const reportList = (month: string, signal?: AbortSignal) => call<{ reports: ReportListRow[]; excluded: ReportListRow[]; auto: { lastRunAt: number | null; last: { built: number; failed: number } | null; lastError: string | null } }>("GET", `?month=${q(month)}`, undefined, readSignal(signal));
export const reportOne = (client: string, month: string, signal?: AbortSignal) => call<{ report: StoredReport | null }>("GET", `/one?client=${q(client)}&month=${q(month)}&slim=1`, undefined, readSignal(signal));
export const reportBuild = (client: string, month: string, preparedBy?: string) => call<{ report: StoredReport }>("POST", `/build?client=${q(client)}&month=${q(month)}&slim=1`, { preparedBy });
export interface ReportBuildJob { id:string|null;client:string;month:string;state:'idle'|'running'|'complete'|'failed'|'interrupted';startedAt?:number;finishedAt?:number|null;error?:{code:string;message:string};message?:string }
/**
 * Rebuild a draft on the server and follow it. A deploy or restart while it runs is not an error for the person: the poll keeps trying for a while (the
 * server is only starting), and when the server answers that it no longer knows the update, the saved draft is read again and shown with `interrupted: true`
 * so the screen can say "the update was cut off; Rebuild draft runs it again" instead of a dead end.
 */
export async function reportBuildBackground(client:string,month:string,preparedBy?:string,options:{signal?:AbortSignal;onProgress?:(job:ReportBuildJob)=>void;pollMs?:number;maxWaitMs?:number;maxPollFailures?:number}={}):Promise<{report:StoredReport;job:ReportBuildJob;interrupted?:boolean}|{pending:true;job:ReportBuildJob}> {
  const suffix=`?client=${q(client)}&month=${q(month)}`;
  const deadline=Date.now()+(options.maxWaitMs??5*60_000);
  const requestSignal=(bounded=true)=>AbortSignal.any([...(options.signal?[options.signal]:[]),AbortSignal.timeout(Math.max(1,bounded?Math.min(15_000,deadline-Date.now()):15_000))]);
  const readSaved=async()=>{const {report}=await call<{report:StoredReport|null}>('GET','/one'+suffix+'&slim=1',undefined,requestSignal(false));return report;};
  let {job}=await call<{job:ReportBuildJob}>('POST','/build'+suffix,{preparedBy,background:true},requestSignal());
  let failures=0;
  const maxFailures=options.maxPollFailures??40;
  for(;;){
    options.onProgress?.(job);
    if(job.state==='complete'){const report=await readSaved();if(!report)throw new Error('The update finished, but its saved draft could not be read. Reopen this report.');return {report,job};}
    if(job.state==='interrupted'){const report=await readSaved();if(!report)throw Object.assign(new Error('The update was cut off by a server restart, and no saved draft could be read. Reopen this report.'),{code:'build-interrupted'});return {report,job,interrupted:true};}
    if(job.state==='failed')throw Object.assign(new Error(job.error?.message??job.message??'The report update could not finish.'),{code:job.error?.code??'build-failed'});
    if(Date.now()>=deadline)return {pending:true,job};
    await new Promise<void>((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(new DOMException('Report polling stopped.','AbortError'));};const timer=setTimeout(()=>{options.signal?.removeEventListener('abort',abort);resolve();},options.pollMs??3000);if(options.signal?.aborted)abort();else options.signal?.addEventListener('abort',abort,{once:true});});
    try{({job}=await call<{job:ReportBuildJob}>('GET',`/build-status${suffix}&job=${q(job.id??'')}`,undefined,requestSignal()));failures=0;}
    catch(error){
      if(options.signal?.aborted)throw error;
      // The server is restarting (a deploy), or one request was lost: ask again. Only a long run of failures gives up, and then it says what is true.
      if(++failures>=maxFailures||Date.now()>=deadline)return {pending:true,job};
    }
  }
}
export const reportHeadline = (client: string, month: string, lines: string[]) => call<{ report: StoredReport }>("POST", `/headline?client=${q(client)}&month=${q(month)}&slim=1`, { lines });
/** `expectedBuiltAt`: the build time of the draft the owner reviewed; the server refuses to approve a draft that was rebuilt since. */
export const reportApprove = (client: string, month: string, expectedBuiltAt?: number) => call<{ report: StoredReport }>("POST", `/approve?client=${q(client)}&month=${q(month)}&slim=1`, { confirm: true, ...(expectedBuiltAt !== undefined ? { expectedBuiltAt } : {}) });
/** Star or un-star one client's report for one month (the owner's mark "good to send"; it is not an approval and sends nothing). */
export const reportStar = (client: string, month: string, starred: boolean) => call<{ star: { clientId: string; month: string; starred: boolean; at: number | null; by: string | null } }>("POST", `/star?client=${q(client)}&month=${q(month)}`, { starred });
export const reportReopen = (client: string, month: string) => call<{ report: StoredReport }>("POST", `/reopen?client=${q(client)}&month=${q(month)}&slim=1`, { confirm: true });
export const reportVersion = (client: string, month: string, id: number) => call<{ version: ApprovedReportVersion & { html: string } }>("GET", `/version?client=${q(client)}&month=${q(month)}&id=${id}`);
export const reportShare = (client: string, month: string, action: "new" | "revoke") => call<{ report: StoredReport }>("POST", `/share?client=${q(client)}&month=${q(month)}&slim=1`, { action });
/** Take a part out of a draft ("marketShare") or put it back: the draft is rebuilt so its headline and honest part agree. */
export const reportSection = (client: string, month: string, section: "marketShare", hidden: boolean) => call<{ report: StoredReport }>("POST", `/section?client=${q(client)}&month=${q(month)}&slim=1`, { section, hidden });

// --- making a report fit a client: the layout, the client's preferences, a draft's edits, the goals (server/reportService.mjs) ---
import type { DraftEdits, DraftPatch, ReportPrefs } from "@/lib/report/custom";
import type { GoalSet, GoalsPart } from "@/lib/report/goals";
import type { GridOption, RankOption, SectionSelection } from "@/lib/report/selection";
import type { KpiSpec } from "@/lib/report/kpi";
import type { TemplateSpec } from "@/lib/report/template";
export interface LayoutSection {
  id: string;
  heading: string;
  group: string;
  position: number | null;
  shown: boolean;
  hiddenBy: "preferences" | "draft" | null;
  pinned: boolean;
  note: string | null;
}
export interface LayoutSelection {
  section: string;
  supports: string[];
  present: boolean;
  clientDefault: SectionSelection | null;
  draft: SectionSelection | null;
  effective: SectionSelection | null;
  available?: { publications?: (Omit<import("@/lib/pr/publicationEvidence").PublicationCampaign,"placements"> & {placements:(import("@/lib/pr/publicationEvidence").PublicationPlacement & {logoOptions:string[]})[]})[]; selected?: import("@/lib/pr/publicationEvidence").PublicationCampaign[]; selectedOrder?: string[]; logoLibrary?: string[]; keywords?: RankOption[] | string[]; scans?: GridOption[]; platforms?: string[]; items?: ({ id: string; line: string } | string)[] };
}
export interface ReportLayout {
  approvedVersions: ApprovedReportVersion[];
  identityReview?: {query:string;clicks:number;impressions:number}[];
  readiness?: import("../report/health").ReportReadiness | null;
  policy?:{name:string;version:string};
  workSources?: unknown[];
  priorityProvenance?: unknown[];
  note?: import("@/lib/report/editorial").ReportEditorial["note"] & {id:string; client:import("@/lib/report/custom").ReportNote | null; draft:{text:string} | null; agency:{text:string} | null; builtInText:string};
  glossary?: {id:string; heading:string; terms:import("@/lib/report/editorial").GlossaryTerm[]; overrides:Record<string,string|false>; shown:ReturnType<typeof import("@/lib/report/editorial").glossaryEntries>};
  marketOptions?: { id: string; label: string }[];
  month: string;
  status: ReportStatus;
  locked: boolean;
  preferences: ReportPrefs & { updatedAt: number | null; updatedBy: string | null; saved: boolean };
  draftEdits: (DraftEdits & { updatedAt: number | null; updatedBy: string | null }) | null;
  sections: LayoutSection[];
  blocks: DraftEdits["blocks"];
  /** Every section's data choices: what it supports, the client's default, this draft's choices, the effective choice, and what is available to pick from. */
  selections: LayoutSelection[];
  kpis: KpiSpec[];
  outline: { position: number; id: string; heading: string; kind: "section" | "block" }[];
  catalog: string[];
  pinned: string[];
  warnings: string[];
  goals: {
    forThisMonth: { month: string; goals: GoalSet; updatedAt: number; updatedBy: string | null } | null;
    forNextMonth: { month: string; goals: GoalSet; updatedAt: number; updatedBy: string | null } | null;
    shown: GoalsPart | null;
    suggested: GoalSet | null;
    canChange: boolean;
  };
  headline: string[];
}
export const reportLayout = (client: string, month: string) => call<ReportLayout>("GET", `/layout?client=${q(client)}&month=${q(month)}`);
/** The client's preferences (they apply every month); its drafts are redrawn. */
export const reportPrefsSave = (client: string, month: string, prefs: Omit<Partial<ReportPrefs>, "note"> & {note?:import("@/lib/report/custom").ReportNote | null}) => call<{ layout: ReportLayout }>("POST", `/prefs?client=${q(client)}&month=${q(month)}`, { prefs });
/** One draft's order, hidden sections, notes and custom blocks. */
export const reportEditsSave = (client: string, month: string, patch: DraftPatch) => call<{ layout: ReportLayout }>("POST", `/edits?client=${q(client)}&month=${q(month)}`, { patch });
/** The goals for the month AFTER `month`. */
export const reportGoalsSave = (client: string, month: string, goals: GoalSet) => call<{ layout: ReportLayout }>("POST", `/goals?client=${q(client)}&month=${q(month)}`, { goals });

// --- templates: a named set of order, hidden sections, choices and blocks ---
export interface TemplateRow {
  id: string;
  name: string;
  about: string;
  spec: TemplateSpec;
  archived: boolean;
  updatedAt: number;
  updatedBy: string | null;
}
export const reportTemplates = () => call<{ templates: TemplateRow[] }>("GET", "/templates");
export const reportTemplateSave = (template: Record<string, unknown>, id?: string) => call<{ template: TemplateRow }>("POST", "/templates", { template, ...(id ? { id } : {}) });
/** "client": the template becomes the client's default; "draft": applied to this draft. */
export const reportTemplateApply = (client: string, month: string, id: string, mode: "client" | "draft" | "all-clients") => call<{ layout: ReportLayout }>("POST", `/templates/apply?client=${q(client)}&month=${q(month)}`, { id, mode });

// --- share of market: the stored monthly snapshots (src/lib/market/share.ts) ---
import type { ShareKind, ShareSnapshot, ShareView } from "@/lib/market/share";
export interface MarketShareRead {
  month: string;
  stored: boolean;
  kind: ShareKind | null;
  takenAt: number | null;
  snapshot: ShareSnapshot | null;
  view: ShareView | null;
  months: { month: string; kind: ShareKind; takenAt: number }[];
}
export const marketShareRead = (client: string, month?: string) => call<MarketShareRead>("GET", `/market-share?client=${q(client)}${month ? `&month=${q(month)}` : ""}`);
/** Take this month "so far" and rebuild the earlier months that were never stored, from what is stored (nothing is bought). */
export const marketShareRun = (client: string, months = 12) => call<MarketShareRead & { run: { taken: number; kept: number } }>("POST", `/market-share/run?client=${q(client)}&months=${months}`);
/** Decide whether a client gets monthly SEO reports. Two steps: a preview (no `reviewToken`), then the same request again with the token the preview gave. */
export const reportClassifyPreview = (client: string) => call<{ reviewToken: string }>("POST", `/classification?client=${q(client)}`, { status: "seo", dryRun: true });
export const reportClassifyApply = (client: string, reviewToken: string) => call<{ dryRun: boolean }>("POST", `/classification?client=${q(client)}`, { status: "seo", dryRun: false, reviewToken });
/** A client's status (Client page → Client status): one of five. Active SEO gets monthly reports; the others are left out, with the owner's reason. Nothing is deleted. */
export type ClientKind = "active" | "website-only" | "offboarded" | "paused" | "sample";
export const CLIENT_KIND_LABELS: Record<ClientKind, string> = { active: "Active SEO", "website-only": "Website only", offboarded: "Off-boarded", paused: "Paused", sample: "Sample" };
export interface ClientStatusRead { clientId: string; included: boolean; kind: ClientKind | null; label: string | null; reason: string | null; decided: boolean; undecided: boolean }
export const clientStatusRead = (client: string) => call<ClientStatusRead>("GET", `/classification?client=${q(client)}`);
/** Step 1: what would change. Step 2: the same request with the review token it gave. */
export const clientStatusPreview = (client: string, kind: ClientKind, reason: string) => call<{ reviewToken: string; before: { status: string; kind?: string; reason?: string } | null; after: { status: string; kind?: string; reason?: string } }>("POST", `/classification?client=${q(client)}`, { kind, reason, dryRun: true });
export const clientStatusApply = (client: string, kind: ClientKind, reason: string, reviewToken: string) => call<{ dryRun: boolean }>("POST", `/classification?client=${q(client)}`, { kind, reason, dryRun: false, reviewToken });
export const reportBuildAll = () => call<{ run: { month: string; built: number; failed: number; skipped: number } }>("POST", "/build-all");

// --- the baseline, the monthly summaries and "Since we started" (docs/DATA-PLAN.md §5.2, §6) ---
import type { Snapshot } from "@/lib/report/snapshot";
import type { SinceReport } from "@/lib/report/since";

export interface BaselineMeta {
  id: number;
  client: string;
  startedOn: string;
  takenAt: number;
  status: "active" | "replaced";
  replacedAt: number | null;
  replacedBy: number | null;
}
export interface StoredBaseline extends BaselineMeta {
  snapshot: Snapshot;
}
export interface SinceRow {
  id: number;
  client: string;
  baselineId: number;
  asOf: string;
  status: "draft" | "approved";
  builtAt: number;
  builds: number;
  approvedAt: number | null;
  preparedBy: string | null;
  hasShare: boolean;
}
export interface StoredSince extends SinceRow {
  report: SinceReport | null;
  html: string;
  share: { token: string; path: string } | null;
}
export interface SinceOverviewRow {
  client: string;
  name: string;
  startedOn: string | null;
  baselineOn: string | null;
  since: { id: number; status: "draft" | "approved" } | null;
  year: { id: number; status: "draft" | "approved" } | null;
  summaries: number;
}
export interface MonthlySummary {
  client: string;
  month: string;
  takenAt: number;
  snapshot: Snapshot;
}

export const baselineOf = (client: string) => call<{ startedOn: string | null; baseline: StoredBaseline | null; history: BaselineMeta[] }>("GET", `/baseline?client=${q(client)}`);
export const baselineWrite = (client: string) => call<{ created: boolean; baseline: StoredBaseline }>("POST", `/baseline?client=${q(client)}`);
export const summariesOf = (client: string) => call<{ summaries: MonthlySummary[] }>("GET", `/summaries?client=${q(client)}`);
export const sinceOverview = () => call<{ clients: SinceOverviewRow[]; months: Record<string, string[]> }>("GET", "/overview");
/** "Since we started" and "Year in review" are stored the same way: a draft that can be rebuilt, approved (locked), then shared by a private link. */
export type PageKind = "since" | "year";
export interface StoredPage extends Omit<StoredSince, "report"> {
  report: unknown;
}
export const pageOne = (kind: PageKind, client: string, id?: number) => call<{ report: StoredPage | null; history: SinceRow[] }>("GET", `/${kind}?client=${q(client)}${id ? `&id=${id}` : ""}`);
export const pageBuild = (kind: PageKind, client: string, preparedBy?: string) => call<{ report: StoredPage }>("POST", `/${kind}/build?client=${q(client)}`, { preparedBy });
export const pageApprove = (kind: PageKind, client: string, id: number) => call<{ report: StoredPage }>("POST", `/${kind}/approve?client=${q(client)}&id=${id}`, { confirm: true });
export const pageShare = (kind: PageKind, client: string, id: number, action: "new" | "revoke") => call<{ report: StoredPage }>("POST", `/${kind}/share?client=${q(client)}&id=${id}`, { action });
export const portfolioOf = (preparedBy?: string) => call<{ html: string; report: { totals: { compared: number; clients: number } } }>("GET", `/portfolio${preparedBy ? `?preparedBy=${q(preparedBy)}` : ""}`);

// One shared agency record, independent of each client's monthly preferences.
import type { EditorialDefaults, GlossaryTerm } from "@/lib/report/editorial";
export interface ReportWords {
  settings: EditorialDefaults;
  note: {text:string};
  builtInNote: string;
  glossary: GlossaryTerm[];
  updatedAt: number | null;
}
export const reportWords = () => call<ReportWords>("GET", "/editorial");
export const reportWordsSave = (patch: {note?: {text:string} | null; entries?: (Partial<GlossaryTerm> & {term:string; revert?:boolean})[]}) => call<{defaults:ReportWords; failed:{client:string;month:string;message:string}[]}>("POST", "/editorial", {patch});

/** Real headless Chrome PDF. Downloads do not approve or send reports. */
export async function downloadMonthlyPdf(client: string, month: string, fileName: string) {
  const response = await fetch(`/api/reports/pdf?client=${encodeURIComponent(client)}&month=${encodeURIComponent(month)}`,{cache:"no-store"});
  if (!response.ok) throw new Error((await response.json().catch(()=>null))?.message ?? "The PDF could not be prepared.");
  const blob = await response.blob();
  if (!blob.type.includes("application/pdf")) throw new Error("The server did not return a PDF.");
  const url=URL.createObjectURL(blob), a=document.createElement("a");
  a.href=url; a.download=fileName+".pdf"; document.body.append(a); a.click(); a.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
}

// --- the page's fonts and logos, read once -------------------------------------------------------------------------------------------------------
const assetCache = new Map<string, string>();
/** The page now, when it needs no read (sent whole, or its fonts are already here); otherwise null. */
export function pageNowWithAssets(rep: Pick<StoredReport, "html" | "assetsHash">): string | null {
  if (!rep.assetsHash) return rep.html;
  const block = assetCache.get(rep.assetsHash);
  return block ? rep.html.replace('<style id="sp-assets"></style>', () => block) : null;
}
/** The page with its fonts and logos put back (a page sent whole is returned as it is). */
export async function withPageAssets(rep: Pick<StoredReport, "html" | "assetsHash" | "client" | "month">, signal?: AbortSignal): Promise<string> {
  const hash = rep.assetsHash;
  if (!hash) return rep.html;
  let block = assetCache.get(hash);
  if (!block) {
    block = (await call<{ block: string }>("GET", `/assets?hash=${q(hash)}&client=${q(rep.client)}&month=${q(rep.month)}`, undefined, readSignal(signal))).block;
    assetCache.set(hash, block);
  }
  return rep.html.replace('<style id="sp-assets"></style>', () => block as string);
}
