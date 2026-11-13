// Report brand: whose name a client's reports carry (docs/REPORT-BRAND.md). The compact "Brand" select in the Reports top bar, the add/edit-agency form,
// and the note for an approved report drawn in another brand. The agencies list and the per-client table live in Reports → Settings (Settings.tsx).
// Shop Positioner is built in and is the default; a custom agency
// (name, logo, website, one accent colour) is added once and chosen for any client. An agency is hidden, never deleted.
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ImagePlus, Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { flushSync } from "@/lib/vault";
import { DEFAULT_ACCENT, MAX_AGENCY_NAME, SP_BRAND, agencyProblem, choiceOf, type ReportAgency } from "@/lib/report/brand/brands";
import { saveAgency, setClientBrand } from "@/lib/report/brand/agenciesDb";
import { LogoError, logoFromFile } from "@/lib/report/brand/logoFile";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";

const SETTINGS = "__settings";

/** The brand one client's reports carry now, and the agencies it can pick from. `value` is "sp" or an agency id. */
export function useBrandChoice(clientId: string | null) {
  const project = useLiveQuery(() => (clientId ? db.project.get(clientId) : undefined), [clientId]);
  const agencies = useLiveQuery(() => db.reportAgency.toArray(), []);
  if (!agencies || (clientId && !project)) return null;
  const choice = choiceOf(project);
  const value = choice.kind === "agency" && agencies.some((a) => a.id === choice.agencyId) ? choice.agencyId : "sp";
  const current = agencies.find((a) => a.id === value);
  return { value, agencies, name: current?.name ?? SP_BRAND.name };
}

/** The options of a brand select: Shop Positioner, the agencies in play (a hidden one stays for a client already using it), alphabetical. */
export function BrandOptions({ agencies, value }: { agencies: readonly ReportAgency[]; value: string }) {
  const options = agencies.filter((a) => !a.hidden || a.id === value).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <option value="sp">{SP_BRAND.name}</option>
      {options.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
          {a.hidden ? " (hidden)" : ""}
        </option>
      ))}
    </>
  );
}

/** Save a client's brand and send it to the server (it draws the reports from its own copy of the vault). Resolves to a plain sentence when the server hasn't it yet. */
export async function chooseBrand(clientId: string, v: string): Promise<string | null> {
  await setClientBrand(clientId, v === "sp" ? { kind: "sp" } : { kind: "agency", agencyId: v });
  return (await flushSync()) ? null : "Saved on this device, but it hasn't reached the server yet. Open the report again in a few seconds.";
}

/**
 * The brand of the open client, as a compact select in the top bar beside the month (Reports → Monthly, Since we started, Year in review).
 * It sets this client's brand. "Manage in Settings →" opens Reports → Settings, where agencies are added and edited.
 */
export function BrandSelect({ clientId, onChanged, onSettings, mayChange }: { clientId: string | null; onChanged: () => void | Promise<void>; onSettings: () => void; mayChange?: () => boolean }) {
  const brand = useBrandChoice(clientId);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  async function choose(v: string) {
    if (v === SETTINGS) return onSettings();
    if (!clientId || (mayChange && !mayChange())) return;
    setBusy(true);
    setErr(null);
    try {
      setErr(await chooseBrand(clientId, v));
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the choice.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-w-0">
      <Field label="Brand" help={err ? undefined : !clientId ? "Open a client to set its brand." : undefined} error={err}>
        <Select value={brand?.value ?? "sp"} disabled={busy || !clientId || !brand} onChange={(e) => void choose(e.target.value)} className="w-56" title="Whose name, logo and colour this client's reports carry">
          <BrandOptions agencies={brand?.agencies ?? []} value={brand?.value ?? "sp"} />
          <option value={SETTINGS}>Manage in Settings →</option>
        </Select>
      </Field>
    </div>
  );
}

/** The note under a report: an approved report keeps the brand it was approved with, and that can differ from the one chosen now. */
export function BrandDiffNote({ clientId, shown }: { clientId: string; shown?: { kind: string; name: string } | null }) {
  const brand = useBrandChoice(clientId);
  if (!brand || !shown || shown.name === brand.name) return null;
  return <Note tone="info">The report below is drawn for {shown.name}: an approved report stays as it was approved. A new draft uses the brand chosen at the top ({brand.name}).</Note>;
}

export function AgencyDialog({ agency, onClose, onSaved }: { agency: ReportAgency | null; onClose: () => void; onSaved: (a: ReportAgency) => void | Promise<void> }) {
  const [name, setName] = React.useState(agency?.name ?? "");
  const [website, setWebsite] = React.useState(agency?.website ?? "");
  const [accent, setAccent] = React.useState(agency?.accent ?? DEFAULT_ACCENT);
  const [logo, setLogo] = React.useState<string | undefined>(agency?.logo);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const file = React.useRef<HTMLInputElement>(null);
  const problem = name.trim() ? agencyProblem({ name, accent }) : null;

  async function pick(f: File | undefined) {
    if (!f) return;
    setError(null);
    try {
      setLogo(await logoFromFile(f));
    } catch (e) {
      setError(e instanceof LogoError ? e.message : "That picture could not be used.");
    }
  }
  async function save() {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveAgency({ ...(agency ? { id: agency.id } : {}), name, website, accent, logo: logo ?? "" });
      await onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the agency.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{agency ? `Edit ${agency.name}` : "Add an agency"}</DialogTitle>
          <DialogDescription>Its name, logo and website go on the cover, the top of every page and the footer of its clients' reports, with this colour. The Shop Positioner name, logo and fonts are not used.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Agency name" required error={problem}>
            <Input value={name} maxLength={MAX_AGENCY_NAME} onChange={(e) => setName(e.target.value)} placeholder="Acme Marketing" autoFocus />
          </Field>
          <Field label="Website" help="Printed in the footer, for example acmemarketing.com.">
            <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="acmemarketing.com" inputMode="url" />
          </Field>
          <Field label="Accent colour" help="The one colour of the report: headings, rules and highlights.">
            <div className="flex items-center gap-2">
              <input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} className="h-9 w-12 cursor-pointer rounded-md border border-input bg-card p-1" aria-label="Pick the accent colour" />
              <Input value={accent} onChange={(e) => setAccent(e.target.value)} className="w-32 font-mono" aria-label="Accent colour as a hex code" />
              <Button type="button" variant="ghost" size="sm" onClick={() => setAccent(DEFAULT_ACCENT)}>
                RankLens colour
              </Button>
            </div>
          </Field>
          <Field label="Logo" help="A png, jpeg, webp or gif. It is made small and kept with the agency.">
            <div className="flex flex-wrap items-center gap-3">
              {logo ? <img src={logo} alt="The logo as it will print" className="h-12 max-w-[12rem] rounded-md border bg-white object-contain p-1" /> : <span className="text-sm text-muted-foreground">No logo: the name is printed instead.</span>}
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} aria-label="Choose a logo file" />
              <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}>
                <ImagePlus aria-hidden /> {logo ? "Change logo" : "Upload logo"}
              </Button>
              {logo && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setLogo(undefined)}>
                  Remove logo
                </Button>
              )}
            </div>
          </Field>
          {error && <Note tone="warning">{error}</Note>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving || !name.trim() || !!problem} onClick={() => void save()}>
            {saving && <Loader2 className="animate-spin" aria-hidden />}
            {agency ? "Save" : "Add and use it"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
