// ---------------------------------------------------------------------------
// Link Marketplace → Plan a link. Opens the Link Plan's own Plan a link form (views/linkplan/PlanLinkForm.tsx, not a second form) on one
// vendor: its domain and its lowest price filled in, for the client that is selected (or the one you pick here), with that client's month
// picker. It is free: it only plans the link; nothing is ordered. After Add the dialog says so, and offers (never does by itself) to move
// the vendor on to Shortlisted or Contacted, through the same status write the star and the vendor sheet use.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorNeedsData } from "@/lib/marketplace/types";
import { linkBudgetId } from "@/lib/linkplan/model";
import { horizonMonths, monthKey, monthLabel } from "@/lib/work/store";
import { useAppState } from "@/store/appState";
import { useOpenRecord } from "@/lib/recordNav";
import { KeepRowVisible } from "@/views/marketplace/VendorStar";
import { PlanLinkForm } from "@/views/linkplan/PlanLinkForm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";

/** The next step a vendor can be offered after a link is planned through it: from Available, shortlist it or mark it contacted; from Shortlisted, contacted. */
const OFFERS: Partial<Record<VendorStatus, VendorStatus[]>> = { available: ["shortlisted", "contacted"], shortlisted: ["contacted"] };

interface Added {
  id: string;
  projectId: string;
  month: string;
}

export function PlanLinkDialog({ vendorId, onOpenChange }: { vendorId: string | null; onOpenChange: (open: boolean) => void }) {
  const { projectId: selected } = useAppState();
  const openRecord = useOpenRecord();
  const keepRow = React.useContext(KeepRowVisible);
  const vendor = useLiveQuery<LinkVendor | undefined>(() => (vendorId ? db.linkVendor.get(vendorId) : undefined), [vendorId]);
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const clients = React.useMemo(() => (projects ?? []).filter((p) => !p.trashedAt).sort((a, b) => a.name.localeCompare(b.name)), [projects]);

  // The client selected in the app, or none: then it asks which. Fresh each time the dialog opens on a vendor.
  const [projectId, setProjectId] = React.useState<string>("");
  const [month, setMonth] = React.useState(monthKey(new Date()));
  const [added, setAdded] = React.useState<Added | null>(null);
  const [moved, setMoved] = React.useState<VendorStatus | null>(null);
  const [round, setRound] = React.useState(0);
  React.useEffect(() => {
    if (!vendorId) return;
    setProjectId(selected && clients.some((c) => c.id === selected) ? selected : "");
    setMonth(monthKey(new Date()));
    setAdded(null);
    setMoved(null);
    // Opening on another vendor starts over; a change of the selected client while it is open does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId]);
  // The client list loads after the first render: take the selected client once it is there, if none is chosen yet.
  React.useEffect(() => {
    if (vendorId && !projectId && selected && clients.some((c) => c.id === selected)) setProjectId(selected);
  }, [vendorId, projectId, selected, clients]);

  const itemMonths = useLiveQuery(async () => (projectId ? (await db.linkPlanItem.where("projectId").equals(projectId).toArray()).map((i) => i.month) : []), [projectId]);
  const months = React.useMemo(() => [...new Set([...horizonMonths(3), ...(itemMonths ?? []), month])].sort(), [itemMonths, month]);
  const budget = useLiveQuery(() => (projectId ? db.linkBudget.get(linkBudgetId(projectId, month)) : undefined), [projectId, month]);
  const clientName = clients.find((c) => c.id === (added?.projectId ?? projectId))?.name ?? "the client";

  const offers = vendor ? (OFFERS[vendor.status] ?? []) : [];
  async function moveTo(status: VendorStatus) {
    if (!vendor) return;
    // The same hold the star takes: the row stays on screen in its tab while its status changes.
    keepRow(vendor.id);
    await db.linkVendor.update(vendor.id, { status, updatedAt: Date.now() });
    setMoved(status);
  }

  return (
    <Dialog open={!!vendorId} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Plan a link{vendor ? ` through ${vendor.domain}` : ""}</DialogTitle>
          <DialogDescription>Free: this only plans the link in the client's Link Plan. Nothing is ordered or paid.</DialogDescription>
        </DialogHeader>
        {!vendor ? null : added ? (
          <div className="space-y-3">
            <Note tone="good">
              Planned for {clientName} · {monthLabel(added.month)}. {vendor.domain} now shows it on its row.
            </Note>
            {moved ? (
              <Note tone="good">{vendor.domain} is now {VENDOR_STATUS_LABEL[moved]}.</Note>
            ) : (
              offers.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {vendor.domain} is {VENDOR_STATUS_LABEL[vendor.status]} in the Marketplace. Move it on? It stays as it is unless you do.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {offers.map((s) => (
                      <Button key={s} variant="outline" size="sm" onClick={() => void moveTo(s)}>
                        {s === "shortlisted" ? "Shortlist it" : "Mark contacted"}
                      </Button>
                    ))}
                  </div>
                </div>
              )
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
              <Button variant="ghost" onClick={() => setAdded(null)}>
                Plan another
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  openRecord({ table: "linkPlanItem", key: added.id, projectId: added.projectId });
                }}
              >
                Open in Link Plan
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {vendor.status === "rejected" && <Note tone="warning">{vendor.domain} is Rejected in the Marketplace. You can still plan a link through it.</Note>}
            {vendorNeedsData(vendor) && <Note tone="info">No price on file for {vendor.domain}. Type one below, or leave it empty.</Note>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Client">
                <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full" aria-label="Client">
                  {!projectId && <option value="">Pick a client…</option>}
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Month">
                <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-full" aria-label="Month" disabled={!projectId}>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {projectId ? (
              // Remounts for another client or another round (Plan another): the target page and anchor belong to one client's link.
              <PlanLinkForm
                key={`${projectId}|${round}`}
                bare
                projectId={projectId}
                month={month}
                currency={budget?.currency ?? "USD"}
                vendor={vendor}
                onDone={() => onOpenChange(false)}
                onAdded={(id) => {
                  setAdded({ id, projectId, month });
                  setRound((r) => r + 1);
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Which client is this link for? Pick one to go on.</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
