// An opened Work Plan row: the details, where the work came from and why, what to say about it after it is done, and the controls
// that are rarely needed (move to another month, due day, drop, the redirect test). Kept off the row so the row stays quiet.

import * as React from "react";
import { DidItWork } from "@/views/work/DidItWork";
import { Button } from "@/components/ui/button";
import { ClaudeBadge, EvidenceLine } from "@/components/Provenance";
import { lineProblem, proofText } from "@/lib/report/evidence";
import { safeHref } from "@/lib/safeHref";
import { whyLine, lastDayOfMonth } from "@/lib/work/board";
import { horizonMonths, monthLabel } from "@/lib/work/store";
import { kindLabel, type WorkItem } from "@/lib/work/types";
import { shortDay } from "@/views/workplan/parts";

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
      if (!r.ok) setErr((await r.json().catch(() => null))?.message ?? `HTTP ${r.status}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="min-w-0 basis-full text-xs text-muted-foreground [overflow-wrap:anywhere]">
      <span className="font-medium text-foreground">Redirect test:</span> {item.check!.from} → {item.check!.to}.{" "}
      {last ? <span className={last.ok ? "text-emerald-700" : "text-amber-700"}>{last.ok ? "Works" : "Not yet"}: {last.detail}.</span> : "Not tested yet."}{" "}
      <button type="button" className="underline-offset-2 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void now()}>
        {busy ? "Testing…" : "Test now"}
      </button>
      {err && <span className="ml-1 text-rose-600">{err}</span>}
    </span>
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
    <div className="flex flex-col gap-1">
      <label htmlFor={`cl-${item.id}`} className="text-xs font-medium text-muted-foreground">
        What the client reads about this (their report)
      </label>
      <div className="flex items-start gap-2">
        <input id={`cl-${item.id}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="One plain sentence a shop owner understands" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" />
        {dirty && (
          <Button size="sm" disabled={!!problem} onClick={() => void onUpdate(item.id, { clientLine: text.trim() })}>
            {text.trim() ? "Save" : "Use the standard wording"}
          </Button>
        )}
      </div>
      {problem && <p className="text-[11px] text-rose-600">{problem}</p>}
    </div>
  );
}

/** "What changed after this", the observation the owner types about a finished item. */
export function ObservedEditor({ item, onUpdate }: { item: WorkItem; onUpdate: UpdateWork }) {
  const [observed, setObserved] = React.useState(item.observed ?? "");
  React.useEffect(() => setObserved(item.observed ?? ""), [item.observed]);
  const dirty = observed !== (item.observed ?? "");
  return (
    <div className="flex items-end gap-2">
      <div className="flex flex-1 flex-col gap-1">
        <label htmlFor={`obs-${item.id}`} className="text-xs font-medium text-muted-foreground">
          What changed after this
        </label>
        <input id={`obs-${item.id}`} value={observed} onChange={(e) => setObserved(e.target.value)} placeholder="e.g. moved 8 → 4 over two weeks, GMB calls up" className="h-8 w-full rounded-md border bg-background px-2 text-sm" />
      </div>
      {dirty && (
        <Button size="sm" onClick={() => void onUpdate(item.id, { observed })}>
          Save
        </Button>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

export function WorkDetail({
  item,
  onUpdate,
  origin,
}: {
  item: WorkItem;
  onUpdate: UpdateWork;
  /** Where it came from (a playbook or a planned link), with the click that opens it. */
  origin?: { label: string; open: () => void } | null;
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
    <div className="grid gap-4 border-t bg-muted/20 px-3 py-3 text-sm lg:grid-cols-2" data-testid="work-detail">
      <Section title="Details">
        <p className="text-xs text-muted-foreground">
          {kindLabel(item.kind)}
          {item.createdAt ? ` · added ${shortDay(new Date(item.createdAt).toISOString().slice(0, 10), String(new Date().getFullYear()))}` : ""} <ClaudeBadge row={item} className="ml-1" />
        </p>
        {item.notes ? <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{item.notes}</p> : <p className="text-xs text-muted-foreground">No notes.</p>}
        {pageHref && (
          <a href={pageHref} target="_blank" rel="noreferrer" className="block truncate text-xs text-primary hover:underline">
            {item.subjectValue}
          </a>
        )}
        {origin && (
          <button className="block max-w-full truncate text-xs text-primary hover:underline" onClick={origin.open} title={origin.label}>
            {origin.label}
          </button>
        )}
      </Section>

      <Section title="Evidence & source">
        {why.text ? <p className="text-sm [overflow-wrap:anywhere]">{why.text}</p> : <p className="text-xs text-muted-foreground">No reason recorded.</p>}
        {(why.source || why.date) && (
          <p className="text-xs text-muted-foreground">
            Source: {why.source ?? "—"}
            {why.date ? ` · ${shortDay(why.date, String(new Date().getFullYear()))}` : ""}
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
          <p className="text-xs text-emerald-700 dark:text-emerald-300">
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
          {done && <DidItWork item={item} />}
        </Section>
      )}

      <Section title="Change">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`mv-${item.id}`} className="text-xs font-medium text-muted-foreground">
              Month
            </label>
            <select id={`mv-${item.id}`} value={item.plannedFor ?? months[0]} onChange={(e) => void run({ plannedFor: e.target.value })} className="h-8 rounded-md border bg-background px-2 text-sm">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </div>
          {item.plannedFor && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`due-${item.id}`} className="text-xs font-medium text-muted-foreground">
                Due day (optional)
              </label>
              <div className="flex items-center gap-1">
                <input
                  id={`due-${item.id}`}
                  type="date"
                  value={item.dueOn ?? ""}
                  min={`${item.plannedFor}-01`}
                  max={lastDayOfMonth(item.plannedFor)}
                  onChange={(e) => void run({ dueOn: e.target.value || undefined })}
                  className="h-8 rounded-md border bg-background px-2 text-sm"
                />
                {item.dueOn && (
                  <Button size="sm" variant="ghost" onClick={() => void run({ dueOn: undefined })}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
          )}
          {done ? (
            <Button size="sm" variant="outline" onClick={() => void run({ status: "doing" })}>
              Reopen
            </Button>
          ) : item.status === "dropped" ? (
            <Button size="sm" variant="outline" onClick={() => void run({ status: "planned" })}>
              Restore
            </Button>
          ) : (
            <Button size="sm" variant="outline" title="Drop: moves it to the Dropped group (kept, can be restored)" onClick={() => void run({ status: "dropped" })}>
              Drop
            </Button>
          )}
        </div>
        {err && <p className="text-[11px] text-rose-600">{err}</p>}
        {done && <p className="text-[11px] text-muted-foreground">Done on {item.doneOn ? shortDay(item.doneOn, String(new Date().getFullYear())) : "—"}.</p>}
      </Section>
    </div>
  );
}
