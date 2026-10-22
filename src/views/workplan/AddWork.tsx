// The "Add work" form. Disavow is not offered (the agency never disavows); an old item of that kind still shows its label.

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field, Select, CheckRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { addWork, horizonMonths, monthKey, monthLabel, todayIso } from "@/lib/work/store";
import { lastDayOfMonth } from "@/lib/work/board";
import { AREA_LABEL, AREA_ORDER, WORK_KINDS, WORK_KIND_BY_KEY } from "@/lib/work/types";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { isLockedWorkKind } from "@/lib/onboarding/lock";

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
  // Tracking first: while the client's tracking is not ready, only the kinds that are not site, Business Profile or link work can be added.
  const tracking = useTrackingLock(projectId);
  const blocked = (k: string) => tracking.locked && isLockedWorkKind(k);
  React.useEffect(() => {
    if (blocked(kind)) setKind(OFFERED.find((k) => !isLockedWorkKind(k.key))?.key ?? kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracking.locked]);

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
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold">Add work</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Type of work">
          <Select id="wp-kind" value={kind} onChange={(e) => setKind(e.target.value)} className="w-full">
            {AREA_ORDER.map((area) => (
              <optgroup key={area} label={AREA_LABEL[area]}>
                {OFFERED.filter((k) => k.area === area).map((k) => (
                  <option key={k.key} value={k.key} disabled={blocked(k.key)}>
                    {k.label}
                    {blocked(k.key) ? " (after setup)" : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        {kind === "redirect" && (
          <>
            <Field label="Old address (full web address)">
              <Input id="wp-rfrom" value={redirFrom} onChange={(e) => setRedirFrom(e.target.value)} placeholder="https://client.com/old-page/" />
            </Field>
            <Field label="New address">
              <Input id="wp-rto" value={redirTo} onChange={(e) => setRedirTo(e.target.value)} placeholder="https://client.com/new-page/" />
            </Field>
            <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">RankLens tests it by itself (every few hours, or "Test now" on the item) and marks it done on the day it answers 301 to a page that answers 200.</p>
          </>
        )}
        {kindDef && kindDef.subject !== "site" && kind !== "redirect" && (
          <Field label={kindDef.subject === "page" ? "Which page" : kindDef.subject === "keyword" ? "Which keyword" : "Which domain"}>
            <Input id="wp-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={kindDef.subject === "page" ? "/services/ceramic-coating" : ""} />
          </Field>
        )}
        <Field label="Note (optional)">
          <Input id="wp-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kindDef?.label} />
        </Field>
        {!alreadyDone && (
          <>
            <Field label="Do it in">
              <Select
                id="wp-month"
                value={planned}
                onChange={(e) => {
                  setPlanned(e.target.value);
                  // a due day belongs to its month
                  if (dueOn && !dueOn.startsWith(`${e.target.value}-`)) setDueOn("");
                }}
                className="w-full"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due day (optional)">
              <Input id="wp-due" type="date" value={dueOn} min={`${planned}-01`} max={lastDayOfMonth(planned)} onChange={(e) => setDueOn(e.target.value)} />
            </Field>
          </>
        )}
        <CheckRow className="h-9 items-center self-end" checked={alreadyDone} onChange={setAlreadyDone} label="Already done" />
        {alreadyDone && (
          <Field label="On what date">
            <Input id="wp-doneon" type="date" value={doneDate} max={todayIso()} onChange={(e) => setDoneDate(e.target.value)} />
          </Field>
        )}
      </div>
      {error && <Note tone="bad">{error}</Note>}
      <div className="flex flex-wrap items-center gap-2">
        {/* A cleared date would log finished work with no date at all. */}
        <Button onClick={() => void submit()} disabled={saving || blocked(kind) || (alreadyDone && !doneDate)}>
          Add
        </Button>
        {tracking.locked && <span className="text-xs text-muted-foreground">Tracking isn't ready, so only fixes, audits, reports and calls can be added.</span>}
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
