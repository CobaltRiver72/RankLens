// Map grid → "Set aside" for a scan. RankLens deletes nothing: a scan that should not count (a test scan, the wrong grid, a bad run) is SET ASIDE:
// kept in the store with its reason, hidden from the scan picker, comparisons, trend, reports, share-of-market snapshots, onboarding and the MCP,
// and one click brings it back. Logged in the Change Log.

import * as React from "react";
import { Archive, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Card } from "@/components/ui/card";
import { ClaudeBadge } from "@/components/Provenance";
import type { GridScanRow } from "@/lib/grid/client";
import { scanLabel } from "@/lib/grid/import";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";

/** "Set aside" for the scan on the map: the first click asks for a reason (optional), the second sets it aside. */
export function SetAsideControl({ scan, busy, onSetAside }: { scan: GridScanRow; busy: boolean; onSetAside: (reason: string) => void }) {
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  // Another scan on the map: the question is about the one that was shown.
  React.useEffect(() => {
    setAsking(false);
    setReason("");
  }, [scan.id]);
  if (scan.setAside || scan.status === "running") return null;
  if (!asking)
    return (
      <Button variant="outline" size="sm" onClick={() => setAsking(true)} title="Keep this scan but leave it out of the numbers, comparisons, trend and reports. You can bring it back.">
        <Archive aria-hidden /> Set aside
      </Button>
    );
  return (
    <Note
      tone="neutral"
      actions={
        <>
          <Button size="sm" disabled={busy} onClick={() => onSetAside(reason)}>
            Set aside
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <p>
          Set aside the {fmtDateTime(scan.startedAt)} scan ({scanLabel(scan)})? It is kept, never deleted, but left out of the numbers, comparisons, trend and reports until you bring it back.
        </p>
        <Field label="Why (optional)">
          <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="A test scan, the wrong grid, a bad run…" onKeyDown={(e) => e.key === "Enter" && !busy && onSetAside(reason)} />
        </Field>
      </div>
    </Note>
  );
}

/** What is said over a scan that is set aside, with the way back. */
export function AsideBanner({ scan, busy, onBringBack }: { scan: GridScanRow; busy: boolean; onBringBack: () => void }) {
  if (!scan.setAside) return null;
  return (
    <Note
      tone="warning"
      actions={
        <Button size="sm" variant="outline" disabled={busy} onClick={onBringBack}>
          <Undo2 aria-hidden /> Bring back
        </Button>
      }
    >
      <span className="font-medium">This scan is set aside</span> ({fmtDate(scan.setAside.at)}
      {scan.setAside.by === "claude" && <ClaudeBadge row={{ createdBy: "claude" }} className="ml-1" />}
      {scan.setAside.reason ? `: ${scan.setAside.reason}` : ""}). It is kept, but left out of the numbers, comparisons, trend and reports.
    </Note>
  );
}

/** The scans set aside for this keyword, each with Open and Bring back. */
export function AsideList({ scans, busy, onOpen, onBringBack }: { scans: readonly GridScanRow[]; busy: boolean; onOpen: (id: string) => void; onBringBack: (id: string) => void }) {
  return (
    <Section title={`Set aside (${scans.length})`} description="Kept, never deleted. Left out of the picker, comparisons, trend, reports and the MCP until you bring them back.">
      <Card className="divide-y p-0">
        {scans.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
            <div className="min-w-0 flex-1">
              <div className="font-medium [overflow-wrap:anywhere]">
                {fmtDateTime(s.startedAt)} · {scanLabel(s)}
              </div>
              <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {s.metrics?.shareTop3 != null ? `${s.metrics.shareTop3}% in the top 3 · ` : ""}set aside {fmtDate(s.setAside?.at)}
                {s.setAside?.by === "claude" && <ClaudeBadge row={{ createdBy: "claude" }} className="ml-1" />}
                {s.setAside?.reason ? ` · ${s.setAside.reason}` : " · no reason given"}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => onOpen(s.id)}>
                Open
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onBringBack(s.id)}>
                <Undo2 aria-hidden /> Bring back
              </Button>
            </div>
          </div>
        ))}
      </Card>
    </Section>
  );
}
