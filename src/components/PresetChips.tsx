import { PRESETS } from "@/lib/engine/opportunities";
import { cn } from "@/lib/utils";

export function PresetChips({
  keys,
  active,
  onChange,
}: {
  keys: string[];
  active: string | null;
  onChange: (key: string | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {keys.map((key) => {
        const p = PRESETS[key];
        if (!p) return null;
        const on = active === key;
        return (
          <button
            key={key}
            title={p.hint}
            onClick={() => onChange(on ? null : key)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              on
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}
