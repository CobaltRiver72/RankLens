import { positionBand, POSITION_BAND_CLASSES, fmtPos, cn } from "@/lib/utils";

export function PositionBadge({ position, className }: { position: number | null | undefined; className?: string }) {
  const band = positionBand(position);
  const c = POSITION_BAND_CLASSES[band];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums",
        c.bg,
        c.text,
        className,
      )}
      title={c.label}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", c.dot)} />
      {fmtPos(position)}
    </span>
  );
}
