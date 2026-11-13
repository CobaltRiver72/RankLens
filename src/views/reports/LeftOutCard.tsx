// "What this report leaves out, and why" (Fix 15, 2026-11-13). Owner only: it is never part of the client's page. One short line per part the page does not
// print: a section with no data, an AI part a package does not include, website work for a Google Maps only package, a column nobody has data for.
import { Card } from "@/components/ui/card";
import type { LeftOut } from "@/lib/report/neverEmpty";

export function LeftOutCard({ items }: { items: LeftOut[] }) {
  if (!items.length) return null;
  return (
    <Card className="space-y-2 p-4" data-left-out>
      <h3 className="font-semibold">
        Left out of this report
        <span className="ml-2 text-xs font-normal text-muted-foreground">Only you see this list. The client's page never says it.</span>
      </h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {items.map((x, i) => (
          <li key={`${x.id}-${i}`}>
            <strong>{x.label}</strong>
            <span className="text-muted-foreground"> — {x.why}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
