// The app's calls to /api/gbpx/* (server/gbpExtrasApi.mjs): the Business Profile extras behind Local. Reads of what is stored are free. `plan` is the free
// price of a paid read; `pull` without `confirm` is the same dry run; with `confirm` it SPENDS (call it only from the second click of a ConfirmCost). A read
// still going after 25 s answers 202 and is followed with GET /api/gbpx/job.

import type { RaceRow } from "./reviewRace";
import type { PostsRow } from "./postsPhotos";
import type { Checklist } from "./checklist";
import type { OtherSitesRow } from "./otherSites";
import type { ExtrasFeature, ReadPlan } from "./extras";
import type { SpamFlag, SpamLevel } from "./spam";

export type ReadFeature = ExtrasFeature | "other-sites";

export interface SpamFindingOut {
  key: string;
  cid: string | null;
  name: string;
  address: string | null;
  phone: string | null;
  domain: string | null;
  category: string | null;
  photos: number | null;
  siteTitle: string | null;
  level: SpamLevel;
  flags: SpamFlag[];
  positions: { keyword: string; rank: number }[];
  positionsText: string;
  grid: { keyword: string; top3: number; points: number }[];
  seenIn: string[];
  links: { listing: string | null; form: string; how: string };
  notSpam: { at: number; note: string | null; by: string | null } | null;
}
export interface SpamResponse {
  ok: true;
  asOf: number;
  hasMaps: boolean;
  checked: number;
  sources: { maps: number; grid: number; area: number };
  titlesPending: number;
  counts: { likely: number; possible: number; markedNotSpam: number };
  findings: SpamFindingOut[];
}

export interface SwitchState {
  feature: ExtrasFeature;
  label: string;
  on: boolean;
  since: number | null;
  businesses: number;
  monthlyUsd: number;
  firstExtraUsd: number;
  nextReadUsd: number;
  costWords: string;
  lastOkAt: number | null;
  lastFailAt: number | null;
  due: boolean;
}
export interface RivalOut {
  cid: string;
  name: string;
  domain: string | null;
  top3: number;
  top10?: number;
  of: number;
  avgRank?: number;
}
export interface RaceResponse {
  ok: true;
  asOf: number;
  hasMaps: boolean;
  mainKeywords: string[];
  mainKeywordsSet: boolean;
  rivals: RivalOut[];
  you: RaceRow | null;
  rivalRows: RaceRow[];
  months: string[];
  lines: string[];
  gaps: { kind: "service" | "city"; name: string; yours: number; rivals: { name: string; reviews: number }[] }[];
  unanswered: { reviewId: string; rating: number | null; text: string | null; at: number | null; reviewer: string | null; draft: { state: "wanted" | "drafted"; text: string | null; at: number; by: string } | null }[];
  servicesChecked: string[];
  citiesChecked: string[];
  plan: ReadPlan;
  switch: SwitchState;
  spentThisMonthUsd: number;
  notRead: { cid: string; name: string }[];
}
export interface PostsResponse {
  ok: true;
  asOf: number;
  hasMaps: boolean;
  mainKeywords: string[];
  rivals: RivalOut[];
  you: PostsRow | null;
  rivalRows: PostsRow[];
  months: string[];
  lines: string[];
  plan: ReadPlan;
  switch: SwitchState;
  spentThisMonthUsd: number;
}
export interface ChecklistResponse extends Checklist {
  ok: true;
  asOf: number;
  hasMaps: boolean;
  mainKeywords: string[];
  rivalLinks: { cid: string; name: string; listing: string }[];
  plan: ReadPlan;
}
export interface OtherSitesResponse {
  ok: true;
  asOf: number;
  hasMaps: boolean;
  mainKeywords: string[];
  rows: OtherSitesRow[];
  sites: string[];
  lines: string[];
  plan: ReadPlan;
}
export interface PlanResponse extends ReadPlan {
  ok: boolean;
  client: string;
  clientName: string;
  keyOnServer: boolean;
  blocked: string | null;
  mainKeywords: string[];
  businessesList: { cid: string; name: string; isYou: boolean }[];
  costWords: string;
  message?: string;
  code?: string;
}
export interface PullResponse extends PlanResponse {
  dryRun?: boolean;
  wrote?: boolean;
  reads?: { cid: string; name: string; kind: string; ok: boolean; error?: string; stored?: number; usd?: number }[];
  spentUsd?: number;
  stopped?: string;
}
export interface SwitchResponse {
  ok: boolean;
  dryRun?: boolean;
  wrote: boolean;
  feature?: ExtrasFeature;
  switch?: { on: boolean; since: number | null };
  businesses?: number;
  monthlyUsd: number;
  firstExtraUsd?: number;
  nextReadUsd?: number;
  costWords?: string;
  keyOnServer?: boolean;
  blocked?: string | null;
  message?: string;
  code?: string;
}

