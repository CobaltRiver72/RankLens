import { ReportingPolicy } from "./ReportingPolicy";
import { SharedReportWords } from "./ReportWords";
import { PrefsEditor } from "./Customise";
import { TemplatesBar } from "./Choices";
import { reportLayout, reportPrefsSave, type ReportLayout } from "@/lib/reports/client";
// Reports → Settings: everything about branding and the defaults of a report, in one place. The agencies (add, edit, hide or show; never delete), the default
// "Prepared by", and which brand each client's reports use (many at once). Shop Positioner is built in and can't be edited.
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Eye, EyeOff, Pencil, Plus } from "lucide-react";
import { db } from "@/lib/db";
import { DEFAULT_ACCENT, SP_BRAND, choiceOf, type ReportAgency } from "@/lib/report/brand/brands";
import { setAgencyHidden } from "@/lib/report/brand/agenciesDb";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/field";
import { Section } from "@/components/ui/section";
import { SearchInput } from "@/components/ui/toolbar";
import { AgencyDialog, BrandOptions, chooseBrand } from "@/views/reports/BrandPicker";
import { PreparedByField, usePreparedBy } from "@/views/reports/parts";

export function ReportSettings() {
  return (
    <div className="space-y-6">
      <ReportingPolicy />
      <SharedReportWords />
      <ClientReportDefaults />
      <AgenciesSection />
      <PreparedBySection />
      <ClientBrandsSection />
    </div>
  );
}

function AgenciesSection() {
  const agencies = useLiveQuery(() => db.reportAgency.toArray(), []);
  const [editing, setEditing] = React.useState<ReportAgency | "new" | null>(null);
  const list = [...(agencies ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Section
      title="Agencies"
      description="An agency's name, logo, website and colour go on its clients' reports. Hiding one takes it out of the pickers; nothing is deleted."
      actions={
        <Button variant="outline" onClick={() => setEditing("new")}>
          <Plus aria-hidden /> Add an agency…
        </Button>
      }
    >
      <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-soft" aria-label="Agencies">
        <li className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
          <span className="font-medium">{SP_BRAND.name}</span>
          <span className="text-xs text-muted-foreground">Built in, can't be edited</span>
        </li>
        {list.map((a) => (
          <li key={a.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
            <span className="flex min-w-0 flex-1 items-center gap-3">
              <span className="h-4 w-4 shrink-0 rounded-sm border" style={{ background: a.accent || DEFAULT_ACCENT }} aria-hidden />
              {a.logo && <img src={a.logo} alt="" className="h-7 max-w-[5rem] shrink-0 rounded border bg-white object-contain p-0.5" />}
              <span className="min-w-0">
                <span className={a.hidden ? "block truncate text-muted-foreground" : "block truncate font-medium"}>
                  {a.name}
                  {a.hidden && <span className="ml-2 text-xs font-normal">hidden</span>}
                </span>
                {a.website && <span className="block truncate text-[11px] text-muted-foreground">{a.website}</span>}
              </span>
            </span>
            <span className="flex gap-1">
              <Button variant="ghost" size="xs" onClick={() => setEditing(a)}>
                <Pencil aria-hidden /> Edit
              </Button>
              <Button variant="ghost" size="xs" onClick={() => void setAgencyHidden(a.id, !a.hidden)} title={a.hidden ? "Show it in the pickers again" : "Take it out of the pickers. Nothing is deleted."}>
                {a.hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />} {a.hidden ? "Show" : "Hide"}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {agencies && list.length === 0 && <p className="text-xs text-muted-foreground">No agencies added yet. Every client's reports carry {SP_BRAND.name}.</p>}
      {editing && <AgencyDialog agency={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
    </Section>
  );
}

function PreparedBySection() {
  const [preparedBy, setPrepared] = usePreparedBy();
  return (
    <Section title="Prepared by" description="The name printed on a report when a draft is built. It is kept in this browser.">
      <Card className="p-4">
        <PreparedByField value={preparedBy} onChange={setPrepared} />
      </Card>
    </Section>
  );
}

function ClientBrandsSection() {
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const agencies = useLiveQuery(() => db.reportAgency.toArray(), []);
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  if (!projects || !agencies) return null;
  const clients = projects.filter((p) => !p.trashedAt).sort((a, b) => a.name.localeCompare(b.name));
  const rows = clients.map((p) => {
    const c = choiceOf(p);
    const value = c.kind === "agency" && agencies.some((a) => a.id === c.agencyId) ? c.agencyId : "sp";
    return { id: p.id, name: p.name, value };
  });
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => r.name.toLowerCase().includes(needle)) : rows;
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.value, (counts.get(r.value) ?? 0) + 1);
  const nameOf = (id: string) => (id === "sp" ? SP_BRAND.name : (agencies.find((a) => a.id === id)?.name ?? SP_BRAND.name));
  const summary = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${n} on ${nameOf(id)}`).join(" · ");

  async function set(id: string, v: string) {
    setBusy(id);
    setErrors((e) => ({ ...e, [id]: "" }));
    try {
      const said = await chooseBrand(id, v);
      if (said) setErrors((e) => ({ ...e, [id]: said }));
    } catch (e) {
      setErrors((x) => ({ ...x, [id]: e instanceof Error ? e.message : "Could not save the choice." }));
    } finally {
      setBusy(null);
    }
  }
  return (
    <Section
      title="Which brand each client's reports use"
      description="Shop Positioner unless you pick an agency. A new draft uses the choice; an approved report stays as it was approved."
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <SearchInput value={q} onChange={setQ} placeholder="Find a client…" label="Find a client" />
        {summary && <p className="text-xs text-muted-foreground">{summary}</p>}
      </div>
      {shown.length === 0 ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">{needle ? `No client matches “${q.trim()}”.` : "No clients yet."}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-soft" aria-label="Brand of each client">
          {shown.map((r) => (
            <li key={r.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 basis-40 truncate" title={r.name}>
                {r.name}
              </span>
              <Select value={r.value} disabled={busy === r.id} onChange={(e) => void set(r.id, e.target.value)} className="w-56" aria-label={`Brand for ${r.name}`}>
                <BrandOptions agencies={agencies} value={r.value} />
              </Select>
              {errors[r.id] && (
                <p className="basis-full text-xs text-bad" role="alert">
                  {errors[r.id]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ClientReportDefaults() {
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const [client, setClient] = React.useState("");
  const [layout, setLayout] = React.useState<ReportLayout | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const month = new Date().toLocaleDateString("en-CA").slice(0, 7);
  React.useEffect(() => {
    let active = true;
    setLayout(null); setError("");
    if (client) void reportLayout(client, month).then((l) => { if (active) setLayout(l); }, (e) => { if (active) setError(String(e.message)); });
    return () => { active = false; };
  }, [client, month]);
  return <Section title="Client report settings" description="One place for each client's report and market share. Defaults apply to every SEO client; Phone and Core services are selected until changed.">
    <Select value={client} onChange={(e) => setClient(e.target.value)}><option value="">Choose a client…</option>{(projects ?? []).filter((p) => !p.trashedAt).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
    {error && <p role="alert" className="text-sm text-bad">{error}</p>}
    {layout && <><PrefsEditor layout={layout} busy={busy} onSave={(prefs) => { setBusy("prefs"); setError(""); void reportPrefsSave(client, month, prefs).then((r) => setLayout(r.layout), (e) => setError(String(e.message))).finally(() => setBusy(null)); }} />
      <TemplatesBar client={client} month={month} layout={layout} onLayout={setLayout} onChanged={() => {}} /></>}
  </Section>;
}
