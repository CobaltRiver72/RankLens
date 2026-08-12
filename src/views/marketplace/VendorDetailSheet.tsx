// ---------------------------------------------------------------------------
// Link Marketplace — vendor detail sidebar. Status/notes editing, contacts
// CRUD, and the live Ahrefs DR/traffic checks (see vendorMetrics.ts). Mirrors
// the structure of backlinks/DetailSheet.tsx (Section/Field helpers, the
// "Live Ahrefs data" block) but for a global vendor row instead of a
// project-scoped domain.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorNeedsData } from "@/lib/marketplace/types";
import { checkVendorDrFree, checkVendorTraffic, UNITS_PER_TRAFFIC_CALL } from "@/lib/marketplace/vendorMetrics";
import { normalizeTags } from "@/lib/marketplace/tags";
import { VendorStarButton } from "@/views/marketplace/VendorStar";
import { VendorRejectButton } from "@/views/marketplace/VendorReject";
import { VendorPricingEditor } from "@/views/marketplace/VendorPricingEditor";
import { TagPicker } from "@/views/marketplace/TagPicker";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtInt } from "@/lib/utils";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-6 py-3 first:border-t-0">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <span className="shrink-0 text-xs font-medium text-muted-foreground">{label}</span>
      <div className="min-w-0 text-right text-sm">{children}</div>
    </div>
  );
}

function num(v: number | undefined) {
  return v == null || Number.isNaN(v) ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{fmtInt(v)}</span>;
}


