// A copy button on every field of a kit: what you paste into a vendor's order
// form, one click each.

import * as React from "react";
import { Check, Copy } from "lucide-react";
import type { CopyField } from "@/lib/placement/kit";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/section";
import { cn } from "@/lib/utils";

export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const [done, setDone] = React.useState(false);
  const timer = React.useRef<number>();
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      title={`Copy ${label.toLowerCase()}`}
      aria-label={`Copy ${label}`}
      disabled={!value}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          // Clipboard blocked (insecure context): fall back to a selection copy.
          const ta = document.createElement("textarea");
          ta.value = value;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        setDone(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setDone(false), 1500);
      }}
      className={cn("text-muted-foreground", done && "text-good", className)}
    >
      {done ? <Check aria-hidden /> : <Copy aria-hidden />}
      {done ? "Copied" : "Copy"}
    </Button>
  );
}

/** Every field to paste, each with its button. */
export function KitCopyFields({ fields }: { fields: CopyField[] }) {
  if (!fields.length) return null;
  return (
    <Section title="Copy for the order form">
      <ul className="divide-y rounded-lg border">
        {fields.map((f) => (
          <li key={f.key} className="flex items-start gap-2 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-muted-foreground">{f.label}</div>
              <div className="line-clamp-3 whitespace-pre-wrap break-words">{f.value}</div>
            </div>
            <CopyButton value={f.value} label={f.label} />
          </li>
        ))}
      </ul>
    </Section>
  );
}
