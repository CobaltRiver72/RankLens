// "Sent visitors": how many visits Google Analytics recorded from each linking site, for the Backlinks tables (Domains, Links to a page) and
// Link Plan. One request per client for the whole screen, never one per row. Absent (no hook result, no column) for a client with no
// Analytics. docs/GA4-PLAN.md F17.
//
// A visit's source host matches a linking domain by the rules in src/lib/ga4/referrers.ts: "www.", "m." and "l." are the same site, a subdomain
// of the linking site counts, a different site that ends with the same letters never does. Visits are counted over every day Analytics holds.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useGa4 } from "@/lib/ga4/client";
import { ga4Channels, useChannelRead, type Ga4ReferralRow } from "@/lib/ga4/channelsClient";
import { sourceMatchesDomain } from "@/lib/ga4/referrers";
import type { ColumnMetaRL } from "@/components/DataTable";
import { COL_W } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

export interface LinkVisitors {
  /** Every day Analytics holds, as the period the numbers cover. */
  range: { start: string; end: string };
  /** Visits from the site (or any of its subdomains) over the range, with the days they came. */
  of: (domain: string | null | undefined) => SiteVisits;
  /** Visits on or after `since` (a yyyy-mm-dd day): for "has this bought link sent anyone since it went live". Null when the range starts after `since`. */
  since: (domain: string | null | undefined, since: string) => { visits: number; lastVisit: string | null; coveredFromSince: boolean };
}
export interface SiteVisits {
  visits: number;
  leads: number;
  firstDay: string | null;
  lastDay: string | null;
}

export function buildLinkVisitors(rows: Ga4ReferralRow[], range: { start: string; end: string }): LinkVisitors {
  const matching = (domain: string | null | undefined) => rows.filter((r) => sourceMatchesDomain(r.host, domain));
  return {
    range,
    of: (domain) => {
      const m = matching(domain);
      const first = m.map((r) => r.firstDay).filter(Boolean).sort()[0] ?? null;
      const last = m.map((r) => r.lastDay).filter(Boolean).sort().reverse()[0] ?? null;
      return { visits: m.reduce((t, r) => t + r.sessions, 0), leads: m.reduce((t, r) => t + r.leads, 0), firstDay: first, lastDay: last };
    },
    since: (domain, since) => {
      const days = matching(domain).flatMap((r) => r.daily ?? []).filter(([d]) => d >= since);
      return { visits: days.reduce((t, [, n]) => t + n, 0), lastVisit: days.reduce((m, [d]) => (d > m ? d : m), "") || null, coveredFromSince: range.start <= since };
    },
  };
}

/** The client's linking-site visits (null while loading, on failure, and for a client with no Analytics: the screen then shows what it showed before). */
export function useLinkVisitors(projectId: string | null | undefined): LinkVisitors | null {
  const g = useGa4(projectId);
  const period = React.useMemo(() => (g.connected && g.range?.from && g.range.through ? { start: g.range.from, end: g.range.through } : null), [g.connected, g.range?.from, g.range?.through]);
  const r = useChannelRead(projectId, period, (o) => ga4Channels.referrals(o, true));
  return React.useMemo(() => (r.data && period ? buildLinkVisitors(r.data.rows, period) : null), [r.data, period]);
}

const title = (s: SiteVisits, lv: LinkVisitors) =>
  s.visits > 0
    ? `${fmtInt(s.visits)} visits from this site (Google Analytics sessions, ${fmtDate(lv.range.start)} to ${fmtDate(lv.range.end)}), first ${fmtDate(s.firstDay)}, last ${fmtDate(s.lastDay)}${s.leads ? `, ${fmtInt(s.leads)} leads` : ""}. Visits to any page of the client.`
    : `No visit from this site in Google Analytics between ${fmtDate(lv.range.start)} and ${fmtDate(lv.range.end)}. Most links are for ranking, not for visitors.`;

