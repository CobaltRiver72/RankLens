// ---------------------------------------------------------------------------
// "Make this report fit the client" (docs/REPORTS-PLAN.md, "Customising a report"), on a DRAFT monthly report:
//   Goals for next month   an overall goal and a goal per place, each with an optional one-line note; a suggestion fills the boxes, nothing is saved until Save.
//   This client, every month   the order of the sections, which are left out, the client's requirements as notes, which pictures to draw.
//   This draft only   sections left out or shown, a note under a section, custom text blocks placed after a section.
// Every text a client reads passes the report's plain-words rules before it is saved (the server checks again). Nothing is deleted: a section is hidden, a block
// is switched off. An approved report is locked: this panel is not shown for one.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ArrowDown, ArrowUp, Loader2 } from "lucide-react";
import { SHARE_PLACES, type SharePlace } from "@/lib/market/share";
import { SHARE_PLACE_WORD } from "@/lib/report/marketCharts";
import { settingsOf, REPORT_SOURCES, type ReportSettings } from "@/lib/report/settings";
import { clientTextProblem, MAX_BLOCK_TEXT, MAX_NOTE, MAX_TITLE } from "@/lib/report/custom";
import { MAX_GOAL_NOTE, type GoalSet, type GoalTarget } from "@/lib/report/goals";
import { monthLabel, nextMonthOf } from "@/lib/report/monthly";
import { reportEditsSave, reportGoalsSave, reportLayout, reportOne, type ReportLayout, type StoredReport } from "@/lib/reports/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, type Failure } from "@/views/reports/parts";
import { ChoicesEditor } from "@/views/reports/Choices";

/** A refusal from the server says why in plain words (a text that breaks a rule, a goal out of range): show that, not a generic line. */
const said = (e: unknown, doing: string): Failure => {
  const msg = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: string })?.code;
  return code === "bad-goals" || code === "bad-edit" || code === "bad-prefs" || code === "approved-locked" ? { say: msg, raw: "" } : { say: `Couldn't ${doing}. Try again in a minute.`, raw: msg };
};

type Key = "overall" | SharePlace;
const KEYS: Key[] = ["overall", ...SHARE_PLACES];
const WORD = (k: Key) => (k === "overall" ? "Search visibility" : SHARE_PLACE_WORD[k]);
const targetOf = (g: GoalSet | null | undefined, k: Key): GoalTarget | undefined => (k === "overall" ? g?.overall : g?.places?.[k]);

interface Box {
  target: string;
  note: string;
}
const boxesOf = (g: GoalSet | null | undefined): Record<Key, Box> => Object.fromEntries(KEYS.map((k) => [k, { target: targetOf(g, k) ? String(targetOf(g, k)!.target) : "", note: targetOf(g, k)?.note ?? "" }])) as Record<Key, Box>;
const goalsOf = (b: Record<Key, Box>): GoalSet => {
  const out: GoalSet = {};
  for (const k of KEYS) {
    const t = b[k].target.trim();
    if (!t) continue;
    const one: GoalTarget = { target: Number(t), ...(b[k].note.trim() ? { note: b[k].note.trim() } : {}) };
    if (k === "overall") out.overall = one;
    else (out.places ??= {})[k] = one;
  }
  return out;
};

