import * as React from "react";
import { TriangleAlert } from "lucide-react";

/**
 * Keeps one broken view from taking the whole app down.
 *
 * A Rules-of-Hooks violation inside a single table component rendered the entire
 * application as a blank white page — no sidebar, no navigation, no way to reach
 * a working screen or read the error. For a tool someone runs their business
 * from, a total blackout is a far worse failure than a broken panel, and React
 * gives no default recovery: an uncaught render error unmounts the whole tree.
 *
 * Deliberately NOT a retry button. A render error is almost always deterministic,
 * so "try again" mostly re-crashes and teaches the operator the app is flaky.
 * Switching views remounts this boundary with a fresh key, which is the recovery
 * that actually works.
 *
 * The one error a reload DOES fix is a missing code chunk. A deploy replaces the
 * built files, so a tab opened before it asks for chunks that no longer exist,
 * and the lazy view (or the command bar, or the drawer) fails to load. That case
 * says what happened and offers the reload.
 */
interface Props {
  children: React.ReactNode;
  /** A small floating notice instead of the full-panel one — for the drawer and the command bar. */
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
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md border bg-background px-2.5 py-1 text-xs font-medium hover:bg-accent"
      >
        Reload
      </button>
    );

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-lg border bg-card p-3 text-sm shadow-lg"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div className="min-w-0">
            <p className="font-medium">{updated ? "RankLens was updated since this tab opened." : "This panel hit an error."}</p>
            <p className="mt-0.5 break-words text-xs text-muted-foreground">
              {updated ? "Reload to get the new version." : error.message}
            </p>
            <div className="mt-2 flex gap-2">
              {updated && reload}
              <button
                type="button"
                onClick={() => {
                  this.props.onReset?.();
                  this.setState({ error: null });
                }}
                className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="mx-auto flex h-full max-w-3xl flex-col items-start gap-3 p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-red-600">
          <TriangleAlert className="h-4 w-4" /> {updated ? "RankLens was updated since this tab opened" : "This screen hit an error"}
        </div>
        {updated ? (
          <>
            <p className="text-sm text-muted-foreground">
              This screen&apos;s code is no longer on the server. Reload to get the new version.
            </p>
            {reload}
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              The rest of the app still works — pick another view in the sidebar. Nothing was saved or lost; this is a
              display error, not a data one.
            </p>
            <pre className="max-w-full overflow-x-auto rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              {error.message}
            </pre>
          </>
        )}
      </div>
    );
  }
}
