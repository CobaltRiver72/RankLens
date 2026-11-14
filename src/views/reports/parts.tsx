// The parts the four Reports screens share (Monthly, Since we started, Year in review, All clients): the "Prepared by" box, the client
// picker, the report preview frame, the private-link card, the copy button's state and the one way an error is shown.

import * as React from "react";
import { Copy, Download, Loader2, Maximize2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, type ChipProps } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { SearchInput } from "@/components/ui/toolbar";
import { cn } from "@/lib/utils";
import { PREPARED_KEY } from "@/lib/reports/client";
import { listedRow } from "@/lib/reports/stars";
import { attachPreviewLinks } from "./previewLinks";

/** The words and the colour of a status, said once for the list and the header. */
export interface StatusSpec {
  variant: NonNullable<ChipProps["variant"]>;
  text: string;
}

/** A failure: the plain sentence shown, and what the server said (shown on hover, never as the sentence). */
export interface Failure {
  say: string;
  raw: string;
}
export const fail = (e: unknown, doing: string): Failure => ({ say: `Couldn't ${doing}. Try again in a minute.`, raw: e instanceof Error ? e.message : String(e) });

export function ErrorNote({ error, onRetry }: { error: Failure | null | undefined; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <Note tone="bad" actions={onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}>
      <span title={error.raw || undefined}>{error.say}</span>
    </Note>
  );
}

/** A skeleton of rows for a list or a report that is still being read: never an empty box (§9). */
export function Reading({ label = "Loading reports…" }: { label?: string }) {
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 shadow-soft" role="status" aria-label={label}>
      <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{label}</p>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="flex h-8 items-center" aria-hidden>
          <div className={cn("h-3 animate-pulse rounded bg-muted", i % 2 ? "w-2/3" : "w-1/2")} />
        </div>
      ))}
    </div>
  );
}

