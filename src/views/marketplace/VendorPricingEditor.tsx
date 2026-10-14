// ---------------------------------------------------------------------------
// Link Marketplace — manual pricing entry for the vendor detail sheet.
//
// The Pricing section was read-only, which left a real gap: LinkDetective has
// no price for ~11k of these domains, and the agency routinely gets one by
// emailing the site directly. That number had nowhere to live, so a negotiated
// price stayed in someone's inbox and the vendor sat in "Needs data" forever.
//
// This writes the SAME minPrice/avgPrice/medianPrice fields the CSV and API
// importers write, on purpose rather than into a parallel "manual price" set:
// every consumer already reads those (vendorNeedsData's pricing gate, the
// Needs-data bucket, the importer's has-pricing skip, the table columns), and
// a second source of truth for "what does a link here cost" is exactly the
// drift this module keeps designing out. The consequence is intended — type a
// price and the vendor leaves the research queue and stops being sent to
// LinkDetective, because both of those questions really are answered now.
// ---------------------------------------------------------------------------

import * as React from "react";
import { db } from "@/lib/db";
import type { LinkVendor } from "@/lib/marketplace/types";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Note } from "@/components/ui/note";

/** Which numeric fields this editor owns. Kept narrow: DR/traffic have their own provenance rules (import vs live) and don't belong here. */
const FIELDS = [
  { key: "minPrice", label: "Min price", hint: "What you would actually pay" },
  { key: "avgPrice", label: "Avg price", hint: "" },
  { key: "medianPrice", label: "Median price", hint: "" },
  { key: "sellersCount", label: "Sellers", hint: "How many sellers offer it" },
] as const;

type FieldKey = (typeof FIELDS)[number]["key"];

/**
 * "" clears the field back to undefined rather than writing 0.
 *
 * This distinction is load-bearing, not pedantry: `undefined` means "we don't
 * know what this costs" and puts the vendor back in the research queue, while
 * `0` is a real, meaningful price (a free/swap placement) that must NOT read as
 * missing. Everything downstream tests `== null`, so writing 0 for a cleared
 * box would silently mark an unpriced vendor as priced and hide it from the
 * queue it belongs in.
 */
function parseEntry(raw: string): { ok: true; value: number | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/[$,\s]/g, "");
  if (trimmed === "") return { ok: true, value: undefined };
  const n = Number(trimmed);
  if (Number.isNaN(n)) return { ok: false, error: "Type a number, like 150" };
  if (n < 0) return { ok: false, error: "Type a number that is 0 or more" };
  return { ok: true, value: n };
}

function display(v: number | undefined): string {
  return v == null ? "" : String(v);
}

export function VendorPricingEditor({ vendor }: { vendor: LinkVendor }) {
  // Local draft so typing isn't fighting the live Dexie query re-rendering the
  // sheet on every keystroke's write. Re-seeded when the vendor changes, or
  // when a value changes underneath us (an import touching this row).
  const [draft, setDraft] = React.useState<Record<string, string>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saved, setSaved] = React.useState(false);
  // The raw reason behind a "Couldn't save", for the tooltip only.
  const [failed, setFailed] = React.useState<Record<string, string>>({});

  const signature = FIELDS.map((f) => display(vendor[f.key])).join("|");
  React.useEffect(() => {
    setDraft(Object.fromEntries(FIELDS.map((f) => [f.key, display(vendor[f.key])])));
    setErrors({});
  }, [vendor.id, signature]);

  // "Saved" clears itself.
  React.useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(id);
  }, [saved]);

  async function commit(key: FieldKey) {
    const parsed = parseEntry(draft[key] ?? "");
    if (!parsed.ok) {
      setErrors((e) => ({ ...e, [key]: parsed.error }));
      return;
    }
    if (parsed.value === vendor[key]) {
      setErrors((e) => ({ ...e, [key]: "" }));
      return; // no-op edit — don't churn updatedAt or the folder-sync for it
    }
    try {
      // Built as a typed Partial<LinkVendor> rather than an inline object
      // literal with a computed key: Dexie's UpdateSpec widens a `[key]:` to a
      // string index signature, which then collides with its own `tags.${n}`
      // path-update typing. Same write either way.
      const patch: Partial<LinkVendor> = { [key]: parsed.value, updatedAt: Date.now() };
      // A price typed here is kept: a LinkDetective re-check (even forced) won't write over it. Cleared back to no price at all, it can be priced again.
      if (key !== "sellersCount") {
        const prices = { minPrice: vendor.minPrice, avgPrice: vendor.avgPrice, medianPrice: vendor.medianPrice, [key]: parsed.value };
        patch.pricesByHand = Object.values(prices).some((n) => n != null);
      }
      const updated = await db.linkVendor.update(vendor.id, patch);
      if (updated === 0) {
        setErrors((e) => ({ ...e, [key]: "This vendor is no longer in the list. Close the sheet and try again." }));
        return;
      }
      setErrors((e) => ({ ...e, [key]: "" }));
      setSaved(true);
    } catch (err) {
      // Never let a failed write look like a successful one — same rule as the
      // star and reject buttons.
      // The reason stays in the tooltip (the box says what to do).
      setFailed((f) => ({ ...f, [key]: err instanceof Error ? err.message : String(err) }));
      setErrors((e) => ({ ...e, [key]: "Couldn't save that. Try again." }));
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            help={f.hint || undefined}
            error={errors[f.key] ? <span title={failed[f.key]}>{errors[f.key]}</span> : undefined}
          >
            <Input
              id={`price-${f.key}-${vendor.id}`}
              value={draft[f.key] ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
              onBlur={() => void commit(f.key)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commit(f.key);
                  (e.target as HTMLInputElement).blur();
                }
                if (e.key === "Escape") {
                  // Abandon the edit rather than committing a half-typed number.
                  setDraft((d) => ({ ...d, [f.key]: display(vendor[f.key]) }));
                  setErrors((er) => ({ ...er, [f.key]: "" }));
                  (e.target as HTMLInputElement).blur();
                }
              }}
              inputMode="decimal"
              placeholder="—"
              aria-invalid={errors[f.key] ? true : undefined}
              className="tabular-nums"
            />
          </Field>
        ))}
      </div>
      {saved && <Note tone="good">Saved.</Note>}
      <p className="text-xs text-muted-foreground">Saves when you click away. Clear a box to say there is no price.</p>
    </div>
  );
}
