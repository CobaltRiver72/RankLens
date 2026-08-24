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
 */
interface State {
  error: Error | null;
}

export class ViewErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Left in production on purpose: without it the only record of a crash is a
    // blank screen, and the operator cannot tell a bug from a bad connection.
    console.error("[ranklens] view crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto flex h-full max-w-3xl flex-col items-start gap-3 p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-red-600">
          <TriangleAlert className="h-4 w-4" /> This screen hit an error
        </div>
        <p className="text-sm text-muted-foreground">
          The rest of the app still works — pick another view in the sidebar. Nothing was saved or lost; this is a
          display error, not a data one.
        </p>
        <pre className="max-w-full overflow-x-auto rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          {this.state.error.message}
        </pre>
      </div>
    );
  }
}
