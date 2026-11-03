// The editor, loaded when a screen needs it: TipTap and its extensions are a chunk of their own, so the main bundle (and the Hostinger
// build's memory) never carries them.
import * as React from "react";
import type { RichEditorProps } from "./RichEditor";

const RichEditor = React.lazy(() => import("./RichEditor"));

export type { EditorChange, EditorContext } from "./types";

export function RichEditorLazy(props: RichEditorProps) {
  return (
    <React.Suspense fallback={<div className="h-64 animate-pulse rounded-md border bg-muted/40" role="status" aria-label="Loading the editor" />}>
      <RichEditor {...props} />
    </React.Suspense>
  );
}
