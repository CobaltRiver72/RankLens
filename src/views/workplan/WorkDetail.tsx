// An opened Work Plan row, in a drawer: the details, where the work came from and why, what to say about it after it is done, and the
// controls that are rarely needed (move to another month, due day, drop, the redirect test). Kept off the row so the row stays quiet.

import * as React from "react";
import { DidItWork } from "@/views/work/DidItWork";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { ClaudeBadge, EvidenceLine } from "@/components/Provenance";
import { lineProblem, proofText } from "@/lib/report/evidence";
import { safeHref } from "@/lib/safeHref";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";
import { whyLine, lastDayOfMonth } from "@/lib/work/board";
import { horizonMonths, monthLabel, todayIso } from "@/lib/work/store";
import { AREA_LABEL, kindLabel, type WorkItem } from "@/lib/work/types";

export type UpdateWork = (id: string, patch: Partial<WorkItem>) => Promise<void>;

/** A redirect the owner asked RankLens to prove: what the last test said, and a button to test now. */
export function RedirectCheck({ item }: { item: WorkItem }) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const last = item.check?.lastResult;
  async function now() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/evidence/run?client=${encodeURIComponent(item.projectId)}`, { method: "POST" });
      if (!r.ok) setErr((await r.json().catch(() => null))?.message ?? "The test didn't run. Try again in a minute.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        <span className="font-medium text-foreground">Redirect test:</span> {item.check!.from} → {item.check!.to}.{" "}
        {last ? <span className={last.ok ? "text-good" : "text-warning"}>{last.ok ? "Works" : "Not yet"}: {last.detail}.</span> : "Not tested yet."}
      </p>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void now()}>
        {busy ? "Testing…" : "Test now"}
      </Button>
      {err && <Note tone="bad">{err}</Note>}
    </div>
  );
}

/** The plain line a client reads in their report: editable, and refused if it breaks a hard rule. */
export function ClientLineEditor({ item, onUpdate }: { item: WorkItem; onUpdate: UpdateWork }) {
  const [text, setText] = React.useState(item.clientLine ?? "");
  React.useEffect(() => setText(item.clientLine ?? ""), [item.clientLine]);
  const dirty = text !== (item.clientLine ?? "");
  // An emptied line is allowed: it goes back to the standard wording.
  const problem = dirty && text.trim() ? lineProblem(text) : null;
  return (
    <div className="space-y-2">
      <Field label="What the client reads about this (their report)" error={problem}>
        <Input id={`cl-${item.id}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="One plain sentence a shop owner understands" />
      </Field>
      {dirty && (
        <Button disabled={!!problem} onClick={() => void onUpdate(item.id, { clientLine: text.trim() })}>
          {text.trim() ? "Save" : "Use the standard wording"}
        </Button>
      )}
    </div>
  );
}

/** "What changed after this", the observation the owner types about a finished item. */
export function ObservedEditor({ item, onUpdate }: { item: WorkItem; onUpdate: UpdateWork }) {
  const [observed, setObserved] = React.useState(item.observed ?? "");
  React.useEffect(() => setObserved(item.observed ?? ""), [item.observed]);
  const dirty = observed !== (item.observed ?? "");
  return (
    <div className="space-y-2">
      <Field label="What changed after this">
        <Input id={`obs-${item.id}`} value={observed} onChange={(e) => setObserved(e.target.value)} placeholder="e.g. moved 8 → 4 over two weeks, GMB calls up" />
      </Field>
      {dirty && <Button onClick={() => void onUpdate(item.id, { observed })}>Save</Button>}
    </div>
  );
}

