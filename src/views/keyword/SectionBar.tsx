// The section bar under the header: jump links to the page's parts, sticky while the page scrolls, the current part marked. On a phone it
// scrolls sideways inside itself; the page never does. (docs/DESIGN-SYSTEM.md §2.4 keeps "sticky" for table headers and save bars; the owner asked for this one.)

import * as React from "react";
import { cn } from "@/lib/utils";
import type { PartId } from "./Part";

const LINKS: { id: PartId; label: string }[] = [
  { id: "chart", label: "Overview" },
  { id: "gsc", label: "Search Console" },
  { id: "google", label: "Google" },
  { id: "maps", label: "Maps" },
  { id: "grid", label: "Map grid" },
  { id: "ai", label: "AI" },
  { id: "competitors", label: "Competitors" },
  { id: "notes", label: "Notes" },
  { id: "settings", label: "Settings" },
];

export function SectionBar() {
  const [active, setActive] = React.useState<PartId>("chart");
  const bar = React.useRef<HTMLElement>(null);
  // The part nearest the top of the page's own scroller is the current one.
  React.useEffect(() => {
    const scroller = bar.current?.closest<HTMLElement>(".overflow-y-auto");
    if (!scroller) return;
    const onScroll = () => {
      const top = scroller.getBoundingClientRect().top + 90;
      let cur: PartId = LINKS[0].id;
      let curTop = -Infinity;
      for (const l of LINKS) {
        const t = document.getElementById(`kw-${l.id}`)?.getBoundingClientRect().top;
        // Two parts side by side start at the same height: the first of them is the current one.
        if (t != null && t <= top && t > curTop + 4) (cur = l.id), (curTop = t);
      }
      // At the very bottom the last part is the current one, even when it is too short to reach the top.
      if (scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) cur = LINKS[LINKS.length - 1].id;
      setActive(cur);
    };
    onScroll();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <nav ref={bar} aria-label="Sections of this keyword" className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 backdrop-blur sm:-mx-6 sm:px-6">
      <ul className="flex gap-1 overflow-x-auto py-2 scrollbar-thin">
        {LINKS.map((l) => (
          <li key={l.id} className="shrink-0">
            <a
              href={`#kw-${l.id}`}
              aria-current={active === l.id ? "true" : undefined}
              onClick={(e) => {
                e.preventDefault();
                setActive(l.id);
                document.getElementById(`kw-${l.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className={cn("inline-flex h-8 items-center rounded-md px-3 text-sm font-medium transition-colors", active === l.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground")}
            >
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
