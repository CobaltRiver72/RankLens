import {createSendReadyMigration} from './reportSendReady.mjs';
import { reportEligibility, classificationPlan, PARKED_REPORT_CLIENTS, CLIENT_KINDS, kindFromReason } from "./reportEligibility.mjs";
import { normalizeSyndicationUrl } from "../src/lib/pr/syndication.ts";
import { OUTLET_LOGOS } from "../src/lib/pr/outletLogos.ts";
import { outletDisplayName } from "../src/lib/pr/outletNames.ts";
import { publicationCampaigns, selectPublicationHighlights, arrangePublicationHighlights, selectablePublicationPlacement, publisherLogoAssets } from "../src/lib/pr/publicationEvidence.ts";
import { approvedNames, IDENTITY_VERSION, normalizeIdentity } from "../src/lib/identity/classifier.ts";
import { relevantProfileOpportunities } from "../src/lib/report/profileOpportunities.ts";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createReportPolicy, REPORT_POLICY_VERSION, REPORT_RELEASE_ID, REPORT_PRESENTATION_VERSION, MONTHLY_STANDARD } from "./reportPolicy.mjs";
import { createReportWorkPlan } from "./reportWorkPlan.mjs";
import { reportReadiness } from "../src/lib/report/health.ts";
import { buildSetupInventory } from "../src/lib/report/setup.ts";
import { applySelection } from "../src/lib/report/selectionApply.ts";
import { phoneReport } from "../src/lib/report/phoneView.ts";
import { autoCards, resolvedCards } from "../src/lib/report/cards.ts";
import { priorityGroupCards } from "../src/lib/report/priorityGroups.ts";
import { resolveEditorial, patchEditorial, glossaryOf, glossaryEntries, CEO_NOTE, termKey } from "../src/lib/report/editorial.ts";
import { reportMetricAllowed } from "../src/lib/report/sources.ts";
// Automatic client reports (docs/REPORTS-PLAN.md §3). On the 4th of each month (Search Console has settled) the server builds every active
// client's report for the month before as a DRAFT and stores it (reportStore.mjs). The owner opens it in the Reports screen, edits the headline or
// any line, and approves it: that locks it and gives a private share link. A draft can be rebuilt any time; an approved report stays as it was.
//
// NOTHING is ever sent: no email, no message, no upload. A report reaches a client only when a person copies its link or prints it.
// RANKLENS_REPORTS=0 turns the monthly timer off.

import { reportCopy, clientCopyItems, numbersAllowed, copyText, priorityDescriptionEdits, priorityDescriptionTarget } from "../src/lib/report/content.ts";
import { syncHeadlineNumbers, headlineNumberWarnings } from "../src/lib/report/headlineNumbers.ts";
import { lineProblem } from "../src/lib/report/evidence.ts";
import { cardScored } from "../src/lib/report/layoutV2.ts";
import { CONSISTENCY_VERSION, consistencyOf, disagreementWhere } from "../src/lib/report/consistency.ts";
import { renderReportHtml, renderReportCatalogHtml, prevMonth, nextMonthOf, htmlRuleProblem, reportSections, reportLeftOut, reportStats } from "../src/lib/report/monthly.ts";
import { hasAiTrace } from "../src/lib/report/aiOff.ts";
import { INTERNAL_KINDS, knownKind } from "../src/lib/work/kindLines.ts";
import { groupMarkets } from "../src/lib/market/markets.ts";
import { settingsOf, reportDevices } from "../src/lib/report/settings.ts";
import { PINNED, SECTION_IDS, applyPatch, editsOf, headingOf, layOut, normalisePrefs, prefsOf, resolveCustom } from "../src/lib/report/custom.ts";
import { buildGoalsPart, normaliseGoals, suggestGoals } from "../src/lib/report/goals.ts";
import { draftPatchOf, normaliseTemplate } from "../src/lib/report/template.ts";
import { SUPPORTS, mergeSelection, normKey, normaliseSelection, selectionProblems } from "../src/lib/report/selection.ts";
import { normaliseSearches, suggestReportSearches } from "../src/lib/report/reportSearches.ts";
import { buildSinceReport, renderSinceHtml } from "../src/lib/report/since.ts";
import { buildYearReport, renderYearHtml } from "../src/lib/report/year.ts";
import { buildPortfolio, portfolioRow, renderPortfolioHtml } from "../src/lib/report/portfolio.ts";
import { packageReport } from "../src/lib/packages/report.ts";
import { aiInReportOf } from "../src/lib/packages/model.ts";
import { AI_PLACES } from "../src/lib/report/marketShare.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { SP_BRAND, brandKey, brandLabel, choiceOf, resolveBrand } from "../src/lib/report/brand/brands.ts";
import { readJsonBody } from "./v1Api.mjs";
import { MONTH_RE, Locked } from "./reportStore.mjs";
import { createJobs, jobSummary } from "./jobs.mjs";
import { registerPdfJob } from "./jobKinds.mjs";
import { startedDay } from "../src/lib/report/startDate.ts";
import { hasReading, monthBefore, snapshotOf, unavailableSnapshot, viewOf, withoutPlaces } from "../src/lib/market/share.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Months before last month the background pass rebuilds a share snapshot for when none is stored (from stored data only); the button goes further. */
const SHARE_BACKFILL_MONTHS = 6;
/** A month still running is re-read when its snapshot is older than this. */
const SHARE_SOFAR_EVERY = 20 * HOUR;
/** The parts of a report the owner can take out before approving it. */
const HIDEABLE = new Set(["marketShare"]);
const TABLES = ["project", "workItem", "linkPlanItem", "prRelease", "syndication", "issue", "annotation", "googleUpdate", "trackedKeyword", "servicePage", "profileEntry"];
const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
/** The page a report is saved as. It must pass the hard rules (the agency's name, "disavow") whatever text built it; otherwise nothing is saved. */
function guardedHtml(report, preparedBy, brand = SP_BRAND) {
  const html = renderReportHtml(report, brand);
  const broken = htmlRuleProblem(html, preparedBy);
  if (broken) throw bad(422, "rule-broken", `This report was not saved: a line in it ${broken === "disavow" ? 'mentions "disavow"' : "names the agency"}, which never goes in a client's report. Fix the text in the Work Log (a work item's client line, a link's vendor or anchor, a press headline), then rebuild.`);
  // FIX 17: the page and its data are compared before they are stored; the result is saved with the draft (report.consistency), the Reports screen shows it and
  // Approve is refused while it lists anything. The callers store `report` after this returns, so the result goes in with it.
  report.consistency = consistencyOf(report, html);
  return html;
}

/**
 * @param {{
 *   store: ReturnType<typeof import("./reportStore.mjs").openReportStore> extends Promise<infer R> ? any : any,
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   buildFor?: (project: object, month: string, o: { preparedBy?: string }) => Promise<object>,
 *   available?: ((project: object, month: string) => Promise<import("../src/lib/report/selection.ts").Available>) | null,
 *   evidence?: { run(o: { clientId: string }): Promise<unknown> } | null,
 *   patterns?: () => Promise<{ label: string, measured: number, gains: number, typical?: string | null }[] | null>,
 *   costs?: (() => Promise<import("../src/lib/costs/report.ts").CostsSection | null>) | null,
 *   snapshotFor?: (project: object, spec: object, o: { tables: object, today: string, takenAt: number, prefer?: object[] }) => Promise<object>,
 *   overviewAt?: ((clientId: string, at: number | null) => Promise<import("../src/lib/market/types.ts").MarketOverview>) | null,
 *   sendJson: Function, now?: () => number, log?: Console,
 * }} o
 */
