// ---------------------------------------------------------------------------
// The clock in the header: a small analogue dial with the date, the zone's name and its label beside it ("Thu, Oct 15 · Pacific time · PDT"),
// in the owner's time zone (Settings → Time zone; default Pacific). Neutral colours; the one accent is on the hands. It ticks each minute and
// its text hides below 1024 px (the dial stays: the top bar has to fit at 800 px).
//
// A click opens it bigger (2026-10-15: "it's too small to read"): a large dial with a second hand, the time in digits, the full date and the
// zone. Open, it ticks every second; closed, every minute.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import { fmtClockLine, fmtTime, zoneParts } from "@/lib/ui/format";
import { useOwnerZone } from "@/lib/ui/useOwnerZone";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** An analogue dial of `size` px. `seconds` adds a second hand. */
function Dial({ size, parts, seconds = false }: { size: number; parts: ReturnType<typeof zoneParts>; seconds?: boolean }) {
  const c = size / 2;
  const k = size / 28; // every length scales from the 28 px header dial
  const hand = (turns: number, length: number, width: number, cls: string) => {
    const a = turns * 2 * Math.PI;
    return <line x1={c} y1={c} x2={c + Math.sin(a) * length} y2={c - Math.cos(a) * length} strokeWidth={width} strokeLinecap="round" className={cls} />;
  };
  const marks = seconds ? Array.from({ length: 12 }, (_, i) => i) : [0, 3, 6, 9];
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
      <circle cx={c} cy={c} r={c - k} className="fill-card stroke-border" strokeWidth={1.25 * Math.min(k, 2)} />
      {marks.map((h) => {
        const a = (h / 12) * 2 * Math.PI;
        const major = h % 3 === 0;
        const inner = c - (major ? 4.5 : 3.5) * k;
        return <line key={h} x1={c + Math.sin(a) * inner} y1={c - Math.cos(a) * inner} x2={c + Math.sin(a) * (c - 2.5 * k)} y2={c - Math.cos(a) * (c - 2.5 * k)} strokeWidth={major ? Math.min(k, 2.5) : Math.min(k, 2) * 0.6} className="stroke-muted-foreground/60" />;
      })}
      {hand(((parts.hour % 12) + parts.minute / 60) / 12, c - 8 * k, 1.75 * Math.min(k, 2.2), "stroke-primary")}
      {hand((parts.minute + (seconds ? parts.second / 60 : 0)) / 60, c - 4.5 * k, 1.25 * Math.min(k, 2), "stroke-primary")}
      {seconds && hand(parts.second / 60, c - 3.5 * k, 1, "stroke-muted-foreground")}
      <circle cx={c} cy={c} r={1.25 * Math.min(k, 2.5)} className="fill-primary" />
    </svg>
  );
}

/** Now, ticking every second while `fast`, else on each minute (and when the tab comes back). */
function useNow(fast: boolean) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    let t: number;
    const step = fast ? 1000 : 60_000;
    const tick = () => {
      setNow(Date.now());
      t = window.setTimeout(tick, step - (Date.now() % step) + 50);
    };
    setNow(Date.now());
    t = window.setTimeout(tick, step - (Date.now() % step) + 50);
    const onVisible = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fast]);
  return now;
}

export function HeaderClock() {
  const zone = useOwnerZone();
  const [open, setOpen] = React.useState(false);
  const now = useNow(open);
  const p = zoneParts(now, zone);
  const line = fmtClockLine(now, zone);
  const [, zoneName, zoneAbbr] = line.split(" · ");
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="flex shrink-0 items-center gap-2 rounded-md px-1 py-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${line}. Open the clock.`}
          title="Open the clock"
        >
          <Dial size={28} parts={p} />
          <span className="hidden whitespace-nowrap text-xs text-muted-foreground 2xl:inline">{line}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-64 rounded-xl border bg-popover p-4 text-popover-foreground shadow-md">
          <div className="flex flex-col items-center gap-3 text-center">
            <Dial size={132} parts={p} seconds />
            <div className="text-3xl font-semibold tabular-nums tracking-tight" aria-live="off">
              {fmtTime(now, { tz: zone, label: false })}
            </div>
            <div className="text-sm">
              {DAYS[p.weekday]}, {p.day} {MONTHS[p.month - 1]} {p.year}
            </div>
            <div className="text-xs text-muted-foreground">
              {zoneName} · {zoneAbbr}
            </div>
            <p className="text-xs text-muted-foreground">Every time in RankLens is shown in this zone. Change it in Imports → Keys and tokens → Time zone.</p>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
