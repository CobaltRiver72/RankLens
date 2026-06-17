import { cn } from "@/lib/utils";

export type Scope = "active" | "all";

export function ScopeToggle({
  value,
  onChange,
  disabled,
}: {
  value: Scope;
  onChange: (s: Scope) => void;
  disabled?: boolean;
}) {
  const opts: { key: Scope; label: string }[] = [
    { key: "active", label: "This snapshot" },
    { key: "all", label: "All snapshots" },
  ];
  return (
    <div className={cn("flex overflow-hidden rounded-md border", disabled && "opacity-50")}>
      {opts.map((o) => (
        <button
          key={o.key}
          disabled={disabled}
          onClick={() => onChange(o.key)}
          className={cn(
            "px-3 py-1.5 text-xs font-medium transition-colors",
            value === o.key ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
