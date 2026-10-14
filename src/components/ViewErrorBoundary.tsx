import * as React from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Note } from "@/components/ui/note";

/**
 * Keeps one broken view from taking the whole app down.
 *
 * A Rules-of-Hooks violation inside a single table component rendered the entire
 * application as a blank white page — no sidebar, no navigation, no way to reach
 * a working screen or read the error. For a tool someone runs their business
 * from, a total blackout is a far worse failure than a broken panel, and React
 * gives no default recovery: an uncaught render error unmounts the whole tree.
 *
 * Deliberately NOT a "try again" that re-renders the same view. A render error is
 * almost always deterministic, so that mostly re-crashes and teaches the operator
 * the app is flaky. Switching views remounts this boundary with a fresh key, which
 * is the recovery that actually works. "Reload" is a whole-page reload, not a retry.
 *
 * The one error a reload DOES fix is a missing code chunk. A deploy replaces the
 * built files, so a tab opened before it asks for chunks that no longer exist,
 * and the lazy view (or the command bar, or the drawer) fails to load. That case
 * says what happened and offers the reload.
 *
 * What the operator sees is a plain sentence (docs/DESIGN-SYSTEM.md §9: never a stack on screen). The error's own words and stack are
 * one click away on "Copy details", for pasting to whoever fixes it.
 */
interface Props {
  children: React.ReactNode;
  /** A small dialog instead of the full-panel note — for the drawer and the command bar, which have no page to draw in. */
  compact?: boolean;
  /** Called by the compact notice's Close; it should unmount or retarget whatever crashed. */
  onReset?: () => void;
  /** Any change of this value clears a caught error — the drawer pointed at another row. */
  resetKey?: unknown;
}

interface State {
  error: Error | null;
}

const MISSING_CHUNK =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError/i;

/** Puts the error's message and stack on the clipboard, so it can be pasted into a message to whoever fixes it. */
function CopyDetails({ error }: { error: Error }) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        const text = `${error.name}: ${error.message}\n${error.stack ?? ""}`;
        try {
          void navigator.clipboard.writeText(text).then(
            () => setState("copied"),
            () => setState("failed"),
          );
        } catch {
          setState("failed"); // no clipboard in this browser context
        }
      }}
    >
      {state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : "Copy details"}
    </Button>
  );
}

export class ViewErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Left in production on purpose: without it the only record of a crash is a
    // blank screen, and the operator cannot tell a bug from a bad connection.
    console.error("[ranklens] view crashed:", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const updated = MISSING_CHUNK.test(error.message);
    const reload = (
      <Button type="button" variant={updated ? "default" : "outline"} size="sm" onClick={() => window.location.reload()}>
        Reload
      </Button>
    );

    if (this.props.compact) {
      const close = () => {
        this.props.onReset?.();
        this.setState({ error: null });
      };
      return (
        <Dialog open onOpenChange={(v) => !v && close()}>
          <DialogContent role="alertdialog">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-bad">
                <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden />
                {updated ? "RankLens was updated since this tab opened" : "This panel hit an error"}
              </DialogTitle>
              <DialogDescription>
                {updated ? "Reload to get the new version." : "The rest of the app still works. Nothing was saved or lost: this is a display problem, not a data one."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-wrap">
              {updated ? reload : <CopyDetails error={error} />}
              <Button type="button" variant="ghost" size="sm" onClick={close}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      );
    }

    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <Note
          tone="bad"
          actions={
            <>
              {!updated && <CopyDetails error={error} />}
              {reload}
            </>
          }
        >
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
            {updated ? "RankLens was updated since this tab opened" : "This screen hit an error"}
          </p>
          <p className="mt-1">
            {updated
              ? "This screen's code is no longer on the server. Reload to get the new version."
              : "The rest of the app still works: pick another page in the sidebar. Nothing was saved or lost; this is a display problem, not a data one."}
          </p>
        </Note>
      </div>
    );
  }
}
