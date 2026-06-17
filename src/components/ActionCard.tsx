import * as React from "react";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PositionBadge } from "@/components/PositionBadge";
import { cn } from "@/lib/utils";

export interface ActionItem {
  value: string;
  label: string;
  position: number;
  secondary: React.ReactNode;
}

export function ActionCard({
  icon: Icon,
  title,
  hint,
  accent,
  items,
  emptyText,
  onItemClick,
  onViewAll,
  viewAllLabel = "View all",
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  hint: string;
  accent: string; // tailwind text color class for the icon
  items: ActionItem[];
  emptyText: string;
  onItemClick: (value: string) => void;
  onViewAll: () => void;
  viewAllLabel?: string;
}) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start gap-3">
        <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent", accent)}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h3 className="font-semibold leading-tight">{title}</h3>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <span className="ml-auto rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold tabular-nums">
          {items.length}
        </span>
      </div>

      <div className="mt-4 flex-1 space-y-1">
        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          items.slice(0, 5).map((it) => (
            <button
              key={it.value}
              onClick={() => onItemClick(it.value)}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
            >
              <span className="min-w-0 flex-1 truncate" title={it.value}>
                {it.label}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{it.secondary}</span>
              <PositionBadge position={it.position} className="shrink-0" />
            </button>
          ))
        )}
      </div>

      {items.length > 0 && (
        <button
          onClick={onViewAll}
          className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          {viewAllLabel} <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </Card>
  );
}