function checkedAtLabel(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** Live Ahrefs DR + traffic — same reuse rationale as vendorMetrics.ts's header comment. */
function LiveMetricsSection({ vendor }: { vendor: LinkVendor }) {
  const [drBusy, setDrBusy] = React.useState(false);
  const [trafficBusy, setTrafficBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function onCheckDr() {
    setDrBusy(true);
    setError("");
    try {
      await checkVendorDrFree(vendor);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrBusy(false);
    }
  }

  async function onCheckTraffic() {
    setTrafficBusy(true);
    setError("");
    try {
      await checkVendorTraffic(vendor);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTrafficBusy(false);
    }
  }

  return (
    <Section title="Live Ahrefs data">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted-foreground">Domain Rating</div>
            {vendor.liveDomainRating != null ? (
              <div className="text-sm">
                {vendor.liveDomainRating} <span className="text-xs text-muted-foreground">· {checkedAtLabel(vendor.liveDrCheckedAt!)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                {vendor.importDomainRating != null ? `${vendor.importDomainRating} (from import)` : "Not checked yet"}
              </div>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => void onCheckDr()} disabled={drBusy}>
            {drBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            {drBusy ? "Checking…" : "Check (free)"}
          </Button>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted-foreground">Organic traffic</div>
            {vendor.liveTraffic != null ? (
              <div className="text-sm">
                {fmtInt(vendor.liveTraffic)}/mo <span className="text-xs text-muted-foreground">· {checkedAtLabel(vendor.liveTrafficCheckedAt!)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                {vendor.importTraffic != null ? `${fmtInt(vendor.importTraffic)} (from import)` : "Not checked yet"}
              </div>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => void onCheckTraffic()} disabled={trafficBusy}>
            {trafficBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            {trafficBusy ? "Checking…" : `Check (${UNITS_PER_TRAFFIC_CALL} units)`}
          </Button>
        </div>

        {error && <p className="text-xs text-amber-700">{error}</p>}
      </div>
    </Section>
  );
}

/**
 * Per-vendor tag editing. Writes through immediately on every change rather
 * than behind a Save button, matching how status and contacts already behave in
 * this sheet — a pending edit that looks applied but isn't is worse than an
 * extra write, and the sheet's vendor prop is resolved live so the chips
 * re-render from what actually landed.
 */
function TagsSection({ vendor, suggestions }: { vendor: LinkVendor; suggestions: string[] }) {
  const [error, setError] = React.useState("");
  const tags = vendor.tags ?? [];

  async function save(next: string[]) {
    setError("");
    try {
      await db.linkVendor.update(vendor.id, { tags: normalizeTags(next), updatedAt: Date.now() });
    } catch (e) {
      // Dexie can genuinely reject here (a version upgrade in another tab, a
      // full origin). Silently losing a tag edit is the class of quiet loss
      // this module keeps designing out.
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Section title={`Tags (${tags.length})`}>
      <TagPicker value={tags} onChange={(next) => void save(next)} suggestions={suggestions} />
      {error && <p className="mt-1 text-xs text-destructive">Couldn't save tags — {error}</p>}
    </Section>
  );
}

function ContactsSection({ vendor }: { vendor: LinkVendor }) {
  const [label, setLabel] = React.useState("");
  const [value, setValue] = React.useState("");

  async function addContact() {
    const v = value.trim();
    if (!v) return;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    const contact = { id: uid(), label: label.trim() || undefined, email: isEmail ? v : undefined, url: isEmail ? undefined : v };
    await db.linkVendor.update(vendor.id, { contacts: [...vendor.contacts, contact], updatedAt: Date.now() });
    setLabel("");
    setValue("");
  }

  async function removeContact(id: string) {
    await db.linkVendor.update(vendor.id, {
      contacts: vendor.contacts.filter((c) => c.id !== id),
      updatedAt: Date.now(),
    });
  }

  return (
    <Section title={`Contacts (${vendor.contacts.length})`}>
      {vendor.contacts.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {vendor.contacts.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-sm">
              <div className="min-w-0">
                {(c.label || c.badge) && (
                  <div className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    {c.label && <span className="truncate">{c.label}</span>}
                    {c.badge && (
                      <span
                        title={c.badgeReason}
                        className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700"
                      >
                        {c.badge}
                      </span>
                    )}
                  </div>
                )}
                {c.email && (
                  <a href={`mailto:${c.email}`} className="truncate text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                    {c.email}
                  </a>
                )}
                {c.url && (
                  <a
                    href={/^https?:\/\//i.test(c.url) ? c.url : `https://${c.url}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 truncate text-primary hover:underline"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" /> {c.url}
                  </a>
                )}
                {c.priceUpdatedAt && (
                  <div className="truncate text-[11px] text-muted-foreground">Price updated {c.priceUpdatedAt}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void removeContact(c.id)}
                className="shrink-0 text-muted-foreground hover:text-destructive"
                title="Remove contact"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" className="w-28 shrink-0" />
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Email or website"
          onKeyDown={(e) => e.key === "Enter" && void addContact()}
        />
        <Button variant="outline" size="sm" onClick={() => void addContact()} disabled={!value.trim()}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
    </Section>
  );
}

/**
 * Where this no-price vendor currently sits relative to the "Needs data"
 * queue — which depends on its STATUS, so the sentence has to as well.
 *
 * One flat sentence ("shortlisting it moves it out of the Needs data queue")
 * was wrong two ways: it told someone looking at a Purchased vendor about
 * leaving a queue it left long ago, and it described setting the status to
 * Available — the one status that puts an unpriced vendor back INTO the queue —
 * as moving it out.
 */
function needsDataBucketNote(v: LinkVendor): string {
  if (v.status === "available") {
    return 'With no price and no call made on it, it currently sits in the "Needs data" queue and nowhere else. Give it any other status — starring it for Shortlisted, say — and it moves into that status\'s tab instead, this note along with it.';
  }
  return `It's already triaged (${VENDOR_STATUS_LABEL[v.status]}), so it lives under that tab rather than in the "Needs data" queue — this note just travels with it. Setting it back to Available returns it to the queue.`;
}

export function VendorDetailSheet({
  open,
  onOpenChange,
  vendor,
  /** Tags already in use across the directory, so editing one vendor reuses existing labels instead of minting near-duplicates. */
  tagSuggestions = [],
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  vendor: LinkVendor | null;
  tagSuggestions?: string[];
}) {
  const [notes, setNotes] = React.useState(vendor?.notes ?? "");
  React.useEffect(() => setNotes(vendor?.notes ?? ""), [vendor?.id, vendor?.notes]);

  if (!vendor) return null;

  async function setStatus(status: VendorStatus) {
    if (!vendor) return;
    await db.linkVendor.update(vendor.id, { status, updatedAt: Date.now() });
  }

  async function saveNotes() {
    if (!vendor) return;
    await db.linkVendor.update(vendor.id, { notes, updatedAt: Date.now() });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-lg">
        <div className="border-b px-6 py-4 pr-12">
          {/* Same star as the table's leading column, same component — the two
              entry points are one behaviour, and both are just `status`. */}
          <div className="flex min-w-0 items-center gap-1.5">
            <VendorStarButton vendor={vendor} className="-ml-1 shrink-0" />
            {/* Same keep/kill pair as the table row, so the two surfaces offer
                the same two decisions in the same order. */}
            <VendorRejectButton vendor={vendor} className="shrink-0" />
            <h3 className="truncate text-base font-semibold">{vendor.domain}</h3>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            Added {new Date(vendor.createdAt).toLocaleDateString()} · {vendor.source}
          </p>
          {vendorNeedsData(vendor) && (
            <p className="mt-1.5 text-xs font-medium text-amber-700">
              No price on file for this domain yet — nothing to outreach on until one turns up, even if DR/traffic
              is already known below. {needsDataBucketNote(vendor)}
            </p>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          <Section title="Status">
            <select
              value={vendor.status}
              onChange={(e) => void setStatus(e.target.value as VendorStatus)}
              className={selectClass}
            >
              {(Object.keys(VENDOR_STATUS_LABEL) as VendorStatus[]).map((s) => (
                <option key={s} value={s}>
                  {VENDOR_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Section>

          <TagsSection vendor={vendor} suggestions={tagSuggestions} />

          <LiveMetricsSection vendor={vendor} />

          <Section title="Pricing">
            {/* Editable, not read-only: LinkDetective has no price for ~11k of
                these domains and the agency gets one by emailing the site
                directly. That number had nowhere to live, so a negotiated
                price stayed in an inbox and the vendor sat in Needs data
                forever. Writes the same fields the importers write — see the
                header comment in VendorPricingEditor for why that's deliberate
                rather than a parallel "manual price". */}
            <VendorPricingEditor vendor={vendor} />
            {/* "Never asked" and "asked, no pricing" are different facts, and a
                bulk import spends quota on only one of them — so the sheet has
                to be able to say which this vendor is. */}
            <Field label="LinkDetective checked">
              {vendor.lastLinkDetectiveCheckAt != null ? (
                <span>{checkedAtLabel(vendor.lastLinkDetectiveCheckAt)}</span>
              ) : (
                <span className="text-muted-foreground">Never asked</span>
              )}
            </Field>
          </Section>

          <Section title="Link profile (from import)">
            <Field label="Last backlink scan">
              {vendor.lastBacklinkScanAt != null ? (
                <span title={vendor.lastBacklinkScanFile}>{checkedAtLabel(vendor.lastBacklinkScanAt)}</span>
              ) : (
                <span className="text-muted-foreground">Not logged yet</span>
              )}
            </Field>
            <Field label="Ref. domains">{num(vendor.refDomains)}</Field>
            <Field label="Backlinks">{num(vendor.backlinksCount)}</Field>
            <Field label="Keywords">{num(vendor.keywordsCount)}</Field>
            {vendor.topTrafficCountry && <Field label="Top traffic country">{vendor.topTrafficCountry}</Field>}
            {(vendor.dnsError || vendor.googleNews) && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {vendor.dnsError && (
                  <span
                    title="LinkDetective flagged a DNS issue on this domain — worth checking before buying a link here."
                    className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700"
                  >
                    DNS error
                  </span>
                )}
                {vendor.googleNews && (
                  <span
                    title="This domain is included in Google News."
                    className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                  >
                    Google News
                  </span>
                )}
              </div>
            )}
          </Section>

          <ContactsSection vendor={vendor} />

          <Section title="Notes">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={saveNotes}
              rows={4}
              placeholder="Anything worth remembering about this vendor…"
              className="w-full resize-none rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
