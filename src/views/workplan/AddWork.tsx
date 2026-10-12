// The "Add work" form. Disavow is not offered (the agency never disavows); an old item of that kind still shows its label.

import * as React from "react";
import { Button } from "@/components/ui/button";
import { addWork, horizonMonths, monthKey, monthLabel, todayIso } from "@/lib/work/store";
import { lastDayOfMonth } from "@/lib/work/board";
import { AREA_LABEL, AREA_ORDER, WORK_KINDS, WORK_KIND_BY_KEY } from "@/lib/work/types";

const OFFERED = WORK_KINDS.filter((k) => k.key !== "disavow");

export function AddWork({ projectId, month, onClose }: { projectId: string; month: string; onClose: () => void }) {
  const months = React.useMemo(() => [...new Set([month, ...horizonMonths(3)])].sort(), [month]);
  const [kind, setKind] = React.useState(OFFERED[0].key);
  const [title, setTitle] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [redirFrom, setRedirFrom] = React.useState("");
  const [redirTo, setRedirTo] = React.useState("");
  const [planned, setPlanned] = React.useState(month >= monthKey(new Date()) ? month : monthKey(new Date()));
  const [dueOn, setDueOn] = React.useState("");
  // Logging work already finished is the only route from an empty table to a usable record without waiting a quarter, and the date
  // has to be the day it actually happened, not the day it got typed in.
  const [alreadyDone, setAlreadyDone] = React.useState(false);
  const [doneDate, setDoneDate] = React.useState(todayIso());
  const [error, setError] = React.useState<string | null>(null);
  // One item per click: a double click used to add the same work twice.
  const [saving, setSaving] = React.useState(false);
  const kindDef = WORK_KIND_BY_KEY.get(kind);

  async function submit() {
    if (saving) return;
    setSaving(true);
    setError(null);
    // A redirect carries its own test (the old and the new address): RankLens proves it done itself, once it answers 301 to a page that answers 200.
    const redirect = kind === "redirect" && /^https?:\/\//i.test(redirFrom.trim()) && /^https?:\/\//i.test(redirTo.trim());
    try {
      await addWork({
        projectId,
        kind,
        title,
        subjectValue: redirect ? redirFrom.trim() : subject,
        ...(redirect ? { check: { kind: "redirect" as const, from: redirFrom.trim(), to: redirTo.trim() } } : {}),
        plannedFor: alreadyDone ? doneDate.slice(0, 7) : planned,
        ...(!alreadyDone && dueOn ? { dueOn } : {}),
        status: alreadyDone ? "done" : "planned",
        doneOn: alreadyDone ? doneDate : undefined,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
  const input = "h-9 rounded-md border bg-background px-2 text-sm";
  const lab = "text-xs font-medium text-muted-foreground";
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
      <div className="flex flex-col gap-1">
        <label htmlFor="wp-kind" className={lab}>
          Type of work
        </label>
        <select id="wp-kind" value={kind} onChange={(e) => setKind(e.target.value)} className={`${input} min-w-[15rem] max-w-full`}>
          {AREA_ORDER.map((area) => (
            <optgroup key={area} label={AREA_LABEL[area]}>
              {OFFERED.filter((k) => k.area === area).map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {kind === "redirect" && (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-rfrom" className={lab}>
              Old address (full web address)
            </label>
            <input id="wp-rfrom" value={redirFrom} onChange={(e) => setRedirFrom(e.target.value)} placeholder="https://client.com/old-page/" className={`${input} w-64 max-w-full`} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-rto" className={lab}>
              New address
            </label>
            <input id="wp-rto" value={redirTo} onChange={(e) => setRedirTo(e.target.value)} placeholder="https://client.com/new-page/" className={`${input} w-64 max-w-full`} />
          </div>
          <p className="basis-full text-[11px] text-muted-foreground">RankLens tests it by itself (every few hours, or "Test now" on the item) and marks it done on the day it answers 301 to a page that answers 200.</p>
        </>
      )}
      {kindDef && kindDef.subject !== "site" && kind !== "redirect" && (
        <div className="flex flex-col gap-1">
          <label htmlFor="wp-subject" className={lab}>
            {kindDef.subject === "page" ? "Which page" : kindDef.subject === "keyword" ? "Which keyword" : "Which domain"}
          </label>
          <input id="wp-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={kindDef.subject === "page" ? "/services/ceramic-coating" : ""} className={`${input} w-64 max-w-full`} />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="wp-title" className={lab}>
          Note (optional)
        </label>
        <input id="wp-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kindDef?.label} className={`${input} w-64 max-w-full`} />
      </div>
      {!alreadyDone && (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-month" className={lab}>
              Do it in
            </label>
            <select
              id="wp-month"
              value={planned}
              onChange={(e) => {
                setPlanned(e.target.value);
                // a due day belongs to its month
                if (dueOn && !dueOn.startsWith(`${e.target.value}-`)) setDueOn("");
              }}
              className={input}
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-due" className={lab}>
              Due day (optional)
            </label>
            <input id="wp-due" type="date" value={dueOn} min={`${planned}-01`} max={lastDayOfMonth(planned)} onChange={(e) => setDueOn(e.target.value)} className={input} />
          </div>
        </>
      )}
      <label className="flex h-9 items-center gap-1.5 text-xs text-muted-foreground">
        <input type="checkbox" checked={alreadyDone} onChange={(e) => setAlreadyDone(e.target.checked)} className="h-3.5 w-3.5" />
        Already done
      </label>
      {alreadyDone && (
        <div className="flex flex-col gap-1">
          <label htmlFor="wp-doneon" className={lab}>
            On what date
          </label>
          <input id="wp-doneon" type="date" value={doneDate} max={todayIso()} onChange={(e) => setDoneDate(e.target.value)} className={input} />
        </div>
      )}
      {/* A cleared date would log finished work with no date at all. */}
      <Button onClick={() => void submit()} disabled={saving || (alreadyDone && !doneDate)}>
        Add
      </Button>
      <Button variant="outline" onClick={onClose}>
        Cancel
      </Button>
      {error && <p className="basis-full text-xs text-rose-600">{error}</p>}
    </div>
  );
}
