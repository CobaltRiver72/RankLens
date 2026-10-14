// Pointer, touch and keyboard → the active point of a chart (docs/PROMPT-INTERACTIVE-CHARTS.md), the same for every hand-drawn chart,
// sparkline and bar in RankLens:
//   - a mouse shows the point under it and hides it on leaving;
//   - a tap shows it and keeps it (a finger can then slide along the chart); a tap elsewhere, or a scroll, hides it; a second tap on the
//     same point opens it (`onActivate`), as a click does with a mouse;
//   - the element can be focused: the arrow keys move point by point, Home and End go to the ends, Enter opens, Escape hides.
// `pick` says which point a pointer is over (null: none). A tap in a clickable table row shows the tooltip without opening the row.

import * as React from "react";
import { stepIndex } from "@/lib/charts/chartMath";

const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

export function useChartPointer<E extends Element>(o: {
  count: number;
  pick: (clientX: number, clientY: number, el: E) => number | null;
  onActivate?: (i: number) => void;
  /** Which point keyboard focus starts on: the newest ("last", time charts) or the first (bars). */
  focusAt?: "first" | "last";
}) {
  const { count, pick, onActivate, focusAt = "last" } = o;
  const ref = React.useRef<E | null>(null);
  const [active, setActive] = React.useState<number | null>(null);
  const pinned = React.useRef(false);
  const lastType = React.useRef<string>("mouse");

  // Fewer points after a range or a toggle: never point past the end.
  React.useEffect(() => {
    if (active != null && active >= count) setActive(count ? count - 1 : null);
  }, [count, active]);

  // A tap elsewhere hides a tooltip opened by touch; any scroll hides one that isn't held by keyboard focus (it would float off its point).
  React.useEffect(() => {
    if (active == null) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        pinned.current = false;
        setActive(null);
      }
    };
    const scroll = () => {
      if (document.activeElement !== ref.current) {
        pinned.current = false;
        setActive(null);
      }
    };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [active]);

  const at = (e: { clientX: number; clientY: number }) => {
    if (!ref.current) return null;
    const i = pick(e.clientX, e.clientY, ref.current);
    return i != null && i >= 0 && i < count ? i : null;
  };

  const handlers = {
    onPointerMove: (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse" && !pinned.current) return;
      const i = at(e);
      if (i != null) setActive(i);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && !pinned.current && document.activeElement !== ref.current) setActive(null);
    },
    onPointerDown: (e: React.PointerEvent) => {
      lastType.current = e.pointerType;
      if (e.pointerType === "mouse") return;
      const i = at(e);
      if (i == null) return;
      if (pinned.current && i === active) onActivate?.(i);
      pinned.current = true;
      setActive(i);
    },
    onClick: (e: React.MouseEvent) => {
      if (lastType.current !== "mouse") {
        // The tap showed the tooltip: it must not also open the row the chart sits in.
        e.stopPropagation();
        return;
      }
      if (!onActivate) return;
      const i = at(e) ?? active;
      if (i != null) {
        e.stopPropagation();
        onActivate(i);
      }
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        pinned.current = false;
        setActive(null);
        return;
      }
      if (e.key === "Enter" && active != null && onActivate) {
        e.preventDefault();
        e.stopPropagation();
        onActivate(active);
        return;
      }
      if (!MOVE_KEYS.has(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      setActive((cur) => {
        // Nothing showing yet: an arrow starts where focus would (the newest point, or a bar's first segment).
        if (cur == null && e.key !== "Home" && e.key !== "End") return count ? (focusAt === "first" ? 0 : count - 1) : null;
        return stepIndex(cur, e.key, count) ?? cur;
      });
    },
    onFocus: (e: React.FocusEvent) => {
      let keyboard = false;
      try {
        keyboard = (e.currentTarget as Element).matches(":focus-visible");
      } catch {
        keyboard = false;
      }
      if (keyboard && active == null && count > 0) setActive(focusAt === "first" ? 0 : count - 1);
    },
    onBlur: () => {
      if (!pinned.current) setActive(null);
    },
  };

  return { ref, active, setActive, handlers };
}

/**
 * A recharts chart's tooltip, closed by a tap outside it (recharts keeps the last touched point showing). Spread `containerProps` on
 * the chart's box and pass `tooltipActive` to <Tooltip active>.
 */
export function useTouchDismiss() {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => {
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      if (ref.current && !ref.current.contains(e.target as Node)) setHidden(true);
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, []);
  return {
    containerProps: { ref, onPointerDown: () => setHidden(false), onFocus: () => setHidden(false) },
    tooltipActive: hidden ? false : undefined,
  };
}