const q = encodeURIComponent;
interface Body {
  ok?: boolean;
  message?: string;
  code?: string;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: (T & Body) | null }> {
  const res = await fetch(`/api/gbpx${path}`, { method, cache: "no-store", ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => null)) as (T & Body) | null };
}
async function get<T>(path: string): Promise<T> {
  const { status, body } = await call<T>("GET", path);
  if (status < 200 || status >= 300 || !body || body.ok === false) throw new Error(body?.message || `Business profile extras: HTTP ${status}`);
  return body;
}
async function post<T>(path: string): Promise<T> {
  const { status, body } = await call<T>("POST", path);
  if (status < 200 || status >= 300 || !body || body.ok === false) throw new Error(body?.message || `Business profile extras: HTTP ${status}`);
  return body;
}

export const gbpxSpam = (client: string) => get<SpamResponse>(`/spam?client=${q(client)}`);
export const gbpxRace = (client: string) => get<RaceResponse>(`/race?client=${q(client)}`);
export const gbpxPosts = (client: string) => get<PostsResponse>(`/posts?client=${q(client)}`);
export const gbpxChecklist = (client: string) => get<ChecklistResponse>(`/checklist?client=${q(client)}`);
export const gbpxOtherSites = (client: string) => get<OtherSitesResponse>(`/othersites?client=${q(client)}`);
export const gbpxSwitches = (client: string) => get<{ ok: true; switches: Record<ExtrasFeature, SwitchState>; spentThisMonthUsd: number }>(`/switches?client=${q(client)}`);

/** The "Not spam" mark (free; kept, never deleted). `notSpam: false` takes it off (a new row; the log keeps both). */
export const gbpxMarkNotSpam = (client: string, cid: string, notSpam: boolean, name?: string, note?: string) => post<{ ok: true }>(`/spam/mark?client=${q(client)}&cid=${q(cid)}&state=${notSpam ? "not_spam" : "cleared"}${name ? `&name=${q(name)}` : ""}${note ? `&note=${q(note)}` : ""}`);
export const gbpxTick = (client: string, key: string, ticked: boolean) => post<{ ok: true }>(`/checklist/tick?client=${q(client)}&key=${q(key)}&ticked=${ticked ? 1 : 0}`);
/** "Draft a reply": asks Claude for a draft (nothing is written to Google). */
export const gbpxWantDraft = (client: string, cid: string, reviewId: string) => post<{ ok: true }>(`/draft?client=${q(client)}&cid=${q(cid)}&review=${q(reviewId)}&state=wanted`);

/** What a read would be and cost: free, nothing is called. */
export const gbpxPlan = (client: string, feature: ReadFeature) => get<PlanResponse>(`/plan?client=${q(client)}&feature=${feature}`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The paid read. Call it only from the second click of a ConfirmCost. A read that outlasts the server's wait is followed until it finishes. A refusal
 * with a full answer (no key, the daily ceiling) is returned for the screen to word; anything else throws.
 */
export async function gbpxPull(client: string, feature: ReadFeature): Promise<PullResponse> {
  const { status, body } = await call<PullResponse & { job?: { done: boolean; result?: PullResponse; error?: string } }>("POST", `/pull?client=${q(client)}&feature=${feature}&confirm=1`);
  if (status === 202 && body?.job) {
    const end = Date.now() + 15 * 60_000;
    while (Date.now() < end) {
      await sleep(4000);
      const j = await get<{ job: { done: boolean; result?: PullResponse; error?: string } | null }>(`/job?client=${q(client)}&feature=${feature}`);
      if (j.job?.done) {
        if (j.job.error) throw new Error(j.job.error);
        if (j.job.result) return j.job.result;
        break;
      }
    }
    throw new Error("The read is still going on the server. Check again in a few minutes: what it finds is stored as it goes.");
  }
  if (!body) throw new Error(`Business profile extras: HTTP ${status}`);
  if (status >= 200 && status < 300) return body;
  if (body.items) return body;
  throw new Error(body.message || `Business profile extras: HTTP ${status}`);
}

/** A monthly switch. Off is immediate; on without `confirm` only shows the monthly price. */
export async function gbpxSwitch(client: string, feature: ExtrasFeature, on: boolean, confirm = false): Promise<SwitchResponse> {
  const { status, body } = await call<SwitchResponse>("POST", `/switch?client=${q(client)}&feature=${feature}&on=${on ? 1 : 0}${confirm ? "&confirm=1" : ""}`);
  if (!body || (status >= 500 && body.ok !== true)) throw new Error(body?.message || `Business profile extras: HTTP ${status}`);
  if (body.ok === false) throw new Error(body.message || "That didn't switch on.");
  return body;
}
