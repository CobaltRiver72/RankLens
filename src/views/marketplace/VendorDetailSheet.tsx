// ---------------------------------------------------------------------------
// Link Marketplace — vendor detail sidebar. Status/notes editing, contacts
// CRUD, and the live Ahrefs DR/traffic checks (see vendorMetrics.ts). Mirrors
// the structure of backlinks/DetailSheet.tsx (Section/Field helpers, the
// "Live Ahrefs data" block) but for a global vendor row instead of a
// project-scoped domain.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";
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

/** "3 days ago" / "today" — the unit the decision is actually made in. */
function agoLabel(ms: number): string {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

/** One row of the section: the value, its provenance line, and the buttons that can change it. */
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
  const cost = units > 0 ? `${units} units` : "free";
  // Only the paid metric can honestly claim a saving. "Reusing it costs
  // nothing" sitting above a "Re-check (free)" button was describing an
  // advantage that doesn't exist — both DR paths are 0 units, and the real
  // reason to prefer reuse there is that the answer is already known.
  const reuseWhy = units > 0 ? "reusing it costs nothing" : "no need to ask again";
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        {value ?? <div className="text-xs text-muted-foreground">{fallback}</div>}
        {/* Says WHY the button is going to be cheap, so a reused number reads as
            a saving rather than as the button having silently done nothing. */}
        {fresh && checkedAt != null && (
          <div className="text-[11px] text-emerald-700">
            Checked {agoLabel(checkedAt)} — already on file, {reuseWhy}.
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {/* The accessible name carries BOTH the cost and the metric. The label
            lives in a sibling div, so without this a screen reader hears
            "Reuse (0 units)" twice on this panel with no way to tell which row's
            "Re-check" is the one that costs 10 units. */}
        {fresh ? (
          <>
            {/* Primary is the FREE path when the cache can answer. */}
            <Button
              variant="outline"
              size="sm"
              onClick={onReuse}
              disabled={disabled}
              aria-label={`Reuse the ${label} already on file — 0 units`}
              aria-busy={busy === "reuse"}
            >
              {busy === "reuse" && <Loader2 className="h-4 w-4 animate-spin" />}
              {busy === "reuse" ? "Working…" : "Reuse (0 units)"}
            </Button>
            {/* The explicit force path — a genuinely stale number can still be
                refreshed on demand, it just can't happen by accident. */}
            <Button
              variant="ghost"
              size="sm"
              onClick={onCheck}
              disabled={disabled}
              aria-label={`Re-check ${label} with a new Ahrefs call — ${cost}`}
              aria-busy={busy === "check"}
            >
              {busy === "check" && <Loader2 className="h-4 w-4 animate-spin" />}
              {busy === "check" ? "Checking…" : `Re-check (${cost})`}
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={onCheck}
            disabled={disabled}
            aria-label={`Check ${label} — ${cost}`}
            aria-busy={busy != null}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? "Checking…" : `Check (${cost})`}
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
  const [error, setError] = React.useState("");
  const [note, setNote] = React.useState("");

  // Re-runs whenever domainMetricsResult OR the vendor row changes — it reads
  // both — so a check made in the Backlinks module for the same host flips
  // these buttons here without a reload.
  const freshness = useLiveQuery(() => vendorMetricFreshness(vendor), [vendor.id, vendor.domain]);

  function describe(res: VendorMetricCheck): string {
    const what = res.kind === "dr-free" ? "Domain Rating" : "Organic traffic";
    if (res.outcome === "cache") {
      const saved = res.unitsSaved > 0 ? ` — ${res.unitsSaved} units saved` : "";
      return `${what} reused from the check on ${checkedAtLabel(res.checkedAt)}${saved}. Nothing spent.`;
    }
    return `${what} checked${res.unitsSpent > 0 ? ` — ${res.unitsSpent} units spent` : " (free)"}.`;
  }

  async function run(kind: "dr" | "traffic", force: boolean) {
    const setBusy = kind === "dr" ? setDrBusy : setTrafficBusy;
    setBusy(force ? "check" : "reuse");
    setError("");
    setNote("");
    try {
      const res =
        kind === "dr"
          ? await checkVendorDrFree(vendor, undefined, { force })
          : await checkVendorTraffic(vendor, undefined, { force });
      setNote(describe(res));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
          {fmt(own)} <span className="text-xs text-muted-foreground">· {checkedAtLabel(ownAt)}</span>
        </div>
      );
    }
    if (cached?.value != null && cached.checkedAt != null) {
      return (
        <div className="text-sm">
          {fmt(cached.value)}{" "}
          <span className="text-xs text-muted-foreground">· {checkedAtLabel(cached.checkedAt)} (shared check)</span>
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
      <div className="space-y-3">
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
          // on "Re-check" alone, where the user asked for it by name.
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

        {/* The only feedback that a check or a reuse completed — announced, not
            just drawn, or it never reaches a screen-reader user at all. */}
        {note && (
          <p role="status" className="text-xs text-emerald-700">
            {note}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-amber-700">
            {error}
          </p>
        )}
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
  }

  async function saveNotes() {
    await flushNotes();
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
        <div className="border-b px-6 py-4 pr-12">
          {/* Same star as the table's leading column, same component — the two
              entry points are one behaviour, and both are just `status`. */}
          <div className="flex min-w-0 items-center gap-1.5">
            <VendorStarButton vendor={vendor} className="-ml-1 shrink-0" />
            {/* Same keep/kill pair as the table row, so the two surfaces offer
                the same two decisions in the same order. */}
            <VendorRejectButton vendor={vendor} className="shrink-0" />
            {/* An IDN reads as its name, not its punycode wire form. */}
            <h3 className="truncate text-base font-semibold">{unicodeHost(vendor.domain)}</h3>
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

          {/* Keyed by vendor: its busy spinner and its "10 units spent" note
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
              onChange={(e) => {
                setNotes(e.target.value);
                if (draft.current?.id === vendor.id) draft.current.text = e.target.value;
              }}
              onBlur={() => void saveNotes()}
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
