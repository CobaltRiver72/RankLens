// ---------------------------------------------------------------------------
// The report editor's "What goes in" part: the SAME selection model Claude writes through the MCP (src/lib/report/selection.ts), as a form. Per section: which items are shown,
// the comparison, and for the rankings each search's OWN before and after day (only days a check exists for) and for the map grid each keyword's OWN before and after scan
// (the same grid, or the server refuses and says why); your own intro text. Then chart blocks, and templates. Every save goes to the server, which checks it again; the report
// below the panel redraws from what was saved (the live preview). An approved report is locked: this panel is not shown for one.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { gridLayoutWords, gridMismatch, normKey, type GridOption, type RankOption } from "@/lib/report/selection";
import { emptyForm, formOf, patchFromForm, type SectionForm } from "@/lib/report/selectionForm";
import { MAX_INTRO } from "@/lib/report/selection";
import { METRICS, METRIC_IDS } from "@/lib/report/kpi";
import { clientTextProblem } from "@/lib/report/custom";
import { reportTemplateApply, reportTemplateSave, reportTemplates, type LayoutSelection, type ReportLayout, type TemplateRow } from "@/lib/reports/client";
import type { DraftPatch } from "@/lib/report/custom";
import { Button } from "@/components/ui/button";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, type Failure } from "@/views/reports/parts";

