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
function useWindowFileDrag(): [boolean, number, () => void] {
  const [dragging, setDragging] = React.useState(false);
  // How many files the drag carries. Available pre-drop via dataTransfer.items
  // (filenames deliberately are NOT — the browser withholds them until drop),
  // which is enough to grey out the additive importer when it can't apply.
  const [fileCount, setFileCount] = React.useState(0);
  const depth = React.useRef(0);

  // A drop landing ON a target stops propagation (so the drop isn't also
  // handled as a stray window drop), which means the window-level reset below
  // never runs and the overlay would stay up forever. The target calls this
  // instead — explicit, rather than depending on listener ordering.
  const reset = React.useCallback(() => {
    depth.current = 0;
    setDragging(false);
    setFileCount(0);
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
      const items = e.dataTransfer?.items;
      if (items) setFileCount(Array.prototype.filter.call(items, (i: DataTransferItem) => i.kind === "file").length);
    }
    function onLeave(e: DragEvent) {
      if (!carriesFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) {
        setDragging(false);
        setFileCount(0);
      }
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

  return [dragging, fileCount, reset];
}

/** A single .csv — the only shape the additive price-sheet importer accepts. */
function isSinglePriceSheet(files: File[]): boolean {
  return files.length === 1 && files[0].name.toLowerCase().endsWith(".csv");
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
  onRejected,
  busy,
}: {
  onPriceSheetFiles: (files: File[]) => void;
  onAhrefsFiles: (files: File[]) => void;
  /** Told why a drop was refused, so the page can say so instead of silently doing nothing. */
  onRejected: (msg: string) => void;
  busy: boolean;
}) {
  const [dragging, fileCount, reset] = useWindowFileDrag();
  if (!dragging) return null;

  // The two importers are NOT equally safe to get wrong, so they don't get
  // equal treatment. importAhrefsFiles is match-only — it never creates a
  // vendor, so the worst case of a misdirected drop is nothing happening.
  // The price-sheet importer ADDS rows to a directory shared across every
  // client, so a wrong drop there pollutes global data for everyone. It's
  // therefore restricted to the one unambiguous shape: a single .csv.
  const priceSheetPossible = fileCount === 1;

  // Dismiss the overlay on EVERY drop attempt, including one that imports
  // nothing — otherwise a mistimed or refused drop leaves the user stuck
  // behind a full-screen overlay with no way out.
  function handleAhrefs(files: File[]) {
    reset();
    if (busy || files.length === 0) return;
    onAhrefsFiles(files);
  }

  function handlePriceSheet(files: File[]) {
    reset();
    if (busy || files.length === 0) return;
    // The real guarantee lives here, not in the greyed-out styling: filenames
    // aren't readable until the drop lands, so pre-drop we can only count
    // files. Validate for real now, and refuse out loud rather than importing
    // something ambiguous into shared data.
    if (!isSinglePriceSheet(files)) {
      onRejected(
        files.length > 1
          ? `Price-sheet import takes one CSV at a time (got ${files.length} files) — it adds vendors to the shared directory, so it won't guess. Drop them on "Ahrefs data" instead, or one at a time.`
          : `"${files[0].name}" isn't a .csv — the price-sheet import only accepts a single CSV.`,
      );
      return;
    }
    onPriceSheetFiles(files);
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
            disabled={busy || !priceSheetPossible}
            icon={<Upload className="h-7 w-7" />}
            title="Price sheet CSV"
            hint={
              priceSheetPossible
                ? "LinkDetective-style export — pricing, seller contacts, DR/traffic. Adds vendors that aren't here yet."
                : `One CSV at a time. This adds vendors to the directory shared across every client, so it won't take ${fileCount} files at once.`
            }
            onFiles={handlePriceSheet}
          />
          <Target
            disabled={busy}
            icon={<FileSpreadsheet className="h-7 w-7" />}
            title="Ahrefs data"
            hint="Any number of Ahrefs exports. Updates DR/Traffic from the contents and logs a backlink scan from each filename. Never adds new vendors."
            onFiles={handleAhrefs}
          />
        </div>
      </div>
    </div>
  );
}
