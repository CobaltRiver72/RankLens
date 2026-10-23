// ---------------------------------------------------------------------------
// "What next?" for a client's onboarding (docs/ONBOARDING-PLAN.md §2.1). onboarding_next reads the stored state and the stored data and
// answers, in one call: the phase the client is at (0 to 12), what is done, the exact tool calls to make now (with their arguments), the
// gate (if any) that needs Kalraj's answer and the one question to ask him, and the price of the next paid step.
//
// A phase is DONE when the data it produces is there (the 14 readiness items, the services, the roster, the switches) or when a session
// recorded it done (onboarding_set); so a client set up by hand, or by a session that stopped halfway, is picked up at the right place.
// The decisions are Kalraj's: a gate asks, he answers, the session records his answer with onboarding_set (by: "Kalraj") and then makes
// the `ifYes` calls. Nothing here spends: a `paid` action is the confirm call, legal only after his yes to the cost shown.
//
// Pure: the MCP tool gathers the snapshot (mcp/tools/onboardingNext.mjs), the tests load this file.
// ---------------------------------------------------------------------------

import { GATES, PHASES } from "./state.ts";
import type { ItemKey, ItemStatus } from "./readiness.ts";

/** read: free, no change. write: a free write (never tracks, never spends). dry-run: the call WITHOUT confirm: it prices, writes nothing. paid: the confirm call, only after his yes. */
export type ActKind = "read" | "write" | "dry-run" | "paid";

export interface Act {
  tool: string;
  args: Record<string, unknown>;
  kind: ActKind;
  why: string;
  /** Arguments (or a list) the session works out from what it read; the rest of `args` is exact. */
  fill?: string[];
}

export interface Price {
  /** Dollars; null when it can only be priced once the session has built the list (then `via` says which dry run). */
  usd: number | null;
  per: "month" | "once";
  note?: string;
  /** What the whole month comes to as it would then stand, where the tool says it. */
  wholeMonthlyUsd?: number;
  /** What the same step spends once, apart from the monthly total (the read-once volumes). */
  oneTimeUsd?: number;
  /** Where the number came from. */
  source?: string;
}

export type PriceKey = "qualifyMaxMonthly" | "profileStandard" | "profileLight" | "firstChecks" | "qualify" | "grid" | "gbp" | "gbpRead" | "volumes";

export interface NextInput {
  project: { id: string; name: string; domain: string; /** The site's own address when it is not https://<domain> (the inventory reads it). */ siteUrl?: string; startedOn: string; hasAddress: boolean; hasPhone: boolean; pinConfirmed: boolean; pinSuggested: boolean; pinLabel?: string };
  gsc: { connected: boolean; firstDay: string | null; lastDay: string | null; days: number };
  items: Record<ItemKey, { status: ItemStatus; detail: string; monthlyCost?: number }>;
  ready: boolean;
  doneCount: number;
  total: number;
  /** The labels of the required items not done. */
  missing: string[];
  recorded: {
    phase: number | null;
    phases: Record<number, { status: string; note?: string; at?: number }>;
    gates: Record<number, { decided: boolean; decision?: string; by?: string; at?: number; costUsd?: number }>;
    profile: { id: string; name: string; monthlyUsd?: number } | null;
  };
  unlocked: boolean;
  services: { id: string; name: string; url?: string; core?: boolean; mainKeyword?: string }[];
  pages: { total: number; location: number; unconfirmed: number; suspect: { url: string; kind: string | null }[] };
  roster: { tracking: number; filed: number; serviceTracking: number; cityFiled: number; cityTracking: number; cityFiledNames: string[] };
  switches: { rankOn: boolean; mapsOn: boolean; gbpOn: boolean; aiOn: boolean; aiKeywordsOn: boolean; volumesOn: boolean; aiPrompts: number; gridScheduled: number };
  /** The newest qualify job for this client, if any. */
  qualify: { id: string; status: string; keywords: number; applied: boolean } | null;
  /** Keywords to scan on the map grid: the Core services' main keywords and their near-me forms (at most 5). */
  gridCandidates: string[];
  /** Prices the tool read with free dry runs. */
  prices?: Partial<Record<PriceKey, Price>>;
  today: string;
}

export interface GateOut {
  n: number;
  label: string;
  /** Which part of the gate (gate 1 has two: the start date, then the pin). */
  part?: string;
  /** Free calls to make FIRST, so the question carries the evidence. */
  bring: Act[];
  /** The one question for Kalraj: plain, short, the cost in dollars when it is a paid step. */
  question: string;
  /** What to show him with it. */
  show: string[];
  /** The price he is saying yes to (null when the gate has no cost). */
  cost: { usd: number | null; per: "month" | "once"; what: string; wholeMonthlyUsd?: number } | null;
  /** After his yes: record the decision, then these calls. */
  record: Act;
  ifYes: Act[];
  ifNo: string;
}

export interface Need {
  key: string;
  what: string;
  how: string;
}

export interface NextOutput {
  project: { id: string; name: string };
  state: "working" | "waiting_for_kalraj" | "done";
  summary: string;
  phase: { n: number; label: string; status: string };
  progress: { n: number; label: string; state: "done" | "now" | "later"; note?: string }[];
  /** Why this phase is where the pipeline is: what the stored data shows. */
  evidence: string[];
  actions: Act[];
  /** Things to do outside RankLens (the client's hub files, the live site). */
  outside: string[];
  gate: GateOut | null;
  /** What only Kalraj can do (connect Search Console, confirm the pin). */
  needsKalraj: Need[];
  /** The price of the next paid step, or null. */
  nextPaid: { what: string; usd: number | null; per: "month" | "once"; wholeMonthlyUsd?: number; howToPrice?: Act } | null;
  /** When this phase's work is done: record it. */
  recordWhenDone: Act | null;
  tracking: { ready: boolean; doneCount: number; total: number; missing: string[] };
  /** Phases that were recorded done but whose data is missing (the verify phase reopens them). */
  revisit: { phase: number; item: string }[];
}

// --- helpers ------------------------------------------------------------------------------------------------------------------------------

const usd = (n: number | null | undefined) => (n == null ? "<the price from the dry run>" : `$${Number(n).toFixed(n != null && Math.abs(n) < 0.1 && n !== 0 ? 3 : 2)}`);
const list = (xs: string[], max = 6) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);
const DONE_RECORD = (p: string, n: number, note: string): Act => ({ tool: "onboarding_set", args: { project: p, phase: n, status: "done", note }, kind: "write", why: `Record phase ${n} done so a new session starts after it.` });
const SKIPPED = /^\s*skipped\b/i;

interface Step {
  done: boolean;
  evidence: string;
  actions?: Act[];
  outside?: string[];
  gate?: GateOut;
  needs?: Need[];
  nextPaid?: NextOutput["nextPaid"];
  record?: Act | null;
}

const gsNeed = (s: NextInput): Need => ({ key: "gsc", what: `Search Console is not connected for ${s.project.name}.`, how: "Only Kalraj connects it: Imports → Search Console (or, after his yes, connect_gsc_property). Until it is connected and has history, the keyword phases wait." });

