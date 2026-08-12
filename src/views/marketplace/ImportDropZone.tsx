// ---------------------------------------------------------------------------
// Drag-and-drop import for the Link Marketplace — now ONE target: an Ahrefs
// referring-domains / backlink-profile CSV.
//
// This file used to argue at length FOR two targets, on the grounds that a
// dropped CSV is ambiguous between the price-sheet importer and the Ahrefs
// metrics importer, and that guessing wrong writes bad numbers onto real
// vendors. That reasoning was sound about the OLD pair of importers and is now
// obsolete, for a specific reason: the unified importer never infers pricing
// from a header alias. It reads Domain / DR / Traffic, treats every price as
// something only LinkDetective may supply, and shows a full pre-flight plan
// before writing anything — so there is no longer a wrong-parser outcome to
// protect against, and nothing to ask the user to disambiguate.
//
// The old two-target surface was also actively dangerous, which is what settled
// it. importCsv.ts's aliases match `Domain` / `DR` / `Traffic ` — the real
// Ahrefs refdomains headers — so dropping a refdomains export on the left-hand
// "Price sheet CSV" target silently added its rows as priceless vendors to a
// directory shared across every client. That has already happened once in the
// live database: 549 rows carry
// `source: "import:www.xpel.com-refdomains-subdomains_…csv"`. Unifying the drop
// removes that gun.
//
// The price-sheet importer itself is deliberately KEPT and untouched, behind the
// toolbar's "Import CSV" button. The request was to unify drag-and-drop, not to
// delete a working importer nobody asked to remove — a genuine LinkDetective
// price-sheet export is still a real thing the agency receives, and the toolbar
// button is an unambiguous, deliberately-chosen path to it.
// ---------------------------------------------------------------------------

import * as React from "react";
import { FileSpreadsheet } from "lucide-react";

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
  // which is enough to say up front that this importer takes one file.
  const [fileCount, setFileCount] = React.useState(0);
  const depth = React.useRef(0);

  // A drop landing ON the target stops propagation (so the drop isn't also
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

/**
 * Renders nothing until files are dragged over the window, then covers the page
 * with the single drop target. `busy` mirrors the toolbar's shared import gate
 * so a drop can't start a second import while one is already running.
 *
 * ONE file at a time, enforced for real at drop time (filenames aren't readable
 * before then): the confirm dialog shows one file's classification and one
 * quota figure, and a multi-file drop would either need N dialogs or a merged
 * plan whose per-file provenance — the `source` string and the backlink-scan
 * log's target domain — no longer exists.
 */
export function ImportDropOverlay({
  onRefDomainsFile,
  onRejected,
  busy,
}: {
  onRefDomainsFile: (file: File) => void;
  /** Told why a drop was refused, so the page can say so instead of silently doing nothing. */
  onRejected: (msg: string) => void;
  busy: boolean;
}) {
  const [dragging, fileCount, reset] = useWindowFileDrag();
  const [over, setOver] = React.useState(false);
  if (!dragging) return null;

  function handleFiles(files: File[]) {
    // Dismiss the overlay on EVERY drop attempt, including one that imports
    // nothing — otherwise a mistimed or refused drop leaves the user stuck
    // behind a full-screen overlay with no way out.
    reset();
    setOver(false);
    if (busy) return;
    if (files.length === 0) {
      // A folder reports size 0 with an empty type and is filtered out at the
      // drop site, as is a 0-byte file — so this branch is reachable, and it used
      // to return silently: the overlay vanished and nothing happened at all,
      // while the comment at the drop site claimed "the rejection message covers
      // it." There was no message.
      onRejected("Nothing usable in that drop — if it was a folder, drop the .csv file inside it instead.");
      return;
    }
    if (files.length > 1) {
      onRejected(
        `Drop one CSV at a time (got ${files.length}). Each import gets its own pre-flight with its own quota cost, and each file's own target domain is logged separately.`,
      );
      return;
    }
    const file = files[0];
    if (!file.name.toLowerCase().endsWith(".csv")) {
      onRejected(`"${file.name}" isn't a .csv — this importer reads an Ahrefs referring-domains export.`);
      return;
    }
    onRefDomainsFile(file);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-8 backdrop-blur-sm">
      <div className="w-full max-w-2xl space-y-3">
        <div className="text-center">
          <h2 className="text-base font-semibold">
            {busy ? "An import is already running…" : "Drop an Ahrefs referring-domains export"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {busy
              ? "Wait for it to finish, then drop again."
              : "Nothing is imported on drop — you'll see exactly what it would add, update, and spend before anything is written."}
          </p>
        </div>
        <div
          onDragOver={(e) => {
            if (busy) return;
            e.preventDefault();
            e.stopPropagation();
            // "copy" (not the default "move") so the cursor shows the right affordance.
            e.dataTransfer.dropEffect = "copy";
            setOver(true);
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            // dragenter/dragleave bubble, so crossing from the zone onto its own
            // icon or text retargets and fires a leave on the zone — the
            // highlight strobed for the whole drag. Same failure useWindowFileDrag
            // solves with a depth counter at the window level; a containment check
            // is the cheaper equivalent for a single element.
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            setOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const files = Array.from(e.dataTransfer.files ?? []);
            // A dropped FOLDER shows up as a zero-size entry with no type rather
            // than its contents; there's no reliable synchronous way to expand it
            // here, so it's dropped and the rejection message covers it.
            handleFiles(files.filter((f) => f.size > 0 || f.type !== ""));
          }}
          className={
            "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors " +
            (busy
              ? "cursor-not-allowed border-border bg-muted/30 opacity-60"
              : over
                ? "border-primary bg-primary/10"
                : "border-border bg-card hover:border-primary/50")
          }
        >
          <div className={over && !busy ? "text-primary" : "text-muted-foreground"}>
            <FileSpreadsheet className="h-8 w-8" />
          </div>
          <div className="text-sm font-medium">Referring domains CSV</div>
          <div className="max-w-[30rem] text-xs text-muted-foreground">
            One file. Every domain gets the file's DR/Traffic and your tags; ones with no price on file can be priced
            via LinkDetective in the same run, or skipped entirely for free. The file's own target domain gets its
            backlink-scan date logged.
          </div>
          {fileCount > 1 && !busy && (
            <div className="text-xs font-medium text-amber-700">
              {fileCount} files selected — this importer takes one at a time.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
