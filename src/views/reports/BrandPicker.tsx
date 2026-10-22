// Report brand: whose name a client's reports carry (docs/REPORT-BRAND.md). Shop Positioner is built in and is the default; a custom agency
// (name, logo, website, one accent colour) is added once and chosen for any client. An agency is hidden, never deleted.
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Eye, EyeOff, ImagePlus, Loader2, Pencil, Plus } from "lucide-react";
import { db } from "@/lib/db";
import { flushSync } from "@/lib/vault";
import { DEFAULT_ACCENT, MAX_AGENCY_NAME, SP_BRAND, agencyProblem, choiceOf, type ReportAgency } from "@/lib/report/brand/brands";
import { saveAgency, setAgencyHidden, setClientBrand } from "@/lib/report/brand/agenciesDb";
import { LogoError, logoFromFile } from "@/lib/report/brand/logoFile";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";

const ADD = "__add";

/** The brand picker for one client, shown above a report. `shown` is the brand the report on screen carries (an approved report keeps its own). */
export function BrandPicker({ clientId, shown, onChanged }: { clientId: string; shown?: { kind: string; name: string } | null; onChanged: () => void | Promise<void> }) {
  const project = useLiveQuery(() => db.project.get(clientId), [clientId]);
  const agencies = useLiveQuery(() => db.reportAgency.toArray(), []);
  const [adding, setAdding] = React.useState<ReportAgency | "new" | null>(null);
  const [managing, setManaging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  if (!project || !agencies) return null;
  const choice = choiceOf(project);
  const value = choice.kind === "agency" && agencies.some((a) => a.id === choice.agencyId) ? choice.agencyId : "sp";
  const current = agencies.find((a) => a.id === value);
  const options = agencies.filter((a) => !a.hidden || a.id === value).sort((a, b) => a.name.localeCompare(b.name));

  async function choose(v: string) {
    if (v === ADD) return setAdding("new");
    setBusy(true);
    setErr(null);
    try {
      await setClientBrand(clientId, v === "sp" ? { kind: "sp" } : { kind: "agency", agencyId: v });
      // The server draws the report from its own copy of the vault: send this change there first.
      if (!(await flushSync())) setErr("Saved on this device, but it hasn't reached the server yet. Open the report again in a few seconds.");
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the choice.");
    } finally {
      setBusy(false);
    }
  }
  const differs = shown && shown.name !== (current?.name ?? SP_BRAND.name);
  return (
    <Card className="space-y-2 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Report brand" help="Whose name, logo and colour this client's reports carry.">
          <Select value={value} disabled={busy} onChange={(e) => void choose(e.target.value)}>
            <option value="sp">{SP_BRAND.name}</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.hidden ? " (hidden)" : ""}
              </option>
            ))}
            <option value={ADD}>Add an agency…</option>
          </Select>
        </Field>
        {busy && <Loader2 className="mb-2 h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" />}
        <Button variant="ghost" size="sm" className="mb-0.5" onClick={() => setManaging(true)}>
          Manage agencies
        </Button>
      </div>
      {differs && <Note tone="info">The report below is drawn for {shown!.name}: an approved report stays as it was approved. A new draft uses the brand chosen above.</Note>}
      {err && <p className="text-xs text-bad" role="alert">{err}</p>}
      {adding && (
        <AgencyDialog
          agency={adding === "new" ? null : adding}
          onClose={() => setAdding(null)}
          onSaved={async (a) => {
            setAdding(null);
            await choose(a.id);
          }}
        />
      )}
      {managing && <ManageDialog agencies={agencies} onClose={() => setManaging(false)} onEdit={(a) => (setManaging(false), setAdding(a))} onAdd={() => (setManaging(false), setAdding("new"))} />}
    </Card>
  );
}

function ManageDialog({ agencies, onClose, onEdit, onAdd }: { agencies: ReportAgency[]; onClose: () => void; onEdit: (a: ReportAgency) => void; onAdd: () => void }) {
  const list = [...agencies].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Agencies</DialogTitle>
          <DialogDescription>An agency's name, logo, website and colour go on its clients' reports. Hiding one takes it out of the picker; nothing is deleted.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-md border">
          <li className="flex min-h-11 items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className="font-medium">{SP_BRAND.name}</span>
            <span className="text-xs text-muted-foreground">Built in, can't be edited</span>
          </li>
          {list.map((a) => (
            <li key={a.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-4 w-4 shrink-0 rounded-sm border" style={{ background: a.accent || DEFAULT_ACCENT }} aria-hidden />
                <span className={a.hidden ? "truncate text-muted-foreground" : "truncate font-medium"}>{a.name}</span>
                {a.hidden && <span className="text-xs text-muted-foreground">hidden</span>}
              </span>
              <span className="flex gap-1">
                <Button variant="ghost" size="xs" onClick={() => onEdit(a)}>
                  <Pencil aria-hidden /> Edit
                </Button>
                <Button variant="ghost" size="xs" onClick={() => void setAgencyHidden(a.id, !a.hidden)} title={a.hidden ? "Show it in the picker again" : "Take it out of the picker. Nothing is deleted."}>
                  {a.hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />} {a.hidden ? "Show" : "Hide"}
                </Button>
              </span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onAdd}>
            <Plus aria-hidden /> Add an agency…
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AgencyDialog({ agency, onClose, onSaved }: { agency: ReportAgency | null; onClose: () => void; onSaved: (a: ReportAgency) => void | Promise<void> }) {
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