export function createReportService({ store, vault, buildFor, available = null, evidence = null, snapshotFor, patterns = async () => null, costs = null, overviewAt = null, sendJson, now = Date.now, log = console, liveTtlMs = 30_000, packages = null, workPlan = null, workPlanGate = null, performance = null, readScope = null, ownerSession = () => false, zone = () => "America/Los_Angeles", jobs: jobsIn = null }) {
  let timer = null;
  let baselineTimer = null;
  let summaryTimer = null;
  const state = { lastRunAt: null, last: null, lastError: null };
  // When the heavy passes (rebuild every draft, market share) last ran, kept across restarts (2026-11-13: ~20 deploys in a day each started
  // a full rebuild of 37 large drafts 5 minutes later, which tied the server up: Approve and loading hung or failed).
  const runtime = (() => {
    try {
      store.db?.exec("CREATE TABLE IF NOT EXISTS report_runtime (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      return {
        get: (k) => Number(store.db.prepare("SELECT value FROM report_runtime WHERE key = ?").get(k)?.value) || 0,
        set: (k, v) => store.db.prepare("INSERT INTO report_runtime (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, String(v)),
      };
    } catch {
      return { get: () => 0, set: () => {} };
    }
  })();
  const building = new Map();
  // Jobs v1 (docs/JOBS.md): the one job list. Report builds, build-all and report PDFs run through it (one runner, in this process); this replaces the
  // in-memory progress map this file used to keep. Without a database (a bare test store) the old direct calls are used.
  const jobs = jobsIn ?? (store.db ? createJobs({ db: store.db, now, log }) : null);
  const failureOf = (job) => {
    if (job.state === "failed") return Object.assign(new Error(job.error?.message || "The job failed."), { status: job.error?.status ?? 500, code: job.error?.code ?? "job-failed", ...(job.error?.diagnostic ? { diagnostic: job.error.diagnostic } : {}) });
    if (job.state === "timed_out") return bad(504, "timed-out", "That took too long and was stopped. What was saved before is unchanged.");
    return bad(409, "cancelled", "That was stopped before it finished. What was saved before is unchanged.");
  };
  // The shape the app's poll has always read (running / complete / failed), from the job row.
  const jobView = job => ({ id:job.id, client:job.client, month:job.month, state:job.state==='done'?'complete':job.state==='queued'||job.state==='running'?'running':'failed', startedAt:job.startedAt??job.createdAt, finishedAt:job.finishedAt??null, ...(job.state==='failed'||job.state==='timed_out'||job.state==='cancelled'?{error:{code:job.error?.code??'report-build',message:job.error?.status?String(job.error.message):'The report update could not finish. The previous saved draft is unchanged.'}}:{}), ...(job.state==='done'&&job.result?.builtAt?{builtAt:job.result.builtAt,builds:job.result.builds}:{}) });
  function buildJobStatus(clientId, month, expectedId=null) {
    const gone={state:'interrupted',id:expectedId,client:clientId,month,message:'This update is no longer tracked after a server restart or a newer request. Check the stored draft before starting another update.'};
    if(!jobs)return {state:building.has(`${clientId}|${month}`)?'running':'idle',id:null,client:clientId,month};
    const job=expectedId?jobs.get(expectedId):jobs.latestFor('report_build',clientId,month);
    if(expectedId&&(!job||job.kind!=='report_build'||job.client!==clientId||job.month!==month||(job.state==='running'&&!job.mine)))return gone;
    // Asked without a job id: only a job still open counts (a finished one is read by its id).
    if(job&&(expectedId||job.state==='queued'||job.state==='running'))return jobView(job);
    return {state:building.has(`${clientId}|${month}`)?'running':'idle',id:null,client:clientId,month};
  }
  async function startBackgroundBuild({clientId,month,preparedBy}) {
    if(!MONTH_RE.test(month))throw bad(400,'bad-request','month=yyyy-mm is required');
    if(month>(await ownerDate()).slice(0,7))throw bad(400,'bad-request',"That month hasn't started yet.");
    await requireEligible(await project(clientId), month);
    // A cheap metadata read refuses an approved report before any work is queued.
    if(store.get(clientId,month)?.status==='approved')throw new Locked();
    return jobView((await askBuild({clientId,month,preparedBy})).job);
  }
  const clientNameOf = async (id) => { try { return (await project(id))?.name ?? null; } catch { return null; } };
  /** Asks for a report build: the same client and month already queued or running is joined, never started twice. */
  const askBuild = async ({clientId,month,preparedBy}) => jobs.enqueue({kind:'report_build',client:clientId,month,who:{name:'the app'},where:{type:'app'},params:{...(typeof preparedBy==='string'?{preparedBy}:{}),clientName:await clientNameOf(clientId),label:`the ${month} report build`}});
  /** A build for the app's own routes: through the job list, waiting for it to end. Returns the stored draft. */
  async function buildViaJobs({clientId,month,preparedBy}) {
    if(!jobs)return build({clientId,month,preparedBy});
    const done=await jobs.wait((await askBuild({clientId,month,preparedBy})).job.id);
    if(done.job?.state!=='done')throw failureOf(done.job);
    return store.get(clientId,month,{body:true});
  }
  const policy=store.db ? createReportPolicy({store,now}) : null;
  workPlan ??= vault.patch ? createReportWorkPlan({vault,now,zone,contextFor:async(p,targetMonth)=>{
    const reportMonth=prevMonth(targetMonth), months=[...new Set([reportMonth,...store.months().filter(m=>m<=reportMonth)])].sort().reverse();
    const priorities=months.map(month=>({month,rows:editsFor(p.id,month).priorities??[]})).find(x=>x.rows.some(p=>/\b(add|improve|write|prepare|update|revise|answer|build|continue)\b/i.test(p.text)));
    return {...(packages?{clientPackage:await packages.get(p.id,targetMonth)}:{}),approvedPriorities:(priorities?.rows??[]).map((priority,i)=>({...priority,id:`${priorities.month}:priority:${i}`,source:'report-draft-priority'}))};
  }}) : null;
  async function eligibility(p, month, resolvePackage = null) {
    const pkg = !packages ? null : resolvePackage ? await resolvePackage(p,month) : packages.resolveKnownProject ? await packages.resolveKnownProject(p,month) : await packages.get(p.id,month);
    return reportEligibility(p, pkg);
  }
  async function requireEligible(p, month) {
    const e = await eligibility(p, month);
    if (!e.included) throw bad(409, e.code ?? 'report-excluded', `SEO report excluded: ${e.reason}. Stored reports are unchanged.`);
  }
  // A preview token binds the exact action and whole project snapshot; a stale or
  // restarted preview cannot authorize a write. The vault's version check closes the race.
  const classificationPreviews = new Map();
  const snapshotDigest = snap => createHash('sha256').update(JSON.stringify({mtimeMs:snap?.mtimeMs ?? null, projects:snap?.tables?.project ?? []})).digest('hex');
  function classificationReview(snap, action, token, dryRun) {
    const digest = snapshotDigest(snap), actionDigest = createHash('sha256').update(JSON.stringify(action)).digest('hex');
    if (dryRun) {
      const reviewToken = randomUUID();
      for (const [key, preview] of classificationPreviews) if (preview.expiresAt <= now()) classificationPreviews.delete(key);
      classificationPreviews.set(reviewToken,{digest,actionDigest,expiresAt:now()+15*60_000});
      return reviewToken;
    }
    const preview = classificationPreviews.get(token);
    if (!preview || preview.expiresAt <= now() || preview.digest !== digest || preview.actionDigest !== actionDigest) throw bad(409,'classification-preview-required','Preview these exact classification changes again before applying them.');
    return token;
  }
  async function classificationMigration({dryRun = true, reviewToken} = {}) {
    const snap = await vault.read(['project']);
    const plan = classificationPlan(snap?.tables.project ?? []);
    const token = classificationReview(snap,{kind:'migration',plan},reviewToken,dryRun);
    if (dryRun) return {dryRun, plan, reviewToken:token};
    if (!vault.patch) throw bad(503, 'unavailable', 'Classification storage is unavailable.');
    const changes = plan.filter(x => x.change);
    const ops = changes.map(x => { const p = snap.tables.project.find(p => p.id === x.id); return {op:'put', table:'project', keyPath:'id', row:{...p, reportingClassification:x.after, reportingClassificationHistory:[...(p.reportingClassificationHistory ?? []), {before:x.before, after:x.after, at:now(), by:'owner-brief-2026-11-11'}]}}; });
    if (ops.length) { const result = await vault.patch(ops, snap.mtimeMs); if (!result.ok) throw bad(result.status === 412 ? 409 : result.status, 'classification-conflict', 'Projects changed; preview the classification migration again.'); }
    classificationPreviews.delete(token);
    return {dryRun, plan, applied:changes.length};
  }
  /** One client's status as the Client page shows it: the five choices, the stored words, and what the report rules decide today. */
  async function clientStatusOf(clientId) {
    const snap = await vault.read(['project']);
    const p = snap?.tables.project?.find(x => x.id === clientId && !x.trashedAt && !x.deletedAt);
    if (!p) throw bad(404, 'not-found', 'No such client.');
    const e = reportEligibility(p);
    const c = p.reportingClassification ?? null;
    const kind = e.included ? 'active' : (CLIENT_KINDS[c?.kind] && c.kind !== 'active' ? c.kind : kindFromReason(e.reason));
    return {clientId, included:e.included, kind:kind ?? null, label:kind ? CLIENT_KINDS[kind] : (e.included ? CLIENT_KINDS.active : null), reason:c?.reason ?? (e.included ? null : e.reason), decided:!!c, undecided:/classification required/i.test(e.reason ?? ''), history:(p.reportingClassificationHistory ?? []).slice(-5)};
  }
  async function setClassification({clientId, status, kind, reason, dryRun = true, reviewToken}) {
    // The Client page sends one of the five statuses (kind); the older callers send status seo / excluded. Both end up as the same stored row.
    if (kind !== undefined && kind !== null) {
      if (!Object.hasOwn(CLIENT_KINDS, kind)) throw bad(400, 'bad-classification', `kind must be one of ${Object.keys(CLIENT_KINDS).join(', ')}.`);
      status = kind === 'active' ? 'seo' : 'excluded';
    }
    if (!['seo','excluded'].includes(status)) throw bad(400, 'bad-classification', 'status must be seo or excluded.');
    if (status === 'excluded' && (typeof reason !== 'string' || !reason.trim())) throw bad(400, 'bad-classification', 'An exclusion reason is required.');
    const snap = await vault.read(['project']);
    const p = snap?.tables.project?.find(x => x.id === clientId && !x.trashedAt && !x.deletedAt);
    if (!p) throw bad(404, 'not-found', 'No such client.');
    const before = p.reportingClassification ?? null;
    const why = typeof reason === 'string' ? reason.trim().slice(0,300) : '';
    const after = {status, ...(kind ? {kind} : {}), ...(status === 'excluded' || (kind && why) ? {reason:why} : {}), source:'owner'};
    const token = classificationReview(snap,{kind:'client',clientId,before,after},reviewToken,dryRun);
    if (dryRun) return {dryRun,clientId,before,after,reviewToken:token};
    if (!vault.patch) throw bad(503, 'unavailable', 'Classification storage is unavailable.');
    const row = {...p, reportingClassification:after, reportingClassificationHistory:[...(p.reportingClassificationHistory ?? []),{before,after,at:now(),by:'owner'}]};
    const result=await vault.patch([{op:'put',table:'project',keyPath:'id',row}],snap.mtimeMs);
    if (!result.ok) throw bad(result.status === 412 ? 409 : result.status, 'classification-conflict', 'Project changed; preview again.');
    classificationPreviews.delete(token);
    return {dryRun,clientId,before,after};
  }
  const sendReadyMigration=createSendReadyMigration({store,vault,now});
  const ownerDate=async(ms=now())=>new Intl.DateTimeFormat('en-CA',{timeZone:typeof zone==='function'?await zone():zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
  const fleetMigration=async({dryRun=true}={})=>policy?.migrate((await vault.read(['project']))?.tables.project??[],{dryRun})??{dryRun,version:REPORT_POLICY_VERSION,note:'Policy store unavailable'};


  /**
   * Whose name this client's reports carry (docs/REPORT-BRAND.md): Shop Positioner unless the client record picked one of the agencies (vault table
   * reportAgency). A missing, hidden-and-gone or invalid choice is Shop Positioner.
   */
  async function brandOf(clientId, snap = null) {
    snap ??= await vault.read(["project", "reportAgency"]);
    const p = snap?.tables.project?.find((x) => x && x.id === clientId);
    return resolveBrand(choiceOf(p), snap?.tables.reportAgency ?? []);
  }
  /**
   * What the PUBLIC /r/<token> route needs from the vault (which clients exist and aren't in the trash, each one's brand choice, the agencies), kept small
   * and remembered for `liveTtlMs`. The route is open to anyone holding a link, and a vault read loads the whole vault file (hundreds of MB): it must not
   * cost one read per visitor. One read at most per period, shared by every concurrent visitor; a stale copy is served while ONE refresh runs in the
   * background, so after the first load the route never waits on the vault. A client moved to the trash stops being served within the period.
   * `liveTtlMs: 0` reads every time (tests).
   */
  let live = null; // { at, snap }
  let liveLoad = null;
  function loadLive() {
    liveLoad ??= (async () => {
      try {
        const snap = await vault.read(["project", "reportAgency"]);
        const project = (snap?.tables.project ?? []).filter((x) => x && x.id).map((x) => ({ id: x.id, trashedAt: x.trashedAt ?? null, deletedAt: x.deletedAt ?? null, reportBrand: x.reportBrand }));
        live = { at: now(), snap: { tables: { project, reportAgency: snap?.tables.reportAgency ?? [] } } };
        return live.snap;
      } finally {
        liveLoad = null;
      }
    })();
    return liveLoad;
  }
  async function liveSnap() {
    if (live && liveTtlMs > 0) {
      if (now() - live.at >= liveTtlMs) loadLive().catch((e) => log.warn?.(`[reports] could not refresh the link check: ${e?.message || e}`));
      return live.snap;
    }
    return loadLive();
  }
  const DRAW = { monthly: renderReportHtml, since: renderSinceHtml, year: renderYearHtml };
  const markOf = (html) => ({ key: /<meta name="report-brand" content="([^"]*)"/.exec(html ?? "")?.[1] ?? null, name: /<meta name="report-brand-name" content="([^"]*)"/.exec(html ?? "")?.[1] ?? null });
  /**
   * A stored report as it is shown now. A page stored before the brands existed has no brand mark: it is drawn again, from the report as stored, in the client's
   * CURRENT brand. A draft drawn in another brand than the client's current one is drawn again too. An approved report that has a brand mark stays exactly as it
   * was (approving locks it). Nothing is written: the stored row is untouched. `brand` says whose name the page carries.
   */
  async function present(kind, r, snap = null) {
    if (!r) return r;
    // A just-built draft already contains the validated current render; do not redraw it a second time.
    if(kind === "monthly" && snap === "just-built" && r.status === "draft"){const mark=markOf(r.html);if(mark.key)return {...r,brand:mark.key.startsWith("agency:")?{kind:"agency",agencyId:mark.key.split(":")[1],name:mark.name??"an agency"}:{kind:"sp",name:SP_BRAND.name}};}
    const cur = await brandOf(r.client, snap);
    if(r.status==="approved"){const mark=markOf(r.html);const brand=mark.key && mark.key!==brandKey(cur)?mark.key.startsWith("agency:")?{kind:"agency",agencyId:mark.key.split(":")[1],name:mark.name??"an agency"}:{kind:"sp",name:SP_BRAND.name}:r.brand??brandLabel(cur);return {...r,brand};} // Exact approved HTML is immutable, including legacy pages.
    if (!r.html) return { ...r, brand: brandLabel(cur) };
    if (kind === "monthly" && r.status === "draft" && r.report) {
      // Drafts read current stored publication evidence, including older campaigns
      // and newly recorded outlets. A failed read retains the last saved snapshot.
      let candidates=null;try{candidates=await publicationOptions(r.client);}catch(e){log.warn?.(`[reports] publication highlights: ${e?.message||e}`);}
      const base=candidates ? {...r.report,publicationCandidates:candidates} : r.report;
      const report = decorate(base, r.client, r.month,!!r.headlineEdit?.length);
      return {...r, report, html:guardedHtml(report, r.preparedBy, cur), brand:brandLabel(cur)};
    }
    const mark = markOf(r.html);
    if (r.report && (!mark.key || (mark.key !== brandKey(cur) && r.status !== "approved"))) {
      try {
        const html = DRAW[kind](r.report, cur);
        if (!htmlRuleProblem(html, r.preparedBy)) return { ...r, html, brand: brandLabel(cur) };
      } catch (e) {
        log.warn?.(`[reports] could not draw a stored ${kind} report again: ${e?.message || e}`);
      }
    }
    if (mark.key && mark.key !== brandKey(cur)) return { ...r, brand: mark.key.startsWith("agency:") ? { kind: "agency", agencyId: mark.key.split(":")[1], name: mark.name ?? "an agency" } : { kind: "sp", name: SP_BRAND.name } };
    return { ...r, brand: brandLabel(cur) };
  }

  // --- a report made to fit the client: its preferences, this draft's edits, and its goals (src/lib/report/custom.ts, goals.ts) ---
  const WHO = new Set(["owner", "claude"]);
  const whoOf = (b) => (WHO.has(b?.by) ? b.by : "owner");
  /** The parts the OWNER took out with the section toggle (the report's `hidden` also holds what a client preference or a draft edit leaves out). */
  const ownerHiddenOf = (report) => (report?.hiddenByOwner ?? report?.hidden ?? []).filter((x) => HIDEABLE.has(x));
  const prefsFor = (clientId) => prefsOf(store.custom.prefs(clientId)?.prefs);
  const editsFor = (clientId, month) => editsOf(store.custom.edits(clientId, month)?.edits);
  /** What exists to choose from (the stored checks and scans); empty when it can't be read. */
  async function availableOf(p, month) {
    try {
      const f = available ?? (await import("../mcp/tools/reportOptions.mjs")).availableFor;
      return await f(p, month);
    } catch (e) {
      log.warn?.(`[reports] options: ${e?.message || e}`);
      return { rankings: [], grid: [] };
    }
  }
  /** The choices that change what is READ when a report is built (dates, scans, chart blocks): a change in them takes a rebuild; the rest is only redrawn. */
  const builtWithOf = (clientId, month) => {
    const r = resolveCustom(prefsFor(clientId), editsFor(clientId, month));
    return { reportVersion: REPORT_POLICY_VERSION, release:REPORT_RELEASE_ID, presentationVersion:REPORT_PRESENTATION_VERSION, settings: settingsOf(prefsFor(clientId)), rankings: r?.selection?.rankings ?? null, mapGrid: r?.selection?.mapGrid ?? null, kpis: r?.kpis ?? [], /* FIX 24: the Google pictures are cut by the list when the report is built; only present when a list is set, so existing drafts are not rebuilt */ ...(r?.reportSearches ? { reportSearches: r.reportSearches } : {}) };
  };
  async function publicationOptions(clientId) {
    const tables=(await vault.read(['prRelease','syndication']))?.tables;
    if(!Array.isArray(tables?.prRelease)||!Array.isArray(tables?.syndication))return null;
    return publicationCampaigns(clientId,null,await ownerDate(),tables.prRelease,tables.syndication).map(c=>({...c,placements:c.placements.filter(selectablePublicationPlacement)}));
  }
  function allowedLogos(url, asset = null) {
    let host;try{host=new URL(url).hostname.toLowerCase().replace(/^www\./,'');}catch{return [];}
    const known=Object.entries(OUTLET_LOGOS).filter(([,logo])=>logo.hosts.some(h=>host===h||host.endsWith('.'+h))).map(([name])=>name);
    if(asset?.host===host)known.push(`stored:${host}`);return known;
  }
  async function publicationLibrary() {
    const tables=(await vault.read(['prRelease','syndication']))?.tables;
    if(!Array.isArray(tables?.prRelease)||!Array.isArray(tables?.syndication))throw bad(503,'publication-unavailable','Saved publication evidence could not be read.');
    const day=await ownerDate(),clients=[...new Set(tables.prRelease.map(r=>r.projectId).filter(Boolean))];
    const eligible=new Set(clients.flatMap(id=>publicationCampaigns(id,null,day,tables.prRelease,tables.syndication).flatMap(c=>c.placements.map(p=>`${id}|${p.url}`))));
    const groups=new Map(),assets=publisherLogoAssets(tables.syndication,day);
    for(const row of tables.syndication){const url=normalizeSyndicationUrl(row.url);if(!url)continue;const host=new URL(url).hostname.toLowerCase().replace(/^www\./,'');let item=groups.get(host);if(!item){const asset=assets.get(host),logos=allowedLogos(url,asset);item={domain:host,name:outletDisplayName(row.outletName,url),logoOptions:logos,display:logos.length?'logo':'plain-name',...(asset?{logoSourceUrl:asset.sourceUrl,logoSha256:asset.sha256}:{}),evidenceAvailable:false};groups.set(host,item);}if(eligible.has(`${row.projectId}|${url}`))item.evidenceAvailable=true;}
    return [...groups.values()].sort((a,b)=>a.domain.localeCompare(b.domain));
  }
  async function validatePublications(clientId, selection) {
    if (!selection) return;
    const all=await publicationOptions(clientId);if(!all)throw bad(503,'publication-unavailable','Saved publication evidence could not be read. Try again before changing highlights.');
    const allowed=new Set(all.flatMap(c=>[c.releaseId,...c.placements.map(p=>p.url)]));
    for(const value of [...(selection.include??[]),...(selection.exclude??[]),...(selection.pin??[])]) if(!allowed.has(value)) throw bad(400,'bad-edit',`Publication selection is not eligible for this client: ${value}. Read report_layout for available evidence.`);
    const placements=new Map(all.flatMap(c=>c.placements.map(p=>[p.url,p])));
    for(const [url,logo] of Object.entries(selection.logos??{})) if(!placements.has(url)||logo!==null&&logo!=='none'&&!allowedLogos(url,placements.get(url)?.logoAsset).includes(logo))throw bad(400,'bad-edit',`Logo choice is not supported for this publication: ${url}.`);
  }
  // Approval must freeze the same evidence-backed draft that was previewed.
  async function syncPublicationDraft(clientId,month) {
    const cur=store.get(clientId,month,{body:true});if(!cur?.report||cur.status!=='draft')return cur;
    const candidates=await publicationOptions(clientId);if(!candidates)return cur;
    const report=decorate({...cur.report,publicationCandidates:candidates},clientId,month,!!cur.headlineEdit?.length);
    const html=guardedHtml(report,cur.preparedBy,await brandOf(clientId));
    // `redrawn`: the stored readiness is the one just worked out from the evidence (approval reads it instead of drawing the report a third time).
    if(html===cur.html&&JSON.stringify(report)===JSON.stringify(cur.report))return Object.assign(cur,{redrawn:true});
    return Object.assign(store.rerender({client:clientId,month,report,html}),{redrawn:true});
  }
  /** The report with this client's preferences, this draft's edits and its goals laid on (stored in the report, so the page and an approved report keep what they were made with). */
  function decorate(report, clientId, month,ownerHeadline=false) {
    const { custom: _c, goals: _g, ...base0 } = report;
    // FIX 17 stage 7: the score is the average of the cards beside it (its line, the headline and the goals' starting number follow).
    const base = cardScored(base0);
    // Repair only the recognized legacy generated comparison; saved owner headlines retain their words.
    if(!ownerHeadline&&!base.builtHeadline && base.rankings?.summary.comparable!==base.rankings?.summary.tracked)base.headline=base.headline.map(line=>line.replace(/^(\d+ of the \d+ searches we track are on page 1 of Google(?: \((?:phone|computer)\))?), against \d+ of \d+ at the start of the month\.$/,'$1.'));
    const custom = resolveCustom(prefsFor(clientId), editsFor(clientId, month));
    if(custom?.selection?.pr){const {include,limit,...rest}=custom.selection.pr;custom.selection.pr=rest;}
    if(base.rankings?.summary)base.headline=syncHeadlineNumbers(base.headline,base);
    if (custom?.kpis) custom.kpis = custom.kpis.filter((k) => reportMetricAllowed(k.metric, settingsOf(prefsFor(clientId))));
    const next = nextMonthOf(month);
    const goals = buildGoalsPart({ month, nextMonth: next, last: store.goals.get(clientId, month)?.goals, next: store.goals.get(clientId, next)?.goals, marketShare: base.marketShare, measurementBasis:base.setup?.cohort&&base.setup?.version?{calculationVersion:base.setup.version,cohort:base.setup.cohort}:null });
    const clientPackage=packages?.peek(clientId,base.client.name,month);
    const arranged=base.publicationCandidates ? arrangePublicationHighlights(base.publicationCandidates,month,custom?.selection?.pr) : null;
    const selectedPublications=arranged?.campaigns ?? base.publicationCampaigns;
    const decorated = { ...base, ...(selectedPublications ? {publicationCampaigns:selectedPublications}:{}), ...(arranged?{publicationHighlightOrder:arranged.order}:{}), ...(clientPackage?{clientPackage,nextClientPackage:packages.peek(clientId,base.client.name,next),notes:[...(base.notes??[]).filter(n=>!n.startsWith("Package: ")),...clientPackage.warnings.map(w=>"Package: "+w)]}:{}), editorial:resolveEditorial(store.editorial?.get().settings, prefsFor(clientId), editsFor(clientId, month)), ...(custom ? { custom } : {}), ...(goals ? { goals } : {}) };
    const copyWarnings=copyFor(decorated,prefsFor(clientId).content,editsFor(clientId,month).content).warnings;
    decorated.readiness=reportReadiness(decorated,[...copyWarnings,...headlineNumberWarnings(decorated)]);
    // Fix 15: what the page leaves out and why. For the Reports screen only; the client's page never says it.
    try { decorated.leftOut=reportLeftOut(decorated); } catch { decorated.leftOut=[]; }
    decorated.glossary = glossaryEntries(renderReportHtml(decorated).split('<section id="glossary">')[0], decorated.editorial, { ai: aiInReportOf(decorated.clientPackage) });
    return decorated;
  }
  /** A draft's page and data drawn again from what is stored now (a goal, a preference or an edit changed). An approved report is never touched (Locked). */
  async function refreshDraft({ clientId, month }) {
    const cur = store.get(clientId, month, { body: true });
    if (!cur?.report) return cur;
    if (cur.status === "approved") throw new Locked();
    // Hiding "Your share of the market" also changes the headline and the honest part: that takes a rebuild.
    if (JSON.stringify(cur.report.builtWith ?? { rankings: null, mapGrid: null, kpis: [] }) !== JSON.stringify(builtWithOf(clientId, month))) return build({ clientId, month });
    const want = new Set([...ownerHiddenOf(cur.report), ...(resolveCustom(prefsFor(clientId), editsFor(clientId, month))?.hidden ?? [])]);
    if (cur.report.marketShare && want.has("marketShare") !== !!cur.report.hidden?.includes("marketShare")) return build({ clientId, month });
    const candidates=await publicationOptions(clientId);
    const report = decorate(candidates ? {...cur.report,publicationCandidates:candidates} : cur.report, clientId, month);
    return store.rerender({ client: clientId, month, report, html: guardedHtml(report, cur.preparedBy, await brandOf(clientId)) });
  }

  async function project(id) {
    const snap = await vault.read(["project"]);
    const p = snap?.tables.project?.find((x) => x && x.id === id && !x.trashedAt && !x.deletedAt);
    if (!p) throw bad(404, "not-found", "No such client.");
    return p;
  }
  /** The default builder: the same code the MCP's report used, run inside the server on the vault's tables. */
  async function defaultBuild(p, month, { preparedBy, share = null, hidden = [], selection = {}, kpis = [], shareAt = null, aiInReport = true, reportSearches = null } = {}) {
    const { reportFor } = await import("../mcp/tools/clientReport.mjs");
    const { readTables, clearTableCache } = await import("../mcp/vaultWrite.mjs");
    // A report is built from the vault as it is now, not from a table read a moment ago (the Work Log was just written by the evidence run).
    clearTableCache();
    const { tables } = await readTables(TABLES);
    return reportFor({ ...p, reportSettings: settingsOf(prefsFor(p.id)), domain: projectDomain(p) ?? undefined }, { month, today: await ownerDate(), preparedBy, tables, withResults: true, share, hidden, selection, kpis, shareAt, aiInReport, reportSearches });
  }
  const make = buildFor ?? defaultBuild;
  // One bounded, version-checked set of reporting tables per read phase; writes stay outside the reused phase.
  const inReadSnapshot = async (fn) => readScope ? readScope(await vault.read([...TABLES, "reportAgency"]), fn) : fn();
  // The owner's own headline replaces the built one on the page; the built one is kept (`builtHeadline`) so it can come back.
  const withEdit = (report, edit) => (Array.isArray(edit) && edit.length ? { ...report, builtHeadline: report.headline, headline: edit } : report);

  // --- frozen snapshots: the baseline, the monthly summaries, and "Since we started" (docs/DATA-PLAN.md §5.2, §6) ---
  const SNAP_TABLES = ["workItem", "linkPlanItem", "issue"];
  const today = () => new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now()));
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const validDay = (d) => typeof d === "string" && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
  /** The snapshot builder: the same code the server runs for a report, on the vault's tables as they are now. */
  async function snap(p, spec, { prefer = [], fresh = true } = {}) {
    const take = snapshotFor ?? (await import("../mcp/tools/reportSnapshot.mjs")).snapshotFor;
    const { readTables, clearTableCache } = await import("../mcp/vaultWrite.mjs");
    if (fresh) clearTableCache();
    const { tables } = await readTables(SNAP_TABLES);
    return take({ ...p, domain: projectDomain(p) ?? undefined }, spec, { tables, today: today(), takenAt: now(), prefer });
  }
  const locks = new Map();
  /** One job per key at a time: the timer and a button must not write the same baseline twice. */
  const once = (key, fn) => {
    if (locks.has(key)) return locks.get(key);
    const run = Promise.resolve().then(fn).finally(() => locks.delete(key));
    locks.set(key, run);
    return run;
  };

  /**
   * Write a client's baseline for the start date saved on its project. The same date again changes nothing; a different date writes a new baseline and
   * marks the old one replaced. Refuses a missing, malformed or future date.
   */
  function writeBaseline({ clientId }) {
    return once(`baseline|${clientId}`, async () => {
      const p = await project(clientId);
      // The start day from either field: older clients carry only `startedAt` (ms); the app keeps both in step from now on.
      const day = startedDay(p);
      if (!day) throw bad(409, "no-start-date", "This client has no start date yet. Set it in Client → Business.");
      if (!validDay(day)) throw bad(400, "bad-start-date", "The start date isn't a real day (yyyy-mm-dd).");
      if (day > today()) throw bad(409, "future-start-date", "The start date is in the future: the baseline is written on that day, not before.");
      const cur = store.baseline(clientId);
      if (cur && cur.startedOn === day) return { baseline: cur, created: false };
      const snapshot = await snap({ ...p, startedOn: day }, { kind: "start", day });
      return store.saveBaseline({ client: clientId, startedOn: day, snapshot, now: now() });
    });
  }

  /** Every active client whose saved start date has no baseline yet (or a different one): write it. Old baselines are never touched. */
  async function baselineTick() {
    const out = { written: 0, failed: 0 };
    const snapshotOfProjects = await vault.read(["project"]);
    const dates = store.baselineDates();
    for (const p of (snapshotOfProjects?.tables.project ?? []).filter((x) => x && !x.trashedAt && !x.deletedAt && startedDay(x))) {
      const day = startedDay(p);
      if (dates[p.id] === day || !validDay(day) || day > today()) continue;
      try {
        const r = await writeBaseline({ clientId: p.id });
        if (r.created) out.written++;
      } catch (e) {
        out.failed++;
        log.warn?.(`[reports] baseline for ${p.name}: ${e?.message || e}`);
      }
    }
    return out;
  }

  /**
   * From the 4th (when Search Console has settled the month's last days): every client with a baseline gets the summary of each COMPLETED month
   * from its start month to last month that has none yet. Written once; an existing one is never touched. The first pass after this ships also
   * covers the months since the start, from what was stored then.
   */
  async function summaryTickOnce({ force = false } = {}) {
    const t = now();
    const scheduleDay=await ownerDate(t);
    const day = Number(scheduleDay.slice(-2));
    const out = { written: 0, failed: 0, skipped: 0 };
    // A summary is frozen for good, so it waits for the month's last day to be final in the store: a day is marked final once it is 4 days
    // old (server/gscIngest.mjs FINAL_AFTER_DAYS), by a sync that may run hours into the 4th. The draft reports still build from the 4th.
    if (!force && day < 5) return { ...out, note: "before the 5th: the month's last day isn't final in the Search Console store yet" };
    const last = prevMonth(scheduleDay.slice(0,7));
    const projects = (await vault.read(["project"]))?.tables.project ?? [];
    const have = store.summaryMonths();
    const baselineDates = store.baselineDates();
    for (const p of projects.filter((x) => x && !x.trashedAt && !x.deletedAt && baselineDates[x.id])) {
      const first = baselineDates[p.id].slice(0, 7);
      const months = [];
      for (let m = last; m >= first && months.length < 13; m = prevMonth(m)) months.push(m);
      for (const month of months.reverse()) {
        if ((have[p.id] ?? []).includes(month)) {
          out.skipped++;
          continue;
        }
        try {
          const snapshot = await snap(p, { kind: "month", month }, { fresh: false });
          // A month older than the last completed one is written late (the timer wasn't there yet): from what was stored, and marked so.
          store.saveSummary({ client: p.id, month, snapshot: month === last ? snapshot : { ...snapshot, backfilled: true }, now: t });
          out.written++;
        } catch (e) {
          out.failed++;
          state.lastError = `${p.name} ${month}: ${String(e?.message || e)}`;
          log.warn?.(`[reports] summary ${state.lastError}`);
        }
      }
    }
    return out;
  }
  let summaryRun = null;
  const summaryTick = (o) => (summaryRun ??= summaryTickOnce(o).finally(() => (summaryRun = null)));

  // --- share of market: the Market overview frozen once a month (src/lib/market/share.ts, docs/MARKET-PLAN.md) ---
  const monthEndMs = (month) => Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1) - 1;

  /**
   * Take one month's snapshot and store it. The month still running is "sofar" (the overview as it is now). A finished month is "final": the last "sofar" taken
   * in its final days when there is one, else the overview rebuilt as of the month's end from what is stored (marked `backfilled`). Never a paid call. A month
   * with nothing to read is stored as "unavailable" with the reason. A final one is never touched again.
   */
  function takeShare({ clientId, month }) {
    return once(`share|${clientId}|${month}`, async () => {
      const have = store.marketShare.get(clientId, month);
      if (have?.kind === "final") return have;
      const p = await project(clientId);
      const who = { id: p.id, name: p.name };
      const running = month >= (await ownerDate()).slice(0,7);
      if (!overviewAt) return store.marketShare.save({ client: clientId, month, kind: "unavailable", snapshot: unavailableSnapshot(who, month, "The market overview is not running on this server.", new Date(now()).toISOString()), now: now() }).share;
      // A month that has ended: the "sofar" taken in its last days IS its end-of-month reading.
      if (!running && have?.kind === "sofar" && have.takenAt >= monthEndMs(month) - 3 * DAY && have.snapshot) {
        return store.marketShare.save({ client: clientId, month, kind: "final", snapshot: { ...have.snapshot, kind: "final" }, now: have.takenAt }).share;
      }
      let snapshot;
      try {
        const at = running ? null : monthEndMs(month);
        const o = await overviewAt(clientId, at);
        snapshot = snapshotOf(o, { month, kind: running ? "sofar" : "final", ...(running ? {} : { backfilled: true }) });
        if (!hasReading(snapshot)) snapshot = unavailableSnapshot(who, month, o.markets.length ? "No search of this client was read in two or more places in this month." : "This client had no tracked searches to group into markets.", o.asOf);
      } catch (e) {
        snapshot = unavailableSnapshot(who, month, `The month could not be rebuilt: ${String(e?.message || e).slice(0, 160)}`, new Date(now()).toISOString());
      }
      return store.marketShare.save({ client: clientId, month, kind: snapshot.kind, snapshot, now: now() }).share;
    });
  }

  /** A month's stored snapshot, taken first when there is none (or, for the month running, when it is older than `maxAgeMs`). Null when it cannot be had. */
  async function ensureShare(clientId, month, { maxAgeMs = null, allowTake = true } = {}) {
    let row = store.marketShare.get(clientId, month);
    const stale = row?.kind === "sofar" && maxAgeMs != null && now() - row.takenAt > maxAgeMs;
    if ((!row || stale || (row.kind === "sofar" && month < (await ownerDate()).slice(0,7))) && allowTake) {
      try {
        row = await takeShare({ clientId, month });
      } catch (e) {
        log.warn?.(`[reports] market share ${clientId} ${month}: ${e?.message || e}`);
      }
    }
    return row ?? null;
  }

  async function shareWithSettings(clientId, month, fallback = null) {
    if (!overviewAt) return fallback;
    const running = month >= (await ownerDate()).slice(0,7);
    const o = await overviewAt(clientId, running ? null : monthEndMs(month));
    return snapshotOf(o, { month, kind: running ? "sofar" : "final", backfilled: !running });
  }
  /** The snapshots a report for `month` reads: the month's, and the month before's. The month before is taken only when it is missing. */
  async function shareFor(clientId, month) {
    const nowRow = await ensureShare(clientId, month, { maxAgeMs: HOUR });
    const beforeRow = await ensureShare(clientId, monthBefore(month));
    return { now: await shareWithSettings(clientId, month, nowRow?.snapshot), before: await shareWithSettings(clientId, monthBefore(month), beforeRow?.snapshot) };
  }

  /** The Market page's and the MCP's read: a month's snapshot with its changes against the month before, and which months are stored. */
  async function shareRead({ clientId, month }) {
    const cur = (await ownerDate()).slice(0,7);
    const m = month || cur;
    if (!MONTH_RE.test(m)) throw bad(400, "bad-request", "month=yyyy-mm");
    if (m > cur) throw bad(400, "bad-request", "That month hasn't started yet.");
    await project(clientId);
    // The month running is taken on first read; an older month is only read (a rebuild is the owner's button: POST /api/reports/market-share/run).
    const row = await ensureShare(clientId, m, { maxAgeMs: DAY, allowTake: m === cur });
    const beforeRow = store.marketShare.get(clientId, monthBefore(m));
    const snapshot = row ? await shareWithSettings(clientId, m, row.snapshot) : null;
    const before = beforeRow ? await shareWithSettings(clientId, monthBefore(m), beforeRow.snapshot) : null;
    return {
      month: m,
      stored: !!row,
      kind: row?.kind ?? null,
      takenAt: row?.takenAt ?? null,
      snapshot,
      view: snapshot ? viewOf(snapshot, before) : null,
      months: store.marketShare.months(clientId),
    };
  }

  /** Take the running month and every missing earlier one, up to `months` back (from what is stored; free). Final months already stored are never touched. */
  async function shareRun({ clientId, months = SHARE_BACKFILL_MONTHS }) {
    const out = { taken: 0, kept: 0 };
    const cur = (await ownerDate()).slice(0,7);
    const want = [cur];
    for (let i = 0, m = cur; i < Math.min(Math.max(1, months), 24); i++) want.push((m = monthBefore(m)));
    for (const month of want) {
      const have = store.marketShare.get(clientId, month);
      // Kept: a final month and a month still running that was read lately.
      if (have && (have.kind === "final" || (month === cur && now() - have.takenAt < SHARE_SOFAR_EVERY))) {
        out.kept++;
        continue;
      }
      await takeShare({ clientId, month });
      out.taken++;
      await new Promise((r) => setImmediate(r));
    }
    return out;
  }

  /** The background pass: every active client gets this month "so far" (about daily), last month frozen, and up to SHARE_BACKFILL_MONTHS earlier months from what is stored. */
  let shareRunning = null;
  function shareTick() {
    return (shareRunning ??= (async () => {
      const out = { clients: 0, taken: 0, failed: 0 };
      if (!overviewAt) return out;
      const projects = ((await vault.read(["project"]))?.tables.project ?? []).filter((x) => x && !x.trashedAt && !x.deletedAt);
      for (const p of projects) {
        try {
          const r = await shareRun({ clientId: p.id });
          out.clients++;
          out.taken += r.taken;
        } catch (e) {
          out.failed++;
          log.warn?.(`[reports] market share for ${p.name}: ${e?.message || e}`);
        }
      }
      return out;
    })().finally(() => (shareRunning = null)));
  }

  /** The page a "Since we started" report is saved as: it must pass the same hard rules as every report. */
  function guardedSinceHtml(report, brand = SP_BRAND) {
    const html = renderSinceHtml(report, brand);
    const broken = htmlRuleProblem(html, report.preparedBy);
    if (broken) throw bad(422, "rule-broken", `This report was not saved: a line in it ${broken === "disavow" ? 'mentions "disavow"' : "names the agency"}, which never goes in a client's report. Fix the text it came from (a Work Log line, a link's vendor or anchor), then rebuild.`);
    return html;
  }

  /** Build (or rebuild) a client's "Since we started" draft: the baseline against today's numbers, read the same way. An approved one is never rebuilt. */
  function buildSince({ clientId, preparedBy }) {
    return once(`since|${clientId}`, async () => {
      const p = await project(clientId);
      const base = store.baseline(clientId);
      if (!base) throw bad(409, "no-baseline", "This client has no baseline yet: set its start date in Client → Business first.");
      try {
        await evidence?.run({ clientId, storedOnly:true });
      } catch (e) {
        log.warn?.(`[reports] evidence before the report: ${e?.message || e}`);
      }
      const latest = store.since.latest(clientId);
      const prepared = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) || null : latest?.status === "draft" ? latest.preparedBy : null;
      const prefer = (base.snapshot?.ai?.answers ?? []).map((a) => ({ promptId: a.promptId, platform: a.platform }));
      const nowSnap = await snap(p, { kind: "now", day: today() }, { prefer });
      const { readTables } = await import("../mcp/vaultWrite.mjs");
      const { tables } = await readTables(["workItem"]);
      const report = buildSinceReport({
        client: { id: p.id, name: p.name, ...(projectDomain(p) ? { domain: projectDomain(p) } : {}) },
        startedOn: base.startedOn,
        baselineId: base.id,
        baseline: base.snapshot,
        now: nowSnap,
        work: (tables.workItem || []).filter((w) => w.projectId === p.id),
        ...(prepared ? { preparedBy: prepared } : {}),
        aiInReport: packages ? aiInReportOf(packages.peek(clientId, p.name, today().slice(0, 7))) : true,
      });
      return store.since.saveDraft({ client: clientId, baselineId: base.id, asOf: report.asOf, report, html: guardedSinceHtml(report, await brandOf(clientId)), preparedBy: prepared, now: now() });
    });
  }

  /** What the playbook table says worked best, or null when it has nothing to say (the playbook module is the Learn phase's: docs/DATA-PLAN.md §5.5). Never throws. */
  async function patternsOrNull() {
    try {
      const p = await patterns();
      return Array.isArray(p) && p.length ? p : null;
    } catch (e) {
      log.warn?.(`[reports] playbook table: ${e?.message || e}`);
      return null;
    }
  }

  const guardedPage = (html, preparedBy) => {
    const broken = htmlRuleProblem(html, preparedBy);
    if (broken) throw bad(422, "rule-broken", `This report was not saved: a line in it ${broken === "disavow" ? 'mentions "disavow"' : "names the agency"}, which never goes in a client's report.`);
    return html;
  };

  /** Build (or rebuild) a client's "Year in review" draft from its frozen starting point and monthly summaries. It says how many months it covers. */
  function buildYear({ clientId, preparedBy }) {
    return once(`year|${clientId}`, async () => {
      const p = await project(clientId);
      const base = store.baseline(clientId);
      if (!base) throw bad(409, "no-baseline", "This client has no baseline yet: set its start date in Client → Business first.");
      const latest = store.year.latest(clientId);
      const prepared = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) || null : latest?.status === "draft" ? latest.preparedBy : null;
      const summaries = store.summaries(clientId).map((r) => r.snapshot);
      const report = buildYearReport({
        client: { id: p.id, name: p.name, ...(projectDomain(p) ? { domain: projectDomain(p) } : {}) },
        startedOn: base.startedOn,
        baseline: base.snapshot,
        summaries,
        // The agency-wide playbook table stays out of a client's review (2026-10-12: it counts other shops' work). The CEO portfolio
        // keeps it; a per-client "what worked" can come later.
        patterns: null,
        ...(prepared ? { preparedBy: prepared } : {}),
        aiInReport: packages ? aiInReportOf(packages.peek(clientId, p.name, today().slice(0, 7))) : true,
      });
      const html = guardedPage(renderYearHtml(report, await brandOf(clientId)), prepared);
      return store.year.saveDraft({ client: clientId, baselineId: base.id, asOf: report.through ?? today().slice(0, 7), report, html, preparedBy: prepared, now: now() });
    });
  }

  /**
   * The CEO portfolio: every active client's baseline against its newest monthly summary, with totals and the playbook table. INTERNAL: it may name the
   * agency (when typed) and is never sent to a client. Built on demand from frozen snapshots, so it is instant and nothing is stored.
   */
  async function portfolio({ preparedBy } = {}) {
    const projects = ((await vault.read(["project"]))?.tables.project ?? []).filter((p) => p && !p.trashedAt && !p.deletedAt);
    const rows = projects.map((p) => {
      const base = store.baseline(p.id);
      const summaries = store.summaries(p.id);
      const newest = summaries[summaries.length - 1]?.snapshot ?? null;
      return portfolioRow({ id: p.id, name: p.name }, base?.startedOn ?? (startedDay(p) || null), base?.snapshot ?? null, newest);
    });
    const typed = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) : "";
    // "Costs and savings" (docs/COSTS-PLAN.md §5): this month against last. Left out, never failing the report, when the costs store is not running.
    const costsSection = costs ? await costs().catch((e) => (log.warn?.(`[reports] costs section: ${e?.message || e}`), null)) : null;
    const report = buildPortfolio({ generatedOn: today(), rows, patterns: await patternsOrNull(), costs: costsSection, ...(typed ? { preparedBy: typed } : {}) });
    return { report, html: renderPortfolioHtml(report) };
  }

  /** One line per active client for the Since-we-started list: its start date, baseline and report state. */
  async function sinceOverview() {
    const snapP = await vault.read(["project"]);
    const dates = store.baselineDates();
    const states = store.since.states();
    const yearStates = store.year.states();
    const months = store.summaryMonths();
    return (snapP?.tables.project ?? [])
      .filter((p) => p && !p.trashedAt && !p.deletedAt)
      .map((p) => ({ client: p.id, name: p.name, startedOn: startedDay(p) || null, baselineOn: dates[p.id] ?? null, since: states[p.id] ?? null, year: yearStates[p.id] ?? null, summaries: (months[p.id] ?? []).length }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * FIX 17 stage 5 follow-up: a work item says what it is in its own client line; one without (a standard plan item, a package item) says what its KIND says (src/lib/work/kindLines.ts,
   * future tense for a priority), and its internal title is never printed. Only a CUSTOM item (a kind this tool does not know) with no client line has nothing to say: it is refused.
   */
  const lacksLine = (w) => !String(w.clientLine ?? "").trim() && !knownKind(w.kind) && !INTERNAL_KINDS.has(w.kind);
  async function requireClientLines(p, built) {
    const items = [
      ...(built.workGroups ?? []).flatMap((g) => g.items.map((i) => ({ id: i.id, where: "Progress We Made For You" }))),
      ...((built.next?.groups?.length ? built.next.groups.flatMap((g) => g.items) : (built.next?.items ?? []).slice(0, 3)).map((i) => ({ id: i.id, where: "Next priorities" }))),
    ].filter((x) => x.id);
    if (!items.length) return;
    const table = (await vault.read(["workItem"]))?.tables?.workItem ?? [];
    const byId = new Map(table.filter((w) => w.projectId === p.id).map((w) => [w.id, w]));
    const seen = new Set();
    const lacking = items.filter((x) => { const w = byId.get(x.id); return !!w && lacksLine(w) && !seen.has(x.id) && seen.add(x.id); });
    if (!lacking.length) return;
    const names = lacking.slice(0, 6).map((x) => `"${String(byId.get(x.id).title ?? x.id).slice(0, 80)}" (${x.where})`).join("; ");
    throw bad(422, "missing-client-line", `This report was not built: ${lacking.length} custom work item${lacking.length === 1 ? "" : "s"} for ${p.name} ${lacking.length === 1 ? "has" : "have"} no client line and no known kind to say it for them, and the client would read ${lacking.length === 1 ? "it" : "them"}: ${names}${lacking.length > 6 ? `; and ${lacking.length - 6} more` : ""}. Write the line in the Work Log (the item's client line), then rebuild.`);
  }
  /** Read only: the custom work items a month's report would stop on, per client (finished in the month, or planned up to the next month), from the saved Work Log. Builds, writes and spends nothing. */
  async function missingClientLines(month) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    const snap = await vault.read(["project", "workItem"]);
    const next = nextMonthOf(month);
    const items = snap?.tables?.workItem ?? [];
    const rows = await list(month);
    const out = [];
    for (const row of rows.filter((r) => r.eligibility?.included)) {
      const mine = items.filter((w) => w && w.projectId === row.client && !w.deletedAt && !w.archivedAt && w.reportEligible !== false && lacksLine(w));
      const found = [];
      for (const w of mine) {
        const doneIn = w.status === "done" ? String(w.reportMonth || w.doneMonth || w.doneOn || "").slice(0, 7) : "";
        if (doneIn === month) found.push({ id: w.id, title: w.title, kind: w.kind, where: "Progress We Made For You" });
        else if ((w.status === "planned" || w.status === "doing") && w.plannedFor && w.plannedFor <= next) found.push({ id: w.id, title: w.title, kind: w.kind, where: "Next priorities" });
      }
      if (found.length) out.push({ client: row.client, name: row.name, items: found });
    }
    return { month, clients: out, total: out.reduce((n, c) => n + c.items.length, 0) };
  }
  /** Build (or rebuild) a client's draft for a month. An approved report is refused. */
  async function build({ clientId, month, preparedBy, hidden: hide }) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    if (month > (await ownerDate()).slice(0,7)) throw bad(400, "bad-request", "That month hasn't started yet.");
    const key = `${clientId}|${month}`;
    if (building.has(key)) return building.get(key);
    const run = inReadSnapshot(async () => {
      const p = await project(clientId);
      const cur = store.get(clientId, month, { body: true });
      await requireEligible(p, month);
      if (cur?.status === "approved") throw new Locked();
      policy?.migrate([p],{dryRun:false});
      const preparationExceptions=[];
      try { if (PARKED_REPORT_CLIENTS.has(clientId)) throw new Error("Client is parked; no new Work Plan reconciliation was run."); const gate=await workPlanGate?.(clientId);if(workPlanGate && (!gate || gate.locked))throw new Error(gate?.message??"Tracking readiness could not be confirmed. Complete setup before adding new implementation work.");const plan=await workPlan?.reconcile({clientId,month:nextMonthOf(month),dryRun:false});if(plan?.exceptions?.length)preparationExceptions.push(...plan.exceptions.map(x=>typeof x==="string"?x:x.message??JSON.stringify(x))); } catch(e){preparationExceptions.push(`Work Plan reconciliation: ${e.message}`);}
      return inReadSnapshot(async () => {
      // The Work Log first: what RankLens can prove is marked done before the report reads it (free).
      try {
        await evidence?.run({ clientId, storedOnly:true });
      } catch (e) {
        log.warn?.(`[reports] evidence before the report: ${e?.message || e}`);
        preparationExceptions.push(`Completed-work reconciliation: ${e?.message||e}`);
      }
      return inReadSnapshot(async () => {
      const prepared = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) || null : (cur?.preparedBy ?? null);
      // Parts the owner took out stay out across rebuilds (an explicit list, from the section toggle, replaces them).
      const kept = Array.isArray(hide) ? hide.filter((x) => HIDEABLE.has(x)) : ownerHiddenOf(cur?.report);
      // ...and what the client's preferences or this draft's edits leave out.
      const hidden = [...new Set([...kept, ...(resolveCustom(prefsFor(clientId), editsFor(clientId, month))?.hidden ?? []).filter((x) => HIDEABLE.has(x))])];
      // Only Foundation, Clarity and Growth show AI data (Kalraj, 2026-11-13). For any other package the report is built without AI: no AI answers, and the search visibility score is worked out without the AI places.
      const aiInReport = packages ? aiInReportOf(packages.peek(clientId, p.name, month)) : true;
      const shareAll = await shareFor(clientId, month).catch(() => null);
      const share = shareAll && !aiInReport ? { now: withoutPlaces(shareAll.now, AI_PLACES), before: withoutPlaces(shareAll.before, AI_PLACES) } : shareAll;
      const resolved = resolveCustom(prefsFor(clientId), editsFor(clientId, month));
      // The stored Share of market snapshot of any month (a chart block reads two); only what is stored, never taken here.
      const shareAt = async (m) => { const one = await shareWithSettings(clientId, m, store.marketShare.get(clientId, m)?.snapshot ?? null); return aiInReport ? one : withoutPlaces(one, AI_PLACES); };
      const built = await make(p, month, { preparedBy: prepared ?? undefined, share, hidden, selection: { ...resolved?.selection, rankings: { ...resolved?.selection?.rankings, devices: reportDevices(settingsOf(prefsFor(clientId))) } }, kpis: resolved?.kpis ?? [], shareAt, aiInReport, reportSearches: resolved?.reportSearches ?? null });
      // FIX 17 stage 5: every work item the client would read (finished this month, or a next priority) needs its own client line; the build says which and stops.
      await requireClientLines(p, built);
      const contextTables=(await vault.read(["servicePage","trackedKeyword"]))?.tables??{};
      if(built.gbp)built.gbp=relevantProfileOpportunities(built.gbp,(contextTables.servicePage??[]).filter(s=>s.projectId===clientId),p.business);
      const candidates=await publicationOptions(clientId);if(candidates)built.publicationCandidates=candidates;
      built.client.seo=p.seo!==false && !p.isSample;
      built.policy=MONTHLY_STANDARD;
      if(!built.setup){const snap=await vault.read(['servicePage','trackedKeyword']);built.setup=buildSetupInventory(p,snap?.tables??{},built);}
      const baseline=store.baseline?.(clientId);
      if(baseline && built.setup)built.setup.baselineOn=new Date(baseline.takenAt).toISOString().slice(0,10);
      for(const exception of preparationExceptions)built.notes.push(`Work preparation needs review: ${exception}`);
      // The owner's headline as it is NOW, not as it was before the build: one saved while this build ran would otherwise be written over.
      const edit = store.get(clientId, month, { body: true })?.headlineEdit ?? null;
      const { hiddenByOwner: _o, ...plain } = { ...withEdit(built, edit), builtWith: builtWithOf(clientId, month) };
      // `hidden` is what the page leaves out; `hiddenByOwner` is the part of it the owner's toggle chose (a client preference or an edit may add more, and can be lifted).
      const report = decorate({ ...plain, ...(hidden.length && hidden.length !== kept.length ? { hiddenByOwner: kept } : {}) }, clientId, month);
      const fingerprintOf=r=>{const {builtOn:_b,sourceFingerprint:_f,...data}=r;if(data.setup)data.setup={...data.setup,asOf:"current configuration"};return createHash('sha256').update(JSON.stringify(data)).digest('hex');};
      report.sourceFingerprint=fingerprintOf(report);
      const html = guardedHtml(report, prepared, await brandOf(clientId));
      // Nothing to write only when the data, the page and the gate's result are all what is stored (a rebuild after the page or the gate changed is stored again: it gets a new build time).
      if(cur?.report?.sourceFingerprint===report.sourceFingerprint && cur.preparedBy===prepared && cur.html===html && JSON.stringify(cur.report.consistency)===JSON.stringify(report.consistency))return cur;
      return store.saveDraft({ client: clientId, month, report, html, preparedBy: prepared, headlineEdit: edit, now: now() });
      });
      });
    }).finally(() => building.delete(key));
    building.set(key, run);
    return run;
  }

  /** Take a part out of a draft report, or put it back (the draft is rebuilt so its headline and honest part agree). An approved report is locked. */
  async function setSection(args) {
    return withDraftEditLock(args.clientId, args.month, () => setSectionUnlocked(args));
  }
  async function setSectionUnlocked({ clientId, month, section, hidden }) {
    if (!HIDEABLE.has(section)) throw bad(400, "bad-request", `section must be one of: ${[...HIDEABLE].join(", ")}`);
    const cur = store.get(clientId, month, { body: true });
    if (!cur) throw bad(404, "not-found", "That report hasn't been built yet.");
    if (cur.status === "approved") throw new Locked();
    const was = ownerHiddenOf(cur.report);
    const next = hidden ? [...new Set([...was, section])] : was.filter((x) => x !== section);
    // The owner's choice for this draft also beats a client preference: taking it out hides it here, putting it back shows it here.
    store.custom.saveEdits({ client: clientId, month, edits: applyPatch(editsFor(clientId, month), hidden ? { hide: [section] } : { show: [section] }), by: "owner", now: now() });
    return build({ clientId, month, hidden: next });
  }

  /** The owner's own headline (1–5 lines, each passing the hard rules); an empty list goes back to the built headline. */
  async function editHeadline({ clientId, month, lines }) {
    const cur = store.get(clientId, month, { body: true });
    if (!cur) throw bad(404, "not-found", "That report hasn't been built yet.");
    if (cur.status === "approved") throw new Locked();
    let edit = null;
    if (Array.isArray(lines) && lines.length) {
      if (lines.length > 5) throw bad(400, "bad-request", "A headline is at most 5 lines.");
      edit = lines.map((l) => String(l ?? "").trim());
      // FIX 17 stage 6: a client whose package shows no AI never has an AI line in the headline, hand-written or not: the line is refused when it is saved.
      const noAi = packages ? !aiInReportOf(packages.peek(clientId, cur.report?.client?.name, month)) : false;
      const shop = cur.report?.client?.name;
      for (const l of edit) {
        const why = lineProblem(l);
        if (why) throw bad(400, "bad-line", why);
        if (noAi && hasAiTrace(shop ? l.split(shop).join(" ") : l)) throw bad(400, "bad-line", "This client's package has no AI, so its headline can't mention AI (ChatGPT, Gemini, AI answers or AI tools). Take that sentence out.");
      }
    }
    // The built headline is whatever the first build gave; keep it in `builtHeadline` so "back to the built one" works after an edit.
    const base = cur.report.builtHeadline ? { ...cur.report, headline: cur.report.builtHeadline } : cur.report;
    const edited = edit ? { ...base, builtHeadline: base.headline, headline: edit } : (({ builtHeadline: _b, ...r }) => r)(base);
    const report = decorate(edited, clientId, month);
    return store.editHeadline({ client: clientId, month, headlineEdit: edit, report, html: guardedHtml(report, cur.preparedBy, await brandOf(clientId)) });
  }


  // --- customising a report: layout read, client preferences, draft edits, goals ---
  /** Words in the headline that point at a part left out of the page: the headline is built from the data, so it may still mention it. */
  const MENTIONS = { links: /\blinks?\b/i, pr: /\bpress\b/i, ai: /\bAI\b/, aiKeywords: /\bAI (?:answers|tools) (?:for|on) (?:your|the|our) (?:main|tracked) searches\b/i, gbp: /\b(profile|reviews?)\b/i, search: /\bclicks?\b|\bappear/i, rankings: /\b(page 1|top 3|ranking)/i, marketShare: /\bmarket\b|search visibility/i, analytics: /\b(visits|leads)\b/i, authority: /\bstrength\b/i, didItWork: /\bworked\b/i };

  function copyFor(report, client = {}, draft = {}) {
    if(!report.custom?.priorities&&report.next?.groups&&priorityGroupCards(report.next.groups,report.next.month)){client=priorityDescriptionEdits(client);draft=priorityDescriptionEdits(draft);}
    const drawn = reportCopy(renderReportCatalogHtml(report, SP_BRAND), client, draft);
    const byId = new Map(drawn.items.map(item=>[item.id,item]));
    const warnings = drawn.warnings.filter(w=>!w.includes("not present in the current automatic report"));
    // Hidden sections stay discoverable and editable, so their own copy can be restored before showing them.
    for (const section of reportSections(report)) {
      if (byId.has(section.id)) continue;
      const own = obj => Object.fromEntries(Object.entries(obj).filter(([id])=>id===section.id || id.startsWith(section.id+"/")));
      const extra = reportCopy(section.html, own(client), own(draft));
      for (const item of extra.items) if (!byId.has(item.id)) byId.set(item.id,item);
      warnings.push(...extra.warnings.filter(w=>!w.includes("not present in the current automatic report")));
    }
    const edits={...client,...draft},retired='gbp/part.actions-on-your-google-profile';
    for(const [id,edit] of Object.entries(edits)) {
      const retiredServicesPart=/^search\/part\.your-services-in-google-s-own-search-data/.test(id); // the 'services in search' part is off for every client; an old edit of it is not a warning
      const intendedGlobalHide=retiredServicesPart || edit?.hidden===true && ((MONTHLY_STANDARD.visibility.profileActions===false && (id===retired||id.startsWith(retired+'/'))) || id==='comingFromChatgpt' || id.startsWith('comingFromChatgpt/')); // This section is retired fleet-wide; preserve existing hide preferences without false warnings.
      if(!byId.has(id)&&!edit?.auto&&!intendedGlobalHide)warnings.push(`${id}: this item is not present in the current automatic report; its edit is kept.`);
    }
    return {items:clientCopyItems([...byId.values()]),warnings};
  }

  /** Everything about how a report is laid out: the sections with their ids, what is hidden and why, the blocks and notes, the preferences and the goals. */
  async function layoutRead({ clientId, month }) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    await project(clientId);
    const row = store.get(clientId, month, { body: true });
    const prefsRow = store.custom.prefs(clientId);
    const prefs = prefsFor(clientId);
    const editsRow = store.custom.edits(clientId, month);
    const edits = editsFor(clientId, month);
    const custom = resolveCustom(prefs, edits);
    const report = row?.report ? (row.status === "approved" ? row.report : decorate(row.report, clientId, month)) : null;
    const editorial = row?.status === "approved" && report?.editorial ? report.editorial : resolveEditorial(store.editorial?.get().settings, prefs, edits);
    const built = report ? reportSections(report) : [];
    const gone = [...new Set([...(custom?.hidden ?? []), ...(report?.hidden ?? [])])];
    const laid = report ? layOut(built, custom || gone.length ? { order: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, ...custom, hidden: gone } : null).sections : [];
    // Hidden: by the client's preferences or a draft edit (custom.hidden), or by the owner's toggle on this draft (report.hidden).
    const hiddenIds = new Set([...(custom?.hidden ?? []), ...(report?.hidden ?? [])]);
    const sections = built.map((sec) => {
      const at = hiddenIds.has(sec.id) ? -1 : laid.findIndex((x) => x.id === sec.id);
      return { id: sec.id, heading: headingOf(sec.html), group: sec.group, position: at < 0 ? null : at + 2, shown: at >= 0, hiddenBy: hiddenIds.has(sec.id) ? (edits.hide.includes(sec.id) || (report?.hiddenByOwner ?? report?.hidden ?? []).includes(sec.id) ? "draft" : "preferences") : null, pinned: PINNED.includes(sec.id), note: edits.notes[sec.id]?.on ? edits.notes[sec.id].text : null };
    });
    const outline = laid.map((x, i) => ({ position: i + 2, id: x.id, heading: headingOf(x.html), kind: custom?.blocks.some((b) => b.id === x.id) ? "block" : "section" }));
    const noteSection = {id:"note", heading:"A Note Before You Read This Report", group:"opening", position:editorial.note.off ? null : 1, shown:!editorial.note.off, hiddenBy:editorial.note.off ? "preferences" : null, pinned:true, note:null, source:editorial.note.source};
    if (report) sections.unshift(noteSection);
    const glossarySection = {id:"glossary", heading:"Words Used in This Report", group:"glossary", position:laid.length + 2, shown:true, hiddenBy:null, pinned:true, note:null};
    if (report) sections.push(glossarySection);
    if (report && !editorial.note.off) outline.unshift({position:1, id:"note", heading:noteSection.heading, kind:"section"});
    if (report) outline.push({position:laid.length + 2, id:"glossary", heading:glossarySection.heading, kind:"section"});
    const headline = (report?.headline ?? []).join(" ");
    const copy = report ? copyFor({...report, ...(custom ? {custom} : {})}, prefs.content, edits.content) : {items:[],warnings:[]};
    for (const [id,parent] of [["links","pr"],["goals","next"]]) {
      if (!report || sections.some(s=>s.id===id) || !copy.items.some(i=>i.id===id)) continue;
      const container=sections.find(s=>s.id===parent);
      sections.splice(sections.findIndex(s=>s.id===parent)+1,0,{id,parent,heading:id==="links"?"New links":"Goals",group:container?.group??"part2",position:container?.position??null,shown:!hiddenIds.has(id)&&!!container?.shown,hiddenBy:hiddenIds.has(id)?(edits.hide.includes(id)?"draft":"preferences"):null,pinned:false,note:edits.notes[id]?.on?edits.notes[id].text:null});
    }
    const warnings = [...copy.warnings, ...(report ? headlineNumberWarnings(report) : []), ...[...hiddenIds].filter((id) => MENTIONS[id]?.test(headline)).map((id) => `The headline or the short version still mentions "${id}", which is left out of the page. Edit the headline (set_report_headline) so it agrees.`)];
    const merged = mergeSelection(prefs.selection, edits.selection);
    const avail = report ? await availableOf(await project(clientId), month) : { rankings: [], grid: [] };
    const wk = (side) => (report?.workGroups ?? []).filter((g) => side.includes(g.side)).flatMap((g) => g.items.map((i) => ({ id: i.id, line: i.line })));
    const publicationCandidates=(await publicationOptions(clientId))??[];
    const choices = {
      pr: {publications:publicationCandidates.map(c=>({...c,placements:c.placements.map(p=>({...p,logoOptions:allowedLogos(p.url,p.logoAsset)}))})), selected:selectPublicationHighlights(publicationCandidates,month,merged.pr), selectedOrder:arrangePublicationHighlights(publicationCandidates,month,merged.pr).order, logoLibrary:Object.keys(OUTLET_LOGOS)},
      rankings: { keywords: avail.rankings },
      mapGrid: { scans: avail.grid },
      ai: { platforms: (report?.ai?.platforms ?? []).map((x) => x.label) },
      aiKeywords: { keywords: (report?.aiKeywords?.rows ?? []).map((x) => x.keyword) },
      onpageWork: { items: wk(["site"]) },
      offpageWork: { items: wk(["off", "other"]) },
      links: { items: (report?.links?.items ?? []).map((l) => `${l.vendor} -> ${l.target}`) },
      googleShots: { keywords: (report?.local?.shots ?? []).map((x) => x.keyword) },
    };
    const selections = Object.keys(SUPPORTS).map((id) => ({ section: id, supports: SUPPORTS[id], clientDefault: prefs.selection[id] ?? null, draft: edits.selection[id] ?? null, effective: merged[id] ?? null, ...(choices[id] ? { available: choices[id] } : {}), present: built.some((x) => x.id === id) || (id === "pr" && publicationCandidates.length > 0) }));
    const next = nextMonthOf(month);
    const goalsNext = store.goals.get(clientId, next);
    const goalsLast = store.goals.get(clientId, month);
    return {
      month,
      identityReview:report?.search?.queryRows?.filter(q=>q.brandClass==="unclassified")??[],
      clientPackage:packages?.peek(clientId,report?.client.name??clientId,month)??null, packageWarnings:packages?.peek(clientId,report?.client.name??clientId,month).warnings??[], policy:report?.policy??MONTHLY_STANDARD, readiness:report?reportReadiness(report,warnings):null, dataHealth:report?.readiness?.dataHealth??[], workSources:(report?.workGroups??[]).flatMap(g=>g.items), priorityProvenance:report?.next.items??[],
      status: row?.status ?? "none",
      approvedVersions: row?.approvedVersions ?? [],
      locked: row?.status === "approved",
      marketOptions: groupMarkets(((await vault.read(["trackedKeyword"]))?.tables.trackedKeyword ?? []).filter((k) => k.projectId === clientId && k.status !== "retired"), { cities: (await project(clientId)).cities ?? [] }).map((m) => ({ id: m.id, label: `${m.service} in ${m.area}` })),
      preferences: { ...prefs, updatedAt: prefsRow?.updatedAt ?? null, updatedBy: prefsRow?.updatedBy ?? null, saved: !!prefsRow },
      draftEdits: row ? { ...edits, updatedAt: editsRow?.updatedAt ?? null, updatedBy: editsRow?.updatedBy ?? null } : null,
      sections,
      selections,
      note: {id:"note", ...editorial.note, client:prefs.note ?? null, draft:edits.note ?? null, agency:store.editorial?.get().settings.note ?? null, builtInText:CEO_NOTE},
      glossary: {id:"glossary", heading:"Words Used in This Report", terms:editorial.glossary, overrides:editorial.overrides, shown:report ? glossaryEntries(renderReportHtml({...report, editorial}).split('<section id="glossary">')[0], editorial) : []},
      editable: [...copy.items, {id:"note", kind:"note", text:editorial.note.text, source:editorial.note.source, hidden:editorial.note.off, tool:"edit_report_draft.note", editable:true}, {id:"glossary", kind:"glossary", tool:"edit_report_draft.glossary", editable:true}],
      cards: report ? {auto:autoCards(phoneReport(applySelection(packageReport(report)))),effective:resolvedCards(phoneReport(applySelection(packageReport({...report,custom})))),draft:{wins:edits.wins??null,drops:edits.drops??null,priorities:edits.priorities??null,extraWork:edits.extraWork??null}} : null,
      numberStrip: {chosen: custom?.numberStrip ?? null, available: report ? reportStats(report) : []},
      kpis: edits.kpis,
      blocks: edits.blocks,
      outline,
      catalog: ["note", ...SECTION_IDS, "glossary"],
      pinned: ["note", ...PINNED, "glossary"],
      warnings,
      goals: {
        // Goals are kept by the month they are for: the report of `month` shows the goals set for `month` (against where the client landed) and for the month after.
        forThisMonth: goalsLast ? { month, goals: goalsLast.goals, updatedAt: goalsLast.updatedAt, updatedBy: goalsLast.updatedBy } : null,
        forNextMonth: goalsNext ? { month: next, goals: goalsNext.goals, updatedAt: goalsNext.updatedAt, updatedBy: goalsNext.updatedBy } : null,
        shown: report?.goals ?? null,
        suggested: report?.marketShare ? suggestGoals(report.marketShare) : null,
        canChange: store.goals.open(clientId, next),
      },
      headline: report?.headline ?? [],
    };
  }

  function validateCopyPatch(patch, report) {
    const catalog = new Map(copyFor(report).items.map(item => [item.id,item]));
    for (const [id,e] of Object.entries(patch)) {
      if (e === null || e.auto) continue;
      if (id === "note" || id.startsWith("note/") || id === "glossary" || id.startsWith("glossary/")) throw bad(400,"bad-copy-id","Use the dedicated note or glossary field for these fixed report words.");
      const item = catalog.get(id)??catalog.get(priorityDescriptionTarget(id));
      if (!item) throw bad(400, "bad-copy-id", `No editable item "${id}" in this report. Read report_layout first.`);
      if (["honest","baselineSetup"].includes(id) && e.hidden) throw bad(400, "bad-copy", "The honest section stays in the report; its individual lines can be hidden or replaced.");
      if (e.text !== undefined && !item.editable) throw bad(400, "bad-copy", "Edit this table's cells or labels, or hide it. Its measured picture cannot be replaced with text.");
      if (e.text !== undefined && !numbersAllowed(e.text,item.auto)) throw bad(400, "bad-copy", `Copy for ${id} adds a number that is not in this item's evidence. Keep the measured numbers, or hide the item.`);
    }
  }

  function editorialRead() {
    const row = store.editorial.get();
    return {...row, note:row.settings.note ?? {text:CEO_NOTE}, builtInNote:CEO_NOTE, glossary:glossaryOf(row.settings)};
  }
  async function saveEditorial({patch, by = "owner", dryRun = false}) {
    const before = store.editorial.get().settings;
    let after;
    try { after = patchEditorial(before, patch); }
    catch(e) { throw bad(400,"bad-editorial",String(e?.message || e)); }
    if (dryRun) return {dryRun:true, before, after};
    store.editorial.save({settings:after, by, now:now()});
    const redrawn = [], failed = [];
    for (const r of store.drafts()) {
      try { await refreshDraft({clientId:r.client, month:r.month}); redrawn.push(r); }
      catch(e) { failed.push({...r, message:String(e?.message || e)}); }
    }
    return {dryRun:false, before, after, redrawn, failed, defaults:editorialRead()};
  }

  /** Save a client's preferences (they apply every month) and redraw the client's drafts. Approved reports are not touched. */
  async function savePrefs({ clientId, prefs: raw, by = "owner", dryRun = false }) {
    await project(clientId);
    let next;
    try {
      next = normalisePrefs(raw, prefsFor(clientId));
    } catch (e) {
      throw bad(400, "bad-prefs", String(e?.message || e));
    }
    const before = prefsFor(clientId);
    if (raw?.content) {
      const drafts = store.draftMonths(clientId).map(month => store.get(clientId,month,{body:true})?.report).filter(Boolean);
      for (const [id,edit] of Object.entries(raw.content)) {
        if (edit === null || edit.auto) continue;
        const match = drafts.find(r => copyFor(r).items.some(item => item.id===id||item.id===priorityDescriptionTarget(id)));
        if (!match) throw bad(400,"bad-copy-id", `No editable item "${id}" on a current draft. Build a draft and read report_layout first.`);
        validateCopyPatch({[id]:edit},match);
      }
    }
    if(raw?.selection?.pr)await validatePublications(clientId,next.selection.pr);
    if (dryRun) return { dryRun: true, before, after: next, drafts: store.draftMonths(clientId) };
    store.custom.savePrefs({ client: clientId, prefs: next, by, now: now() });
    if (JSON.stringify(settingsOf(before)) !== JSON.stringify(settingsOf(next))) await takeShare({ clientId, month: (await ownerDate()).slice(0,7) });
    const redrawn = [];
    for (const month of store.draftMonths(clientId)) {
      try {
        await refreshDraft({ clientId, month });
        redrawn.push(month);
      } catch (e) {
        log.warn?.(`[reports] redraw ${clientId} ${month}: ${e?.message || e}`);
      }
    }
    return { dryRun: false, before, after: next, redrawn };
  }

  // --- FIX 24: report searches (the one list of searches a client's report shows; src/lib/report/reportSearches.ts) -----------------------------------------------------
  /** The client's tracked searches: active, tracking on. */
  async function trackedSearches(clientId) {
    const rows = (await vault.read(["trackedKeyword"]))?.tables?.trackedKeyword ?? [];
    return rows.filter((k) => k && k.projectId === clientId && k.status !== "retired" && k.track !== false && k.query).map((k) => String(k.query));
  }
  /** The saved list, the draft's own list, and the suggestion for a month (read-only: nothing is built, saved or spent). */
  async function searchesRead({ clientId, month, size }) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    const p = await project(clientId);
    const tracked = await trackedSearches(clientId);
    let report = store.get(clientId, month, { body: true })?.report ?? null;
    const stored = !!report;
    if (!report) {
      try { report = await make(p, month, {}); } catch { report = null; }
    }
    const tables = (await vault.read(["servicePage"]))?.tables ?? {};
    const core = (tables.servicePage ?? []).filter((x) => x && x.projectId === clientId && x.core === true);
    const services = core.length
      ? core.map((x) => ({ name: x.name, main: x.mainKeyword ?? null, queries: [...(x.keywords ?? [])] }))
      : (report?.setup?.services ?? []).map((x) => ({ name: x.name, main: x.query ?? null, queries: x.queries ?? [] }));
    const suggestion = suggestReportSearches({ services, rows: report?.rankings?.cohortKeywords ?? report?.rankings?.keywords ?? [], tracked, size: size ?? undefined });
    return { month, saved: prefsFor(clientId).searches ?? [], draft: editsFor(clientId, month).searches ?? null, tracked: tracked.length, suggestion, ...(stored ? {} : { note: "No report is stored for this month; the suggestion reads a fresh read of the stored checks (nothing was saved)." }) };
  }
  /** Save (or, with an empty list, clear) the client's report searches. Every search must be a tracked search; any unknown one refuses the whole call. */
  async function saveSearches({ clientId, searches, by = "owner", dryRun = false }) {
    let list;
    try { list = normaliseSearches(searches ?? []); } catch (e) { throw bad(400, "bad-prefs", String(e?.message || e)); }
    const tracked = await trackedSearches(clientId);
    const byKey = new Map(tracked.map((t) => [normKey(t), t]));
    const unknown = list.filter((x) => !byKey.has(normKey(x)));
    if (unknown.length) throw bad(400, "unknown-searches", `Not saved. These are not tracked searches for this client: ${unknown.map((x) => `"${x}"`).join(", ")}. A report shows only searches RankLens tracks (list_tracked_keywords reads them).`);
    const named = list.map((x) => byKey.get(normKey(x)));
    const r = await savePrefs({ clientId, prefs: { searches: named }, by, dryRun });
    return { dryRun: r.dryRun, before: r.before.searches ?? [], after: r.after.searches ?? [], ...(r.drafts ? { drafts: r.drafts } : {}), ...(r.redrawn ? { redrawn: r.redrawn } : {}) };
  }

  /** Change a DRAFT: its order, hidden sections, notes under sections, custom blocks. An approved report refuses (Locked). */
  // Validation may await external reads after taking the draft snapshot. Queue
  // edits for the same draft so a later save cannot overwrite an earlier one.
  const draftEditTails = new Map();
  async function withDraftEditLock(clientId, month, run) {
    const key = JSON.stringify([clientId, month]);
    const previous = draftEditTails.get(key) ?? Promise.resolve();
    let release;
    const turn = new Promise(resolve => { release = resolve; });
    const tail = previous.then(() => turn);
    draftEditTails.set(key, tail);
    await previous;
    try { return await run(); }
    finally {
      release();
      if (draftEditTails.get(key) === tail) draftEditTails.delete(key);
    }
  }
  async function editDraft(args) {
    return withDraftEditLock(args.clientId, args.month, () => editDraftUnlocked(args));
  }
  async function editDraftUnlocked({ clientId, month, patch, by = "owner", dryRun = false }) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    await project(clientId);
    const cur = store.get(clientId, month, { body: true });
    if (!cur) throw bad(404, "not-found", "That report hasn't been built yet.");
    if (cur.status === "approved") throw new Locked();
    const before = editsFor(clientId, month);
    let after;
    try {
      after = applyPatch(before, patch);
    } catch (e) {
      throw bad(400, "bad-edit", String(e?.message || e));
    }
    // FIX 24: a draft's own report searches must be tracked searches too.
    if (Array.isArray(patch?.searches) && patch.searches.length) {
      const have = new Set((await trackedSearches(clientId)).map(normKey));
      const unknown = after.searches.filter((x) => !have.has(normKey(x)));
      if (unknown.length) throw bad(400, "unknown-searches", `Not saved. These are not tracked searches for this client: ${unknown.map((x) => `"${x}"`).join(", ")}.`);
    }
    // A date or a scan must exist, and a before and an after must be the same grid: checked against the stored checks and scans.
    const sel = patch?.selection ? normaliseSelection(patch.selection) : null;
    if (sel && (sel.rankings?.items || sel.mapGrid?.items)) {
      const why = selectionProblems(mergeSelection({}, after.selection), await availableOf(await project(clientId), month));
      if (why) throw bad(400, "bad-edit", why);
    }
    if(patch?.selection?.pr)await validatePublications(clientId,mergeSelection(prefsFor(clientId).selection,after.selection).pr);
    if (patch?.glossary) {
      const terms = new Set(glossaryOf(store.editorial?.get().settings).map(t => termKey(t.term)));
      for (const term of Object.keys(patch.glossary)) if (!terms.has(termKey(term))) throw bad(400,"bad-edit", `Unknown glossary term "${term}". Read report_layout first.`);
    }
    for (const key of ["wins","drops","priorities"]) if (patch?.[key] != null) {
      const evidence = copyText(renderReportHtml({...cur.report, custom:{...cur.report.custom, wins:undefined, drops:undefined, priorities:undefined}},SP_BRAND,true).replace(/<head[\s\S]*?<\/head>/g, ""));
      for (const card of patch[key]) for (const [field,text] of Object.entries(card)) {
        if (key === "priorities" && field === "date") continue;
        if (!numbersAllowed(text,evidence)) throw bad(400,"bad-card",`${key}.${field} adds a number absent from this report's evidence.`);
      }
    }
    if (patch?.content) validateCopyPatch(patch.content, cur.report);
    if (patch?.resyncNumbers !== undefined && typeof patch.resyncNumbers !== "boolean") throw bad(400, "bad-edit", "resyncNumbers must be true or false.");
    const headlineBefore = patch?.resyncNumbers ? cur.report.headline : undefined;
    const headlineAfter = patch?.resyncNumbers ? syncHeadlineNumbers(cur.report.headline,cur.report) : undefined;
    // Approval can happen while validation is awaiting source data.
    if (store.get(clientId, month)?.status === "approved") throw new Locked();
    if (dryRun) return { dryRun: true, before, after, headlineBefore, headlineAfter };
    if (isDeepStrictEqual(JSON.parse(JSON.stringify(before)), JSON.parse(JSON.stringify(after))) && (!patch?.resyncNumbers || isDeepStrictEqual(headlineBefore, headlineAfter))) return { dryRun: false, saved: false, before, after, headlineBefore, headlineAfter };
    store.custom.saveEdits({ client: clientId, month, edits: after, by, now: now() });
    try {
      await refreshDraft({ clientId, month });
      if (patch?.resyncNumbers) {
        const current = store.get(clientId, month, {body:true});
        await editHeadline({clientId, month, lines: syncHeadlineNumbers(current.report.headline, current.report)});
      }
      return { dryRun: false, saved: true, before, after, headlineBefore, headlineAfter: patch?.resyncNumbers ? store.get(clientId, month, {body:true})?.report?.headline : undefined };
    } catch (e) {
      log.warn?.(`[reports] draft edits saved but redraw failed: ${e?.message || e}`);
      return { dryRun: false, saved: true, before, after, headlineBefore, headlineAfter: patch?.resyncNumbers ? store.get(clientId, month, {body:true})?.report?.headline : undefined, warning: "The edits were saved, but the report could not be fully refreshed. Read report_layout and rebuild the draft before review." };
    }
  }

  /**
   * Set the goals for the month AFTER `month` (they show in the report of `month` as next month's goals, and in the next report against where the client lands).
   * Refused once the report of `month` (or of the goals' own month) is approved. A person or Claude does this explicitly; nothing sets goals on its own.
   */
  async function setGoals({ clientId, month, goals: raw, by = "owner", dryRun = false }) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    await project(clientId);
    const target = nextMonthOf(month);
    if (!store.goals.open(clientId, target)) throw new Locked();
    let goals;
    try {
      goals = normaliseGoals(raw);
    } catch (e) {
      throw bad(400, "bad-goals", String(e?.message || e));
    }
    // Bind only an explicit goal save to the report's actual measured set. Rebuilds never set targets or rewrite earlier bases.
    const basis=store.get(clientId,month,{body:true})?.report?.setup;
    const {measurementBasis:_suppliedBasis,...targets}=goals;
    goals={...targets,...(basis?.cohort&&basis?.version?{measurementBasis:{calculationVersion:basis.version,cohort:basis.cohort}}:{})};
    const before = store.goals.get(clientId, target)?.goals ?? null;
    if (dryRun) return { dryRun: true, month: target, before, after: goals };
    store.goals.save({ client: clientId, month: target, goals, by, now: now() });
    // The draft of `month` shows them as next month's goals; the draft of `target` (when there is one) shows them against where the client lands.
    for (const m of [month, target]) {
      try {
        if (store.get(clientId, m)?.status === "draft") await refreshDraft({ clientId, month: m });
      } catch (e) {
        log.warn?.(`[reports] redraw ${clientId} ${m}: ${e?.message || e}`);
      }
    }
    return { dryRun: false, month: target, before, after: goals };
  }

  // --- templates: a named set of order, hidden sections, choices and blocks (src/lib/report/template.ts) ---
  /** Create (no id) or update a template. Archived with `archived: true`, never deleted. */
  function saveTemplate({ id = null, template, archived = null, by = "owner", dryRun = false }) {
    let n;
    try {
      n = normaliseTemplate(template);
    } catch (e) {
      throw bad(400, "bad-template", String(e?.message || e));
    }
    const before = id ? store.templates.get(id) : null;
    if (id && !before) throw bad(404, "not-found", "No such template.");
    const clash = store.templates.byName(n.name);
    if (clash && clash.id !== id) throw bad(409, "template-name-taken", `A template called "${n.name}" already exists.`);
    if (dryRun) return { dryRun: true, before: before && { name: before.name, about: before.about, spec: before.spec, archived: before.archived }, after: { name: n.name, about: n.about, spec: n.spec, archived: archived ?? before?.archived ?? false } };
    return { dryRun: false, template: store.templates.save({ id, ...n, archived, by, now: now() }) };
  }

  /**
   * Apply a template: "client" sets it as the client's defaults (order, hidden, pictures, choices: every month; the drafts are redrawn), "draft" applies it to one DRAFT (also its text and
   * chart blocks, the ones it does not already have). A draft that is approved refuses (Locked). Nothing is deleted.
   */
  async function applyTemplate({ id, clientId, month, mode, by = "owner", dryRun = false }) {
    const t = store.templates.get(id);
    if (!t) throw bad(404, "not-found", "No such template.");
    if (t.archived) throw bad(409, "template-archived", "That template is archived: un-archive it first.");
    if (mode === "all-clients") {
      const projects = ((await vault.read(["project"]))?.tables.project ?? []).filter((p) => p && !p.trashedAt && !p.deletedAt);
      const results = [];
      for (const p of projects) results.push({ clientId: p.id, ...(await savePrefs({ clientId: p.id, prefs: t.spec.prefs, by, dryRun })) });
      return { dryRun, template: { id: t.id, name: t.name }, mode, results };
    }
    if (mode === "client") {
      const r = await savePrefs({ clientId, prefs: t.spec.prefs, by, dryRun });
      return { ...r, template: { id: t.id, name: t.name }, mode };
    }
    if (mode !== "draft") throw bad(400, "bad-request", 'mode is "client" (the client\'s defaults) or "draft".');
    const have = editsFor(clientId, month);
    const r = await editDraft({ clientId, month, patch: draftPatchOf(t.spec, { blocks: have.blocks, kpis: have.kpis }), by, dryRun });
    return { ...r, template: { id: t.id, name: t.name }, mode };
  }

  /** What a month looks like across the clients: each active client with its report's state (or none). */
  async function list(month) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    const snap = await vault.read(["project"]);
    const have = new Map(store.list(month).map((r) => [r.client, r]));
    const stars = store.stars?.forMonth?.(month) ?? new Map();
    const resolvePackage = packages?.snapshotResolver ? await packages.snapshotResolver() : null;
    const rows = await Promise.all((snap?.tables.project ?? []).filter(p => p && !p.trashedAt && !p.deletedAt).map(async p => {
      const r = have.get(p.id), decision = await eligibility(p, month, resolvePackage);
      return { client:p.id, name:p.name, month, status:r?.status ?? 'none', starred:stars.get(p.id)?.starred===true, eligibility:decision, ...(r ? {builtAt:r.builtAt, approvedAt:r.approvedAt, headlineEdited:r.headlineEdited, hasShare:r.hasShare, approvedVersions:r.approvedVersions, consistency:r.consistency??null} : {}) };
    }));
    return rows.sort((a,b) => a.name.localeCompare(b.name));
  }

  /** From the owner's 4th: reconcile previous-month and existing current-month drafts; approved reports stay frozen. */
  let autoRun = null;
  function autoBuild(o = {}) {
    // One pass at a time: the timer, "build all" and a slow earlier pass must not build the same clients twice.
    if (autoRun) return autoRun;
    autoRun = autoBuildOnce(o).finally(() => {
      autoRun = null;
    });
    return autoRun;
  }
  /** Asks for the all-clients build: a person's ask (the app, the MCP) goes ahead of the schedule's, and one open job is joined, never doubled. */
  async function askBuildAll({ origin = "person", force = false, where = { type: "app" } }) {
    const month = prevMonth((await ownerDate()).slice(0, 7));
    return jobs.enqueue({ kind: "build_all", client: "*", month, who: origin === "person" ? { name: "the app" } : null, where, origin, params: { force, label: "building every report" } });
  }
  async function autoBuildOnce({ force = false, checkpoint = null } = {}) {
    const t = now();
    const localDay=await ownerDate(t);
    const day = Number(localDay.slice(-2));
    const month = prevMonth(localDay.slice(0,7));
    const out = { month, built: 0, failed: 0, skipped: 0 };
    if (!force && day < 4) return { ...out, note: "before the 4th: Search Console hasn't settled" };
    await fleetMigration({dryRun:false});
    await performance?.tick?.({month});
    const snap = await vault.read(["project"]);
    for (const p of (snap?.tables.project ?? []).filter(p => p && !p.trashedAt && !p.deletedAt)) {
      if (!(await eligibility(p,month)).included) continue;
      const months=[month,...(store.get(p.id,localDay.slice(0,7))?.status==="draft"?[localDay.slice(0,7)]:[])];
      for(const targetMonth of months){
      checkpoint?.();
      // Approved reports stay frozen. Drafts are reconciled again for late source data. A draft built while the month was still running (the "so far" preview on
      // the Reports screen) is rebuilt with the whole month.
      const had = store.get(p.id, targetMonth);
      if (had?.status === "approved") {
        out.skipped++;
        continue;
      }
      try {
        if (!(await eligibility(p,targetMonth)).included) { out.skipped++; continue; }
        const refreshed=await build({ clientId: p.id, month:targetMonth });
        if(had && refreshed.builds===had.builds)out.skipped++;else out.built++;
      } catch (e) {
        out.failed++;
        state.lastError = `${p.name}: ${String(e?.message || e)}`;
        log.warn?.(`[reports] ${state.lastError}`);
      }
    }
    }
    state.lastRunAt = now();
    try { runtime.set("autoBuildAt", state.lastRunAt); } catch { /* kept in memory only */ }
    state.last = out;
    return out;
  }

  /**
   * The page behind a private link, for the public /r/<token> route: only while its client still exists and isn't in the trash. A deleted or
   * trashed client's links stop working (a restored client's work again); the stored report itself is kept.
   */
  async function shared(token) {
    const hit = store.byToken(token);
    if (!hit) return null;
    const snap = await liveSnap(); // never a per-visitor read of the vault: see liveSnap
    if (!snap.tables.project.some((p) => p.id === hit.client && !p.trashedAt && !p.deletedAt)) return null;
    // A page stored before the brands existed is drawn in the client's current brand; an approved page with a brand mark is served as stored.
    return hit.kind ? { ...hit, ...(await present(hit.kind, { ...hit, status: "approved" }, snap)) } : hit;
  }

  const shareOf = (r) => (r?.shareToken ? { token: r.shareToken, path: `/r/${r.shareToken}` } : null);
  const one = (r) => r && { ...r, share: shareOf(r), shareToken: undefined };
  /**
   * What the Reports screen shows of a monthly report, without the data behind the page (2026-11-13: one client's report was ~880,000 characters, most of it
   * search rows the screen never lists). The page HTML is the page; the rest is the headline, the work lines, the readiness and the few fields the editor
   * reads. The business-name review gets its top rows and a count; the whole list is read when the owner opens it (GET /api/reports/identity-review).
   * Asked for with ?slim=1 (the app); the MCP and other readers keep the whole report.
   */
  const IDENTITY_FIRST = 20;
  const unclassifiedRows = (r) => (r?.search?.queryRows ?? []).filter((q) => q.brandClass === "unclassified").sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).map((q) => ({ query: q.query, clicks: q.clicks, impressions: q.impressions }));
  function slimReport(r) {
    if (!r) return r;
    const rows = unclassifiedRows(r);
    return {
      client: r.client, month: r.month, monthLabel: r.monthLabel, headline: r.headline, ...(r.builtHeadline ? { builtHeadline: r.builtHeadline } : {}),
      workGroups: r.workGroups, hidden: r.hidden, ...(r.hiddenByOwner ? { hiddenByOwner: r.hiddenByOwner } : {}), readiness: r.readiness, ...(r.consistency ? { consistency: r.consistency } : {}), ...(r.leftOut ? { leftOut: r.leftOut } : {}),
      ...(r.policy ? { policy: { name: r.policy.name, version: r.policy.version } } : {}),
      ...(r.marketShare ? { marketShare: { present: true } } : {}),
      identityReview: { total: rows.length, rows: rows.slice(0, IDENTITY_FIRST) },
      slim: true,
    };
  }
  // The page carries its fonts and logos inline (~250 KB of base64). The screen reads them once (GET /api/reports/assets) and puts them back, so each answer
  // is the page's words, not the fonts again.
  const ASSETS_RE = /<style id="sp-assets">[\s\S]*?<\/style>/;
  const assetBlocks = new Map();
  const slimOne = (x) => {
    if (!x) return x;
    const block = ASSETS_RE.exec(x.html ?? "")?.[0];
    if (!block) return { ...x, report: slimReport(x.report) };
    const hash = createHash("sha1").update(block).digest("hex").slice(0, 16);
    if (assetBlocks.size > 50) assetBlocks.clear();
    assetBlocks.set(hash, block);
    return { ...x, html: x.html.replace(ASSETS_RE, '<style id="sp-assets"></style>'), assetsHash: hash, report: slimReport(x.report) };
  };

  /**
   * A stored monthly report as PDF bytes: the one path the app's /api/reports/pdf route and the Slack bot (report_pdf) both use. It only reads a
   * stored report and prints it; it never builds one. Throws an error with a status: 400 (bad client or month), 404 (no such client, or no report
   * built for that month), 429 (another PDF is being made), 424 code "pdf-unavailable" (Chrome failed; carries a diagnostic for the app).
   * @returns {Promise<{ bytes: Buffer|Uint8Array, stored: object }>}
   */
  async function pdfFor({ client, month }) {
    if (!client || !MONTH_RE.test(month)) throw bad(400,"bad-request","client and month=yyyy-mm are required.");
    await project(client);
    const stored = await present("monthly", store.get(client,month,{body:true}));
    if (!stored) throw bad(404,"not-found","Build this report draft first.");
    try {
      const {reportPdf}=await import("./reportPdf.mjs");
      const bytes=await reportPdf(stored.html,{draft:stored.status==="draft",compactClosing:['2026-11-11-client-work-volume-r1','2026-11-11-client-report-words-r2','2026-11-11-publication-logos-r3','2026-11-11-publication-logos-r3.2','2026-11-13-send-ready-fix9'].includes(stored.report?.builtWith?.presentationVersion)});
      return {bytes,stored};
    } catch(error) {
      if(error?.status===429)throw error;
      console.error("[ranklens] report PDF:",error);
      throw Object.assign(new Error("This server could not prepare the PDF. Try again shortly."),{status:424,code:"pdf-unavailable",diagnostic:{code:error?.code??error?.name,message:String(error?.message??error),stack:String(error?.stack??"").split("\n").slice(0,8).join("\n")}});
    }
  }

  /** The app's PDF route through the job list: one PDF at a time, a busy maker waited for, the same ask joined. Returns { bytes, stored } like pdfFor. */
  async function pdfViaJobs({ client, month }) {
    if (!jobs) return pdfFor({ client, month });
    if (!client || !MONTH_RE.test(month)) throw bad(400,"bad-request","client and month=yyyy-mm are required.");
    await project(client);
    const done = await jobs.wait(jobs.enqueue({ kind: "pdf", client, month, who: { name: "the app" }, where: { type: "app" }, params: { clientName: await clientNameOf(client), label: `the ${month} PDF` } }).job.id);
    if (done.job?.state !== "done") throw failureOf(done.job);
    if (!done.payload) throw bad(503, "pdf-interrupted", "The server restarted while the PDF was being made. Try again.");
    return done.payload;
  }

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/reports")) return false;
    if(performance && p.startsWith("/api/reports/gbp-performance") && await performance.handle(req,res,url))return true;
    try {
      const client = url.searchParams.get("client");
      const monthlyOut = (r) => (url.searchParams.get("slim") === "1" ? slimOne(one(r)) : one(r));
      if(p==='/api/reports/identity' && req.method==='GET'){const pr=await project(client);return sendJson(res,200,{ok:true,version:IDENTITY_VERSION,approved:approvedNames(pr),exclusions:pr.identityExclusions??[],nonBrand:pr.identityNonBrand??[]}),true;}
      if(p==='/api/reports/identity' && req.method==='POST'){
        const body=await readJsonBody(req,4000),pr=await project(client),value=String(body.query??'').trim(),normalized=normalizeIdentity(value);
        if(normalized.length<3 || /^\d+$/.test(normalized) || !['brand','non-brand','excluded-competitor'].includes(body.classification))throw bad(400,'invalid-identity','Choose a complete business name or a clear search phrase, and its classification. A number alone is not a brand alias.');
        const field=body.classification==='brand'?'brandTerms':body.classification==='non-brand'?'identityNonBrand':'identityExclusions';
        const before=pr[field]??[],next=before.some(v=>normalizeIdentity(v)===normalized)?before:[...before,value];
        if(body.dryRun!==false)return sendJson(res,200,{ok:true,dryRun:true,field,before,after:next,version:IDENTITY_VERSION}),true;
        if(!vault.patch)throw bad(503,'write-unavailable','The client record is not writable in this session.');
        if(JSON.stringify(before)!==JSON.stringify(next)){
          let saved=false;
          for(let attempt=0;attempt<3;attempt++){const snap=await vault.read(['project']),current=snap?.tables.project.find(p=>p.id===client);if(!current)throw bad(404,'not-found','No such client.');const values=current[field]??[];if(values.some(v=>normalizeIdentity(v)===normalized)){saved=true;break;}const updated={...current,[field]:[...values,value],identityVersion:IDENTITY_VERSION,identityHistory:[...(current.identityHistory??[]),{field,before:values,at:now(),by:whoOf(body)}],updatedAt:now(),updatedBy:whoOf(body)};const r=await vault.patch([{op:'put',table:'project',keyPath:'id',row:updated}],snap.mtimeMs);if(r.ok){saved=true;break;}if(r.status!==412)throw bad(r.status,'identity-save','Could not save the business identity.');}if(!saved)throw bad(409,'identity-conflict','The client changed while saving; retry.');
        }
        return sendJson(res,200,{ok:true,dryRun:false,field,classification:body.classification,query:value,version:IDENTITY_VERSION}),true;
      }
      if(p==='/api/reports/policy' && req.method==='GET')return sendJson(res,200,{ok:true,...await fleetMigration({dryRun:true}),history:policy?.history()??[]}),true;
      if(p==='/api/reports/policy' && req.method==='POST'){const body=await readJsonBody(req,4000);return sendJson(res,200,{ok:true,...await fleetMigration({dryRun:body.dryRun!==false})}),true;}

      const month = url.searchParams.get("month") ?? "";
      if (p === '/api/reports/publication-library' && req.method === 'GET') return sendJson(res,200,{ok:true,outlets:await publicationLibrary(),logoLibrary:Object.keys(OUTLET_LOGOS)}),true;
      if (p === '/api/reports/classification' && req.method === 'GET' && client) return sendJson(res,200,{ok:true,...await clientStatusOf(client)}),true;
      if (p === '/api/reports/classification' && req.method === 'GET') return sendJson(res,200,{ok:true,...await classificationMigration()}),true;
      if (p === '/api/reports/classification' && req.method === 'POST') { const body=await readJsonBody(req,4000); const result=client ? await setClassification({clientId:client,status:body.status,kind:body.kind,reason:body.reason,dryRun:body.dryRun!==false,reviewToken:body.reviewToken}) : await classificationMigration({dryRun:body.dryRun!==false,reviewToken:body.reviewToken}); return sendJson(res,200,{ok:true,...result}),true; }
      if (req.method === "GET" && p === "/api/reports/missing-lines") return sendJson(res, 200, { ok: true, ...(await missingClientLines(month)) }), true;
      if (req.method === "GET" && p === "/api/reports") { const rows=await list(month); return sendJson(res, 200, { ok:true, featureVersion:"2026-11-11-roster-r2", month, reports:rows.filter(r=>r.eligibility.included), excluded:rows.filter(r=>!r.eligibility.included), months:store.months(), auto:{...state} }),true; }
      if (req.method === 'POST' && p === '/api/reports/send-ready-policy') {
        const b=await readJsonBody(req);return sendJson(res,200,{ok:true,...await sendReadyMigration(b)}),true;
      }
      if (req.method === "GET" && p === "/api/reports/one") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const r = store.get(client, month, { body: true });
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", r)) ?? null }), true;
      }
      if (req.method === "GET" && p === "/api/reports/assets") {
        const hash = String(url.searchParams.get("hash") ?? "");
        let block = assetBlocks.get(hash);
        if (!block && client && MONTH_RE.test(month)) {
          // After a restart the remembered block is gone: read it from the stored page, and only serve it when it is the one asked for.
          const found = ASSETS_RE.exec(store.get(client, month, { body: true })?.html ?? "")?.[0];
          if (found && createHash("sha1").update(found).digest("hex").slice(0, 16) === hash) block = found;
        }
        if (!block) throw bad(404, "not-found", "Those page assets are not stored any more. Open the report again.");
        return sendJson(res, 200, { ok: true, hash, block }), true;
      }
      if (req.method === "GET" && p === "/api/reports/identity-review") {
        if (!client || !MONTH_RE.test(month)) throw bad(400, "bad-request", "client and month=yyyy-mm are required.");
        await project(client);
        const rows = unclassifiedRows(store.get(client, month, { body: true })?.report);
        return sendJson(res, 200, { ok: true, total: rows.length, rows }), true;
      }
      if (req.method === "GET" && p === "/api/reports/version") {
        if (!client || !MONTH_RE.test(month)) throw bad(400, "bad-request", "client and month=yyyy-mm are required.");
        await project(client);
        const version = store.version(client, month, url.searchParams.get("id"));
        if (!version) throw bad(404, "not-found", "No such earlier approved report.");
        return sendJson(res, 200, { ok: true, version }), true;
      }
      if (req.method === "GET" && p === "/api/reports/pdf/status") {
        const {reportPdfStatus}=await import("./reportPdf.mjs");
        return sendJson(res,200,{ok:true,...reportPdfStatus()}),true;
      }
      if (req.method === "GET" && p === "/api/reports/pdf") {
        let made;
        try {
          made = await pdfViaJobs({ client, month });
        } catch(error) {
          if(error?.code==="pdf-unavailable")return sendJson(res,424,{ok:false,code:"pdf-unavailable",message:error.message,diagnostic:error.diagnostic}),true;
          throw error;
        }
        const {bytes,stored}=made;
        const filename = `${String(stored.report?.client?.name??"report").replace(/[^a-zA-Z0-9-]+/g,"-")}-${month}${stored.status==="draft"?"-draft":""}.pdf`;
        res.writeHead(200,{"content-type":"application/pdf","content-length":bytes.length,"content-disposition":`attachment; filename="${filename}"`,"cache-control":"no-store"});
        res.end(bytes); return true;
      }
      if (req.method === "GET" && p === "/api/reports/build-status") {
        if(!client || !MONTH_RE.test(month))throw bad(400,'bad-request','client and month=yyyy-mm are required.');
        return sendJson(res,200,{ok:true,job:buildJobStatus(client,month,url.searchParams.get('job'))}),true;
      }
      if (req.method === "POST" && p === "/api/reports/build") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        if(b.dryRun===true){if(!MONTH_RE.test(month))throw bad(400,'bad-request','month=yyyy-mm is required');await requireEligible(await project(client),month);const current=store.get(client,month,{body:true});if(current?.status==='approved')throw new Locked();return sendJson(res,200,{ok:true,dryRun:true,client,month,wouldDo:current?'rebuild draft; keep owner edits':'build draft',paidChecks:0,approvals:0,sends:0}),true;}
        if(b.background===true)return sendJson(res,202,{ok:true,job:await startBackgroundBuild({clientId:client,month,preparedBy:b.preparedBy})}),true;
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", await buildViaJobs({ clientId: client, month, preparedBy: b.preparedBy }), "just-built")) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/section") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", await setSection({ clientId: client, month, section: b.section, hidden: b.hidden !== false }))) }), true;
      }
      // --- share of market: the Market page, the report and the MCP read the same stored snapshots ---
      if (p === "/api/reports/market-share" || p === "/api/reports/market-share/run") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        if (req.method === "GET" && p === "/api/reports/market-share") return sendJson(res, 200, { ok: true, ...(await shareRead({ clientId: client, month: url.searchParams.get("month") ?? "" })) }), true;
        if (req.method === "POST" && p === "/api/reports/market-share/run") {
          const months = Number(url.searchParams.get("months") ?? SHARE_BACKFILL_MONTHS);
          const run = await shareRun({ clientId: client, months: Number.isFinite(months) ? months : SHARE_BACKFILL_MONTHS });
          return sendJson(res, 200, { ok: true, run, ...(await shareRead({ clientId: client, month: "" })) }), true;
        }
      }
      if (p === "/api/reports/editorial" && req.method === "GET") return sendJson(res, 200, {ok:true, ...editorialRead()}), true;
      if (p === "/api/reports/editorial" && req.method === "POST") {
        const b = await readJsonBody(req, 150_000);
        return sendJson(res, 200, {ok:true, ...(await saveEditorial({patch:b.patch, by:whoOf(b), dryRun:b.dryRun === true}))}), true;
      }
      // --- customising a report: the layout, a client's preferences, a draft's edits, the goals ---
      if (req.method === "GET" && p === "/api/reports/layout") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        return sendJson(res, 200, { ok: true, ...(await layoutRead({ clientId: client, month })) }), true;
      }
      if (req.method === "GET" && p === "/api/reports/searches") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const sz = url.searchParams.get("size");
        return sendJson(res, 200, { ok: true, ...(await searchesRead({ clientId: client, month: month || (await ownerDate()).slice(0, 7), size: sz == null || sz === "" ? null : Number(sz) })) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/searches") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 40_000);
        return sendJson(res, 200, { ok: true, ...(await saveSearches({ clientId: client, searches: b.searches, by: whoOf(b), dryRun: b.dryRun === true })) }), true;
      }
      if (req.method === "POST" && (p === "/api/reports/prefs" || p === "/api/reports/edits" || p === "/api/reports/goals")) {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 40_000);
        const common = { clientId: client, by: whoOf(b), dryRun: b.dryRun === true };
        if (p === "/api/reports/prefs") return sendJson(res, 200, { ok: true, ...(await savePrefs({ ...common, prefs: b.prefs })), layout: await layoutRead({ clientId: client, month: month || (await ownerDate()).slice(0,7) }) }), true;
        if (p === "/api/reports/edits") {
          if (b.includeLayout !== undefined && typeof b.includeLayout !== "boolean") throw bad(400, "bad-request", "includeLayout must be true or false.");
          const result = await editDraft({ ...common, month, patch: b.patch });
          if (b.includeLayout === false) return sendJson(res, 200, { ok: true, ...result, warningsLoaded: false, layoutWarning: "Detailed report warnings were not loaded. Read report_layout for review." }), true;
          let layout, layoutWarning;
          try { layout = await layoutRead({ clientId: client, month }); }
          catch (e) { log.warn?.(`[reports] edit layout read failed: ${e?.message || e}`); layoutWarning = "The edit response is available, but the updated layout could not be read. Read report_layout before further edits."; }
          return sendJson(res, 200, { ok: true, ...result, layout, layoutWarning }), true;
        }
        return sendJson(res, 200, { ok: true, ...(await setGoals({ ...common, month, goals: b.goals })), layout: await layoutRead({ clientId: client, month }) }), true;
      }
      if (req.method === "GET" && p === "/api/reports/settings") {
        await project(client);
        return sendJson(res, 200, { ok: true, settings: settingsOf(prefsFor(client)) }), true;
      }
      // --- templates ---
      if (req.method === "GET" && p === "/api/reports/templates") return sendJson(res, 200, { ok: true, templates: store.templates.list({ archived: url.searchParams.get("archived") === "1" }) }), true;
      if (req.method === "POST" && p === "/api/reports/templates") {
        const b = await readJsonBody(req, 60_000);
        return sendJson(res, 200, { ok: true, ...saveTemplate({ id: b.id ?? null, template: b.template, archived: typeof b.archived === "boolean" ? b.archived : null, by: whoOf(b), dryRun: b.dryRun === true }) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/templates/apply") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        return sendJson(res, 200, { ok: true, ...(await applyTemplate({ id: b.id, clientId: client, month, mode: b.mode, by: whoOf(b), dryRun: b.dryRun === true })), layout: await layoutRead({ clientId: client, month: month || (await ownerDate()).slice(0,7) }) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/headline") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 20_000);
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", await editHeadline({ clientId: client, month, lines: b.lines }))) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/star") {
        // The star is the owner's ("good to send"): only the signed-in owner in the app sets it, never an MCP tool. It is not an approval and sends nothing.
        if (!ownerSession(req)) throw bad(403, "owner-session-required", "Star reports in RankLens while signed in as the owner.");
        if (!client || !MONTH_RE.test(month)) throw bad(400, "bad-request", "client and month=yyyy-mm are required.");
        if (!store.stars?.set) throw bad(503, "unavailable", "Stars are not available on this server right now.");
        await project(client);
        const b = await readJsonBody(req, 2_000);
        if (typeof b.starred !== "boolean") throw bad(400, "bad-request", "starred must be true or false.");
        return sendJson(res, 200, { ok: true, star: store.stars.set({ client, month, starred: b.starred, by: "owner", now: now() }) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/reopen") {
        if (!ownerSession(req)) throw bad(403, "owner-session-required", "Reopen this report in RankLens while signed in as the owner.");
        if (!client || !MONTH_RE.test(month)) throw bad(400, "bad-request", "client and month=yyyy-mm are required.");
        await project(client);
        const b = await readJsonBody(req, 10_000);
        if (b.confirm !== true) throw bad(409, "confirm-required", "Confirm that this report becomes a draft again. The client's link keeps showing the approved version until you approve again.");
        const r = store.reopen({ client, month, by: "owner", now: now() });
        if (!r) throw bad(404, "not-found", "That report hasn't been built yet.");
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", r)) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/approve") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        // Approving locks the current version until the owner explicitly reopens it.
        if (b.confirm !== true) throw bad(409, "confirm-required", "Approving locks this version. Send confirm: true to approve it.");
        // The screen sends the build time of the draft the owner reviewed: if the draft was rebuilt since (the automatic pass, Slack, another tab), approval is refused.
        if (b.expectedBuiltAt !== undefined && !Number.isFinite(b.expectedBuiltAt)) throw bad(400, "bad-request", "expectedBuiltAt must be the build time of the draft you reviewed.");
        const r = await approveMonthly({client,month,expectedBuiltAt:b.expectedBuiltAt});
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", r)) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/share") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        if(b.action!=='revoke')await requireEligible(await project(client),month);
        const r = store.setShare({ client, month, on: b.action !== "revoke" });
        if (!r) throw bad(409, "not-approved", "A private link needs an approved version of this report.");
        return sendJson(res, 200, { ok: true, report: monthlyOut(await present("monthly", r)) }), true;
      }
      // --- the baseline, the monthly summaries and "Since we started" ---
      if (req.method === "POST" && p === "/api/reports/summaries/run") return sendJson(res, 200, { ok: true, run: await summaryTick({ force: true }) }), true;
      if (req.method === "GET" && p === "/api/reports/portfolio") return sendJson(res, 200, { ok: true, ...(await portfolio({ preparedBy: url.searchParams.get("preparedBy") ?? undefined })) }), true;
      if (req.method === "GET" && p === "/api/reports/overview") return sendJson(res, 200, { ok: true, clients: await sinceOverview(), months: store.summaryMonths() }), true;
      if (p.startsWith("/api/reports/baseline") || p.startsWith("/api/reports/summaries") || p.startsWith("/api/reports/since") || p.startsWith("/api/reports/year")) {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        if (req.method === "GET" && p === "/api/reports/baseline") {
          const pr = await project(client);
          const active = store.baseline(client);
          return sendJson(res, 200, { ok: true, startedOn: pr.startedOn ?? null, baseline: active, history: store.baselines(client).map(({ snapshot: _s, ...meta }) => meta) }), true;
        }
        if (req.method === "POST" && p === "/api/reports/baseline") {
          const r = await writeBaseline({ clientId: client });
          return sendJson(res, 200, { ok: true, created: r.created, baseline: r.baseline }), true;
        }
        if (req.method === "GET" && p === "/api/reports/summaries") {
          const m = url.searchParams.get("month");
          if (m) return sendJson(res, 200, { ok: true, summary: store.summary(client, m) }), true;
          return sendJson(res, 200, { ok: true, summaries: store.summaries(client) }), true;
        }
        const kindOf = /^\/api\/reports\/(since|year)(\/|$)/.exec(p)?.[1];
        if (kindOf) {
          const pages = store[kindOf];
          const builder = kindOf === "since" ? buildSince : buildYear;
          if (req.method === "GET" && p === `/api/reports/${kindOf}`) {
            const id = url.searchParams.get("id");
            const r = id ? pages.get(id, { body: true }) : pages.latest(client);
            return sendJson(res, 200, { ok: true, report: r && r.client === client ? one(await present(kindOf, r)) : null, history: pages.list(client) }), true;
          }
          if (req.method === "POST" && p === `/api/reports/${kindOf}/build`) {
            const b = await readJsonBody(req, 10_000);
            return sendJson(res, 200, { ok: true, report: one(await present(kindOf, await builder({ clientId: client, preparedBy: b.preparedBy }))) }), true;
          }
          if (req.method === "POST" && (p === `/api/reports/${kindOf}/approve` || p === `/api/reports/${kindOf}/share`)) {
            const id = Number(url.searchParams.get("id"));
            const cur = pages.get(id);
            if (!cur || cur.client !== client) throw bad(404, "not-found", "That report hasn't been built yet.");
            const b = await readJsonBody(req, 10_000);
            if (p.endsWith("/approve")) {
              if (b.confirm !== true) throw bad(409, "confirm-required", "Approving locks this report for good. Send confirm: true to approve it.");
              return sendJson(res, 200, { ok: true, report: one(await present(kindOf, pages.approve({ id, by: "owner", now: now() }))) }), true;
            }
            const r = pages.setShare({ id, on: b.action !== "revoke" });
            if (!r) throw bad(409, "not-approved", "Only an approved report has a private link.");
            return sendJson(res, 200, { ok: true, report: one(await present(kindOf, r)) }), true;
          }
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      if (req.method === "POST" && p === "/api/reports/build-all") {
        if (!jobs) return sendJson(res, 200, { ok: true, run: await autoBuild({ force: true }) }), true;
        const done = await jobs.wait((await askBuildAll({ force: true })).job.id);
        if (done.job?.state !== "done") throw failureOf(done.job);
        return sendJson(res, 200, { ok: true, run: done.job.result }), true;
      }
      // The job list, read-only: open jobs and the most recent ended ones (the MCP's `jobs` tool reads this).
      if (req.method === "GET" && p === "/api/reports/jobs") {
        if (!jobs) return sendJson(res, 200, { ok: true, open: [], recent: [], note: "The job list is not available on this server." }), true;
        const recent = Number(url.searchParams.get("recent") ?? 20);
        const kind = url.searchParams.get("kind") || undefined;
        const listed = jobs.list({ recent: Number.isFinite(recent) ? recent : 20, kind });
        return sendJson(res, 200, { ok: true, now: now(), open: listed.open.map((j) => jobSummary(j, now())), recent: listed.recent.map((j) => jobSummary(j, now())) }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status === 500) console.error("[ranklens] reports api:", e?.stack || e);
      sendJson(res, status, { ok: false, code: e?.code ?? "reports", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }

  // Shared by the app and the signed, Kalraj-only Slack button. The AI has no reference to it.
  async function approveMonthly({client,month,expectedBuiltAt}) {
    if (!MONTH_RE.test(month ?? "")) throw bad(400,"bad-request","client and month=yyyy-mm are required.");
    await requireEligible(await project(client),month);
    // A month still running is a preview with the numbers so far: the screen never offers Approve for it, and the server refuses it too.
    if (month >= (await ownerDate()).slice(0,7)) throw bad(409,"month-running",`${month} is still running. Its report can be approved after the month ends.`);
    const before=store.get(client,month,{body:true});
    if (!before) throw bad(404,"not-found","That report hasn't been built yet.");
    if (expectedBuiltAt !== undefined && before.builtAt !== expectedBuiltAt) throw bad(409,"draft-changed","The draft changed. Review it again before approval.");
    if (building.has(`${client}|${month}`)) throw bad(409,"draft-building","The draft is being updated. Review it after the update.");
    const synced=await syncPublicationDraft(client,month);
    const current=store.get(client,month,{body:true});
    if(expectedBuiltAt !== undefined && (current.builtAt !== expectedBuiltAt || building.has(`${client}|${month}`)))throw bad(409,"draft-changed","The draft changed. Review it again before approval.");
    // The draft was just redrawn from the evidence above (syncPublicationDraft), so its stored readiness is current: no third render to read it again.
    const readiness=synced?.redrawn?current?.report?.readiness:current?.report&&decorate(current.report,client,month).readiness;
    if(readiness?.state==="invalid")throw bad(422,"report-invalid","Resolve invalid report measurements before approval.");
    // FIX 17: a report whose sections disagree is never approved (app, Slack's button, anything that comes through here). Worked out again from the page being approved.
    const gate=current?.report&&current.html?consistencyOf(current.report,current.html).findings:[];
    if(gate.length)throw Object.assign(bad(422,"numbers-disagree",`Numbers disagree: ${disagreementWhere(gate)}. Fix them, rebuild the draft, then approve.`),{findings:gate});
    return store.approve({client,month,by:"owner",now:now()});
  }


  // What each kind of job does (the runner is jobs.mjs). Free work only: a build, every build, a PDF.
  if (jobs) {
    jobs.register("report_build", async (job, ctx) => {
      ctx.checkpoint();
      const report = await build({ clientId: job.client, month: job.month, preparedBy: job.params?.preparedBy });
      return { result: { builtAt: report?.builtAt ?? null, builds: report?.builds ?? null } };
    }, { limit: 1, free: true, maxMs: 10 * 60_000, label: "report build" });
    jobs.register("build_all", async (job, ctx) => ({ result: await autoBuild({ force: !!job.params?.force, checkpoint: ctx.checkpoint }) }), { limit: 1, free: true, maxMs: 45 * 60_000, label: "report build for every client" });
    registerPdfJob(jobs, { makePdf: (client, month) => pdfFor({ client, month }) });
  }

  return {
    approveMonthly,
    missingClientLines,
    build,
    fleetMigration,
    classificationMigration,
    setClassification,
    setSection,
    shareRead,
    shareRun,
    shareTick,
    editHeadline,
    editorialRead,
    saveEditorial,
    layoutRead,
    saveTemplate,
    applyTemplate,
    savePrefs,
    searchesRead,
    saveSearches,
    editDraft,
    setGoals,
    shared,
    pdfFor,
    jobs,
    list,
    autoBuild,
    writeBaseline,
    baselineTick,
    summaryTick,
    buildSince,
    buildYear,
    portfolio,
    handle,
    status: () => ({ on: !!timer, ...state }),
    start({ firstAfterMs = 5 * 60_000, everyMs = 3 * HOUR } = {}) {
      // The scheduled pass is a job of the schedule's own (a person's ask goes ahead of it). The wait after a restart below (report_runtime) is unchanged.
      const go = () => void (jobs ? askBuildAll({ origin: "schedule", where: { type: "schedule" } }) : autoBuild()).catch((e) => log.warn?.(`[reports] ${e?.message || e}`));
      jobs?.start();
      // After a restart, wait out the rest of the usual gap instead of rebuilding everything again 5 minutes in.
      const waitFor = (key) => { const last = runtime.get(key); const since = now() - last; return last && since >= 0 && since < everyMs ? Math.max(firstAfterMs, everyMs - since) : firstAfterMs; };
      setTimeout(go, waitFor("autoBuildAt")).unref?.();
      timer = setInterval(go, everyMs);
      timer.unref?.();
      // A saved start date gets its baseline within minutes; the monthly summaries are written from the 4th (the same pass as the draft reports).
      const goBaseline = () => void baselineTick().catch((e) => log.warn?.(`[reports] baselines: ${e?.message || e}`));
      const goShare = () => void Promise.resolve(shareTick()).then(() => runtime.set("shareAt", now())).catch((e) => log.warn?.(`[reports] market share: ${e?.message || e}`));
      const goSummary = () => void summaryTick().catch((e) => log.warn?.(`[reports] summaries: ${e?.message || e}`));
      setTimeout(goBaseline, 2 * 60_000).unref?.();
      setTimeout(goSummary, firstAfterMs + 60_000).unref?.();
      // The market share snapshots: first pass a few minutes after the boot (the overview is read from stored data, a client at a time), then every pass of the reports timer.
      setTimeout(goShare, waitFor("shareAt") + 3 * 60_000).unref?.();
      baselineTimer = setInterval(goBaseline, 10 * 60_000);
      baselineTimer.unref?.();
      summaryTimer = setInterval(() => (goSummary(), goShare()), everyMs);
      summaryTimer.unref?.();
    },
    stop() {
      jobs?.stop();
      for (const t of [timer, baselineTimer, summaryTimer]) if (t) clearInterval(t);
      timer = baselineTimer = summaryTimer = null;
    },
  };
}
