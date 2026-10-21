// Phone or computer: how the visits and leads split by device, and the one-line hint for Tracking setup when most leads come from phones but
// the rank checks run on a computer (a hint, never a change). docs/GA4-PLAN.md F19.
//
// Leads by device are Google Analytics key events (lead events are not stored by device): the card says so. Absent for a client with no Analytics.

import * as React from "react";
import { Smartphone } from "lucide-react";
import type { Project } from "@/lib/db";
import { useGa4 } from "@/lib/ga4/client";
import { ga4Channels, useChannelRead, usePeriod } from "@/lib/ga4/channelsClient";
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { fmtInt, fmtPct } from "@/lib/utils";
import { Loading, MiniList, PeriodNotes, PeriodSwitch, ReadFailed, type Days } from "@/views/ga4channels/parts";

const DEVICE_WORDS: Record<string, string> = { mobile: "Phone", desktop: "Computer", tablet: "Tablet", smart_tv: "TV" };
export const deviceWord = (d: string) => DEVICE_WORDS[d] ?? d;

export function DeviceSplit({ project }: { project: Project }) {
  const g = useGa4(project.id);
  const [days, setDays] = React.useState<Days>(28);
  const period = usePeriod(project.id, days);
  const r = useChannelRead(project.id, period, ga4Channels.devices);
  if (!g.connected) return null;
  const d = r.data;
  return (
    <Card className="space-y-3 p-4" aria-labelledby="ga4-devices">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="ga4-devices" className="flex items-center gap-2 text-sm font-semibold">
          <Smartphone className="h-5 w-5" aria-hidden /> Phone or computer
        </h3>
        <PeriodSwitch days={days} onChange={setDays} />
      </div>
      {r.error ? (
        <ReadFailed message={r.error} />
      ) : !d ? (
        <Loading />
      ) : (
        <>
          <MiniList empty="No visits in this period." rows={d.rows.map((x) => ({ key: x.device, name: deviceWord(x.device), sub: `${fmtPct(x.share, 0)} of the visits`, visits: x.sessions, leads: x.keyEvents }))} />
          {d.mobileShareOfLeads != null && (
            <p className="text-sm">
              <strong>{fmtPct(d.mobileShareOfLeads, 0)}</strong> of the leads came from phones.
            </p>
          )}
          <p className="text-xs text-muted-foreground">Leads here are Google Analytics key events (calls, forms, bookings), not the events chosen in Imports.</p>
          <PeriodNotes d={d} />
        </>
      )}
    </Card>
  );
}

/**
 * For Tracking setup: most leads come from phones, but the Google checks run on a computer only. A hint with the numbers, never a change.
 * Shown only when Analytics has at least 10 key events in 90 days to say it from.
 */
export function DeviceHint({ projectId, device }: { projectId: string; device: string }) {
  const g = useGa4(projectId);
  const period = usePeriod(projectId, 90);
  const r = useChannelRead(projectId, period, ga4Channels.devices);
  if (!g.connected || device !== "desktop") return null;
  const d = r.data;
  if (!d || d.mobileShareOfLeads == null || d.mobileShareOfLeads <= 0.5) return null;
  const total = d.rows.reduce((t, x) => t + x.keyEvents, 0);
  if (total < 10) return null;
  return (
    <Note tone="info">
      {fmtPct(d.mobileShareOfLeads, 0)} of this client's leads ({fmtInt(d.rows.find((x) => x.device === "mobile")?.keyEvents)} of {fmtInt(total)} in 90 days) come from phones, but the Google checks run on a computer. Phone results can differ: consider checking on both. It costs twice as much; nothing changes unless you change it.
    </Note>
  );
}
