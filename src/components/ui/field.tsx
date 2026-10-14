import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A form field (docs/DESIGN-SYSTEM.md §6): the label ABOVE the control, the control, then help text in grey and the error in red under
 * it. One field is one label; never put a label to the left of a control. Wrap the control in it:
 *
 *   <Field label="Start date" help="Reports measure from here." error={err}><Input type="date" … /></Field>
 */
export function Field({
  label,
  help,
  error,
  htmlFor,
  required,
  children,
  className,
}: {
  label: React.ReactNode;
  help?: React.ReactNode;
  error?: React.ReactNode;
  /** The id of the control, when the child is not one element (a group of controls). Otherwise the child gets an id and the label points at it. */
  htmlFor?: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  // The label is tied to the control: the child gets the id the label points at (unless it already has one).
  const auto = React.useId();
  const only = React.isValidElement(children) ? (children as React.ReactElement<{ id?: string }>) : null;
  const id = htmlFor ?? only?.props.id ?? auto;
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {required && <span className="ml-0.5 text-bad">*</span>}
      </label>
      {only && !only.props.id ? React.cloneElement(only, { id }) : children}
      {help && !error && <p className="text-xs text-muted-foreground">{help}</p>}
      {error && (
        <p className="text-xs text-bad" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The one drop-down. A native select (it opens the phone's own picker), drawn like an Input: h-9, or h-8 with `size="sm"` beside
 * small buttons. Never a bare `<select>`: those were drawn five different ways. For two or three options that sit side by side use
 * `Segmented`; for yes/no use a checkbox.
 */
export const Select = React.forwardRef<HTMLSelectElement, Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> & { size?: "sm" | "default" }>(
  function Select({ className, size = "default", children, ...props }, ref) {
    return (
      <div className={cn("relative inline-flex min-w-0 max-w-full", className?.includes("w-full") && "w-full")}>
        <select
          ref={ref}
          className={cn(
            "w-full min-w-0 appearance-none truncate rounded-md border border-input bg-card pl-3 pr-8 shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            size === "sm" ? "h-8 text-xs" : "h-9 text-sm",
            className,
          )}
          {...props}
        >
          {children}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </div>
    );
  },
);

/**
 * A checkbox or radio with its label on the RIGHT and the control in the brand colour (docs/DESIGN-SYSTEM.md §6). The text is the
 * label (clicking it ticks the box); `help` is the grey line under it. Do not write `<label><input type="checkbox" …/> …</label>` by hand.
 */
export function CheckRow({
  checked,
  onChange,
  label,
  help,
  type = "checkbox",
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: React.ReactNode;
  help?: React.ReactNode;
  type?: "checkbox" | "radio";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cn("flex min-w-0 items-start gap-2 text-sm", disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer", className)}>
      <input type={type} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0">
        <span className="block">{label}</span>
        {help && <span className="block text-xs text-muted-foreground">{help}</span>}
      </span>
    </label>
  );
}
