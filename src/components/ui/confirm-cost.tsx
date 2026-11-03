import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { confirmLabel } from "@/lib/ui/format";

/**
 * The second click of every paid or hard-to-undo action (docs/DESIGN-SYSTEM.md §7.3), the same everywhere:
 *
 *   idle      [ Run · about $0.03 ]
 *   asked     [ Yes, run · about $0.03 ]  [ Cancel ]
 *
 * `cost` is the words after the dot ("about $0.03", "$0.12 a month"): a paid action ALWAYS passes it, and a free one that cannot be
 * undone leaves it out (`variant="destructive"`: [ Delete ] → [ Yes, delete ] [ Cancel ]). The first click only asks; nothing is spent
 * until the second. Escape or Cancel puts it back. An action that is free and easy to undo does not use this: it just runs.
 *
 * Do not use `window.confirm` for a cost: the browser's box cannot show the price beside the button it belongs to.
 */
export function ConfirmCost({
  label,
  cost,
  onConfirm,
  busy = false,
  disabled = false,
  variant = "default",
  size = "default",
  icon,
  title,
  className,
}: {
  label: string;
  cost?: string;
  onConfirm: () => void | Promise<void>;
  busy?: boolean;
  disabled?: boolean;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  /** An icon before the label on the first button only. */
  icon?: React.ReactNode;
  title?: string;
  className?: string;
}) {
  const [asked, setAsked] = React.useState(false);
  const tail = cost ? ` · ${cost}` : "";
  // A stale ask must not survive the action being unavailable (the form changed under it): the cost it showed may no longer be the cost.
  React.useEffect(() => {
    if (disabled) setAsked(false);
  }, [disabled]);
  React.useEffect(() => {
    if (!cost) return;
    setAsked(false);
  }, [cost]);

  if (!asked) {
    return (
      <Button type="button" variant={variant} size={size} disabled={disabled || busy} title={title} className={className} onClick={() => setAsked(true)}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : icon}
        {label}
        {tail}
      </Button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2" onKeyDown={(e) => e.key === "Escape" && setAsked(false)}>
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={disabled || busy}
        className={className}
        autoFocus
        onClick={async () => {
          setAsked(false);
          await onConfirm();
        }}
      >
        {confirmLabel(label)}
        {tail}
      </Button>
      <Button type="button" variant="ghost" size={size} onClick={() => setAsked(false)}>
        Cancel
      </Button>
    </span>
  );
}
