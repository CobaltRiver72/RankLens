// Map grid → "Set aside" for a scan. RankLens deletes nothing: a scan that should not count (a test scan, the wrong grid, a bad run) is SET ASIDE:
// kept in the store with its reason, hidden from the scan picker, comparisons, trend, reports, share-of-market snapshots, onboarding and the MCP,
// and one click brings it back. Logged in the Change Log.

import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Archive, MoreHorizontal, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ClaudeBadge } from "@/components/Provenance";
import type { GridScanRow } from "@/lib/grid/client";
import { scanLabel } from "@/lib/grid/import";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";

/** The "Set aside" button for the scan on the map (the question it asks is `SetAsidePrompt`, drawn under the toolbar). */
export function SetAsideButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" onClick={onClick} title="Keep this scan but leave it out of the numbers, comparisons, trend and reports. You can bring it back.">
      <Archive aria-hidden /> Set aside
    </Button>
  );
}

/** The question under "Set aside": an optional reason, then Set aside. */
export function SetAsidePrompt({ scan, busy, onSetAside, onCancel }: { scan: GridScanRow; busy: boolean; onSetAside: (reason: string) => void; onCancel: () => void }) {
  const [reason, setReason] = React.useState("");
  return (
    <Note
      tone="neutral"
      actions={
        <>
          <Button size="sm" disabled={busy} onClick={() => onSetAside(reason)}>
            Set aside
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <p>
          Set aside the {fmtDateTime(scan.startedAt)} scan ({scanLabel(scan)})? It is kept, but left out of the numbers, comparisons, trend and reports until you bring it back.
        </p>
        <Field label="Why (optional)">
          <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="A test scan, the wrong grid, a bad run…" autoFocus onKeyDown={(e) => e.key === "Enter" && !busy && onSetAside(reason)} />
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

/** What a scan is called in a question about it: "ppf naples, 21 Oct 2026, 7×7 · 1 mi". */
const scanName = (s: GridScanRow) => `“${s.keyword}”, ${fmtDateTime(s.startedAt)}, ${scanLabel(s)}`;

/**
 * The "…" menu of the scan on the map. Under "More" sits the only DELETE in RankLens (the owner's own exception, for map grid scans only): it
 * is not a visible button, and it asks for the word DELETE in a dialog that names the scan. Set aside stays the way to keep a scan out of the numbers.
 */
export function ScanMoreMenu({ scan, busy, error, onDelete }: { scan: GridScanRow; busy: boolean; error?: string; onDelete: () => Promise<boolean> | boolean }) {
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  React.useEffect(() => setTyped(""), [open, scan.id]);
  if (scan.status === "running") return null;
  const ok = typed === "DELETE";
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="outline" size="icon" aria-label="More for this scan" title="More for this scan">
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[14rem] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
            <DropdownMenu.Label className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">More</DropdownMenu.Label>
            <DropdownMenu.Item onSelect={() => setOpen(true)} className="flex cursor-pointer select-none items-center rounded-md px-2 py-1.5 text-sm text-bad outline-none data-[highlighted]:bg-bad-soft">
              Delete this scan…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this scan for good?</DialogTitle>
            <DialogDescription>
              {scanName(scan)}. Its points and businesses are deleted and cannot be brought back. A one-line record of it (when, and its numbers) stays in the Change Log. To keep a scan but leave it out of the numbers, use Set aside instead.
            </DialogDescription>
          </DialogHeader>
          <Field label="Type DELETE to confirm">
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder="DELETE" onKeyDown={(e) => e.key === "Enter" && ok && !busy && void Promise.resolve(onDelete()).then((done) => done && setOpen(false))} />
          </Field>
          {error && <Note tone="bad">{error}</Note>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!ok || busy} onClick={() => void Promise.resolve(onDelete()).then((done) => done && setOpen(false))}>
              Delete scan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
