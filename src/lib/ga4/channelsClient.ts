// ---------------------------------------------------------------------------
// The app's side of GA-3's routes (server/ga4ApiChannels.mjs, appendix A.6 of docs/GA4-PLAN.md): the Business Profile, AI assistants,
// linking sites, phone vs computer and the tracking health check. Typed fetchers over the same `ga4Call` as src/lib/ga4/client.ts, and
// `useChannelRead`, the one hook the channel cards use: it never shows another client's answer after a switch, and while Analytics is not
// connected it answers nothing (a screen then renders exactly what it rendered before Analytics existed).
// ---------------------------------------------------------------------------

import * as React from "react";
import { ga4Call, useGa4, Ga4Error, type Ga4Envelope, type Ga4NotConnected, type Ga4PageRow, type Ga4Query, type Ga4Totals } from "./client.ts";

type Window = { range: { start: string; end: string }; startsLater: string | null; totals: Ga4Totals };

export interface Ga4ProfileAnswer extends Ga4Envelope {
  channel: "profile";
  label: string;
  totals: Ga4Totals;
  previous: Window;
  change: { sessions: number | null; leads: number | null };
  /** A visit tagged as the Business Profile has been stored: the profile's website link carries its tag. */
  taggedVisitsSeen: boolean;
  /** The link to put in the profile's website field (null when the client's site is not known). */
  suggestedLink: string | null;
  pages: Ga4PageRow[];
  sources: Array<{ source: string; medium: string } & Ga4Totals>;
}
export interface Ga4AiRow extends Ga4Totals {
  assistant: string;
  sources: string[];
}
export interface Ga4AiAnswer extends Ga4Envelope {
  channel: "ai";
  totals: Ga4Totals;
  previous: Window;
  change: { sessions: number | null; leads: number | null };
  rows: Ga4AiRow[];
  pages: Ga4PageRow[];
}
export interface Ga4ReferralRow extends Ga4Totals {
  /** The linking site's host (www. and m. folded). */
  host: string;
  /** The names GA4 gave it. */
  sources: string[];
  channel: string;
  firstDay: string | null;
  lastDay: string | null;
  /** [day, visits] for each day with a visit. */
  daily?: Array<[string, number]>;
}
export interface Ga4ReferralsAnswer extends Ga4Envelope {
  rows: Ga4ReferralRow[];
}
export interface Ga4DeviceRow extends Ga4Totals {
  device: string;
  share: number;
}
export interface Ga4DevicesAnswer extends Ga4Envelope {
  channel: string;
  leadsMeans: "keyEvents";
  rows: Ga4DeviceRow[];
  mostLeadsFrom: "mobile" | "desktop" | null;
  mobileShareOfLeads: number | null;
}
export interface Ga4HealthCheck {
  id: "tag" | "keyEvents" | "leads" | "hosts" | "selfReferrals" | "profileLink" | "sync";
  title: string;
  status: "ok" | "fix";
  detail: string;
  todo?: string;
}
export interface Ga4HealthAnswer extends Ga4Envelope {
  window: { start: string; end: string } | null;
  checks: Ga4HealthCheck[];
  fixes: number;
}
export interface Ga4HealthFleet {
  ok: true;
  rows: Array<{ client: string; name: string; ok: number; fixes: Array<{ id: string; title: string; todo?: string }> }>;
}

type Read<T> = (T & Ga4Envelope) | Ga4NotConnected;
const q = (o: Ga4Query) => ({ client: o.client, start: o.start, end: o.end, channel: o.channel && o.channel !== "all" ? o.channel : undefined });

export const ga4Channels = {
  profile: (o: Ga4Query) => ga4Call<Read<Ga4ProfileAnswer>>("channels/profile", q(o)),
  ai: (o: Ga4Query) => ga4Call<Read<Ga4AiAnswer>>("channels/ai", q(o)),
  referrals: (o: Ga4Query, daily = true) => ga4Call<Read<Ga4ReferralsAnswer>>("channels/referrals", { ...q(o), daily: daily ? undefined : 0 }),
  devices: (o: Ga4Query) => ga4Call<Read<Ga4DevicesAnswer>>("channels/devices", q(o)),
  health: (client: string) => ga4Call<Read<Ga4HealthAnswer>>("health", { client }),
  healthFleet: () => ga4Call<Ga4HealthFleet>("health", {}),
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The period of `days` days ending at the last stored day (null until Analytics is known to be connected and has stored days). */
export function usePeriod(projectId: string | null | undefined, days: number): { start: string; end: string } | null {
  const g = useGa4(projectId);
  const through = g.connected ? g.range?.through ?? null : null;
  return React.useMemo(() => (through ? { start: addDays(through, -(days - 1)), end: through } : null), [through, days]);
}

export interface ChannelRead<T> {
  loading: boolean;
  error: string | null;
  /** The answer for THIS client and period; null while loading, on failure, and for a client with no Analytics. */
  data: (T & Ga4Envelope) | null;
  reload: () => void;
}

/**
 * One channel read for one client and period. A read that finishes after the client or period changed is dropped, so a client switch
 * mid-load never shows the previous client's numbers.
 */
export function useChannelRead<T>(projectId: string | null | undefined, period: { start: string; end: string } | null, run: (o: Ga4Query) => Promise<Read<T>>, extraKey = ""): ChannelRead<T> {
  const [state, setState] = React.useState<{ key: string; data: (T & Ga4Envelope) | null; error: string | null } | null>(null);
  const [n, setN] = React.useState(0);
  const key = projectId && period ? `${projectId}|${period.start}|${period.end}|${extraKey}|${n}` : "";
  const runRef = React.useRef(run);
  runRef.current = run;
  React.useEffect(() => {
    if (!projectId || !period) return;
    let live = true;
    runRef.current({ client: projectId, start: period.start, end: period.end }).then(
      (r) => live && setState({ key, data: r.connected ? (r as T & Ga4Envelope) : null, error: null }),
      (e) => live && setState({ key, data: null, error: e instanceof Ga4Error ? e.message : String(e?.message || e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const mine = state && state.key === key ? state : null;
  return { loading: !!key && !mine, error: mine?.error ?? null, data: mine?.data ?? null, reload: () => setN((x) => x + 1) };
}
