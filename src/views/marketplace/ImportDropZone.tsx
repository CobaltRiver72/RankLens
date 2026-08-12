// ---------------------------------------------------------------------------
// Drag-and-drop file import for the Link Marketplace, alongside (never
// instead of) the existing toolbar file-picker buttons — same handlers, second
// entry point.
//
// Why two drop targets instead of one: a dropped file is genuinely ambiguous
// between the two importers. A LinkDetective price sheet and an Ahrefs report
// export are both "a CSV with a Domain column", and feeding one to the other's
// parser writes wrong numbers onto real vendor rows. Content-sniffing would be
// a guess, and a wrong guess here is a data-integrity bug, so the drop surface
// asks instead: drag anywhere over the page, get two labelled targets, drop on
// the one you mean. One gesture, no guessing.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Upload, FileSpreadsheet } from "lucide-react";

/**
 * True while a drag carrying FILES is anywhere over the window.
 *
 * Uses an enter/leave counter rather than a plain boolean because dragenter/
 * dragleave also fire for every child element the cursor crosses — a boolean
 * flickers off the moment you drag over a nested node, which makes the overlay
 * strobe and drops land on nothing. The counter only reaches 0 when the cursor
 * has genuinely left the window.
 *
 * Also filters on dataTransfer.types containing "Files", so dragging selected
 * TEXT around the page (or a link out of the table) doesn't raise an import
 * overlay at someone who wasn't importing anything.
 */
function useWindowFileDrag(): [boolean, () => void] {
  const [dragging, setDragging] = React.useState(false);
  const depth = React.useRef(0);

  // A drop landing ON a target stops propagation (so the drop isn't also
  // handled as a stray window drop), which means the window-level reset below
  // never runs and the overlay would stay up forever. The target calls this
  // instead — explicit, rather than depending on listener ordering.
  const reset = React.useCallback(() => {
    depth.current = 0;
    setDragging(false);
  }, []);

  React.useEffect(() => {
    function carriesFiles(e: DragEvent): boolean {
      const types = e.dataTransfer?.types;
      return !!types && Array.prototype.includes.call(types, "Files");
    }

    function onEnter(e: DragEvent) {
      if (!carriesFiles(e)) return;
      depth.current += 1;
      setDragging(true);
    }
    function onLeave(e: DragEvent) {
      if (!carriesFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    }
    function onDragOver(e: DragEvent) {
      // Without this the browser treats the whole window as a navigation
      // target: a file dropped anywhere outside a real drop zone opens it and
      // navigates away from the app. Cancelling the default keeps a missed
      // drop as a harmless no-op.
      if (carriesFiles(e)) e.preventDefault();
    }
    function onDrop(e: DragEvent) {
      if (!carriesFiles(e)) return;
      e.preventDefault(); // same reason as onDragOver
      depth.current = 0;
      setDragging(false);
    }

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return [dragging, reset];
}

function Target({
  icon,
  title,
  hint,
  onFiles,
  disabled,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  onFiles: (files: File[]) => void;
  disabled: boolean;
}) {
  const [over, setOver] = React.useState(false);

  return (
    <div
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        e.stopPropagation();
        // "copy" (not the default "move") so the cursor shows the right affordance.
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        e.stopPropagation();
        setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        // A dropped FOLDER shows up as a zero-size entry with no type rather
        // than its contents; there's no reliable synchronous way to expand it
        // here, so drop it and let the caller's "N files processed" message
        // reflect only what actually arrived.
        const real = files.filter((f) => f.size > 0 || f.type !== "");
        // Always call back, even when disabled or empty — the parent owns both
        // dismissing the overlay and the busy check. Returning early here is
        // what previously left the overlay stranded on a mistimed drop.
        onFiles(real);
      }}
      className={
        "flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors " +
        (disabled
          ? "cursor-not-allowed border-border bg-muted/30 opacity-60"
          : over
            ? "border-primary bg-primary/10"
            : "border-border bg-card hover:border-primary/50")
      }
    >
      <div className={over && !disabled ? "text-primary" : "text-muted-foreground"}>{icon}</div>
      <div className="text-sm font-medium">{title}</div>
      <div className="max-w-[22rem] text-xs text-muted-foreground">{hint}</div>
    </div>
  );
}

/**
 * Renders nothing until files are dragged over the window, then covers the
 * page with the two drop targets. `busy` mirrors the toolbar's shared import
 * gate so a drop can't start a second import while one is already running.
 */
export function ImportDropOverlay({
  onPriceSheetFiles,
  onAhrefsFiles,
  busy,
}: {
  onPriceSheetFiles: (files: File[]) => void;
  onAhrefsFiles: (files: File[]) => void;
  busy: boolean;
}) {
  const [dragging, reset] = useWindowFileDrag();
  if (!dragging) return null;

  // Dismiss the overlay on EVERY drop attempt, including one that lands while
  // busy and imports nothing — otherwise a mistimed drop leaves the user stuck
  // behind a full-screen overlay with no way out.
  function handle(run: (files: File[]) => void) {
    return (files: File[]) => {
      reset();
      if (!busy && files.length > 0) run(files);
    };
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-8 backdrop-blur-sm">
      <div className="w-full max-w-3xl space-y-3">
        <div className="text-center">
          <h2 className="text-base font-semibold">
            {busy ? "An import is already running…" : "Drop onto the importer you want"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {busy
              ? "Wait for it to finish, then drop again."
              : "A price sheet and an Ahrefs export are both just “a CSV with a Domain column” — picking for you could write the wrong numbers onto real vendors, so choose the one you mean."}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Target
            disabled={busy}
            icon={<Upload className="h-7 w-7" />}
            title="Price sheet CSV"
            hint="LinkDetective-style export — pricing, seller contacts, DR/traffic. Adds vendors that aren't here yet."
            onFiles={handle(onPriceSheetFiles)}
          />
          <Target
            disabled={busy}
            icon={<FileSpreadsheet className="h-7 w-7" />}
            title="Ahrefs data"
            hint="Any number of Ahrefs exports. Updates DR/Traffic from the contents and logs a backlink scan from each filename. Never adds new vendors."
            onFiles={handle(onAhrefsFiles)}
          />
        </div>
      </div>
    </div>
  );
}
