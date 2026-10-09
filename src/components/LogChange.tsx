// ---------------------------------------------------------------------------
// "Log a change" (docs/DATA-PLAN.md §4): two clicks from any screen. Click one opens it, click two saves. It records what changed
// (title, meta description, content, schema, internal links, Google Business Profile, technical, other), on which page, for which
// keywords, with a note, as a row in the existing `annotation` table — so it shows on the timeline and lines up beside every
// "Did it work?" with no new table.
//
// Opened with a page or a keyword already filled in when it is opened from one (the detail drawer); the top bar's button fills in
// whatever the detail drawer has open. The kind remembered from last time is pre-selected, today's date is filled in, and only the
// kind is required, so the quick case really is two clicks.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CheckCircle2, ClipboardPen } from "lucide-react";
import { db } from "@/lib/db";
import { logChange } from "@/lib/annotations";
import { CHANGE_KINDS, parseKeywords } from "@/lib/timeline/changeKinds";
import { ruleBrokenBy } from "@/lib/placement/guards";
/** The user's own calendar day (a change logged at 6 pm in California is that day, not tomorrow in UTC). */
const isoDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const LAST_KIND = "ranklens.logChange.kind";
const lastKind = (): string => {
  try {
    const k = window.localStorage.getItem(LAST_KIND);
    return CHANGE_KINDS.some((c) => c.kind === k) ? (k as string) : "content";
  } catch {
    return "content";
  }
};

export interface LogChangeContext {
  url?: string;
  keywords?: string[];
}

/** The dialog. `context` is what to fill in (a page, a keyword); the person can still change it. */
export function LogChangeDialog({ open, onOpenChange, projectId, context }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; context?: LogChangeContext }) {
  const [kind, setKind] = React.useState(lastKind);
  const [date, setDate] = React.useState(() => isoDay(Date.now()));
  const [url, setUrl] = React.useState("");
  const [keywords, setKeywords] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const pages = React.useMemo(() => [...new Set(tracked.map((t) => t.pageUrl).filter((u): u is string => !!u))], [tracked]);

  // Opened afresh: today's date, the remembered kind, and whatever this was opened from.
  React.useEffect(() => {
    if (!open) return;
    setKind(lastKind());
    setDate(isoDay(Date.now()));
    setUrl(context?.url ?? "");
    setKeywords((context?.keywords ?? []).join(", "));
    setNote("");
    setError(null);
    setSaved(null);
  }, [open, context?.url, context?.keywords?.join("|")]);

  async function save() {
    setError(null);
    const broken = ruleBrokenBy(`${note} ${keywords} ${url}`);
    if (broken) {
      setError(broken === "disavow" ? "No disavow, anywhere: take that word out." : "The agency name never goes on a client's record: take it out.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError("Pick the day it changed.");
      return;
    }
    setBusy(true);
    try {
      const a = await logChange(projectId, { kind, date, url, keywords: parseKeywords(keywords), note });
      try {
        window.localStorage.setItem(LAST_KIND, kind);
      } catch {
        /* a private window: the kind just is not remembered */
      }
      setSaved(a.label);
      window.setTimeout(() => onOpenChange(false), 900);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Log a change</DialogTitle>
          <DialogDescription>
            What changed on the client's site or profile, so it shows on the timeline beside what the rankings did next. Only the kind is needed.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium">What changed</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="What changed">
            {CHANGE_KINDS.map((c) => (
              <button
                key={c.kind}
                type="button"
                role="radio"
                aria-checked={kind === c.kind}
                onClick={() => setKind(c.kind)}
                className={cn("rounded-full border px-3 py-1 text-xs transition-colors", kind === c.kind ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent")}
              >
                {c.label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-medium">
            Day it changed
            <input type="date" value={date} max={isoDay(Date.now())} onChange={(e) => setDate(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm font-normal" />
          </label>
          <label className="space-y-1 text-xs font-medium">
            Page (optional)
            <input value={url} onChange={(e) => setUrl(e.target.value)} list="log-change-pages" placeholder="https://… or a path" className="h-9 w-full rounded-md border bg-background px-2 text-sm font-normal" />
            <datalist id="log-change-pages">
              {pages.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </label>
        </div>
        <label className="block space-y-1 text-xs font-medium">
          Keywords it was for (optional, comma separated)
          <input value={keywords} onChange={(e) => setKeywords(e.target.value)} list="log-change-keywords" placeholder="e.g. ceramic coating naples fl" className="h-9 w-full rounded-md border bg-background px-2 text-sm font-normal" />
          <datalist id="log-change-keywords">
            {tracked.map((t) => (
              <option key={t.id} value={t.query} />
            ))}
          </datalist>
        </label>
        <label className="block space-y-1 text-xs font-medium">
          Note (optional)
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} placeholder="What you changed, in your words" className="w-full rounded-md border bg-background px-2 py-1.5 text-sm font-normal" />
        </label>
        {error && <p className="text-xs text-rose-600">{error}</p>}
        {saved && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Logged: {saved}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy || !!saved}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A button that opens the dialog for the current client, filled in with `context`. */
export function LogChangeButton({ context, label = "Log a change", variant = "outline", size = "sm", className }: { context?: LogChangeContext; label?: string; variant?: "outline" | "ghost"; size?: "sm" | "icon"; className?: string }) {
  const { projectId } = useAppState();
  const [open, setOpen] = React.useState(false);
  if (!projectId) return null;
  return (
    <>
      <Button variant={variant} size={size} className={className} onClick={() => setOpen(true)} aria-label={size === "icon" ? "Log a change" : undefined} title="Log a change: what you changed on the site or profile">
        <ClipboardPen className="h-4 w-4" aria-hidden />
        {size !== "icon" && <span>{label}</span>}
      </Button>
      <LogChangeDialog open={open} onOpenChange={setOpen} projectId={projectId} context={context} />
    </>
  );
}

/** The top bar's button: fills in the page or keyword the detail drawer has open, if any. */
export function TopbarLogChange() {
  const { target } = useDetail();
  const context: LogChangeContext | undefined = target ? (target.kind === "page" ? { url: target.value } : { keywords: [target.value] }) : undefined;
  return <LogChangeButton context={context} variant="ghost" size="icon" className="h-8 w-8 shrink-0" />;
}