/** A "Sent visitors" table column, for a row that has a linking domain. */
export function sentVisitorsColumn<T>(domainOf: (row: T) => string | null | undefined, lv: LinkVisitors): ColumnDef<T, unknown> {
  return {
    id: "sentVisitors",
    header: "Sent visitors",
    size: COL_W.number,
    sortDescFirst: true,
    accessorFn: (r) => lv.of(domainOf(r)).visits,
    cell: ({ row }) => {
      const s = lv.of(domainOf(row.original));
      return (
        <span className={s.visits > 0 ? "tabular-nums" : "tabular-nums text-muted-foreground"} title={title(s, lv)}>
          {fmtInt(s.visits)}
        </span>
      );
    },
    meta: { label: "Sent visitors (visits from this site, Google Analytics)", align: "right", filterType: "number", exportValue: (r: T) => lv.of(domainOf(r)).visits } satisfies ColumnMetaRL,
  };
}

/** The same figure as a phone-card stat. */
export function sentVisitorsStat(domain: string | null | undefined, lv: LinkVisitors): { label: string; value: React.ReactNode } {
  const s = lv.of(domain);
  return { label: "Sent visitors", value: <span className="tabular-nums" title={title(s, lv)}>{fmtInt(s.visits)}</span> };
}

// --- Link Plan: has a live link sent anyone since it went live --------------------------------------------------------------------------

export interface SinceLiveItem {
  liveAt?: string;
  liveUrl?: string;
  vendorDomain?: string;
}

/** The host of the page the link is on (its live URL), else the vendor's domain. */
function linkingSite(item: SinceLiveItem): string | null {
  try {
    if (item.liveUrl) return new URL(/^[a-z]+:\/\//i.test(item.liveUrl) ? item.liveUrl : `https://${item.liveUrl}`).hostname;
  } catch {
    /* fall back to the vendor */
  }
  return item.vendorDomain ?? null;
}

export interface SinceLive {
  /** "": not live yet, or the linking site is not known (nothing to say). */
  text: string;
  title: string;
  visits: number | null;
}

/** What a planned link did for visitors since its live day, in words a shop owner reads. */
export function sinceLive(item: SinceLiveItem, lv: LinkVisitors): SinceLive {
  const none = { text: "", title: "", visits: null };
  if (!item.liveAt) return none;
  const site = linkingSite(item);
  if (!site) return none;
  const s = lv.since(site, item.liveAt);
  const partial = !s.coveredFromSince;
  const covered = partial ? ` Analytics only holds days from ${fmtDate(lv.range.start)}, after this link went live, so earlier visits are not counted.` : "";
  if (s.visits > 0) return { text: `${fmtInt(s.visits)} visit${s.visits === 1 ? "" : "s"}${partial ? "+" : ""}`, title: `${fmtInt(s.visits)} visits from ${site} since ${fmtDate(item.liveAt)}, the last on ${fmtDate(s.lastVisit)} (Google Analytics sessions).${covered}`, visits: s.visits };
  return { text: "None yet", title: `No visit from ${site} since this link went live on ${fmtDate(item.liveAt)}. Most links are for ranking, not for visitors.${covered}`, visits: 0 };
}

/** A "Sent visitors" column for the Link Plan table. */
export function sinceLiveColumn<T extends SinceLiveItem>(lv: LinkVisitors): ColumnDef<T, unknown> {
  return {
    id: "sentVisitors",
    header: "Sent visitors",
    size: COL_W.number,
    accessorFn: (r) => sinceLive(r, lv).visits ?? -1,
    cell: ({ row }) => {
      const s = sinceLive(row.original, lv);
      return s.text ? (
        <span className={s.visits ? "tabular-nums" : "text-muted-foreground"} title={s.title}>
          {s.text}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
    meta: { label: "Sent visitors since live (Google Analytics)", align: "right", exportValue: (r: T) => sinceLive(r, lv).visits ?? "" } satisfies ColumnMetaRL,
  };
}
