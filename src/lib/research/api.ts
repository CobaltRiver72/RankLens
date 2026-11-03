// The app's calls to /api/research/* (server/researchApi.mjs, docs/COMPETITOR-RESEARCH.md): the four paid reads (keyword gap, top pages, authority
// over time, broken backlinks) and what is stored from them. `plan` is the free price; `pull` without `confirm` is the same dry run; with `confirm`
// it SPENDS. A read still going after 25 s answers 202 and is followed here with GET /api/research/job. Reads of what is stored are free.

import * as React from "react";
import type { Estimate, ResearchFeature, ResearchSource } from "@/lib/research/prices";
import type { AuthorityRow } from "@/lib/research/authority";
import type { GapSourceRow } from "@/lib/research/gap";
import type { ReclaimRow } from "@/lib/research/broken";

export type { ResearchFeature, ResearchSource, Estimate };
export type GapMethod = "ranked" | "intersection";

export interface PlanTarget {
  domain: string;
  action: "read" | "skip";
  reason?: string;
  lastRead?: { at: number; rows: number } | null;
  from?: string;
  months?: number;
}
export interface PlanResponse {
  ok: boolean;
  dryRun?: boolean;
  wrote?: boolean;
  feature: ResearchFeature;
  label: string;
  source: ResearchSource;
  method?: GapMethod;
  client: string;
  clientName: string;
  ownDomain: string | null;
  targets: PlanTarget[];
  estimate: Estimate;
  keyOnServer: boolean;
  keysOnServer: Record<ResearchSource, boolean>;
  note?: string;
  message?: string;
  code?: string;
}
export interface ReadResult {
  domain: string;
  ok: boolean;
  rows?: number;
  readId?: string;
  costUsd?: number | null;
  units?: number | null;
  stopped?: string | null;
  error?: string;
}
export interface PullResponse extends PlanResponse {
  reads?: ReadResult[];
  spent?: { dataforseoUsd?: number; ahrefsUnits?: number | null };
  stopped?: string;
}
export interface PlanOptions {
  client: string;
  feature: ResearchFeature;
  source: ResearchSource;
  method?: GapMethod;
  rows?: number;
  competitors?: string[];
}

export interface StoredRead {
  id: string;
  feature: string;
  client: string;
  domain: string;
  source: string;
  at: number;
  period: string | null;
  rows: number;
  usd: number | null;
  units: number | null;
  status: string;
  note: string | null;
}
export interface GapResponse {
  ok: boolean;
  client: string;
  clientName: string;
  domain: string | null;
  chosen: string[];
  cities: string[];
  reads: StoredRead[];
  rows: GapSourceRow[];
  ownChecks: { keyword: string; position: number | null; checkedAt: number | null; device?: string | null; location?: string | null }[];
}
export interface TopPage {
  domain: string;
  source: string;
  at: number;
  url: string;
  traffic: number | null;
  keywords: number | null;
  topKeyword: string | null;
  topPosition: number | null;
  topVolume: number | null;
  value: number | null;
  keywordsInGap: string[];
}
export interface PagesResponse {
  ok: boolean;
  client: string;
  domain: string | null;
  chosen: string[];
  reads: StoredRead[];
  pages: TopPage[];
}
export interface AuthorityResponse {
  ok: boolean;
  client: string;
  clientName: string;
  domain: string | null;
  competitors: string[];
  rows: AuthorityRow[];
  reads: StoredRead[];
  switch: { on: boolean; source: ResearchSource | null; since: number | null; monthly: Estimate; domains: number };
  thisMonth: string;
}
export interface SwitchResponse {
  ok: boolean;
  dryRun?: boolean;
  wrote: boolean;
  switch: { on: boolean; source: ResearchSource | null; since: number | null };
  source?: ResearchSource;
  domains?: number;
  monthly: Estimate;
  keyOnServer?: boolean;
  note?: string;
}
export interface BrokenResponse {
  ok: boolean;
  client: string;
  clientName: string;
  domain: string | null;
  read: StoredRead | null;
  pages: number;
  rows: ReclaimRow[];
}

const q = encodeURIComponent;
interface Body {
  ok?: boolean;
  message?: string;
  code?: string;
}

