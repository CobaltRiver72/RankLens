// The app's side of GA-2's routes (/api/ga4/screens/*, server/ga4ApiScreens.mjs). Typed like src/lib/ga4/client.ts, which carries the
// routes GA-1 built; this file carries only the ones that exist for the screens.

import { ga4Call, type Ga4ApproxDay, type Ga4Envelope, type Ga4NotConnected, type Ga4PageRow, type Ga4Range, type Ga4Totals } from "@/lib/ga4/client";

export interface Period {
  start: string;
  end: string;
}

export type Read<T> = (Ga4Envelope & T) | Ga4NotConnected;

const q = (p: Period & { client: string; channel?: string }) => ({ client: p.client, start: p.start, end: p.end, channel: p.channel });

export interface FunnelPage extends Ga4Totals {
  page: string;
}
export interface NoLeadsRow extends Ga4PageRow {}
export interface ChangeWindow {
  days: number;
  before: Ga4Totals & { start: string; end: string; startsLater: string | null };
  after: (Ga4Totals & { start: string; end: string }) | null;
  afterDays: number;
  complete: boolean;
  perDay: { beforeVisits: number; afterVisits: number; beforeLeads: number; afterLeads: number } | null;
}
export interface SnapGa4Part {
  source: string;
  day: string;
  dayTo: string;
  period: Period;
  timeZone: string | null;
  leadEvents: string[];
  google: { visits: number; stayed: number; leads: number; leadRate: number };
  all: { visits: number; stayed: number; leads: number; leadRate: number };
  topPages: Array<{ page: string; visits: number; leads: number }>;
  approxDays?: number;
  note?: string;
}

export interface FocusRead {
  channel: string;
  totals: Ga4Totals;
  previous: { range: Period; startsLater: string | null; totals: Ga4Totals };
  topPages: Ga4PageRow[];
  noLeads: { leadsTracked: boolean; siteLeads?: number; min: number; total: number; rows: NoLeadsRow[] };
}

export const ga4Screens = {
  /** Today's Focus in one read: totals vs the period before, the pages that bring leads, the pages with visits and no leads. */
  focus: (p: Period & { client: string }) => ga4Call<Read<FocusRead>>("screens/focus", q(p)),
  /** Visits and leads of one or more pages (page URLs or keys) over a period: the "After the click" funnel. Visits from Google unless channel says otherwise. */
  funnel: (p: Period & { client: string; pages: string[]; channel?: string }) => ga4Call<Read<{ channel: string; pages: FunnelPage[]; totals: Ga4Totals }>>("screens/funnel", { ...q(p), pages: p.pages.join("|") }),
  /** Pages with visits from Google and no leads. */
  noLeads: (p: Period & { client: string; min?: number; limit?: number; channel?: string }) => ga4Call<Read<{ channel: string; leadsTracked: boolean; siteLeads?: number; min: number; total: number; rows: NoLeadsRow[] }>>("screens/no-leads", { ...q(p), min: p.min, limit: p.limit }),
  /** Leads per page (one read for a picker). */
  leadsByPage: (p: Period & { client: string; channel?: string }) => ga4Call<Read<{ channel: string; total: number; rows: Array<{ page: string; sessions: number; leads: number }> }>>("screens/leads-by-page", q(p)),
  /** Before / after visits and leads around a change (a page, or the whole site). */
  changeLeads: (p: { client: string; day: string; page?: string; days?: number[]; channel?: string }) =>
    ga4Call<{ ok: true; client: string; connected: false } | { ok: true; client: string; connected: true; timeZone: string | null; leadEvents: string[]; storedFrom: string | null; storedThrough: string | null; day: string; page: string | null; channel: string; windows: ChangeWindow[] }>("screens/change-leads", { client: p.client, day: p.day, page: p.page, days: p.days?.join(","), channel: p.channel }),
};

export type { Ga4ApproxDay, Ga4Range, Ga4Totals };