/** "Prepared by" is kept in this browser (a convenience); `persist: false` keeps it for this screen only. */
export function usePreparedBy(persist = true): [string, (v: string) => void] {
  const [value, setValue] = React.useState(() => {
    try {
      return localStorage.getItem(PREPARED_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const set = React.useCallback(
    (v: string) => {
      setValue(v);
      if (!persist) return;
      try {
        localStorage.setItem(PREPARED_KEY, v);
      } catch {
        /* a convenience only */
      }
    },
    [persist],
  );
  return [value, set];
}

export function PreparedByField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Prepared by (optional)" className="w-full sm:w-64">
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Your agency's name" />
    </Field>
  );
}

export interface ClientRow {
  id: string;
  name: string;
  /** A second line under the name, when there is one. */
  sub?: string;
  status: StatusSpec;
  /** The owner's star ("good to send"), when the list has stars at all. */
  starred?: boolean;
}

/** The star on a client row: its toggle and the "Starred only" filter. A star is the owner's mark; it is not an approval and sends nothing. */
export interface ClientStars {
  onToggle: (id: string) => void;
  only: boolean;
  onOnly: (only: boolean) => void;
}

export const STAR_TIP = "Star: good to send";

/**
 * Which client's report to open. From 1280 px it is a list beside the report (the whole list, the page scrolls); below that a
 * client picker above it, so a long list never pushes the report off the screen.
 */
export function ClientList({ rows, value, onPick, label, stars }: { rows: readonly ClientRow[]; value: string | null; onPick: (id: string) => void; label: string; stars?: ClientStars }) {
  // A search over the client names (40+ clients): the open client stays in the phone picker even when the search leaves it out.
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const onlyStarred = !!stars?.only;
  const keep = (r: ClientRow) => listedRow(r, { needle, onlyStarred });
  const shown = needle || onlyStarred ? rows.filter((r) => keep(r) || r.id === value) : rows;
  const listed = needle || onlyStarred ? rows.filter(keep) : rows;
  const openRow = rows.find((r) => r.id === value);
  const starButton = (r: ClientRow, className?: string) => (
    <button
      type="button"
      title={STAR_TIP}
      aria-label={`${STAR_TIP}: ${r.name}`}
      aria-pressed={r.starred === true}
      onClick={(e) => {
        e.stopPropagation();
        stars?.onToggle(r.id);
      }}
      className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", r.starred && "text-yellow-500 hover:text-yellow-600", className)}
    >
      <Star className={cn("h-4 w-4", r.starred && "fill-yellow-400")} aria-hidden />
    </button>
  );
  return (
    <>
      {(rows.length > 6 || stars) && (
        <div className="mb-2 flex items-center gap-2">
          {rows.length > 6 ? <SearchInput value={q} onChange={setQ} placeholder="Find a client…" label="Find a client" className="sm:max-w-none" /> : <span className="flex-1" />}
          {stars && (
            <button
              type="button"
              aria-pressed={onlyStarred}
              title="Show only the starred reports"
              onClick={() => stars.onOnly(!onlyStarred)}
              className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-sm shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", onlyStarred && "border-yellow-400 bg-yellow-50 text-foreground")}
            >
              <Star className={cn("h-4 w-4", onlyStarred ? "fill-yellow-400 text-yellow-500" : "text-muted-foreground")} aria-hidden />
              Starred
            </button>
          )}
        </div>
      )}
      <div className="xl:hidden">
        <Field label="Client">
          <div className="flex items-center gap-2">
            <Select className="w-full" value={value ?? ""} onChange={(e) => e.target.value && onPick(e.target.value)}>
              {value == null && <option value="">Pick a client…</option>}
              {shown.map((r) => (
                <option key={r.id} value={r.id}>
                  {stars && r.starred ? "★ " : ""}
                  {r.name} · {r.status.text}
                </option>
              ))}
            </Select>
            {stars && openRow && starButton(openRow, "border border-input")}
          </div>
        </Field>
      </div>
      {onlyStarred && !needle && listed.length === 0 && <div className="space-y-1 px-1 py-2"><p className="text-sm text-muted-foreground" role="status">No starred reports this month.</p><Button variant="ghost" size="sm" onClick={() => stars?.onOnly(false)}>Show all clients</Button></div>}
      {needle && listed.length === 0 && <div className="space-y-1 px-1 py-2"><p className="text-sm text-muted-foreground" role="status">No {onlyStarred ? "starred " : ""}client matches “{q.trim()}”.</p><Button variant="ghost" size="sm" onClick={() => setQ("")}>Clear search</Button></div>}
      <ul className={cn("hidden max-h-[min(65vh,40rem)] divide-y overflow-y-auto rounded-xl border bg-card shadow-soft scrollbar-thin xl:block", listed.length === 0 && "xl:hidden")} aria-label={label}>
        {listed.map((r) => (
          <li key={r.id}>
            {stars ? (
              // The star is its own button beside the row, so a click on it never also opens the row (and no button sits inside a button).
              <div
                onClick={() => onPick(r.id)}
                className={cn("flex min-h-11 w-full cursor-pointer items-center gap-2 border-l-2 border-transparent px-3 py-2 text-left text-sm transition-colors hover:bg-muted", value === r.id && "border-primary bg-primary/5 font-medium")}
              >
                <button
                  type="button"
                  aria-current={value === r.id ? "true" : undefined}
                  className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="block truncate" title={r.name}>
                    {r.name}
                  </span>
                  {r.sub && <span className="block truncate text-[11px] font-normal text-muted-foreground">{r.sub}</span>}
                </button>
                {starButton(r)}
                <Chip variant={r.status.variant}>{r.status.text}</Chip>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onPick(r.id)}
                aria-current={value === r.id ? "true" : undefined}
                className={cn("flex min-h-11 w-full items-center justify-between gap-2 border-l-2 border-transparent px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", value === r.id && "border-primary bg-primary/5 font-medium")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate" title={r.name}>
                    {r.name}
                  </span>
                  {r.sub && <span className="block truncate text-[11px] font-normal text-muted-foreground">{r.sub}</span>}
                </span>
                <Chip variant={r.status.variant}>{r.status.text}</Chip>
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The report as it will print, drawn in a frame that is as tall as the report itself, so the page is the only thing that scrolls.
 * The ref is the frame (to print it). The report is its own document with its own print styles (docs §13).
 */
export const ReportFrame = React.forwardRef<HTMLIFrameElement, { title: string; html: string }>(function ReportFrame({ title, html }, ref) {
  const own = React.useRef<HTMLIFrameElement | null>(null);
  const linkCleanup = React.useRef<(() => void) | undefined>(undefined);
  const fit = React.useCallback(() => {
    const el = own.current;
    const doc = el?.contentDocument;
    if (!el || !doc) return;
    // From nothing, so a report that got shorter (a wider window) shrinks too, not only grows.
    el.style.height = "0px";
    const h = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
    el.style.height = `${h > 0 ? h : 480}px`;
  }, []);
  React.useEffect(() => {
    window.addEventListener("resize", fit);
    return () => { window.removeEventListener("resize", fit); linkCleanup.current?.(); };
  }, [fit]);
  return (
    <iframe
      ref={(el) => {
        own.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      title={title}
      srcDoc={html}
      sandbox="allow-same-origin allow-modals"
      onLoad={() => {
        linkCleanup.current?.();
        const doc = own.current?.contentDocument;
        linkCleanup.current = doc ? attachPreviewLinks(doc) : undefined;
        fit();
        void own.current?.contentDocument?.fonts?.ready.then(fit);
      }}
      className="block min-h-96 w-full rounded-xl border bg-white shadow-soft"
    />
  );
});

/**
 * "Download PDF": the browser's print dialog with the file name already filled in. The dialog proposes the page's title as the name, so the title
 * of the report page (and of this one, while printing) is the name; the person picks "Save as PDF" and saves. A browser cannot save a PDF
 * on its own without a PDF library or a server-side Chrome (neither is used here), so the dialog's Save is the one click left.
 */
export function printReport(frame: HTMLIFrameElement | null, fileName: string) {
  const win = frame?.contentWindow;
  if (!frame || !win) return;
  const top = document.title;
  const restore = () => {
    document.title = top;
  };
  document.title = fileName;
  if (frame.contentDocument) frame.contentDocument.title = fileName;
  // Chrome holds print() until the dialog closes; others return at once, so the page's own title comes back when printing ends.
  window.addEventListener("afterprint", restore, { once: true });
  win.addEventListener("afterprint", restore, { once: true });
  window.setTimeout(restore, 120_000);
  win.focus();
  win.print();
}

/** "Download PDF" (the main action) and "Full screen": the two buttons of a report in the order they sit in the action row. */
export function ReportViewButtons({ onDownload, onFull, disabled, downloading }: { onDownload: () => void; onFull: () => void; disabled?: boolean; downloading?: boolean }) {
  return (
    <>
      <Button disabled={disabled} onClick={onDownload} title="Download the report as a PDF.">
        {downloading ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />} {downloading ? "Preparing PDF…" : "Download PDF"}
      </Button>
      <Button variant="outline" disabled={disabled} onClick={onFull}>
        <Maximize2 aria-hidden /> Full screen
      </Button>
    </>
  );
}

/**
 * The report filling the window: the same page as the frame, in a dialog with Download PDF and Close. Esc closes it, also while the report
 * itself has the keyboard (the report is its own document, so the key is listened for there too).
 */
export function FullScreenReport({ open, onClose, title, html, fileName, onDownload }: { open: boolean; onClose: () => void; title: string; html: string; fileName: string; onDownload?: () => void }) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const cleanup = React.useRef<(() => void) | undefined>(undefined);
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => () => cleanup.current?.(), []);
  const attach = () => {
    cleanup.current?.();
    const doc = frame.current?.contentDocument;
    if (!doc) { cleanup.current = undefined; return; }
    const keydown = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    const detachLinks = attachPreviewLinks(doc);
    doc.addEventListener("keydown", keydown);
    cleanup.current = () => { detachLinks(); doc.removeEventListener("keydown", keydown); };
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="inset-0 left-0 top-0 flex h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 sm:p-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card py-2 pl-4 pr-14">
          <div className="min-w-0 flex-1 basis-40">
            <DialogTitle className="truncate">{title}</DialogTitle>
            <DialogDescription className="text-xs">Press Esc to close.</DialogDescription>
          </div>
          <Button onClick={onDownload ?? (() => printReport(frame.current, fileName))}>
            <Download aria-hidden /> Download PDF
          </Button>
        </div>
        <iframe ref={frame} title={title} srcDoc={html} sandbox="allow-same-origin allow-modals" onLoad={attach} className="block min-h-0 w-full flex-1 bg-white" />
      </DialogContent>
    </Dialog>
  );
}

/** The copy button: "Copied" for two seconds, or "failed" when the browser refused (so the screen can say so). */
export function useCopy() {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const copy = React.useCallback((text: string) => {
    const done = (s: "copied" | "failed") => {
      setState(s);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), 2000);
    };
    const written = navigator.clipboard?.writeText(text);
    if (!written) return done("failed");
    written.then(
      () => done("copied"),
      () => done("failed"),
    );
  }, []);
  return { state, copy };
}

/**
 * The private link of an approved report. `busy` is the name of the action running ("share-new", "share-off"): the two that cannot
 * be undone (a new link kills the old one, turning it off closes it) take a second click.
 */
export function PrivateLink({
  link,
  busy,
  onMake,
  onNew,
  onOff,
  intro,
}: {
  link: string | null;
  busy: string | null;
  onMake: () => void;
  onNew: () => void;
  onOff: () => void;
  intro?: string;
}) {
  const { state, copy } = useCopy();
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Private link</h3>
      {link ? (
        <>
          {intro && <p className="text-xs text-muted-foreground">{intro}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Input readOnly value={link} aria-label="Private link" className="w-full min-w-0 font-mono text-xs sm:w-auto sm:flex-1" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => copy(link)}>
              <Copy aria-hidden /> {state === "copied" ? "Copied" : "Copy"}
            </Button>
            <ConfirmCost label="New link" variant="destructive" title="The old link stops working" busy={busy === "share-new"} disabled={!!busy} onConfirm={onNew} />
            <ConfirmCost label="Turn the link off" variant="destructive" busy={busy === "share-off"} disabled={!!busy} onConfirm={onOff} />
          </div>
          {state === "failed" && <Note tone="warning">Couldn't copy it. Click the link, then copy it yourself.</Note>}
        </>
      ) : (
        <Button type="button" variant="outline" disabled={!!busy} onClick={onMake}>
          {busy === "share-new" && <Loader2 className="animate-spin" aria-hidden />}Make a private link
        </Button>
      )}
    </Card>
  );
}