export function WorkDetail({
  item,
  onUpdate,
  origin,
  top,
}: {
  item: WorkItem;
  onUpdate: UpdateWork;
  /** Where it came from (a playbook or a planned link), with the click that opens it. */
  origin?: { label: string; open: () => void } | null;
  /** Something to answer first (the question "Reopen it?"), at the top of the drawer's body. */
  top?: React.ReactNode;
}) {
  const why = whyLine(item);
  const [err, setErr] = React.useState<string | null>(null);
  const run = async (patch: Partial<WorkItem>) => {
    setErr(null);
    try {
      await onUpdate(item.id, patch);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const runFor: UpdateWork = (_id, patch) => run(patch);
  const pageHref = item.subjectKind === "page" || item.subjectKind === "domain" ? safeHref(item.subjectValue) : undefined;
  const months = [...new Set([...(item.plannedFor ? [item.plannedFor] : []), ...horizonMonths(4)])].sort();
  const done = item.status === "done";
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="work-detail">
      <div className="space-y-1 border-b p-4 pr-12">
        <h2 className="text-base font-semibold [overflow-wrap:anywhere]">{item.title}</h2>
        <p className="text-xs text-muted-foreground">
          {AREA_LABEL[item.area]}
          {item.title !== kindLabel(item.kind) ? ` · ${kindLabel(item.kind)}` : ""}
          {item.createdAt ? ` · added ${fmtDateTime(item.createdAt)}` : ""} <ClaudeBadge row={item} className="ml-1" />
        </p>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4 scrollbar-thin">
        {top}
        <Section title="Details">
          {item.notes ? <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{item.notes}</p> : <p className="text-sm text-muted-foreground">No notes.</p>}
          {pageHref && (
            <a href={pageHref} target="_blank" rel="noreferrer" className="block truncate text-sm text-primary hover:underline">
              {item.subjectValue}
            </a>
          )}
          {origin && (
            <button type="button" className="block max-w-full truncate text-sm text-primary hover:underline" onClick={origin.open} title={origin.label}>
              {origin.label}
            </button>
          )}
        </Section>

        <Section title="Evidence and source">
          {why.text ? <p className="text-sm [overflow-wrap:anywhere]">{why.text}</p> : <p className="text-sm text-muted-foreground">No reason recorded.</p>}
          {(why.source || why.date) && (
            <p className="text-xs text-muted-foreground">
              Source: {why.source ?? "—"}
              {why.date ? ` · ${fmtDate(why.date)}` : ""}
            </p>
          )}
          {item.keyword && <p className="text-xs text-muted-foreground">Keyword: {item.keyword}</p>}
          {item.evidenceUrls && item.evidenceUrls.length > 0 && (
            <div className="text-xs">
              <span className="font-medium">Competitor pages:</span>
              <ul className="mt-0.5 space-y-0.5">
                {item.evidenceUrls.slice(0, 6).map((u) => {
                  const h = safeHref(u);
                  return (
                    <li key={u} className="truncate">
                      {h ? (
                        <a href={h} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          {u}
                        </a>
                      ) : (
                        u
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <EvidenceLine evidence={item.evidence} />
          {item.proof && (
            <p className="text-xs text-good">
              <span className="font-medium">Done by evidence:</span> {proofText(item.proof)}
              {item.proof.before || item.proof.after ? ` (${item.proof.before ? `${item.proof.before} → ` : ""}${item.proof.after ?? ""})` : ""}
            </p>
          )}
          {item.check?.kind === "redirect" && item.status !== "done" && <RedirectCheck item={item} />}
        </Section>

        {(done || item.clientLine) && (
          <Section title="After completion">
            {done && <ObservedEditor item={item} onUpdate={runFor} />}
            <ClientLineEditor item={item} onUpdate={runFor} />
            {done && item.doneOn && <DidItWork item={item} />}
          </Section>
        )}

        <Section title="Change">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Month">
              <Select id={`mv-${item.id}`} className="w-full" value={item.plannedFor ?? months[0]} onChange={(e) => void run({ plannedFor: e.target.value })}>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </Select>
            </Field>
            {item.plannedFor && (
              <div className="space-y-2">
                <Field label="Due day (optional)">
                  <Input
                    id={`due-${item.id}`}
                    type="date"
                    value={item.dueOn ?? ""}
                    min={`${item.plannedFor}-01`}
                    max={lastDayOfMonth(item.plannedFor)}
                    onChange={(e) => void run({ dueOn: e.target.value || undefined })}
                  />
                </Field>
                {item.dueOn && (
                  <Button size="sm" variant="ghost" onClick={() => void run({ dueOn: undefined })}>
                    Clear
                  </Button>
                )}
              </div>
            )}
            {done && (
              <Field label="Date done" help={item.doneMonth ? `Completed in ${item.doneMonth}; the day is unknown. Enter a day only if known.` : "Correct the day it was done."}>
                <Input id={`doneon-${item.id}`} type="date" value={item.doneOn ?? ""} max={todayIso()} onChange={(e) => e.target.value && void run({ doneOn: e.target.value })} aria-label={`Date ${item.title} was completed`} />
              </Field>
            )}
            <Field label="Started (month)" help="When the work began, if before it finished. A report then says, for example, October to November 2026.">
              <Input id={`started-${item.id}`} type="month" value={item.startedOn?.slice(0, 7) ?? item.startedMonth ?? ""} onChange={(e) => void run({ startedMonth: e.target.value || undefined, startedOn: undefined })} aria-label={`Month ${item.title} started`} />
            </Field>
            <Field label="Report month" help="Which month's client report shows this work. Empty: the month it was finished.">
              <Input id={`reportmonth-${item.id}`} type="month" value={item.reportMonth ?? ""} onChange={(e) => void run({ reportMonth: e.target.value || undefined })} aria-label={`Report month for ${item.title}`} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={item.reportEligible !== false} onChange={(e) => void run({ reportEligible: e.target.checked ? undefined : false })} />
              Show in the client report
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {done ? (
              <Button variant="outline" onClick={() => void run({ status: "doing" })}>
                Reopen
              </Button>
            ) : item.status === "dropped" ? (
              <Button variant="outline" onClick={() => void run({ status: "planned" })}>
                Restore
              </Button>
            ) : (
              <Button variant="outline" title="Drop: moves it to the Dropped group (kept, can be restored)" onClick={() => void run({ status: "dropped" })}>
                Drop
              </Button>
            )}
          </div>
          {err && <Note tone="bad">{err}</Note>}
        </Section>
      </div>
    </div>
  );
}