// --- the phases ----------------------------------------------------------------------------------------------------------------------------

export function planNext(s: NextInput): NextOutput {
  const P = s.project.id;
  const rec = s.recorded;
  const isRecordedDone = (n: number) => rec.phases[n]?.status === "done";
  const gateDecided = (n: number) => !!rec.gates[n]?.decided;
  const first = s.gsc.firstDay ?? undefined;
  const coreServices = s.services.filter((x) => x.core);
  const mains = coreServices.map((x) => x.mainKeyword).filter((x): x is string => !!x);
  const priced = (k: PriceKey) => s.prices?.[k];
  const gateOf = (n: number) => GATES.find((g) => g.n === n)!;
  const gateRec = (n: number, decision: string, costUsd?: number): Act => ({ tool: "onboarding_set", args: { project: P, gate: { n, decision, by: "Kalraj", ...(costUsd != null ? { costUsd } : {}) } }, kind: "write", why: `Record his answer at gate ${n} (by: "Kalraj", never Claude). Put what was approved in the decision (the list, the totals) so a new session can carry it out.` });

  const steps: Record<number, () => Step> = {
    // ---- 0. Read context -------------------------------------------------------------------------------------------------------------------
    0: () => ({
      done: isRecordedDone(0) || !!s.project.startedOn || s.services.length > 0 || s.roster.tracking + s.roster.filed > 0,
      evidence: s.project.startedOn || s.services.length || s.roster.tracking + s.roster.filed ? `Already set up: ${s.services.length} services, ${s.roster.tracking} tracked and ${s.roster.filed} filed keywords${s.project.startedOn ? `, started ${s.project.startedOn}` : ""}.` : "Nothing is stored for this client yet beyond its record.",
      actions: [
        { tool: "gsc_status", args: { project: P }, kind: "read", why: "Is Search Console connected, the first stored day, how many days are stored." },
        { tool: "get_project", args: { project: P }, kind: "read", why: "The client's record: business facts, cities, brand and service terms. (The services, keywords and costs so far are in this answer's `progress` and `tracking`.)" },
      ],
      outside: ["If you have the vault: read CORE-BRAIN and the client's hub (_client.md, the last entries of worklog.md) before writing anything (rule 5: no client facts invented; log the source of each)."],
      record: DONE_RECORD(P, 0, "Read context: <5 lines: what exists in RankLens, what is empty, what is switched on>"),
    }),

    // ---- 1. Record and facts ---------------------------------------------------------------------------------------------------------------
    1: () => {
      const actions: Act[] = [];
      const pr = s.project;
      if (!pr.hasAddress || !pr.hasPhone)
        actions.push({ tool: "update_project", args: { project: P, business: { streetAddress: "<live GBP>", addressLocality: "<city>", addressRegion: "<state>", postalCode: "<zip>", telephone: "<live GBP>", gmbName: "<name on Google>", gbpPrimaryCategory: "<primary category as Google words it>" }, cities: "<only cities the client really serves>", evidence: "<the live GBP / site URL you read>" }, kind: "write", fill: ["business", "cities", "evidence"], why: "Facts come from the live Business Profile and the live site, never invented (rule 5). A free write." });
      const outside = pr.hasAddress && pr.hasPhone ? [] : ["Read the live Google Business Profile and the live site for the name, address, phone, hours, primary category and the cities served; an invented value is worse than a blank one."];
      const factsOk = pr.hasAddress && pr.hasPhone;
      const startOk = s.items.start.status !== "missing" && !!pr.startedOn;
      const pinOk = pr.pinConfirmed;
      if (startOk && pinOk && factsOk) return { done: true, evidence: `Started ${pr.startedOn}; pin confirmed; address and phone filed.` };
      if (isRecordedDone(1) && startOk && pinOk) return { done: true, evidence: "Recorded done." };
      const needs: Need[] = [];
      if (!s.gsc.connected) needs.push(gsNeed(s));
      if (!startOk) {
        return {
          done: false,
          evidence: "No start date: it is Kalraj's to give (the baseline is written from it).",
          actions: [...actions, { tool: "get_project", args: { project: P }, kind: "read", why: "What the record already holds." }],
          outside,
          needs,
          gate: {
            ...baseGate(1, "start date", `What date did the SEO work start for ${pr.name}? (yyyy-mm-dd; I can't guess it.)`),
            bring: [{ tool: "client_timeline", args: { project: P }, kind: "read", why: "Dated events already on the client's timeline, as evidence for the date." }],
            show: ["The earliest dated things on the timeline (a launch, the first work), if there are any."],
            cost: null,
            record: { tool: "onboarding_set", args: { project: P, phase: 1, status: "waiting_for_kalraj", note: "Start date <date> from Kalraj; the pin is next" }, kind: "write", why: "Note it on phase 1 (gate 1 is recorded once the pin is confirmed too)." },
            ifYes: [{ tool: "update_project", args: { project: P, startedAt: "<his date>" }, kind: "write", fill: ["startedAt"], why: "Save his date; RankLens writes the 'before' baseline from it." }],
            ifNo: "Ask once for the date; do not guess one.",
          },
        };
      }
      if (!pinOk) {
        return {
          done: false,
          evidence: pr.pinSuggested ? `A pin was found (${pr.pinLabel ?? "from the shop's Google listing"}) but Kalraj has not confirmed it.` : "No shop pin yet.",
          actions: [...actions, { tool: "set_home_point", args: { project: P }, kind: "read", why: "The pin and the client's own Google listing, if a stored map check holds it (free)." }, ...(pr.pinSuggested ? [] : [{ tool: "set_home_point", args: { project: P, find: true }, kind: "dry-run" as ActKind, why: "No listing found yet: this says what ONE paid map check to find it costs (say it to Kalraj; add confirm: true only on his yes)." }])],
          outside,
          needs: [...needs, { key: "pin", what: `Confirm the shop pin${pr.pinLabel ? ` (${pr.pinLabel})` : ""}.`, how: "Only Kalraj confirms it, in the app: Client → Location. Rank, Maps and grid checks run from it." }],
          gate: {
            ...baseGate(1, "shop pin", `Is this the right shop pin${pr.pinLabel ? `: ${pr.pinLabel}` : ""}? Please confirm it in Client → Location.`),
            bring: [],
            show: ["The pin on the map: the address and the coordinates."],
            cost: null,
            record: gateRec(1, `Start date ${pr.startedOn}; shop pin confirmed in Client → Location.`),
            ifYes: [],
            ifNo: "If the pin is wrong he fixes it in Client → Location; do not move it for him.",
          },
        };
      }
      return { done: false, evidence: "The business facts (address, phone) are not filed.", actions, outside, needs, record: DONE_RECORD(P, 1, "Facts filed from <source>; start date and pin done") };
    },

    // ---- 2. Services and Core --------------------------------------------------------------------------------------------------------------
    2: () => {
      const withPage = s.services.filter((x) => x.url);
      if (withPage.length && coreServices.length) return { done: true, evidence: `${s.services.length} services filed, ${coreServices.length} Core (${list(coreServices.map((x) => x.name))}).` };
      if (isRecordedDone(2) && s.services.length) return { done: true, evidence: "Recorded done." };
      if (!withPage.length)
        return {
          done: false,
          evidence: s.services.length ? "Services are filed but none has a page." : "No services filed.",
          actions: [
            { tool: "list_services", args: { project: P }, kind: "read", why: "What is filed." },
            { tool: "upsert_service", args: { project: P, name: "<service as the site's nav names it>", page: "<its live page URL>", evidence: "<the site URL>" }, kind: "write", fill: ["name", "page", "evidence"], why: "One call per service: name and live page only, from the homepage nav. No prices, no invented warranties (rule 5). A free write." },
          ],
          outside: ["Read each service and its live page URL from the homepage navigation."],
          record: null,
        };
      const evidence: Act[] = s.gsc.connected ? [{ tool: "top_pages", args: { project: P, start: first, order: "impressions", limit: 100 }, kind: "read", why: `Impressions and clicks per page over ALL stored days (${first} → ${s.gsc.lastDay}), to put beside each service page.` }] : [];
      return {
        done: false,
        evidence: "Services are filed; no Core service is picked yet.",
        needs: s.gsc.connected ? [] : [gsNeed(s)],
        gate: {
          ...baseGate(2, undefined, `Which 2 or 3 services are Core for ${s.project.name}: the ones the shop most wants to win? (${list(s.services.map((x) => x.name), 8)})`),
          bring: evidence,
          show: ["One line per service: its page, Search Console impressions and average position over the whole stored range (say the range)."],
          cost: null,
          record: gateRec(2, "Core services: <names>"),
          ifYes: [{ tool: "upsert_service", args: { project: P, serviceId: "<id from list_services>", core: true }, kind: "write", fill: ["serviceId"], why: "One call per Core service he named. The main keyword comes in phase 4." }],
          ifNo: "He may name different ones: take his list as it is.",
        },
        record: null,
      };
    },

    // ---- 3. Page inventory -----------------------------------------------------------------------------------------------------------------
    3: () => {
      if (isRecordedDone(3)) return { done: true, evidence: `Recorded done${rec.phases[3]?.note ? `: ${rec.phases[3].note}` : ""}.` };
      if (s.pages.total > 0 && s.pages.unconfirmed === 0) return { done: true, evidence: `${s.pages.total} pages in the inventory (${s.pages.location} location pages), every kind confirmed.` };
      if (s.pages.total === 0)
        return {
          done: false,
          evidence: "No page inventory yet.",
          actions: [
            { tool: "run_site_inventory", args: { project: P, ...(s.project.siteUrl ? { siteUrl: s.project.siteUrl } : {}) }, kind: "write", why: "Reads robots.txt and the sitemaps (free) and stores every page with a guessed kind." },
            { tool: "list_site_pages", args: { project: P, pageSize: 500 }, kind: "read", why: "The inventory with each page's kind." },
          ],
          outside: ["If it finds no pages (every sitemap 404s): re-check the live sitemap with a 404 control, file a site task, and record phase 3 done with the note 'skipped: no sitemap' so the pipeline goes on without location pages."],
          record: null,
        };
      if (s.pages.suspect.length === 0)
        return {
          done: false,
          evidence: `${s.pages.total} pages; ${s.pages.unconfirmed} kinds are guesses and none looks wrong.`,
          actions: [{ tool: "confirm_page_kinds", args: { project: P, confirm: true }, kind: "write", why: "No guess looks wrong, so accept them (free). Gate 3 is only for pages whose kind looks wrong." }],
          record: DONE_RECORD(P, 3, `Inventory: ${s.pages.total} pages, guessed kinds confirmed (none looked wrong)`),
        };
      return {
        done: false,
        evidence: `${s.pages.suspect.length} pages whose kind looks wrong.`,
        gate: {
          ...baseGate(3, undefined, `${s.pages.suspect.length} page${s.pages.suspect.length === 1 ? "" : "s"} have a kind I can't place: ${list(s.pages.suspect.map((x) => `${x.url} (${x.kind ?? "no kind"})`), 5)}. What kind is each?`),
          bring: [{ tool: "list_site_pages", args: { project: P, pageSize: 500 }, kind: "read", why: "The inventory with each page's kind." }],
          show: ["Each page with the kind it was guessed as."],
          cost: null,
          record: gateRec(3, "Page kinds: <url → kind, …>"),
          ifYes: [
            { tool: "set_page_kind", args: { project: P, pages: ["<urls>"], kind: "<kind>" }, kind: "write", fill: ["pages", "kind"], why: "Set the kinds he gave." },
            { tool: "confirm_page_kinds", args: { project: P, confirm: true }, kind: "write", why: "Then accept the rest." },
          ],
          ifNo: "Leave them unconfirmed and say so in the phase note.",
        },
        record: null,
      };
    },

    // ---- 4. Service-page keywords ----------------------------------------------------------------------------------------------------------
    4: () => {
      const done = s.roster.serviceTracking > 0 && s.items.services.status === "done";
      if (done || isRecordedDone(4)) return { done: true, evidence: `${s.roster.serviceTracking} service keywords tracked; every Core service has a main keyword.` };
      if (!s.gsc.connected) return { done: false, evidence: "Search Console is not connected, so there are no stored keywords to choose from.", needs: [gsNeed(s)] };
      const range = `${first} → ${s.gsc.lastDay}, ${s.gsc.days} days`;
      const bring: Act[] = [
        { tool: "search_keywords", args: { project: P, query: "", all: true, countOnly: true, start: first }, kind: "read", why: `How many keywords are stored (${range}). It caps at 5,000 a page.` },
        { tool: "search_keywords", args: { project: P, query: "", all: true, start: first, limit: 5000, offset: 0 }, kind: "read", why: "Every keyword, most clicks first (page with offset)." },
        { tool: "game_plan", args: { project: P }, kind: "read", why: "His own picks and notes: they win over any rule." },
        { tool: "list_services", args: { project: P }, kind: "read", why: "Service ids, pages, brands." },
        { tool: "keyword_volumes", args: { project: P }, kind: "read", why: "Demand per keyword in its own city, where stored." },
      ];
      const decided = gateDecided(4);
      const tableCall: Act = { tool: "add_tracked_keywords", args: { project: P, keywords: [{ keyword: "<keyword>", tier: "money|supporting", targetPage: "<service page URL, or leave out>", priority: "high|medium|low", tags: ["<service>"], location: "<home city, or the state>" }], defaults: { track: true } }, kind: "dry-run", fill: ["keywords"], why: "ONE dry run for the whole table: what would be added, skipped, and the total monthly cost. Say that total." };
      if (!decided)
        return {
          done: false,
          evidence: `${s.roster.tracking} tracked, ${s.roster.filed} filed so far; Core: ${list(coreServices.map((x) => x.name))}.`,
          actions: bring,
          outside: ["Build the table by Kalraj's rules (docs: the instructions' Phase 4): service page = plain service + near-me + service + home city/ZIP; another city's keyword never on a service page; another service's keyword on that service; skip competitor and own-brand searches, blog questions, cities not served, under ~25 impressions with no page; merge variants taking the highest volume, never the sum; main keyword per Core service = plain service + home city with the best demand."],
          gate: {
            ...baseGate(4, undefined, `Approve this keyword table for ${s.project.name} and track these keywords? (Tracking starts only now; the checks and their cost start with the schedule in the next step.)`),
            bring: [tableCall],
            show: ["ONE table: keyword, impressions, average position, the page it goes on, tier, cost a month. State the Search Console range you read. Name the main keyword of each Core service."],
            cost: { usd: null, per: "month", what: "tracking the table's keywords (the total of the dry run)" },
            record: gateRec(4, "Approved the table: <N keywords on M pages>, mains: <…>. Saved at <path or 'rebuild from Search Console'>."),
            ifYes: [
              { ...tableCall, kind: "paid", args: { ...tableCall.args, confirm: true }, why: "The same list with confirm: true: files and tracks it in ONE call (3 or fewer bulk calls, not 100)." },
              { tool: "upsert_service", args: { project: P, serviceId: "<id>", keywords: ["<the service's keywords>"], mainKeyword: "<its main keyword>" }, kind: "write", fill: ["serviceId", "keywords", "mainKeyword"], why: "One call per service: the keywords on the service and the main keyword of each Core service (must be a tracked keyword)." },
            ],
            ifNo: "Change the table as he says and ask again, once.",
          },
        };
      // decided but not written yet: carry out his decision
      const acts: Act[] = [];
      if (s.roster.serviceTracking === 0) acts.push({ ...tableCall, kind: "paid", args: { ...tableCall.args, confirm: true }, why: `Gate 4 is decided (${rec.gates[4]?.decision ?? "approved"}): write the approved table in ONE call.` });
      const noMain = coreServices.filter((x) => !x.mainKeyword);
      for (const c of noMain) acts.push({ tool: "upsert_service", args: { project: P, serviceId: c.id, mainKeyword: "<plain service + home city, best demand: a tracked keyword>" }, kind: "write", fill: ["mainKeyword"], why: `Main keyword for ${c.name}.` });
      return { done: false, evidence: `Gate 4 decided; ${s.roster.serviceTracking} tracked${noMain.length ? `, no main keyword for ${list(noMain.map((x) => x.name))}` : ""}.`, actions: acts, record: DONE_RECORD(P, 4, "Service keywords: <N tracked, mains …>") };
    },

    // ---- 5. Rank tracking schedule ---------------------------------------------------------------------------------------------------------
    5: () => {
      const switched = s.switches.rankOn && s.switches.mapsOn;
      if (switched && (s.switches.volumesOn || isRecordedDone(5))) return { done: true, evidence: `Google and Maps checks are on${s.switches.volumesOn ? ", keyword volumes on" : ""}.` };
      const st = priced("profileStandard");
      const li = priced("profileLight");
      const first = priced("firstChecks");
      const once = st?.oneTimeUsd;
      return {
        done: false,
        evidence: `${s.roster.tracking} keywords tracked; the check schedule is ${s.switches.rankOn ? "on" : "off"}, Maps ${s.switches.mapsOn ? "on" : "off"}, keyword volumes ${s.switches.volumesOn ? "on" : "off"}.`,
        actions: [],
        nextPaid: { what: "Apply Kalraj's onboarding profile (the switches)", usd: st?.usd ?? null, per: "month", wholeMonthlyUsd: st?.wholeMonthlyUsd },
        gate: {
          ...baseGate(5, undefined, `Turn on tracking for ${s.project.name} with the Standard profile: ${usd(st?.usd)} a month now${st?.wholeMonthlyUsd != null ? ` (${usd(st.wholeMonthlyUsd)} once every keyword is tracked and the 16 AI prompts are saved)` : ""}${once != null ? `, plus ${usd(once)} once for keyword volumes` : ""}, and run the first Google and Maps checks now (about ${usd(first?.usd)} once, the same money the schedule spends in the next hour)? Light is ${usd(li?.usd)} a month. Say yes, light, or no.`),
          bring: [
            { tool: "apply_onboarding_profile", args: { project: P, profile: "standard" }, kind: "dry-run", why: "Every switch it would set (now → set to, what each costs), the whole monthly cost and the one-time costs." },
            { tool: "apply_onboarding_profile", args: { project: P, profile: "light" }, kind: "dry-run", why: "The Light profile, for a small client." },
          ],
          show: ["The profile's switches in one short list, the total a month now, what it comes to when every filed keyword is tracked and the 16 prompts are saved (the total, never the extra alone), and the one-time costs. The first checks' price."],
          cost: { usd: st?.usd ?? null, per: "month", what: "the profile's switches as the roster stands (plus its one-time costs and the first checks)", ...(st?.wholeMonthlyUsd != null ? { wholeMonthlyUsd: st.wholeMonthlyUsd } : {}) },
          record: gateRec(5, "Profile <standard|light> applied: tracking schedule on, keyword volumes read once, first checks now", st?.usd ?? undefined),
          ifYes: [
            { tool: "apply_onboarding_profile", args: { project: P, profile: "<standard|light>", confirm: true }, kind: "paid", fill: ["profile"], why: "ONE confirm sets every switch. It never connects Search Console, never tracks a filed keyword, never chooses grid keywords, never writes the AI prompts." },
            { tool: "run_due_checks", args: { project: P }, kind: "dry-run", why: "The exact price of the first Google and Maps checks now. If it is far above what he was told, say so and ask again before the next call." },
            { tool: "run_due_checks", args: { project: P, confirm: true }, kind: "paid", why: "Run them (the competitors step needs stored checks). The server's schedule would spend the same within the hour." },
          ],
          ifNo: "Say what each switch costs and ask once what he wants on; never switch things on and off to fix a misread (rule 8). If he does not want the volumes, record phase 5 done with the note 'skipped: keyword volumes' (Demand then stays open).",
        },
        record: null,
      };
    },

    // ---- 6. City-page keywords -------------------------------------------------------------------------------------------------------------
    6: () => {
      const c = s.items.cities;
      if (c.status === "not_needed") return { done: true, evidence: "The site has no location pages, so no city keywords." };
      if (c.status === "done") return { done: true, evidence: c.detail };
      if (isRecordedDone(6)) return { done: true, evidence: SKIPPED.test(rec.phases[6]?.note ?? "") ? `Left out on purpose: ${rec.phases[6].note}` : "Recorded done." };
      if (!s.gsc.connected) return { done: false, evidence: "No Search Console history to mine city queries from.", needs: [gsNeed(s)] };
      const q = s.qualify;
      const gd = gateDecided(6);
      if (q && !q.applied) {
        if (q.status === "running" || q.status === "starting")
          return { done: false, evidence: `A live-check job is running (${q.id}, ${q.keywords} keywords).`, actions: [{ tool: "qualify_keywords", args: { project: P, jobId: q.id }, kind: "read", why: "Read it ONCE; never start a second job to retry and never poll in a loop (it survives a restart)." }] };
        if (q.status === "done")
          return {
            done: false,
            evidence: `The live check finished (${q.id}).`,
            actions: [
              { tool: "qualify_keywords", args: { project: P, jobId: q.id }, kind: "read", why: "The compact results table (keyword, device, position, page, map pack, pass or fail)." },
              { tool: "qualify_keywords", args: { project: P, jobId: q.id, apply: true }, kind: "dry-run", why: "ONE total monthly cost for tracking the passes." },
              { tool: "qualify_keywords", args: { project: P, jobId: q.id, apply: true, confirm: true }, kind: "paid", why: gd ? "Gate 6 covered tracking the passes (up to the maximum he was shown): track them, biweekly; the fails stay filed." : "Track the passes, biweekly; the fails stay filed." },
            ],
            record: DONE_RECORD(P, 6, "City keywords: <N filed, N checked live, N passed and tracked biweekly>"),
          };
      }
      if (s.roster.cityFiled > 0 && gd && !q) {
        const qp = priced("qualify");
        return {
          done: false,
          evidence: `Gate 6 decided; ${s.roster.cityFiled} city keywords filed, not live-checked yet.`,
          nextPaid: { what: "Live top-50 check, both devices", usd: qp?.usd ?? null, per: "once" },
          actions: [{ tool: "qualify_keywords", args: { project: P, keywords: s.roster.cityFiledNames, devices: "both", confirm: true }, kind: "paid", why: "His yes at gate 6 covers this price. It is ONE background job; read it with { jobId }." }],
        };
      }
      // not decided: bring candidates and ask
      const qp = priced("qualify");
      return {
        done: false,
        evidence: s.roster.cityFiled ? `${s.roster.cityFiled} city keywords filed; not live-checked.` : `${s.pages.location} location pages; no city keywords filed.`,
        actions: [{ tool: "city_keyword_candidates", args: { project: P, start: first }, kind: "read", why: `ONE call: per location page, the stored queries naming that city (5+ impressions over all stored days, ${first} → ${s.gsc.lastDay}), flagged on-roster and wrong-page.` }],
        nextPaid: { what: "Live top-50 check of the candidates", usd: qp?.usd ?? null, per: "once", howToPrice: { tool: "qualify_keywords", args: { project: P, keywords: ["<the candidates>"] }, kind: "dry-run", why: "Without confirm it only prices." } },
        gate: {
          ...baseGate(6, undefined, `File these city keywords untracked and live-check them on computer and phone for ${usd(qp?.usd)}? The ones found in the top 50 are then tracked every 2 weeks: at most ${usd(priced("qualifyMaxMonthly")?.usd)} a month if every one passes.`),
          bring: [{ tool: "qualify_keywords", args: { project: P, keywords: ["<the candidates>"], devices: "both" }, kind: "dry-run", fill: ["keywords"], why: "Without confirm: the price of the live check. Say it." }],
          show: ["The candidates by city: keyword, impressions, the page it targets. The live-check price. The most they could cost a month if every one passed.", "Home and office queries (residential, commercial, home, office...): the candidates already include them when the client offers that service. When it does not, they come back in `homeAndOffice`: show that group as its own line and ask whether he wants any filed; never file them yourself."],
          cost: { usd: qp?.usd ?? null, per: "once", what: "the live top-50 check (and tracking the passes biweekly afterwards)" },
          record: gateRec(6, "Approved: file <N city keywords> untracked, live check <$X>; track the passes biweekly (at most <$Y> a month)", qp?.usd ?? undefined),
          ifYes: [
            { tool: "add_tracked_keywords", args: { project: P, keywords: ["<the approved candidates: tier supporting, priority low, tags [service, location], location the city, targetPage the candidate's>"], defaults: { track: false }, confirm: true }, kind: "write", fill: ["keywords"], why: "File them FILED (track false): nothing is checked or spent by this call." },
            { tool: "qualify_keywords", args: { project: P, keywords: ["<the same keywords>"], devices: "both", confirm: true }, kind: "paid", fill: ["keywords"], why: "ONE background job. Read it with { jobId }, then apply the passes." },
          ],
          ifNo: "Leave them out (or file them only) as he says; record phase 6 'skipped: …' if none are wanted.",
        },
        record: null,
      };
    },

    // ---- 7. Competitors --------------------------------------------------------------------------------------------------------------------
    7: () => {
      const c = s.items.competitors;
      if (c.status === "done") return { done: true, evidence: c.detail };
      if (isRecordedDone(7)) return { done: true, evidence: SKIPPED.test(rec.phases[7]?.note ?? "") ? `Left out on purpose: ${rec.phases[7].note}` : "Recorded done." };
      const gd = gateDecided(7);
      const bring: Act[] = [
        { tool: "recommend_competitors", args: { project: P }, kind: "read", why: "Across ALL services: who keeps showing up in Google's top 10, the 3-pack, Maps, the grid and AI answers. A thin sample on day one: say so, and re-run in about 3 weeks." },
        { tool: "suggest_competitors", args: { project: P }, kind: "read", why: "topMaps5 per keyword (with each business's cid) for the map competitors." },
      ];
      if (gd)
        return {
          done: false,
          evidence: `Gate 7 decided (${rec.gates[7]?.decision ?? "approved"}); ${c.detail}`,
          actions: [
            { tool: "choose_competitor", args: { project: P, domain: "<domain>" }, kind: "write", fill: ["domain"], why: "One call per website competitor he chose." },
            ...mains.map((m) => ({ tool: "set_keyword_map_competitors", args: { project: P, keyword: m, businesses: [{ cid: "<cid>" }] }, kind: "write" as ActKind, fill: ["businesses"], why: `The 5 map competitors for the main keyword "${m}" (free).` })),
          ],
          record: DONE_RECORD(P, 7, "Competitors: <N website, N map businesses>; re-run recommend_competitors in about 3 weeks"),
        };
      return {
        done: false,
        evidence: c.detail,
        actions: bring,
        gate: {
          ...baseGate(7, undefined, `Choose these as ${s.project.name}'s competitors? You know the market: add or drop any.`),
          bring: [],
          show: ["The website competitors with the evidence for each (where they show up, on how many keywords), and the map competitors for each main keyword."],
          cost: null,
          record: gateRec(7, "Competitors: website <domains>; map per main keyword <names>"),
          ifYes: [
            { tool: "choose_competitor", args: { project: P, domain: "<domain>" }, kind: "write", fill: ["domain"], why: "One call per website competitor." },
            ...mains.map((m) => ({ tool: "set_keyword_map_competitors", args: { project: P, keyword: m, businesses: [{ cid: "<cid>" }] }, kind: "write" as ActKind, fill: ["businesses"], why: `Map competitors for "${m}" (free).` })),
          ],
          ifNo: "Take his list as it is.",
        },
        record: null,
      };
    },

    // ---- 8. Map grid -----------------------------------------------------------------------------------------------------------------------
    8: () => {
      const g = s.items.grid;
      if (g.status === "done") return { done: true, evidence: g.detail };
      // Decided and scheduled: the test scans were bought with his yes and arrive in a few minutes (the verify phase reads them); never buy them twice.
      if (gateDecided(8) && g.status === "waiting_first_data") return { done: true, evidence: `${g.detail} The test scans were approved and are running: they arrive in a few minutes.` };
      if (isRecordedDone(8)) return { done: true, evidence: SKIPPED.test(rec.phases[8]?.note ?? "") ? `Left out on purpose: ${rec.phases[8].note}` : "Recorded done." };
      if (!s.project.pinConfirmed) return { done: false, evidence: "The map grid needs the confirmed shop pin.", needs: [{ key: "pin", what: "Confirm the shop pin.", how: "Client → Location (Kalraj only)." }] };
      const gp = priced("grid");
      const cands = s.gridCandidates;
      const cadences = cands.map((k, i) => ({ keyword: k, cadence: i < 2 ? "weekly" : i === 2 ? "biweekly" : "monthly" }));
      if (gateDecided(8))
        return {
          done: false,
          evidence: `Gate 8 decided (${rec.gates[8]?.decision ?? "approved"}); ${g.detail}`,
          actions: [
            { tool: "grid_scan", args: { project: P, keywords: cands, confirm: true }, kind: "paid", fill: ["keywords"], why: "The test scan of each approved keyword (one scan per keyword) is the grid's first result. His yes at gate 8 covers this price." },
            { tool: "set_grid_schedule", args: { project: P, schedule: cadences, confirm: true }, kind: "paid", fill: ["schedule"], why: "Cadence per keyword (2 weekly, 1 every 2 weeks, 2 monthly). Keywords dropped above get cadence off." },
          ],
          outside: ["The grid's SIZE comes from results: grid_size_plan (without confirm it shows where each Core service stands and the next step's price; confirm: true scans that step; apply: true writes the settled sizes). Each step is priced first and needs his yes.", "A keyword that already scans on a grid keeps its size unless he says otherwise; new grid keywords start at the profile's size. To change the client's default for new keywords only: set_grid_schedule with the size and keepExisting: true (dry run first: it lists each keyword's grid and the cost over 30 days before and after). One keyword: keywordGrid: { \"<keyword>\": { size: 9, spacingMiles: 2 } }.", "When the scans have arrived (a few minutes; the verify phase checks): read grid_results for each keyword. A keyword Google answers with fewer than about 5 businesses per point does not work on a grid: set its cadence off with set_grid_schedule and say so."],
          record: DONE_RECORD(P, 8, "Grid: <keywords, cadence, scan cost, any dropped>"),
        };
      return {
        done: false,
        evidence: g.detail,
        nextPaid: { what: "Test scan of the grid keywords, then the schedule", usd: gp?.usd ?? null, per: "once", wholeMonthlyUsd: gp?.wholeMonthlyUsd },
        actions: cands.length ? [] : [{ tool: "list_tracked_keywords", args: { project: P, state: "tracking" }, kind: "read", why: "Pick the near-me and home-city keyword of each Core service (up to 5)." }],
        gate: {
          ...baseGate(8, undefined, `Map grid for ${s.project.name}: scan ${cands.length ? list(cands, 5) : "<5 keywords>"} (${cadences.length ? "2 weekly, 1 every 2 weeks, 2 monthly" : "cadence"})? The test scans cost ${usd(gp?.usd)} now and the schedule about ${usd(gp?.wholeMonthlyUsd)} a month.`),
          bring: [
            { tool: "grid_scan", args: { project: P, keywords: cands }, kind: "dry-run", fill: cands.length ? undefined : ["keywords"], why: "Without confirm: the plan and the price of one scan each." },
            { tool: "set_grid_schedule", args: { project: P, schedule: cadences, dryRun: true }, kind: "dry-run", fill: cands.length ? undefined : ["schedule"], why: "The schedule's price a month, before he says yes." },
          ],
          show: ["The keywords (the near-me and home-city keyword of each Core service), the cadence of each, the price of the test scans and of the schedule a month, the grid size (from the profile)."],
          cost: { usd: gp?.usd ?? null, per: "once", what: "the test scans (the schedule's monthly cost is in wholeMonthlyUsd)", wholeMonthlyUsd: gp?.wholeMonthlyUsd },
          record: gateRec(8, `Grid keywords and cadence: ${cadences.map((c) => `${c.keyword} ${c.cadence}`).join("; ") || "<…>"}`, gp?.usd ?? undefined),
          ifYes: [
            { tool: "grid_scan", args: { project: P, keywords: cands, confirm: true }, kind: "paid", fill: cands.length ? undefined : ["keywords"], why: "One test scan each: also the grid's first result." },
            { tool: "set_grid_schedule", args: { project: P, schedule: cadences, confirm: true }, kind: "paid", fill: cands.length ? undefined : ["schedule"], why: "The cadence of each (drop a keyword whose scan shows fewer than ~5 businesses per point)." },
          ],
          ifNo: "Take the keywords and cadence he gives.",
        },
        record: null,
      };
    },

    // ---- 9. Business Profile tracking -------------------------------------------------------------------------------------------------------
    9: () => {
      const g = s.items.gbp;
      if (g.status === "done") return { done: true, evidence: g.detail };
      if (isRecordedDone(9)) return { done: true, evidence: SKIPPED.test(rec.phases[9]?.note ?? "") ? `Left out on purpose: ${rec.phases[9].note}` : "Recorded done." };
      const gr = priced("gbpRead");
      const gb = priced("gbp");
      const on = s.switches.gbpOn;
      const switchOn: Act = { tool: "set_gbp_tracking", args: { project: P, on: true, list: "chosen", cap: 25, confirm: true }, kind: "paid", why: "Switch it on: the client and the chosen map competitors only, no fill-ins, no backfill. The price is the one he was shown." };
      const read: Act[] = [
        { tool: "gbp_read_now", args: { project: P }, kind: "dry-run", why: "Preview the first read: the businesses, its price, today's spend left. If it is far above the price he said yes to, ask again." },
        { tool: "gbp_read_now", args: { project: P, confirm: true }, kind: "paid", why: "The first read of the client and the chosen competitors (profile, reviews, posts)." },
      ];
      if (gateDecided(9)) return { done: false, evidence: `Gate 9 decided; ${g.detail}`, actions: [...(on ? [] : [switchOn]), ...read], record: DONE_RECORD(P, 9, "Business Profile: <businesses read, cost>") };
      return {
        done: false,
        evidence: g.detail,
        nextPaid: { what: "Business Profile reading", usd: gb?.usd ?? null, per: "month", howToPrice: { tool: "set_gbp_tracking", args: { project: P, on: true, list: "chosen", cap: 25 }, kind: "dry-run", why: "Without confirm: who is read, who the cap leaves out, and the price a month." } },
        gate: {
          ...baseGate(9, undefined, `Read the Business Profile of ${s.project.name} and the chosen competitors weekly, about ${usd(gb?.usd)} a month, and take the first read now (about ${usd(gr?.usd)})? No nearby fill-in businesses, no review backfill.`),
          bring: on ? [{ tool: "gbp_read_now", args: { project: P }, kind: "dry-run", why: "Preview: the businesses, the price of the first read, today's spend left." }] : [{ tool: "set_gbp_tracking", args: { project: P, on: true, list: "chosen", cap: 25 }, kind: "dry-run", why: "Without confirm: who is read, who the cap leaves out, and the price a month." }],
          show: ["Which businesses would be read (names), who the cap leaves out, the price a month and of the first read."],
          cost: { usd: gb?.usd ?? null, per: "month", what: "Business Profile reading of the client and the chosen competitors, plus the first read", ...(gr?.usd != null ? { wholeMonthlyUsd: undefined } : {}) },
          record: gateRec(9, "Business Profile reading: the client + <N chosen competitors>, no fill-ins, no backfill", gb?.usd ?? undefined),
          ifYes: [...(on ? [] : [switchOn]), ...read],
          ifNo: "Leave it off and record phase 9 'skipped: …'.",
        },
        record: null,
      };
    },

    // ---- 10. AI visibility -----------------------------------------------------------------------------------------------------------------
    10: () => {
      const ai = s.items.ai;
      const ak = s.items.aiKeywords;
      const prompts = s.switches.aiPrompts;
      if (prompts > 0 && s.switches.aiOn && ai.status !== "missing" && ak.status !== "missing") return { done: true, evidence: `${prompts} prompts, AI tracking on${s.switches.aiKeywordsOn ? ", AI per keyword on" : ""}.` };
      if (isRecordedDone(10)) return { done: true, evidence: SKIPPED.test(rec.phases[10]?.note ?? "") ? `Left out on purpose: ${rec.phases[10].note}` : "Recorded done." };
      const aiMonthly = (s.items.ai.monthlyCost ?? 0) + (s.items.aiKeywords.monthlyCost ?? 0);
      const build: Act = { tool: "build_ai_prompts", args: { project: P }, kind: "read", why: "Kalraj's 16 (6 best / who to hire, 3 cost, 3 near me, 2 compare, 2 brand; 5 starred) from the Core services, cities, brands and chosen competitors, plus the aliases. Saves nothing." };
      const save: Act[] = [
        { tool: "set_ai_prompts", args: { project: P, prompts: "<the 16 as approved>", aliases: "<from build_ai_prompts>", dryRun: true }, kind: "dry-run", fill: ["prompts", "aliases"], why: "Dry run." },
        { tool: "set_ai_prompts", args: { project: P, prompts: "<the 16 as approved>", aliases: "<from build_ai_prompts>", confirm: true }, kind: "write", fill: ["prompts", "aliases"], why: "Save them (this changes only the list and aliases, never the switches)." },
        ...(s.switches.aiOn ? [] : [{ tool: "set_ai_tracking", args: { project: P, on: true, tier: "core", cadence: "weekly", keywords: true, confirm: true }, kind: "paid" as ActKind, why: "The switches, at the cost he approved." }]),
      ];
      if (gateDecided(10)) return { done: false, evidence: `Gate 10 decided; ${prompts} prompts saved, AI tracking ${s.switches.aiOn ? "on" : "off"}.`, actions: save, record: DONE_RECORD(P, 10, "AI visibility: 16 prompts saved, Core weekly + per keyword on, <cost>") };
      return {
        done: false,
        evidence: `${prompts} prompts saved; AI tracking ${s.switches.aiOn ? "on" : "off"}.`,
        actions: [build],
        gate: {
          ...baseGate(10, undefined, `Save these 16 AI prompts for ${s.project.name} (5 starred) and keep AI visibility on: ${usd(s.items.ai.monthlyCost ?? null)} a month for the prompts across 5 platforms${s.items.aiKeywords.monthlyCost ? ` and ${usd(s.items.aiKeywords.monthlyCost)} for AI per keyword` : ""}?`),
          bring: [{ tool: "set_ai_tracking", args: { project: P, on: true, tier: "core", cadence: "weekly", keywords: true, dryRun: true }, kind: "dry-run", why: "The cost of the switches before he says yes (the total, never the extra alone)." }],
          show: ["The 16 prompts with the kind and the star on each, the aliases, and the cost of each switch a month (the total, never the extra alone)."],
          cost: { usd: aiMonthly || null, per: "month", what: "AI visibility Core weekly + AI per keyword" },
          record: gateRec(10, "AI: the 16 prompts as shown, Core weekly on 5 platforms, AI per keyword on", aiMonthly || undefined),
          ifYes: save,
          ifNo: "Change the prompts as he says and ask again once; the switches stay as he says.",
        },
        record: null,
      };
    },

    // ---- 11. Verify and report --------------------------------------------------------------------------------------------------------------
    11: () => {
      if (isRecordedDone(11) && !/^reopened/i.test(rec.phases[11]?.note ?? "")) return { done: true, evidence: `Recorded done${rec.phases[11]?.note ? `: ${rec.phases[11].note}` : ""}.` };
      const waiting = (Object.entries(s.items) as [ItemKey, { status: ItemStatus; detail: string }][]).filter(([, v]) => v.status === "waiting_first_data").map(([k]) => k);
      const unmet = (Object.entries(s.items) as [ItemKey, { status: ItemStatus }][]).filter(([k, v]) => k !== "ga4" && v.status === "missing").map(([k]) => k);
      // A phase recorded done whose item is still missing is reopened ONCE (the note on phase 11 remembers which); after that the item is reported as left.
      const reopenedBefore = ((rec.phases[11]?.note ?? "").match(/reopened:\s*([\w,]+)/)?.[1] ?? "").split(",").filter(Boolean);
      const toReopen = unmet.filter((k) => ITEM_PHASE[k] !== undefined && !SKIPPED.test(rec.phases[ITEM_PHASE[k]!]?.note ?? "") && isRecordedDone(ITEM_PHASE[k]!) && !reopenedBefore.includes(k));
      if (toReopen.length) {
        const phases = [...new Set(toReopen.map((k) => ITEM_PHASE[k]!))];
        return {
          done: false,
          evidence: `${list(toReopen.map((k) => ITEM_LABEL[k]))} is still missing though phase ${phases.join(", ")} says done: reopening it once.`,
          actions: [
            ...phases.map((ph) => ({ tool: "onboarding_set", args: { project: P, phase: ph, status: "not_started", note: "Reopened by the verify step: its item is still missing." }, kind: "write" as ActKind, why: `Reopen phase ${ph}.` })),
            { tool: "onboarding_set", args: { project: P, phase: 11, status: "not_started", note: `reopened: ${[...reopenedBefore, ...toReopen].join(",")}` }, kind: "write", why: "Remember what was reopened, so it is only done once." },
          ],
        };
      }
      const left = unmet.filter((k) => !toReopen.includes(k));
      return {
        done: false,
        evidence: waiting.length ? `${waiting.length} switches are on and waiting for their first result: ${list(waiting.map((k) => ITEM_LABEL[k]))}. The server's schedule brings them in by itself.` : s.ready ? "Every required item is done." : `Not ready: ${list(s.missing)}.`,
        actions: [
          { tool: "tracking_cost_summary", args: { project: P }, kind: "read", why: "ONE cost table, every switch per 30 days and the total: the number you say (rule 3: read it back after the writes)." },
          { tool: "list_tracked_keywords", args: { project: P, summary: true }, kind: "read", why: "Counts by state and cadence: read, never added up from memory." },
          { tool: "rank_schedule", args: { project: P, summary: true }, kind: "read", why: "The schedule as stored." },
        ],
        outside: [
          `Closing summary to Kalraj, plain and short: the Setup tab count (${s.doneCount} of ${s.total} now${s.ready ? ", Tracking is ready" : ""}), the monthly cost from tracking_cost_summary (the total, then each switch), what is still arriving by itself (${waiting.length ? list(waiting.map((k) => ITEM_LABEL[k])) : "nothing"}: the server's schedule collects it, within a few hours; onboarding_next says when Tracking is ready), and what only he can do${left.length ? ` (${list(left.map((k) => ITEM_LABEL[k]))} is still missing)` : ""}${s.gsc.connected ? "" : ": connect Search Console"}${s.items.ga4.status === "missing" ? "; Google Analytics is recommended (only he connects it)" : ""}.`,
        ],
        record: DONE_RECORD(P, 11, "Verified: <N of 14>, <$ a month from tracking_cost_summary>; arriving: <…>"),
      };
    },

    // ---- 12. Log ---------------------------------------------------------------------------------------------------------------------------
    12: () => {
      if (isRecordedDone(12)) return { done: true, evidence: "Logged." };
      return {
        done: false,
        evidence: "The last step: leave the trail.",
        actions: [{ tool: "add_annotation", args: { project: P, date: s.today, kind: "note", label: "RankLens onboarding finished", note: "<the closing summary: N of 14, $ a month, what is waiting>", dedupeKey: `onboarding-finished-${P}` }, kind: "write", fill: ["note"], why: "One note on the client's timeline (every chart shows it)." }],
        outside: ["If you have the vault: the client hub's Decisions and worklog.md (dated, with the numbers), _Playbook for any rule that applies to all clients, Decision-Log.md one line. No em-dashes in anything he or a client reads."],
        record: DONE_RECORD(P, 12, "Logged: annotation + vault"),
      };
    },
  };

  // --- find the phase the pipeline is at ---------------------------------------------------------------------------------------------------
  const out = (n: number) => steps[n]();
  const rows: NextOutput["progress"] = [];
  let current: number | null = null;
  let cur: Step | null = null;
  for (const ph of PHASES) {
    const st = out(ph.n);
    if (current === null && st.done) rows.push({ n: ph.n, label: ph.label, state: "done", note: st.evidence });
    else if (current === null) {
      current = ph.n;
      cur = st;
      rows.push({ n: ph.n, label: ph.label, state: "now", note: st.evidence });
    } else rows.push({ n: ph.n, label: ph.label, state: "later", ...(st.done ? { note: `Already in place: ${st.evidence}` } : {}) });
  }

  const tracking = { ready: s.ready, doneCount: s.doneCount, total: s.total, missing: s.missing };
  const base = { project: { id: s.project.id, name: s.project.name }, progress: rows, tracking };
  if (current === null || !cur)
    return { ...base, state: "done", summary: `Onboarding is finished for ${s.project.name}: ${s.ready ? `Tracking is ready (${s.doneCount} of ${s.total}).` : `${s.doneCount} of ${s.total} items done; left: ${list(s.missing)}.`}`, phase: { n: 12, label: PHASES[12].label, status: "done" }, evidence: [], actions: [], outside: [], gate: null, needsKalraj: [], nextPaid: null, recordWhenDone: null, revisit: [] };

  // Phases the data shows done but nobody recorded: ONE onboarding_set call at the verify step catches the record up (the Setup tab reads it).
  const catchUp = current >= 11 ? rows.filter((r) => r.n < current! && r.state === "done" && !isRecordedDone(r.n)) : [];
  const catchUpAct: Act[] = catchUp.length
    ? [{ tool: "onboarding_set", args: { project: P, phases: catchUp.map((r) => ({ phase: r.n, status: "done", note: String(r.note ?? "").slice(0, 300) })) }, kind: "write", why: "Catch the record up with what the stored data already shows done (one call)." }]
    : [];
  const needs = [...(cur.needs ?? [])];
  if (!s.gsc.connected && !needs.some((n) => n.key === "gsc") && current < 4) needs.push(gsNeed(s));
  const waiting = !!cur.gate || (cur.needs?.length ?? 0) > 0 && !(cur.actions?.length);
  const label = PHASES[current].label;
  const status = rec.phases[current]?.status ?? "not_started";
  const summary = cur.gate
    ? `Phase ${current} of 12, ${label}: waiting for Kalraj at gate ${cur.gate.n}${cur.gate.part ? ` (${cur.gate.part})` : ""}${cur.gate.n === 0 ? "" : `: ${gateOf(cur.gate.n).label}`}. Make the bring calls, then ask him ONE question.`
    : needs.length && !cur.actions?.length
      ? `Phase ${current} of 12, ${label}: waiting for Kalraj: ${needs[0].what}`
      : `Phase ${current} of 12, ${label}: ${cur.actions?.length ?? 0} call${(cur.actions?.length ?? 0) === 1 ? "" : "s"} to make.`;
  return {
    ...base,
    state: waiting ? "waiting_for_kalraj" : "working",
    summary,
    phase: { n: current, label, status },
    evidence: [cur.evidence],
    actions: [...catchUpAct, ...(cur.actions ?? [])],
    outside: cur.outside ?? [],
    gate: cur.gate ?? null,
    needsKalraj: needs,
    nextPaid: cur.nextPaid ?? (cur.gate?.cost ? { what: cur.gate.cost.what, usd: cur.gate.cost.usd, per: cur.gate.cost.per, wholeMonthlyUsd: cur.gate.cost.wholeMonthlyUsd } : null),
    recordWhenDone: cur.record ?? null,
    revisit: [],
  };
}

function baseGate(n: number, part: string | undefined, question: string): GateOut {
  const g = GATES.find((x) => x.n === n);
  return { n, label: g?.label ?? "First results", ...(part ? { part } : {}), question, bring: [], show: [], cost: null, record: { tool: "onboarding_set", args: {}, kind: "write", why: "" }, ifYes: [], ifNo: "" };
}

/** Which phase sets up each readiness item (the verify step reopens that phase when the item is missing). */
const ITEM_PHASE: Partial<Record<ItemKey, number>> = { gsc: 0, start: 1, pin: 1, services: 4, rankings: 5, maps: 5, cities: 6, competitors: 7, grid: 8, gbp: 9, ai: 10, aiKeywords: 10, demand: 5 };
const ITEM_LABEL: Record<ItemKey, string> = { gsc: "Search Console", start: "Start date and baseline", pin: "Shop pin", services: "Services and Core", rankings: "Google rankings", maps: "Google Maps", cities: "City keywords", competitors: "Competitors", grid: "Map grid", gbp: "Business Profile", ai: "AI visibility", aiKeywords: "AI per keyword", demand: "Demand", ga4: "Google Analytics" };