const shortDay = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`);
  return `${x.getUTCDate()} ${x.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })} ${x.getUTCFullYear()}`;
};
const posWord = (n: number | null) => (n == null ? "not showing" : `place ${n}`);

/** One keyword's before and after pickers (days with a check, or scans of one grid). */
function Pair({ label, before, after, options, onChange, note }: { label: string; before: string; after: string; options: { value: string; text: string }[]; onChange: (p: { before: string; after: string }) => void; note?: string | null }) {
  const pick = (v: string, set: (x: string) => void, aria: string) => (
    <Select size="sm" value={v} aria-label={`${label}: ${aria}`} onChange={(e) => set(e.target.value)}>
      <option value="">The built choice</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.text}
        </option>
      ))}
    </Select>
  );
  return (
    <div className="grid grid-cols-[1fr_1fr] gap-2 max-sm:grid-cols-1">
      <Field label={`${label}: before`}>{pick(before, (x) => onChange({ before: x, after }), "before")}</Field>
      <Field label={`${label}: after`}>{pick(after, (x) => onChange({ before, after: x }), "after")}</Field>
      {note && (
        <p className="col-span-full text-xs text-bad" role="alert">
          {note}
        </p>
      )}
    </div>
  );
}

function SectionChoices({ s, heading, busy, onSave }: { s: LayoutSelection; heading: string; busy: boolean; onSave: (patch: Record<string, unknown>) => void }) {
  const [f, setF] = React.useState<SectionForm>(() => formOf(s.draft));
  React.useEffect(() => setF(formOf(s.draft)), [JSON.stringify(s.draft)]); // eslint-disable-line react-hooks/exhaustive-deps
  const can = (k: string) => k !== "devices" && s.supports.includes(k);
  const patch = patchFromForm(s.draft, f);
  const introBad = f.intro.trim() ? clientTextProblem(f.intro.trim(), { label: "The intro", max: MAX_INTRO }) : null;
  const avail = s.available ?? {};
  const rank = (avail.keywords as RankOption[] | undefined)?.filter((k) => typeof k === "object") ?? [];
  const scans = avail.scans ?? [];
  const strings = (avail.keywords as string[] | undefined)?.filter((k) => typeof k === "string") ?? avail.platforms ?? [];
  const listItems = (avail.items ?? []).map((i) => (typeof i === "string" ? { id: i, text: i } : { id: i.id, text: i.line }));
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const setItem = (key: string, p: { before: string; after: string }) => setF((x) => ({ ...x, items: { ...x.items, [normKey(key)]: p } }));
  const byKeyword = new Map<string, GridOption[]>();
  for (const g of scans) byKeyword.set(g.keyword, [...(byKeyword.get(g.keyword) ?? []), g]);
  const scanText = (g: GridOption) => `${shortDay(g.day)} · ${g.size}×${g.size}, ${g.spacingMiles} mi${g.source === "manual" || g.source === "schedule" || g.source === "claude" ? "" : `, ${g.source} import`}${g.shareTop3 != null ? ` · top 3 at ${g.shareTop3}%` : ""}`;
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {heading}
        {s.draft || s.clientDefault ? <span className="ml-2 text-xs text-muted-foreground">(choices set)</span> : null}
      </summary>
      <div className="mt-3 space-y-3">
        {(can("limit") || can("compare") || can("devices") || can("size")) && (
          <div className="flex flex-wrap items-end gap-3">
            {can("compare") && (
              <Field label="Compare with">
                <Select size="sm" value={f.compareVs} onChange={(e) => setF((x) => ({ ...x, compareVs: e.target.value as SectionForm["compareVs"] }))}>
                  <option value="">The built choice (the month before)</option>
                  <option value="previous-month">The month before</option>
                  <option value="start">Where the work began</option>
                  <option value="year-ago">A year ago</option>
                </Select>
              </Field>
            )}
            {can("limit") && (
              <Field label="Show at most">
                <Input className="w-20" inputMode="numeric" value={f.limit} onChange={(e) => setF((x) => ({ ...x, limit: e.target.value }))} />
              </Field>
            )}
            {can("size") && (
              <Field label="Picture size">
                <Select size="sm" value={f.size} onChange={(e) => setF((x) => ({ ...x, size: e.target.value as SectionForm["size"] }))}>
                  <option value="">Medium (built)</option>
                  <option value="small">Small</option>
                  <option value="large">Large</option>
                </Select>
              </Field>
            )}
            {can("devices") && (
              <div className="flex gap-3">
                <CheckRow checked={f.devices.length === 0 || f.devices.includes("desktop")} onChange={(on) => setF((x) => ({ ...x, devices: on ? (x.devices.includes("mobile") ? ["desktop", "mobile"] : x.devices.length ? ["desktop"] : []) : ["mobile"] }))} label="Computer" />
                <CheckRow checked={f.devices.length === 0 || f.devices.includes("mobile")} onChange={(on) => setF((x) => ({ ...x, devices: on ? (x.devices.includes("desktop") ? ["desktop", "mobile"] : []) : ["desktop"] }))} label="Phone" />
              </div>
            )}
          </div>
        )}
        {s.section === "rankings" && rank.length > 0 && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Each search can have its own before and after day. Only days a check was made are listed. A search with no choice keeps the built pair; the report then prints each row's own two days.</p>
            {rank.map((k) => {
              const it = f.items[normKey(k.keyword)] ?? { before: "", after: "" };
              const options = k.days.map((d) => ({ value: d.day, text: `${shortDay(d.day)} · Google ${posWord(d.google)}${d.map != null ? `, map ${d.map}` : ""}` }));
              const order = it.before && it.after && it.before >= it.after ? "The before day must be earlier than the after day." : null;
              return (
                <div key={k.keyword} className="space-y-1 border-t pt-2">
                  <CheckRow checked={!f.exclude.map(normKey).includes(normKey(k.keyword))} onChange={() => setF((x) => ({ ...x, exclude: toggle(x.exclude, k.keyword) }))} label={k.keyword} help={k.location ?? undefined} />
                  <Pair label={k.keyword} before={it.before} after={it.after} options={options} onChange={(p) => setItem(k.keyword, p)} note={order} />
                </div>
              );
            })}
          </div>
        )}
        {s.section === "mapGrid" && byKeyword.size > 0 && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Pick each keyword's before and after scan. A before and an after must be the same grid (size, spacing and source), so the spots line up; a different grid is refused.</p>
            {[...byKeyword.entries()].map(([kw, list]) => {
              const it = f.items[normKey(kw)] ?? { before: "", after: "" };
              const b = list.find((g) => g.id === it.before);
              const a = list.find((g) => g.id === it.after);
              const why = b && a ? gridMismatch(b, a) ?? (b.day >= a.day ? "The before scan must be older than the after scan." : null) : null;
              return (
                <div key={kw} className="space-y-1 border-t pt-2">
                  <CheckRow checked={!f.exclude.map(normKey).includes(normKey(kw))} onChange={() => setF((x) => ({ ...x, exclude: toggle(x.exclude, kw) }))} label={kw} />
                  <Pair label={kw} before={it.before} after={it.after} options={list.filter((g) => (g.status === "done" || g.status === "partial") && g.points > 0).map((g) => ({ value: g.id, text: scanText(g) }))} onChange={(p) => setItem(kw, p)} note={why} />
                  {b && !a && <p className="text-xs text-muted-foreground">Before: {gridLayoutWords(b)}. The after scan must be this same grid.</p>}
                </div>
              );
            })}
          </div>
        )}
        {s.section !== "rankings" && s.section !== "mapGrid" && (can("include") || can("exclude")) && (strings.length > 0 || listItems.length > 0) && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Untick what should not be in this report. Nothing is deleted: it is left out.</p>
            {[...strings.map((x) => ({ id: x, text: x })), ...listItems].slice(0, 40).map((i) => (
              <CheckRow key={i.id} checked={!f.exclude.map(normKey).includes(normKey(i.id))} onChange={() => setF((x) => ({ ...x, exclude: toggle(x.exclude, i.id) }))} label={i.text} />
            ))}
          </div>
        )}
        {can("text") && (
          <Field label="Your own intro for this section" help="Replaces the built intro. Leave it empty to use the built one.">
            <Textarea rows={2} value={f.intro} maxLength={MAX_INTRO} onChange={(e) => setF((x) => ({ ...x, intro: e.target.value }))} />
          </Field>
        )}
        {introBad && (
          <p className="text-xs text-bad" role="alert">
            {introBad}
          </p>
        )}
        <div className="flex gap-2">
          <Button disabled={busy || !patch || !!introBad} onClick={() => patch && onSave({ [s.section]: patch })}>
            Save these choices
          </Button>
          {(s.draft || patch) && (
            <Button variant="ghost" disabled={busy} onClick={() => (setF(emptyForm()), s.draft && onSave({ [s.section]: null }))} title="Put this section back to the client's default and the built choices.">
              Back to the built choices
            </Button>
          )}
        </div>
      </div>
    </details>
  );
}

function PublicationChoices({ s, busy, onSave }: {s:LayoutSelection;busy:boolean;onSave:(patch:DraftPatch)=>void}) {
 const [maximum,setMaximum]=React.useState(String(s.effective?.limit||""));
 React.useEffect(()=>setMaximum(String(s.effective?.limit||"")),[s.effective?.limit]);
 const campaigns=s.available?.publications??[],effective=s.effective??{},included=new Set(effective.include??[]),excluded=new Set(effective.exclude??[]);
 const rawSelected=(s.available?.selected??[]).flatMap(c=>c.placements.map(p=>({url:p.url,outlet:p.outlet})));
 const selected=(s.available?.selectedOrder??rawSelected.map(p=>p.url)).flatMap(url=>{const p=rawSelected.find(x=>x.url===url);return p?[p]:[];});
 const update=(id:string,on:boolean,parent?:string)=>{const include=new Set(included),exclude=new Set(excluded);if(on){if(include.size)include.add(id);exclude.delete(id);if(parent)exclude.delete(parent);}else{include.delete(id);exclude.add(id);}onSave({selection:{pr:{include:[...include],exclude:[...exclude]}}});};
 const move=(at:number,delta:number)=>{const order=selected.map(p=>p.url),next=at+delta;if(next<0||next>=order.length)return;[order[at],order[next]]=[order[next],order[at]];onSave({selection:{pr:{pin:order}}});};
 if(!campaigns.length)return null;
 return <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">Press release highlights</summary>
  <p className="mt-2 text-xs text-muted-foreground">All saved eligible publications appear automatically, including other campaigns. Choose outlets and change their order; each keeps its campaign month.</p>
  <div className="mt-3"><Field label="Maximum outlets (optional)"><Input type="number" min="1" step="1" disabled={busy} value={maximum} placeholder="Show all" onChange={e=>setMaximum(e.target.value)} onBlur={()=>{const n=Number(maximum);if(!maximum)onSave({selection:{pr:{limit:0}}});else if(Number.isSafeInteger(n)&&n>0)onSave({selection:{pr:{limit:n}}});else setMaximum(String(effective.limit||""));}} /></Field><Button className="mt-2" size="sm" variant="outline" disabled={busy} onClick={()=>onSave({selection:{pr:{include:[],exclude:[],limit:0}}})}>Show all outlets</Button></div>
  {campaigns.map(c=>{const whole=!excluded.has(c.releaseId)&&(!included.size||included.has(c.releaseId));return <div key={c.releaseId} className="mt-3 space-y-1"><CheckRow checked={whole} disabled={busy} onChange={on=>update(c.releaseId,on)} label={c.headline} help={`Campaign: ${c.campaignMonth}`} />{c.placements.map(p=><div className="ml-5 space-y-1" key={p.url}><CheckRow checked={!excluded.has(c.releaseId)&&!excluded.has(p.url)&&(whole||included.has(p.url))} disabled={busy} onChange={on=>update(p.url,on,c.releaseId)} label={p.outlet} help={p.url} /><Field label="Outlet logo"><Select disabled={busy} value={effective.logos?.[p.url]??''} onChange={e=>onSave({selection:{pr:{logos:{[p.url]:e.target.value||null}}}})}><option value="">Automatic</option><option value="none">Name only</option>{p.logoOptions.map(name=><option value={name} key={name}>{name}</option>)}</Select></Field></div>)}</div>;})}
  {selected.length>1&&<div className="mt-3 space-y-1"><p className="text-xs font-medium">Highlight order</p>{selected.map((p,i)=><div className="flex items-center gap-2" key={p.url}><span className="flex-1 text-xs">{p.outlet}</span><Button size="sm" variant="outline" disabled={busy||i===0} onClick={()=>move(i,-1)}>Up</Button><Button size="sm" variant="outline" disabled={busy||i===selected.length-1} onClick={()=>move(i,1)}>Down</Button></div>)}</div>}
 </details>;
}

export function ChoicesEditor({ layout, busy, onSave }: { layout: ReportLayout; busy: boolean; onSave: (patch: DraftPatch) => void }) {
  const headings = new Map(layout.sections.map((x) => [x.id, x.heading]));
  const shown = layout.selections.filter((s) => s.section !== "pr" && s.present && s.supports.length > 0);
  const publications=layout.selections.find(s=>s.section==="pr");
  const [k, setK] = React.useState({ metric: "share.overall", after: "short", period: "", vs: "previous-month" });
  const afterChoices = [{ id: "short", label: "The short version (first)" }, ...layout.sections.filter(s => s.id !== "note" && s.id !== "glossary").map((s) => ({ id: s.id, label: s.heading || s.id }))];
  return (
    <div className="space-y-3 border-t pt-4">
      <div>
        <p className="text-sm font-medium">What goes in</p>
        <p className="text-xs text-muted-foreground">The choices behind each section: which searches, scans, platforms and items, which days, your own intro. The same choices Claude can make. The report below redraws when you save.</p>
      </div>
      {publications && <PublicationChoices s={publications} busy={busy} onSave={onSave} />}
      {shown.map((s) => (
        <SectionChoices key={s.section} s={s} heading={headings.get(s.section) || s.section} busy={busy} onSave={(selection) => onSave({ selection })} />
      ))}
      {shown.length === 0 && <p className="text-xs text-muted-foreground">This report has no section with choices yet.</p>}
      <div className="space-y-2 rounded-md border p-3">
        <p className="text-sm font-medium">Chart blocks</p>
        <p className="text-xs text-muted-foreground">A KPI card and a small chart for one number, from what is stored (nothing is bought). A month with no reading is said, never drawn as zero.</p>
        {layout.kpis.map((x) => (
          <CheckRow key={x.id} checked={x.on} disabled={busy} onChange={(on) => onSave({ kpis: [{ id: x.id, on }] })} label={x.title ?? METRICS[x.metric]?.label ?? x.metric} help={`${x.metric}, after ${x.after === "short" ? "the short version" : headings.get(x.after) || x.after}`} />
        ))}
        <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
          <Field label="Number">
            <Select size="sm" value={k.metric} onChange={(e) => setK((x) => ({ ...x, metric: e.target.value }))}>
              {METRIC_IDS.map((m) => (
                <option key={m} value={m}>
                  {METRICS[m].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Place it after">
            <Select size="sm" value={k.after} onChange={(e) => setK((x) => ({ ...x, after: e.target.value }))}>
              {afterChoices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Month (empty: this report's month)">
            <Input value={k.period} placeholder="yyyy-mm" onChange={(e) => setK((x) => ({ ...x, period: e.target.value }))} />
          </Field>
          <Field label="Compare with">
            <Select size="sm" value={k.vs} onChange={(e) => setK((x) => ({ ...x, vs: e.target.value }))}>
              <option value="previous-month">The month before</option>
              <option value="year-ago">A year ago</option>
            </Select>
          </Field>
        </div>
        <Button variant="outline" disabled={busy || (!!k.period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(k.period))} onClick={() => onSave({ kpis: [{ metric: k.metric, after: k.after, ...(k.period ? { period: k.period } : {}), compare: { vs: k.vs } }] })}>
          Add the chart block
        </Button>
      </div>
    </div>
  );
}

/** Templates: apply one to the client's defaults or to this draft, or save what this client and draft have now as a new one. */
export function TemplatesBar({ client, month, layout, onLayout, onChanged }: { client: string; month: string; layout: ReportLayout; onLayout: (l: ReportLayout) => void; onChanged: () => void }) {
  const [list, setList] = React.useState<TemplateRow[] | null>(null);
  const [pick, setPick] = React.useState("");
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<Failure | null>(null);
  const load = React.useCallback(() => void reportTemplates().then((r) => setList(r.templates), () => setList([])), []);
  React.useEffect(load, [load]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr({ say: e instanceof Error ? e.message : "Couldn't do that. Try again in a minute.", raw: "" });
    } finally {
      setBusy(false);
    }
  };
  const apply = (mode: "client" | "draft" | "all-clients") =>
    run(async () => {
      onLayout((await reportTemplateApply(client, month, pick, mode)).layout);
      onChanged();
    });
  const p = layout.preferences;
  const spec = {
    name,
    order: p.order,
    hidden: p.hidden,
    charts: p.charts,
    selection: p.selection,
    settings: p.settings,
    blocks: layout.blocks.filter((b) => b.on).map((b) => ({ title: b.title, text: b.text, after: b.after })),
    kpis: layout.kpis.filter((x) => x.on).map(({ metric, after, period, compare, title, caption }) => ({ metric, after, period, compare, title, caption })),
  };
  return (
    <div className="space-y-2 border-t pt-4">
      <p className="text-sm font-medium">Templates</p>
      <p className="text-xs text-muted-foreground">A named set of section order, what is left out, the choices and the blocks: for example "Detailing shop monthly" or "AI first". Apply one to this client for every month, or to this draft only.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Template">
          <Select size="sm" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{list == null ? "Reading…" : list.length ? "Pick a template…" : "None saved yet"}</option>
            {(list ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="outline" disabled={busy || !pick} onClick={() => void apply("draft")}>
          Apply to this draft
        </Button>
        <Button variant="outline" disabled={busy || !pick} onClick={() => void apply("client")}>
          Use for every month of this client
        </Button>
        <Button variant="outline" disabled={busy || !pick} onClick={() => void apply("all-clients")}>Apply to all clients</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Save what is set now as a template">
          <Input value={name} placeholder="A name, for example AI first" maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button
          variant="outline"
          disabled={busy || !name.trim()}
          onClick={() =>
            void run(async () => {
              await reportTemplateSave(spec);
              setName("");
              load();
            })
          }
        >
          {busy && <Loader2 className="animate-spin" aria-hidden />}Save template
        </Button>
      </div>
      <ErrorNote error={err} />
    </div>
  );
}
