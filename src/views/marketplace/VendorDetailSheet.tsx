// ---------------------------------------------------------------------------
// Link Marketplace — vendor detail sidebar. Status/notes editing, contacts
// CRUD, and the live Ahrefs DR/traffic checks (see vendorMetrics.ts). Mirrors
// the structure of backlinks/DetailSheet.tsx (shared Sections, the
// "Live Ahrefs data" block) but for a global vendor row instead of a
// project-scoped domain. Everything here saves as you go, so each part says
// "Saved." (a Note that clears itself) rather than having a Save button.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ExternalLink, Loader2, Plus } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorNeedsData } from "@/lib/marketplace/types";
import {
  checkVendorDrFree,
  checkVendorTraffic,
  vendorMetricFreshness,
  UNITS_PER_TRAFFIC_CALL,
  type VendorMetricCheck,
} from "@/lib/marketplace/vendorMetrics";
import { normalizeTags } from "@/lib/marketplace/tags";
import { unicodeHost } from "@/lib/metricsCache";
import { VendorStarButton } from "@/views/marketplace/VendorStar";
import { VendorRejectButton } from "@/views/marketplace/VendorReject";
import { VendorPricingEditor } from "@/views/marketplace/VendorPricingEditor";
import { PlannedLinksContext } from "@/views/marketplace/plannedLinks";
import { monthLabel } from "@/lib/work/store";
import { TagPicker } from "@/views/marketplace/TagPicker";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

/** One read-only fact: the label on the left, the value on the right (design guide §13: a list of facts may put the label on the left). */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <div className="min-w-0 text-right">{children}</div>
    </div>
  );
}

function num(v: number | undefined) {
  return v == null || Number.isNaN(v) ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{fmtInt(v)}</span>;
}

/** A "Saved." note for a setting that saves as you go (design guide §13): it shows for two seconds, then clears itself. */
function useSavedFlash(): [boolean, () => void] {
  const [saved, setSaved] = React.useState(false);
  React.useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(id);
  }, [saved]);
  return [saved, () => setSaved(true)];
}

