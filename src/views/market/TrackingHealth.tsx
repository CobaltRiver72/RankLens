// Tracking health on screen: a banner on the Market page above "What is measured" (nothing when all is well), and a chip per client on the
// Portfolio. Both read the server's daily check (GET /api/market/health, /health/fleet; rules in src/lib/health/trackingHealth.ts): what quietly
// stopped measuring. Read only: the banner says what is wrong and where to look, it never changes or buys anything.

import * as React from "react";
import { Note } from "@/components/ui/note";
import { Chip } from "@/components/ui/chip";
import { fmtAgo } from "@/lib/ui/format";
import type { ClientHealth, HealthItem, HealthLevel } from "@/lib/health/trackingHealth";

/** What the routes answer: the health plus the server's own flags. */
type HealthAnswer = ClientHealth & { ok: boolean; stale?: boolean };

const tone = (level: HealthLevel) => (level === "bad" ? "bad" : "warning");

/** One client's health, read when the client changes. `null` while it is read or when the server cannot say: nothing is shown then, never a made-up "all good". */
export function useTrackingHealth(clientId: string | null): ClientHealth | null {
  const [read, setRead] = React.useState<{ clientId: string; health: ClientHealth } | null>(null);
  React.useEffect(() => {
    if (!clientId) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async (again: boolean) => {
      try {
        const res = await fetch(`/api/market/health?client=${encodeURIComponent(clientId)}`, { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { ok?: boolean; health?: HealthAnswer } | null;
        const h = body?.health;
        if (!live || !res.ok || !h || !h.items || !h.level) return;
        setRead({ clientId, health: h });
        // The server answered with its last result while it works out a fresh one: look again once.
        if (h.stale && again) retry = setTimeout(() => void load(false), 4000);
      } catch {
        /* the banner is an extra: a server that cannot answer shows nothing */
      }
    };
    void load(true);
    return () => {
      live = false;
      if (retry) clearTimeout(retry);
    };
  }, [clientId]);
  return read && read.clientId === clientId ? read.health : null;
}

function ItemLine({ item }: { item: HealthItem }) {
  return (
    <li className="space-y-0.5">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <Chip variant={item.severity === "bad" ? "bad" : "warning"}>{item.scope === "fleet" ? "Whole server" : item.severity === "bad" ? "Needs a look" : "Check"}</Chip>
        <span>{item.summary}</span>
      </p>
      {item.detail && <p className="text-xs opacity-80">{item.detail}</p>}
    </li>
  );
}

/** The banner: amber or red with each problem as a plain sentence; nothing at all when the client is fine. */
export function TrackingHealthBanner({ projectId }: { projectId: string | null }) {
  const h = useTrackingHealth(projectId);
  if (!h || h.ok || h.items.length === 0) return null;
  return (
    <Note tone={tone(h.level)}>
      <p className="mb-1 font-medium">
        {h.items.length === 1 ? "Something stopped being measured" : `${h.items.length} things stopped being measured`} <span className="font-normal opacity-80">· checked {fmtAgo(h.checkedAt)}</span>
      </p>
      <ul className="space-y-1.5">
        {h.items.map((i, n) => (
          <ItemLine key={`${i.rule}-${i.kind ?? ""}-${n}`} item={i} />
        ))}
      </ul>
    </Note>
  );
}

/** What the fleet route answers, trimmed to what the Portfolio shows. */
export interface FleetHealth {
  checkedAt: number;
  fleetItems: HealthItem[];
  clients: ClientHealth[];
}

/** Every client's health, read once. `null` until it arrives or when the server cannot say. */
export function useFleetHealth(): FleetHealth | null {
  const [fleet, setFleet] = React.useState<FleetHealth | null>(null);
  React.useEffect(() => {
    let live = true;
    fetch("/api/market/health/fleet", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: (FleetHealth & { ok?: boolean }) | null) => live && b?.clients && setFleet(b))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return fleet;
}

/** The Portfolio's chip for one client: a green "OK", or the count of problems in amber or red; a dash while unknown. */
export function HealthChip({ health }: { health: ClientHealth | null }) {
  if (!health) return <span className="text-muted-foreground">—</span>;
  if (health.ok) return <Chip variant="good">OK</Chip>;
  const n = health.items.length;
  return (
    <Chip variant={health.level === "bad" ? "bad" : "warning"} title={health.items.map((i) => i.summary).join("\n")}>
      {n} {n === 1 ? "problem" : "problems"}
    </Chip>
  );
}

/** The sort value for the column: the worst clients first (bad, then warn), then by how many problems. */
export const healthSortValue = (h: ClientHealth | null): number => (h ? (h.level === "bad" ? 1000 : h.level === "warn" ? 500 : 0) + h.items.length : -1);

/** The Portfolio's one line about the whole server (a silent scheduler): said once above the table, not in every row. */
export function FleetHealthNote({ fleet }: { fleet: FleetHealth | null }) {
  const items = fleet?.fleetItems ?? [];
  if (!items.length) return null;
  return (
    <Note tone="bad">
      <ul className="space-y-1">
        {items.map((i, n) => (
          <li key={n}>{i.summary}</li>
        ))}
      </ul>
    </Note>
  );
}
