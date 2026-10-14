// ---------------------------------------------------------------------------
// The intake answers, shown as a record rather than a form.
//
// Every other tab on this page is editable, because every other tab holds the
// operator's working record of a client. This one holds what the CLIENT said,
// and the two are different kinds of thing. An answer here is testimony: it is
// worth exactly as much as it is unaltered, and a text box inviting an edit
// would quietly destroy that over a year of small tidyings.
//
// So the answer is rendered, not edited. The operator's own thoughts go in a
// note beside it, and a tick records that they have acted on it. Both sit
// next to the answer; neither replaces it.
//
// IT RENDERS NOTHING UNTIL IT IS SURE WHOSE ANSWERS THESE ARE. dexie-react-
// hooks keeps its previous result in a ref and returns it while the query for
// the new dependency is still in flight, so switching client used to paint one
// business's testimony under another's for a frame — and every control in that
// frame carried the OLD project's row id, so a tick or a note landed on the
// previous client. Every row is checked against the project actually being
// viewed rather than trusted because the hook returned it.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MessageSquareQuote, Check, Copy, ArrowRight, CornerDownRight } from "lucide-react";
import { db } from "@/lib/db";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Select } from "@/components/ui/field";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { EmptyState } from "@/components/EmptyState";
import { fmtDate } from "@/lib/ui/format";
import {
  bySection,
  isPlaceholder,
  annotateAnswer,
  markApplied,
  clearIntakeForProject,
  type IntakeAnswer,
} from "@/lib/client/intake";
import { targetFor, carryAnswer } from "@/lib/client/carry";
import type { ServicePage } from "@/lib/client/services";

