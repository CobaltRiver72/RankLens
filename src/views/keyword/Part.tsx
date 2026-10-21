// One part of the Keyword page, always the same card: a heading, one subtitle line, actions on the right, then the content. It has its own
// loading, error and empty state: a part whose read failed says so and offers "Try again", and the rest of the page carries on
// (docs/DESIGN-SYSTEM.md §9: a plain sentence and a way to try again, never the raw error). A part with nothing to show collapses to one line
// ("Map grid · Not scanned yet" and its link) instead of a big empty box.

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { ReadError, Reading } from "@/views/ai/parts";
import type { Read } from "./useRead";

/** The anchor ids of the page's parts, in order: the section bar's jump links. */
export const PART_IDS = ["chart", "gsc", "google", "maps", "grid", "ai", "competitors", "notes", "settings"] as const;
export type PartId = (typeof PART_IDS)[number];

export function Part({
  id,
  title,
  description,
  actions,
  what,
  reads = [],
  empty,
  className,
  children,
}: {
  id: PartId;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  what: string;
  /** Every read the part needs; the part shows "Reading …" until all have answered, and the first error. */
  reads?: readonly Read<unknown>[];
  /** Nothing to show: the part is one line, `text` and the link that goes where it gets filled. */
  empty?: { text: React.ReactNode; action?: React.ReactNode } | null;
  className?: string;
  children?: React.ReactNode;
}) {
  const failed = reads.find((r) => r.error);
  const loading = !failed && reads.some((r) => r.loading);
  const anchor = `kw-${id}`;
  if (!failed && !loading && empty) {
    return (
      <Card id={anchor} className={`scroll-mt-16 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 ${className ?? ""}`}>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <span className="min-w-0 flex-1 text-sm text-muted-foreground">{empty.text}</span>
        {empty.action ?? actions}
      </Card>
    );
  }
  return (
    <Card id={anchor} className={`scroll-mt-16 min-w-0 p-4 ${className ?? ""}`}>
      <Section title={title} description={description} actions={actions}>
        {failed ? <ReadError what={what} onRetry={() => reads.forEach((r) => r.error && r.reload())} /> : loading ? <Reading what={what} /> : children}
      </Section>
    </Card>
  );
}