export function Customise({ rep, onReport }: { rep: StoredReport; onReport: (r: StoredReport) => void }) {
  const { client, month } = rep;
  const [layout, setLayout] = React.useState<ReportLayout | null>(null);
  const [error, setError] = React.useState<Failure | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      setLayout(await reportLayout(client, month));
      setError(null);
    } catch (e) {
      setError(said(e, "read how this report is laid out"));
    }
  }, [client, month]);
  // The layout is read when the panel is first opened (and again after each save).
  React.useEffect(() => {
    if (open && !layout) void load();
  }, [open, layout, load]);
  React.useEffect(() => setLayout(null), [client, month]);

  /** Save something, then show the report as it now reads. `fn` returns the new layout. */
  async function save(name: string, doing: string, fn: () => Promise<{ layout: ReportLayout }>) {
    setBusy(name);
    setError(null);
    try {
      const r = await fn();
      setLayout(r.layout);
      const again = (await reportOne(client, month)).report;
      if (again) onReport(again);
    } catch (e) {
      setError(said(e, doing));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="p-4">
      <details onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer text-sm font-semibold">Make this report fit the client: goals, section order, extra notes</summary>
        {open && !layout && !error && <p className="mt-3 text-sm text-muted-foreground">Reading…</p>}
        <ErrorNote error={error} />
        {layout && (
          <div className="mt-3 space-y-6">
            {layout.warnings.map((w) => (
              <Note key={w} tone="warning">
                {w}
              </Note>
            ))}
            <GoalsEditor layout={layout} month={month} busy={busy} onSave={(g) => void save("goals", "save the goals", () => reportGoalsSave(client, month, g))} />
            <p className="text-sm text-muted-foreground">Client defaults and reusable templates are in Reports → Settings.</p>
            <ChoicesEditor layout={layout} busy={!!busy} onSave={(patch) => void save("edits", "save these choices", () => reportEditsSave(client, month, patch))} />
            <DraftEditor layout={layout} busy={busy} onSave={(patch) => void save("edits", "save the changes to this draft", () => reportEditsSave(client, month, patch))} />
          </div>
        )}
      </details>
    </Card>
  );
}

// --- goals -----------------------------------------------------------------------------------------------------------------------------------------------

