// A copy button on every field of a kit: what you paste into a vendor's order
// form, one click each.

import * as React from "react";
import { Check, Copy } from "lucide-react";
import type { CopyField } from "@/lib/placement/kit";
import { cn } from "@/lib/utils";

export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const [done, setDone] = React.useState(false);
  const timer = React.useRef<number>();
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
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
      className={cn("inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-40", done && "border-emerald-400 text-emerald-700", className)}
    >
      {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

/** Every field to paste, each with its button. */
export function KitCopyFields({ fields }: { fields: CopyField[] }) {
  if (!fields.length) return null;
  return (
    <section aria-label="Copy fields" className="space-y-1.5">
      <h3 className="text-sm font-semibold">Copy for the order form</h3>
      <ul className="divide-y rounded-md border">
        {fields.map((f) => (
          <li key={f.key} className="flex items-start gap-2 p-2 text-xs">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-muted-foreground">{f.label}</div>
              <div className="line-clamp-3 whitespace-pre-wrap break-words">{f.value}</div>
            </div>
            <CopyButton value={f.value} label={f.label} />
          </li>
        ))}
      </ul>
    </section>
  );
}