export function Intake({ projectId, formDirty }: { projectId: string; formDirty?: boolean }) {
  const live = useLiveQuery(
    () => db.intakeAnswer.where("projectId").equals(projectId).toArray(),
    [projectId],
  );
  const [q, setQ] = React.useState("");
  React.useEffect(() => {
    setQ("");
  }, [projectId]);

  // A row that belongs to another project is the hook's previous answer, not
  // this client's record. See the file header.
  //
  // An EMPTY previous answer needs the same treatment and does not get it from
  // the row check, because every() is vacuously true on []: switching from a
  // client with no answers to one with 55 would otherwise render "No intake
  // answers for this client" over a client that has them. So the project the
  // result was FOR is tracked alongside it.
  const settledFor = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (live !== undefined && live.every((r) => r.projectId === projectId)) settledFor.current = projectId;
  }, [live, projectId]);
  const settled =
    live !== undefined &&
    live.every((r) => r.projectId === projectId) &&
    (live.length > 0 || settledFor.current === projectId);
  const rows = React.useMemo(
    () => (live ?? []).filter((r) => r.projectId === projectId),
    [live, projectId],
  );

  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (r) =>
        String(r.answer ?? "").toLowerCase().includes(needle) ||
        String(r.fieldLabel ?? "").toLowerCase().includes(needle) ||
        String(r.section ?? "").toLowerCase().includes(needle) ||
        String(r.fieldId ?? "").toLowerCase().includes(needle),
    );
  }, [rows, q]);

  // Needed by the per-service carry targets, which cannot know which service
  // "ppfTurnaround" belongs to — only the operator does.
  const services =
    useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];

  const sections = React.useMemo(() => bySection(shown), [shown]);
  const withContent = rows.filter((r) => !isPlaceholder(r.answer)).length;
  const slug = rows[0]?.clientSlug;

  if (!settled) {
    return <p className="px-1 py-6 text-xs text-muted-foreground">Reading this client's answers…</p>;
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={MessageSquareQuote}
        title="No intake answers for this client"
        description="Answers arrive by import and are kept exactly as the client wrote them. Use Import records at the top of this page."
      />
    );
  }

  return (
    <div className="space-y-3">
      <Toolbar
        left={<SearchInput value={q} onChange={setQ} placeholder="Search the answers…" />}
        right={
          /* The undo for a misattachment. Before this existed, answers written
             onto the wrong client could only be cleared by deleting the whole
             project — paying the rank history and the crawl to fix a filing
             mistake. Two clicks, because it destroys testimony. */
          <ConfirmCost
            variant="destructive"
            label={`Delete all ${rows.length} ${rows.length === 1 ? "answer" : "answers"}`}
            title="Remove every answer filed against this client. Use it when an import landed on the wrong one."
            onConfirm={async () => {
              await clearIntakeForProject(projectId);
            }}
          />
        }
      />
      <p className="text-xs text-muted-foreground">
        {rows.length} answer{rows.length === 1 ? "" : "s"} · {withContent} with content
        {slug && ` · filed as ${slug}`}
        {q.trim() && ` · ${shown.length} match${shown.length === 1 ? "" : "es"}`}
      </p>

      {[...sections.entries()].map(([section, list]) => (
        <Card key={section} className="overflow-hidden">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <h3 className="text-sm font-semibold">{section}</h3>
            <span className="text-xs text-muted-foreground">{list.length}</span>
          </div>
          <div className="divide-y">
            {list.map((a) => (
              <AnswerRow key={a.id} a={a} projectId={projectId} services={services} formDirty={formDirty} />
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

function AnswerRow({
  a,
  projectId,
  services,
  formDirty,
}: {
  a: IntakeAnswer;
  projectId: string;
  services: ServicePage[];
  /** The Business/Owner form has unsaved edits. See the Intake tab in Client.tsx. */
  formDirty?: boolean;
}) {
  const [copied, setCopied] = React.useState(false);
  const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);
  const empty = isPlaceholder(a.answer);

  // What, if anything, this answer's content could become in the record. Most
  // answers map to nothing, which is the honest result rather than a gap:
  // an answer naming two package tiers at once is a sentence about rows that
  // do not exist yet, and no rule turns it into them without inventing prices
  // and an ordering nobody gave.
  const target = React.useMemo(() => targetFor(a.fieldId), [a.fieldId]);
  const plan = React.useMemo(() => target?.plan(a.answer), [target, a.answer]);
  const [svcId, setSvcId] = React.useState("");
  const [carrying, setCarrying] = React.useState(false);

  async function carry() {
    if (!target || !plan?.ok) return;
    setCarrying(true);
    try {
      await carryAnswer(a.id, projectId, target, a.answer, target.needsService ? svcId : undefined);
    } finally {
      setCarrying(false);
    }
  }

  // Controlled, not defaultValue. The vault polls every few seconds and
  // bulkPuts whole rows, so a note written in another browser lands here while
  // this one is open. An uncontrolled box keeps showing the old text and the
  // next blur — which needs no typing, just a click in and out — writes the
  // stale string back over it. Resynced only while unfocused, so a resync
  // cannot eat what is being typed right now.
  const [note, setNote] = React.useState(a.notes ?? "");
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    if (!focused) setNote(a.notes ?? "");
  }, [a.notes, a.id, focused]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(a.answer);
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard refused — the text is on screen to select */
    }
  }

  return (
    <div className="px-4 py-3">
      <div className="flex items-start gap-2">
        <label className="mt-0.5 shrink-0" title="Mark that you have acted on this answer">
          <input
            type="checkbox"
            className="h-4 w-4"
            aria-label={`Acted on: ${a.fieldLabel}`}
            checked={!!a.applied}
            onChange={(e) => void markApplied(a.id, e.target.checked)}
          />
        </label>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{a.fieldLabel}</p>
          {/* The answer. whitespace-pre-wrap so a multi-line reply keeps the
              shape the client typed it in, rather than being reflowed. */}
          <p
            className={
              "mt-0.5 whitespace-pre-wrap break-words text-sm " +
              (empty ? "italic text-muted-foreground" : "")
            }
          >
            {a.answer}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded-md bg-muted px-1 text-[11px] text-muted-foreground">{a.fieldId}</code>
            {a.submittedAt && (
              <span className="text-[11px] text-muted-foreground">{fmtDate(a.submittedAt)}</span>
            )}
            <button
              onClick={() => void copy()}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              title="Copy the answer exactly as written"
            >
              {copied ? <Check className="h-3 w-3 text-good" /> : <Copy className="h-3 w-3" />}
              {copied ? "copied" : "copy"}
            </button>
            {/* Where this answer's content was carried to. The business record
                holds a value and no history; this is the only place that
                records the value came from the client rather than a guess. */}
            {a.appliedTo && (
              <span className="inline-flex items-center gap-1 text-[11px] text-good">
                <ArrowRight className="h-3 w-3" />
                {a.appliedTo}
              </span>
            )}
          </div>

          {/* The carry. It shows the value BEFORE writing it, because the way
              a machine reads a sentence is the thing worth checking — a
              coating price written as a sentence of tiers was read as the
              warranty term in front of the first one, for months, with nothing
              ever displaying that reading beside the words it came from. */}
          {target && plan && !empty && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              <CornerDownRight className="h-3 w-3 text-muted-foreground" />
              <span className="text-muted-foreground">{target.label}</span>
              {plan.ok ? (
                <>
                  <code className="rounded-md bg-good-soft px-1 text-good">
                    {plan.shown}
                  </code>
                  {target.needsService && (
                    <Select size="sm" aria-label="Which service" value={svcId} onChange={(e) => setSvcId(e.target.value)}>
                      <option value="">Which service?</option>
                      {services.map((sv) => (
                        <option key={sv.id} value={sv.id}>
                          {sv.name}
                        </option>
                      ))}
                    </Select>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={carrying || formDirty || (target.needsService && !svcId)}
                    title={
                      formDirty
                        ? "Save or discard your unsaved Business/Owner edits first — saving them would overwrite this"
                        : undefined
                    }
                    onClick={() => void carry()}
                  >
                    {a.appliedTo === target.path ? "Write again" : "Use it"}
                  </Button>
                  {formDirty && (
                    <span className="text-[11px] text-warning">
                      save or discard your Business/Owner edits first
                    </span>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">— not written: {plan.because}</span>
              )}
            </div>
          )}
          <Input
            aria-label="Your note"
            className="mt-2"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={(e) => {
              setFocused(false);
              void annotateAnswer(a.id, e.target.value);
            }}
            placeholder="Your note. It is kept beside the answer, never over it."
          />
        </div>
      </div>
    </div>
  );
}