async function call<T>(method: string, path: string): Promise<{ status: number; body: (T & Body) | null }> {
  const res = await fetch(`/api/research${path}`, { method, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as (T & Body) | null;
  return { status: res.status, body };
}
async function get<T>(path: string): Promise<T> {
  const { status, body } = await call<T>("GET", path);
  if (status < 200 || status >= 300 || !body || body.ok === false) throw new Error(body?.message || `Research: HTTP ${status}`);
  return body;
}

function query(o: PlanOptions): string {
  const p = new URLSearchParams({ client: o.client, feature: o.feature, source: o.source });
  if (o.method) p.set("method", o.method);
  if (o.rows) p.set("rows", String(o.rows));
  if (o.competitors?.length) p.set("competitors", o.competitors.join(","));
  return p.toString();
}

/** What the read would be and cost: free, nothing is called. */
export const researchPlan = (o: PlanOptions) => get<PlanResponse>(`/plan?${query(o)}`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The paid read. Call it only from the second click of a ConfirmCost. A read that outlasts the server's wait is followed until it finishes.
 * A refusal with a full answer (no key, the daily ceiling) is returned for the screen to word; anything else throws.
 */
export async function researchPull(o: PlanOptions): Promise<PullResponse> {
  const { status, body } = await call<PullResponse & { job?: { done: boolean; result?: PullResponse; error?: string } }>("POST", `/pull?${query(o)}&confirm=1`);
  if (status === 202 && body?.job) {
    const end = Date.now() + 10 * 60_000;
    while (Date.now() < end) {
      await sleep(3000);
      const j = await get<{ job: { done: boolean; result?: PullResponse; error?: string } | null }>(`/job?client=${q(o.client)}&feature=${o.feature}`);
      if (j.job?.done) {
        if (j.job.error) throw new Error(j.job.error);
        if (j.job.result) return j.job.result;
        break;
      }
    }
    throw new Error("The read is still going on the server. Check again in a few minutes: what it finds is stored as it goes.");
  }
  if (!body) throw new Error(`Research: HTTP ${status}`);
  if (status >= 200 && status < 300) return body;
  if (body.feature && body.estimate) return body;
  throw new Error(body.message || `Research: HTTP ${status}`);
}

export const researchGap = (client: string) => get<GapResponse>(`/gap?client=${q(client)}`);
export const researchPages = (client: string) => get<PagesResponse>(`/pages?client=${q(client)}`);
export const researchAuthority = (client: string) => get<AuthorityResponse>(`/authority?client=${q(client)}`);
export const researchBroken = (client: string) => get<BrokenResponse>(`/broken?client=${q(client)}`);
/** The monthly authority switch. Off is immediate; on without `confirm` only shows the monthly price. */
export async function researchSwitch(client: string, on: boolean, source: ResearchSource, confirm = false): Promise<SwitchResponse> {
  const { status, body } = await call<SwitchResponse>("POST", `/authority/switch?client=${q(client)}&on=${on ? 1 : 0}&source=${source}${confirm ? "&confirm=1" : ""}`);
  if (status < 200 || status >= 300 || !body || body.ok === false) throw new Error(body?.message || `Research: HTTP ${status}`);
  return body;
}

// --- hooks ---------------------------------------------------------------------------------------------------------------------------

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** A stored read of one client, loaded when the screen appears and again after `reload()` (a read finished). */
export function useResearch<T>(clientId: string | null | undefined, load: (client: string) => Promise<T>): Loaded<T> {
  const [state, setState] = React.useState<{ client: string; data: T } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [n, setN] = React.useState(0);
  const loadRef = React.useRef(load);
  loadRef.current = load;
  React.useEffect(() => {
    if (!clientId) return;
    let live = true;
    setLoading(true);
    setError(null);
    loadRef.current(clientId).then(
      (data) => {
        if (!live) return;
        setState({ client: clientId, data });
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [clientId, n]);
  const reload = React.useCallback(() => setN((x) => x + 1), []);
  return { data: state && state.client === clientId ? state.data : null, error, loading, reload };
}

/** The free price of a read, looked up when the control appears and whenever its choices change (never on the click). */
export function usePlan(o: PlanOptions | null, version = 0): { plan: PlanResponse | null; error: string | null; loading: boolean } {
  const key = o ? `${o.client}|${query(o)}|${version}` : "";
  const [state, setState] = React.useState<{ key: string; plan: PlanResponse } | null>(null);
  const [error, setError] = React.useState<{ key: string; message: string } | null>(null);
  React.useEffect(() => {
    if (!o) return;
    let live = true;
    researchPlan(o).then(
      (plan) => live && setState({ key, plan }),
      (e) => live && setError({ key, message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const here = state?.key === key ? state.plan : null;
  const err = error?.key === key ? error.message : null;
  return { plan: here, error: err, loading: !!o && !here && !err };
}