function GoalsEditor({ layout, month, busy, onSave }: { layout: ReportLayout; month: string; busy: string | null; onSave: (g: GoalSet) => void }) {
  const next = nextMonthOf(month);
  const set = layout.goals.forNextMonth?.goals ?? null;
  const [box, setBox] = React.useState<Record<Key, Box>>(() => boxesOf(set));
  React.useEffect(() => setBox(boxesOf(set)), [JSON.stringify(set)]); // eslint-disable-line react-hooks/exhaustive-deps
  const problems = Object.fromEntries(
    KEYS.map((k) => {
      const t = box[k].target.trim();
      const n = Number(t);
      const bad = t && (!Number.isFinite(n) || n < 0 || n > 100) ? "A goal is a number from 0 to 100." : box[k].note.trim() ? clientTextProblem(box[k].note.trim(), { label: "The note", max: MAX_GOAL_NOTE }) : null;
      return [k, bad];
    }),
  ) as Record<Key, string | null>;
  const wanted = goalsOf(box);
  const any = !!wanted.overall || !!Object.keys(wanted.places ?? {}).length;
  const dirty = JSON.stringify(wanted) !== JSON.stringify(set ?? {});
  const suggestion = layout.goals.suggested;
  const reading = Object.fromEntries(layout.goals.shown?.next?.rows.map((r) => [r.key, r.actual]) ?? []);
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium">Goals for {monthLabel(next)}</p>
        <p className="text-xs text-muted-foreground">
          Shown in this report as "Our goal for next month", and in the next report against where the client lands (hit, close or missed). Leave a box empty for no goal there. Goals are only set when you press Save.
        </p>
      </div>
      {layout.goals.forThisMonth && <p className="text-xs text-muted-foreground">Goals that were set for {monthLabel(month)} are shown in this report against where the client landed.</p>}
      {!layout.goals.canChange ? (
        <Note tone="info">These goals are locked: a report that shows them is approved.</Note>
      ) : (
        <>
          <div className="space-y-2">
            {KEYS.map((k) => (
              <div key={k} className="grid grid-cols-[8.5rem_5.5rem_1fr] items-start gap-2 max-sm:grid-cols-1">
                <span className="pt-2 text-sm">{WORD(k)}</span>
                <Input inputMode="numeric" value={box[k].target} placeholder="%" aria-label={`${WORD(k)} goal, percent`} onChange={(e) => setBox((b) => ({ ...b, [k]: { ...b[k], target: e.target.value } }))} />
                <div className="space-y-1">
                  <Input value={box[k].note} placeholder="A one-line note (optional)" maxLength={MAX_GOAL_NOTE} aria-label={`${WORD(k)} goal note`} onChange={(e) => setBox((b) => ({ ...b, [k]: { ...b[k], note: e.target.value } }))} />
                  {problems[k] && (
                    <p className="text-xs text-bad" role="alert">
                      {problems[k]}
                    </p>
                  )}
                  {reading[k] != null && <p className="text-xs text-muted-foreground">Now: {reading[k]}%</p>}
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {suggestion && (
              <Button variant="outline" disabled={!!busy} onClick={() => setBox(boxesOf({ ...suggestion }))} title="Fills the boxes with the current numbers plus a few points. Nothing is saved until you press Save.">
                Suggest goals
              </Button>
            )}
            <Button disabled={!!busy || !any || !dirty || Object.values(problems).some(Boolean)} onClick={() => onSave(wanted)}>
              {busy === "goals" && <Loader2 className="animate-spin" aria-hidden />}Save goals
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// --- the client's preferences ----------------------------------------------------------------------------------------------------------------------------------

export function PrefsEditor({ layout, busy, onSave }: { layout: ReportLayout; busy: string | null; onSave: (p: { order: string[]; hidden: string[]; requirements: string[]; charts: { donut: boolean; bars: boolean }; settings: ReportSettings }) => void }) {
  const prefs = layout.preferences;
  const [settings, setSettings] = React.useState(() => settingsOf(prefs));
  const here = layout.catalog.filter(id => id !== "note" && id !== "glossary").map((id) => layout.sections.find((s) => s.id === id) ?? { id, heading: id, pinned: layout.pinned.includes(id), position: null }); // the sections this report has, in the order it shows them (hidden ones last)
  const [order, setOrder] = React.useState<string[]>([]);
  const [hidden, setHidden] = React.useState<string[]>(prefs.hidden);
  const [reqs, setReqs] = React.useState(prefs.requirements.join("\n"));
  const [charts, setCharts] = React.useState(prefs.charts);
  const key = JSON.stringify([prefs.order, prefs.hidden, prefs.requirements, prefs.charts, prefs.settings]);
  React.useEffect(() => {
    // The editor's order: the client's order first, then the rest as the report shows them.
    const ids = here.map((s) => s.id);
    setOrder([...prefs.order.filter((id) => ids.includes(id)), ...here.filter((s) => !prefs.order.includes(s.id)).sort((a, b) => (a.position ?? 999) - (b.position ?? 999)).map((s) => s.id)]);
    setHidden(prefs.hidden);
    setReqs(prefs.requirements.join("\n"));
    setCharts(prefs.charts);
    setSettings(settingsOf(prefs));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (i: number, d: -1 | 1) => setOrder((o) => (i + d < 0 || i + d >= o.length ? o : o.map((x, j) => (j === i + d ? o[i] : j === i ? o[i + d] : x))));
  const reqList = reqs.split("\n").map((l) => l.trim()).filter(Boolean);
  // A section the client's preferences already ask to lead stays where it is; saving writes the whole order as shown here, for the sections this report has.
  const nextOrder = order.length ? [...order, ...prefs.order.filter((id) => !order.includes(id))] : prefs.order;
  const dirty = JSON.stringify([nextOrder, hidden, reqList, charts, settings]) !== JSON.stringify([prefs.order, prefs.hidden, prefs.requirements, prefs.charts, settingsOf(prefs)]);
  const heading = (id: string) => here.find((s) => s.id === id)?.heading || id;
  return (
    <div className="space-y-3 border-t pt-4">
      <div>
        <p className="text-sm font-medium">This client, every month</p>
        <p className="text-xs text-muted-foreground">Applies to every report built for this client from now on. Approved reports stay as they are. {prefs.saved ? "" : "Nothing is saved for this client yet."}</p>
      </div>
      <Field label="Device" help="Drives rankings, Google market share and the headline. Both uses Computer for the headline and shows Phone alongside it.">
        <Select value={settings.device} onChange={(e) => setSettings((s) => ({ ...s, device: e.target.value as ReportSettings["device"] }))}>
          <option value="mobile">Phone</option><option value="desktop">Computer</option><option value="both">Both</option>
        </Select>
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        {REPORT_SOURCES.map((source) => <CheckRow key={source} checked={settings.sources[source]} onChange={(on) => setSettings((s) => ({ ...s, sources: { ...s.sources, [source]: on } }))} label={({ ranks: "DataForSEO rank checks", searchConsole: "Search Console", mapGrid: "Map grid", businessProfile: "Google Business Profile", aiAnswers: "AI answers", aiOverview: "Google AI box (Overview)", analytics: "Google Analytics" })[source]} />)}
      </div>
      <Field label="Markets in the share">
        <Select value={settings.markets} onChange={(e) => setSettings((s) => ({ ...s, markets: e.target.value as ReportSettings["markets"] }))}>
          <option value="core">Core services only</option><option value="all">All tracked</option><option value="pick">Pick markets</option>
        </Select>
      </Field>
      {settings.markets === "pick" && (layout.marketOptions ?? []).map((m) => <CheckRow key={m.id} checked={settings.marketIds.includes(m.id)} label={m.label} onChange={(on) => setSettings((s) => ({ ...s, marketIds: on ? [...s.marketIds, m.id] : s.marketIds.filter((id) => id !== m.id) }))} />)}
      <CheckRow checked={settings.profiles} onChange={(on) => setSettings((s) => ({ ...s, profiles: on }))} label="Show the client's own social and directory listings in a separate small table" />
      <CheckRow checked={settings.fakeListings} onChange={(on) => setSettings((s) => ({ ...s, fakeListings: on }))} label="Show suspected fake listings from Google Maps" />
      {here.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium">Sections: order and what to leave out</p>
          {order.map((id, i) => (
            <div key={id} className="flex items-center gap-2 text-sm">
              <Button variant="ghost" size="sm" aria-label={`Move ${heading(id)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp aria-hidden />
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Move ${heading(id)} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown aria-hidden />
              </Button>
              <CheckRow checked={!hidden.includes(id)} disabled={here.find((s) => s.id === id)?.pinned} onChange={(on) => setHidden((h) => (on ? h.filter((x) => x !== id) : [...h, id]))} label={heading(id)} help={here.find((s) => s.id === id)?.pinned ? "In every report." : undefined} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Sections are numbered from the top of this list after the short version. The kit's usual order is kept for any section you don't move.</p>
        </div>
      )}
      <Field label="What this client asked for" help="One requirement a line, for whoever builds the report (for example “always lead with AI”). Never printed in the report.">
        <Textarea rows={3} value={reqs} onChange={(e) => setReqs(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-4">
        <CheckRow checked={charts.donut} onChange={(on) => setCharts((c) => ({ ...c, donut: on }))} label="Draw the share of the market as a donut" />
        <CheckRow checked={charts.bars} onChange={(on) => setCharts((c) => ({ ...c, bars: on }))} label="Draw “Where you show up” as bars" />
      </div>
      <Button disabled={!!busy || !dirty} onClick={() => onSave({ order: nextOrder, hidden, requirements: reqList, charts, settings })}>
        {busy === "prefs" && <Loader2 className="animate-spin" aria-hidden />}Save for this client
      </Button>
    </div>
  );
}

// --- this draft ------------------------------------------------------------------------------------------------------------------------------------------------

function DraftEditor({ layout, busy, onSave }: { layout: ReportLayout; busy: string | null; onSave: (p: { hide?: string[]; show?: string[]; notes?: Record<string, string | null>; blocks?: { id?: string; title?: string; text?: string; after?: string; on?: boolean }[] }) => void }) {
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [block, setBlock] = React.useState({ title: "", text: "", after: "short" });
  React.useEffect(() => setNotes({}), [layout.sections.map((s) => s.note).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const changedNotes = Object.entries(notes).filter(([id, t]) => t.trim() !== (layout.sections.find((s) => s.id === id)?.note ?? ""));
  const noteBad = (t: string) => (t.trim() ? clientTextProblem(t.trim(), { label: "The note", max: MAX_NOTE }) : null);
  const blockBad = block.title.trim() || block.text.trim() ? clientTextProblem(block.title, { label: "The title", max: MAX_TITLE }) ?? clientTextProblem(block.text, { label: "The text", max: MAX_BLOCK_TEXT }) : null;
  const canAdd = !!block.title.trim() && !!block.text.trim() && !blockBad;
  const afterChoices = [{ id: "short", label: "The short version (first)" }, ...layout.sections.filter(s => s.id !== "note" && s.id !== "glossary").map((s) => ({ id: s.id, label: s.heading || s.id }))];
  const known = new Set(afterChoices.map((a) => a.id));
  return (
    <div className="space-y-3 border-t pt-4">
      <div>
        <p className="text-sm font-medium">This draft only</p>
        <p className="text-xs text-muted-foreground">A section you leave out is hidden, not deleted. A block can be switched off any time.</p>
      </div>
      {layout.sections.length > 0 && (
        <div className="space-y-2">
          {layout.sections.filter(s => s.id !== "note" && s.id !== "glossary").map((s) => (
            <div key={s.id} className="space-y-1">
              <CheckRow
                checked={s.shown}
                disabled={!!busy || s.pinned}
                onChange={(on) => onSave(on ? { show: [s.id] } : { hide: [s.id] })}
                label={s.heading || s.id}
                help={s.hiddenBy === "preferences" ? "Left out by this client's preferences. Tick to show it in this draft." : s.pinned ? "In every report." : undefined}
              />
              {s.shown && (
                <Input
                  className="ml-6 w-[calc(100%-1.5rem)]"
                  value={notes[s.id] ?? s.note ?? ""}
                  placeholder="A short note under this section (optional)"
                  maxLength={MAX_NOTE}
                  aria-label={`Note under ${s.heading}`}
                  onChange={(e) => setNotes((n) => ({ ...n, [s.id]: e.target.value }))}
                />
              )}
              {notes[s.id] !== undefined && noteBad(notes[s.id]) && (
                <p className="ml-6 text-xs text-bad" role="alert">
                  {noteBad(notes[s.id])}
                </p>
              )}
            </div>
          ))}
          <Button
            variant="outline"
            disabled={!!busy || !changedNotes.length || changedNotes.some(([, t]) => noteBad(t))}
            onClick={() => onSave({ notes: Object.fromEntries(changedNotes.map(([id, t]) => [id, t.trim() || null])) })}
          >
            {busy === "edits" && <Loader2 className="animate-spin" aria-hidden />}Save notes
          </Button>
        </div>
      )}
      <div className="space-y-2">
        <p className="text-xs font-medium">Text blocks</p>
        {layout.blocks.map((b) => (
          <div key={b.id} className="flex items-start gap-2 rounded-md border p-2 text-sm">
            <CheckRow checked={b.on} disabled={!!busy} onChange={(on) => onSave({ blocks: [{ id: b.id, on }] })} label={b.title} help={`${b.text} (after ${b.after === "short" ? "the short version" : layout.sections.find((s) => s.id === b.after)?.heading || b.after})`} />
          </div>
        ))}
        <div className="space-y-2 rounded-md border p-3">
          <Field label="Title">
            <Input value={block.title} maxLength={MAX_TITLE} onChange={(e) => setBlock((b) => ({ ...b, title: e.target.value }))} />
          </Field>
          <Field label="Text" help="A short paragraph in plain words, written the way you would say it to the shop owner.">
            <Textarea rows={3} value={block.text} maxLength={MAX_BLOCK_TEXT} onChange={(e) => setBlock((b) => ({ ...b, text: e.target.value }))} />
          </Field>
          <Field label="Place it after">
            <Select value={known.has(block.after) ? block.after : "short"} onChange={(e) => setBlock((b) => ({ ...b, after: e.target.value }))}>
              {afterChoices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </Field>
          {blockBad && (
            <p className="text-xs text-bad" role="alert">
              {blockBad}
            </p>
          )}
          <Button
            variant="outline"
            disabled={!!busy || !canAdd}
            onClick={() => {
              onSave({ blocks: [{ title: block.title.trim(), text: block.text.trim(), after: block.after }] });
              setBlock({ title: "", text: "", after: block.after });
            }}
          >
            Add the block
          </Button>
        </div>
      </div>
    </div>
  );
}