/** One row of the section: the value, when it was read, and the buttons that can change it. */
function MetricRow({
  label,
  /** The live value on file, already formatted — from the vendor row or from the shared cache. */
  value,
  /** The import fallback line shown when there's no live value at all. */
  fallback,
  fresh,
  checkedAt,
  units,
  busy,
  disabled,
  onReuse,
  onCheck,
}: {
  label: string;
  value: React.ReactNode | null;
  fallback: string;
  fresh: boolean;
  checkedAt?: number;
  units: number;
  /** Which of the two actions is running, so the spinner lands on the button that was clicked. */
  busy: "reuse" | "check" | null;
  disabled: boolean;
  onReuse: () => void;
  onCheck: () => void;
}) {
  // Ahrefs bills in units from a monthly pool, not in dollars, so the cost is worded as units (design guide §7.3).
  const cost = units > 0 ? `${units} units` : undefined;
  const hint = `Check ${label} with a new Ahrefs call${cost ? `, ${cost}` : ", free"}`;
  return (
    <div className="space-y-2">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {value ?? <div className="text-sm text-muted-foreground">{fallback}</div>}
        {fresh && checkedAt != null && <div className="text-xs text-muted-foreground">Checked {fmtAgo(checkedAt)}. Already on file.</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {fresh ? (
          <>
            {/* Primary is the FREE path when the cache can answer. */}
            <Button variant="outline" size="sm" onClick={onReuse} disabled={disabled} aria-busy={busy === "reuse"}>
              {busy === "reuse" && <Loader2 className="animate-spin" aria-hidden />}
              {busy === "reuse" ? "Working…" : "Use saved value"}
            </Button>
            {/* The explicit force path — a genuinely stale number can still be refreshed on demand, it just can't happen by accident. */}
            {cost ? (
              <ConfirmCost label="Check again" cost={cost} variant="ghost" size="sm" busy={busy === "check"} disabled={disabled} title={hint} onConfirm={onCheck} />
            ) : (
              <Button variant="ghost" size="sm" onClick={onCheck} disabled={disabled} title={hint} aria-busy={busy === "check"}>
                {busy === "check" && <Loader2 className="animate-spin" aria-hidden />}
                {busy === "check" ? "Checking…" : "Check again"}
              </Button>
            )}
          </>
        ) : cost ? (
          <ConfirmCost label="Check" cost={cost} variant="outline" size="sm" busy={busy != null} disabled={disabled} title={hint} onConfirm={onCheck} />
        ) : (
          <Button variant="outline" size="sm" onClick={onCheck} disabled={disabled} title={hint} aria-busy={busy != null}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {busy ? "Checking…" : "Check"}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Live Ahrefs DR + traffic, now gated by the shared 30-day cache — see
 * vendorMetrics.ts's header for the leak this closes (two clicks on one vendor
 * used to bill 20 units for one number).
 *
 * The button labels come from the SAME cache read the spend gate uses, so a
 * button that offers to reuse cannot be wired to a click that spends.
 */
function LiveMetricsSection({ vendor }: { vendor: LinkVendor }) {
  const [drBusy, setDrBusy] = React.useState<"reuse" | "check" | null>(null);
  const [trafficBusy, setTrafficBusy] = React.useState<"reuse" | "check" | null>(null);
  // The reason a check failed stays in the tooltip; the note says what to do.
  const [error, setError] = React.useState<{ reason: string } | null>(null);
  const [note, setNote] = React.useState("");

  // Re-runs whenever domainMetricsResult OR the vendor row changes — it reads
  // both — so a check made in the Backlinks module for the same host flips
  // these buttons here without a reload.
  const freshness = useLiveQuery(() => vendorMetricFreshness(vendor), [vendor.id, vendor.domain]);

  function describe(res: VendorMetricCheck): string {
    const what = res.kind === "dr-free" ? "Domain Rating" : "Organic traffic";
    if (res.outcome === "cache") {
      return `${what} reused from the check on ${fmtDateTime(res.checkedAt)}. Nothing spent${res.unitsSaved > 0 ? `, ${res.unitsSaved} units saved` : ""}.`;
    }
    return `${what} checked${res.unitsSpent > 0 ? `. ${res.unitsSpent} units used.` : ", free."}`;
  }

  async function run(kind: "dr" | "traffic", force: boolean) {
    const setBusy = kind === "dr" ? setDrBusy : setTrafficBusy;
    setBusy(force ? "check" : "reuse");
    setError(null);
    setNote("");
    try {
      const res =
        kind === "dr"
          ? await checkVendorDrFree(vendor, undefined, { force })
          : await checkVendorTraffic(vendor, undefined, { force });
      setNote(describe(res));
    } catch (e) {
      setError({ reason: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  /**
   * What to show for one metric, and where it came from.
   *
   * The vendor row's denormalized copy first; then the shared cache, which is
   * where the value lives for a host checked in the Backlinks module but never
   * checked here — the normal state for the 74 exact-host matches. Reading only
   * the vendor row printed "62 (from import)" directly above "Checked 9 days ago
   * — already on file", i.e. the import number under a line asserting a live
   * check, with the real checked value in hand and never displayed.
   */
  function liveValue(
    own: number | undefined,
    ownAt: number | undefined,
    cached: { value?: number; checkedAt?: number } | undefined,
    fmt: (n: number) => React.ReactNode,
  ): React.ReactNode | null {
    if (own != null && ownAt != null) {
      return (
        <div className="text-sm">
          {fmt(own)} <span className="text-xs text-muted-foreground">· {fmtDateTime(ownAt)}</span>
        </div>
      );
    }
    if (cached?.value != null && cached.checkedAt != null) {
      return (
        <div className="text-sm">
          {fmt(cached.value)}{" "}
          <span className="text-xs text-muted-foreground">· {fmtDateTime(cached.checkedAt)} (shared check)</span>
        </div>
      );
    }
    return null;
  }

  // `freshness === undefined` is the window before the Dexie read resolves. The
  // buttons stay disabled through it: without that, the NOT-fresh variant
  // renders first, and a click landing in that window spent 10 units on a vendor
  // whose value was already on file.
  const loading = freshness === undefined;

  return (
    <Section title="Live Ahrefs data">
      <MetricRow
        label="Domain Rating"
        value={liveValue(vendor.liveDomainRating, vendor.liveDrCheckedAt, freshness?.dr, (n) => n)}
        fallback={vendor.importDomainRating != null ? `${vendor.importDomainRating} (from import)` : "Not checked yet"}
        fresh={!!freshness?.dr.fresh}
        checkedAt={freshness?.dr.checkedAt}
        units={0}
        busy={drBusy}
        disabled={drBusy != null || loading}
        onReuse={() => void run("dr", false)}
        // force:false. The cache gate produces the identical spend when the
        // value is genuinely stale, and refuses it when it isn't — so forcing
        // here could only ever buy something already owned. force:true belongs
        // on "Check again" alone, where the user asked for it by name.
        onCheck={() => void run("dr", !!freshness?.dr.fresh)}
      />

      <MetricRow
        label="Organic traffic"
        value={liveValue(vendor.liveTraffic, vendor.liveTrafficCheckedAt, freshness?.traffic, (n) => `${fmtInt(n)}/mo`)}
        fallback={vendor.importTraffic != null ? `${fmtInt(vendor.importTraffic)} (from import)` : "Not checked yet"}
        fresh={!!freshness?.traffic.fresh}
        checkedAt={freshness?.traffic.checkedAt}
        units={UNITS_PER_TRAFFIC_CALL}
        busy={trafficBusy}
        disabled={trafficBusy != null || loading}
        onReuse={() => void run("traffic", false)}
        onCheck={() => void run("traffic", !!freshness?.traffic.fresh)}
      />

      {/* The only feedback that a check or a reuse completed (a Note is announced, not just drawn). */}
      {note && <Note tone="good">{note}</Note>}
      {error && (
        <Note tone="bad">
          <span title={error.reason}>Ahrefs didn't answer. Try again in a minute.</span>
        </Note>
      )}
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
  const [error, setError] = React.useState<{ reason: string } | null>(null);
  const [saved, flash] = useSavedFlash();
  const tags = vendor.tags ?? [];

  async function save(next: string[]) {
    setError(null);
    // Applied as a CHANGE (these added, those removed) to the row as stored,
    // inside one transaction — not as a whole list computed from the prop. The
    // prop can lag the database (an import run merging its tags into this very
    // row), and writing the prop's list back erased whatever it hadn't seen yet.
    const key = (t: string) => t.trim().toLowerCase();
    const was = new Set(tags.map(key));
    const now = new Set(next.map(key));
    const added = next.filter((t) => !was.has(key(t)));
    const removed = new Set(tags.filter((t) => !now.has(key(t))).map(key));
    try {
      await db.transaction("rw", db.linkVendor, async () => {
        const cur = await db.linkVendor.get(vendor.id);
        if (!cur) return;
        const kept = (cur.tags ?? []).filter((t) => !removed.has(key(t)));
        await db.linkVendor.update(vendor.id, { tags: normalizeTags([...kept, ...added]), updatedAt: Date.now() });
      });
      flash();
    } catch (e) {
      // Dexie can genuinely reject here (a version upgrade in another tab, a
      // full origin). Silently losing a tag edit is the class of quiet loss
      // this module keeps designing out.
      setError({ reason: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <Section title={`Tags (${tags.length})`}>
      <TagPicker value={tags} onChange={(next) => void save(next)} suggestions={suggestions} />
      {saved && <Note tone="good">Saved.</Note>}
      {error && (
        <Note tone="bad">
          <span title={error.reason}>Couldn't save the tags. Try again.</span>
        </Note>
      )}
    </Section>
  );
}

function ContactsSection({ vendor }: { vendor: LinkVendor }) {
  const [label, setLabel] = React.useState("");
  const [value, setValue] = React.useState("");

  // Both edits read the contact list as STORED, inside the transaction that
  // writes it. Writing `[...vendor.contacts, contact]` from the prop replaced
  // whatever the prop hadn't caught up with — LinkDetective's seller contacts
  // merged in by a run moments earlier, which cost quota to learn.
  async function addContact() {
    const v = value.trim();
    if (!v) return;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    const contact = { id: uid(), label: label.trim() || undefined, email: isEmail ? v : undefined, url: isEmail ? undefined : v };
    await db.transaction("rw", db.linkVendor, async () => {
      const cur = await db.linkVendor.get(vendor.id);
      if (!cur) return;
      await db.linkVendor.update(vendor.id, { contacts: [...cur.contacts, contact], updatedAt: Date.now() });
    });
    setLabel("");
    setValue("");
  }

  async function removeContact(id: string) {
    await db.transaction("rw", db.linkVendor, async () => {
      const cur = await db.linkVendor.get(vendor.id);
      if (!cur) return;
      await db.linkVendor.update(vendor.id, { contacts: cur.contacts.filter((c) => c.id !== id), updatedAt: Date.now() });
    });
  }

  return (
    <Section title={`Contacts (${vendor.contacts.length})`}>
      {vendor.contacts.length > 0 && (
        <ul className="space-y-2">
          {vendor.contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
              <div className="min-w-0 flex-1">
                {(c.label || c.badge) && (
                  <div className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    {c.label && <span className="truncate">{c.label}</span>}
                    {c.badge && (
                      <Chip variant="good" title={c.badgeReason}>
                        {c.badge}
                      </Chip>
                    )}
                  </div>
                )}
                {c.email && (
                  <a href={`mailto:${c.email}`} className="block truncate text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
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
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden /> {c.url}
                  </a>
                )}
                {c.priceUpdatedAt && <div className="truncate text-xs text-muted-foreground">Price updated {c.priceUpdatedAt}</div>}
              </div>
              <ConfirmCost label="Remove" variant="ghost" size="xs" className="text-bad hover:text-bad" onConfirm={() => removeContact(c.id)} />
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Label" help="Optional, like a person's name.">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Sales team" />
        </Field>
        <Field label="Email or website">
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="name@example.com"
            onKeyDown={(e) => e.key === "Enter" && void addContact()}
          />
        </Field>
      </div>
      <Button variant="outline" onClick={() => void addContact()} disabled={!value.trim()}>
        <Plus aria-hidden /> Add contact
      </Button>
    </Section>
  );
}

export function VendorDetailSheet({
  open,
  onOpenChange,
  vendor,
  /** Tags already in use across the directory, so editing one vendor reuses existing labels instead of minting near-duplicates. */
  tagSuggestions = [],
  onPlan,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  vendor: LinkVendor | null;
  tagSuggestions?: string[];
  /** Plan a link for a client through this vendor (the Link Plan's own form). Without it the section is left out. */
  onPlan?: (v: LinkVendor) => void;
}) {
  const planned = React.useContext(PlannedLinksContext);
  const [notes, setNotes] = React.useState(vendor?.notes ?? "");
  const [statusSaved, flashStatus] = useSavedFlash();
  const [notesSaved, flashNotes] = useSavedFlash();
  // Notes saved only on blur, and closing with Escape (or opening another
  // vendor) never blurs the box — the typed text was dropped. The draft is
  // tracked against the vendor it belongs to, and flushed whenever the sheet
  // closes or moves to another vendor, as well as on blur.
  const draft = React.useRef<{ id: string; text: string; saved: string } | null>(null);
  React.useEffect(() => {
    setNotes(vendor?.notes ?? "");
    draft.current = vendor ? { id: vendor.id, text: vendor.notes ?? "", saved: vendor.notes ?? "" } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendor?.id, vendor?.notes]);
  // Cleanup-only: runs before the effect above re-seeds the draft for the next
  // vendor, so it flushes the one being left.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => () => void flushNotes(), [vendor?.id]);

  async function flushNotes() {
    const d = draft.current;
    if (!d || d.text === d.saved) return;
    d.saved = d.text;
    await db.linkVendor.update(d.id, { notes: d.text, updatedAt: Date.now() });
  }

  if (!vendor) return null;

  async function setStatus(status: VendorStatus) {
    if (!vendor) return;
    await db.linkVendor.update(vendor.id, { status, updatedAt: Date.now() });
    flashStatus();
  }

  async function saveNotes() {
    const d = draft.current;
    const changed = !!d && d.text !== d.saved;
    await flushNotes();
    if (changed) flashNotes();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        if (!v) void flushNotes();
        onOpenChange(v);
      }}
    >
      <SheetContent width="max-w-lg">
        <div className="border-b p-4 pr-12">
          {/* Same star as the table's column, same component — the two
              entry points are one behaviour, and both are just `status`. */}
          <div className="flex min-w-0 items-center gap-1.5">
            <VendorStarButton vendor={vendor} className="-ml-1 shrink-0" />
            {/* Same keep/kill pair as the table row, so the two surfaces offer
                the same two decisions in the same order. */}
            <VendorRejectButton vendor={vendor} className="shrink-0" />
            {/* An IDN reads as its name, not its punycode wire form. */}
            <h3 className="truncate text-base font-semibold" title={unicodeHost(vendor.domain)}>
              {unicodeHost(vendor.domain)}
            </h3>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            Added {fmtDateTime(vendor.createdAt)} · {vendor.source}
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 scrollbar-thin">
          {vendorNeedsData(vendor) && <Note tone="warning">No price on file yet. Type one under Pricing when you get it.</Note>}

          <Section title="Status">
            <Select
              aria-label="Status"
              className="w-full"
              value={vendor.status}
              onChange={(e) => void setStatus(e.target.value as VendorStatus)}
            >
              {(Object.keys(VENDOR_STATUS_LABEL) as VendorStatus[]).map((s) => (
                <option key={s} value={s}>
                  {VENDOR_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
            {statusSaved && <Note tone="good">Saved.</Note>}
          </Section>

          {onPlan && (
            <Section title="Link Plan">
              {planned.forVendor(vendor).map((i) => (
                <div key={i.id} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">
                    {planned.clientName(i.projectId)} · {monthLabel(i.month)}
                  </span>
                  <span className="shrink-0 text-xs capitalize text-muted-foreground">{i.status.replace("-", " ")}</span>
                </div>
              ))}
              {vendor.status !== "rejected" && (
                <div className="space-y-1.5">
                  <Button variant="outline" size="sm" onClick={() => onPlan(vendor)}>
                    <Plus aria-hidden /> Plan a link
                  </Button>
                  <p className="text-xs text-muted-foreground">Free: plans a link for a client at this vendor's price. Nothing is ordered.</p>
                </div>
              )}
            </Section>
          )}

          <TagsSection vendor={vendor} suggestions={tagSuggestions} />

          {/* Keyed by vendor: its busy spinner and its "10 units used" note
              belong to the vendor they were for, not to whichever one is open
              next. (A check still in flight joins, never repeats — see
              vendorMetrics' in-flight map.) */}
          <LiveMetricsSection key={vendor.id} vendor={vendor} />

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
            <Fact label="LinkDetective checked">
              {vendor.lastLinkDetectiveCheckAt != null ? (
                <span>{fmtDateTime(vendor.lastLinkDetectiveCheckAt)}</span>
              ) : (
                <span className="text-muted-foreground">Never asked</span>
              )}
            </Fact>
          </Section>

          <Section title="Link profile (from import)">
            <div className="divide-y">
              <Fact label="Last backlink scan">
                {vendor.lastBacklinkScanAt != null ? (
                  <span title={vendor.lastBacklinkScanFile}>{fmtDateTime(vendor.lastBacklinkScanAt)}</span>
                ) : (
                  <span className="text-muted-foreground">Not logged yet</span>
                )}
              </Fact>
              <Fact label="Ref domains">{num(vendor.refDomains)}</Fact>
              <Fact label="Backlinks">{num(vendor.backlinksCount)}</Fact>
              <Fact label="Keywords">{num(vendor.keywordsCount)}</Fact>
              {vendor.topTrafficCountry && <Fact label="Top traffic country">{vendor.topTrafficCountry}</Fact>}
            </div>
            {(vendor.dnsError || vendor.googleNews) && (
              <div className="flex flex-wrap gap-1.5">
                {vendor.dnsError && (
                  <Chip variant="bad" title="LinkDetective flagged a DNS issue on this domain. Worth checking before buying a link here.">
                    DNS error
                  </Chip>
                )}
                {vendor.googleNews && (
                  <Chip variant="neutral" title="This domain is included in Google News.">
                    Google News
                  </Chip>
                )}
              </div>
            )}
          </Section>

          <ContactsSection vendor={vendor} />

          <Section title="Notes">
            <Textarea
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                if (draft.current?.id === vendor.id) draft.current.text = e.target.value;
              }}
              onBlur={() => void saveNotes()}
              rows={4}
              aria-label="Notes"
              placeholder="Anything worth remembering about this vendor…"
            />
            {notesSaved && <Note tone="good">Saved.</Note>}
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
