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
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MessageSquareQuote, Check, Copy, Search } from "lucide-react";
import { db } from "@/lib/db";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/EmptyState";
import { bySection, isPlaceholder, annotateAnswer, markApplied, type IntakeAnswer } from "@/lib/client/intake";

export function Intake({ projectId }: { projectId: string }) {
  const rows =
    useLiveQuery(() => db.intakeAnswer.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const [q, setQ] = React.useState("");
  React.useEffect(() => setQ(""), [projectId]);

  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (r) =>
        r.answer.toLowerCase().includes(needle) ||
        r.fieldLabel.toLowerCase().includes(needle) ||
        r.section.toLowerCase().includes(needle) ||
        r.fieldId.toLowerCase().includes(needle),
    );
  }, [rows, q]);

  const sections = React.useMemo(() => bySection(shown), [shown]);
  const withContent = rows.filter((r) => !isPlaceholder(r.answer)).length;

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
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search the answers…"
            className="h-9 w-64 pl-7"
          />
        </span>
        <span className="text-xs text-muted-foreground">
          {rows.length} answer{rows.length === 1 ? "" : "s"} · {withContent} with content
          {q.trim() && ` · ${shown.length} match${shown.length === 1 ? "" : "es"}`}
        </span>
      </div>

      {[...sections.entries()].map(([section, list]) => (
        <div key={section} className="overflow-hidden rounded-lg border">
          <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2">
            <h3 className="text-xs font-semibold">{section}</h3>
            <span className="text-xs text-muted-foreground">{list.length}</span>
          </div>
          <div className="divide-y">
            {list.map((a) => (
              <AnswerRow key={a.id} a={a} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function AnswerRow({ a }: { a: IntakeAnswer }) {
  const [copied, setCopied] = React.useState(false);
  const empty = isPlaceholder(a.answer);

  async function copy() {
    try {
      await navigator.clipboard.writeText(a.answer);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard refused — the text is on screen to select */
    }
  }

  return (
    <div className="px-3 py-2.5">
      <div className="flex items-start gap-2">
        <label className="mt-0.5 shrink-0" title="Mark that you have acted on this answer">
          <input
            type="checkbox"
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
            <code className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{a.fieldId}</code>
            {a.submittedAt && (
              <span className="text-[10px] text-muted-foreground">
                {new Date(a.submittedAt).toLocaleDateString()}
              </span>
            )}
            <button
              onClick={() => void copy()}
              className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
              title="Copy the answer exactly as written"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              {copied ? "copied" : "copy"}
            </button>
          </div>
          <input
            defaultValue={a.notes ?? ""}
            onBlur={(e) => void annotateAnswer(a.id, e.target.value)}
            placeholder="Your note — kept beside the answer, never over it"
            className="mt-1.5 w-full rounded border border-dashed bg-transparent px-2 py-1 text-xs outline-none placeholder:text-muted-foreground/60 focus:border-solid focus:ring-1 focus:ring-ring"
          />
        </div>
      </div>
    </div>
  );
}
