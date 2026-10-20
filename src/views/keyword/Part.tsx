// One titled part of the Keyword page with its own loading, error and empty state: a part whose read failed says so and offers "Try again",
// and the rest of the page carries on (docs/DESIGN-SYSTEM.md §9: a plain sentence and a way to try again, never the raw error).

import * as React from "react";
import { Section } from "@/components/ui/section";
import { ReadError, Reading } from "@/views/ai/parts";
import type { Read } from "./useRead";

/** `reads`: every read the part needs; the part shows "Reading …" until all have answered, and the first error. */
export function Part({ id, title, description, actions, what, reads = [], children }: { id: string; title: string; description?: React.ReactNode; actions?: React.ReactNode; what: string; reads?: readonly Read<unknown>[]; children?: React.ReactNode }) {
  const failed = reads.find((r) => r.error);
  const loading = !failed && reads.some((r) => r.loading);
  return (
    <div id={`kw-${id}`} className="scroll-mt-4">
      <Section title={title} description={description} actions={actions}>
        {failed ? <ReadError what={what} onRetry={() => reads.forEach((r) => r.error && r.reload())} /> : loading ? <Reading what={what} /> : children}
      </Section>
    </div>
  );
}
