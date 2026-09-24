import * as React from "react";
import { Command } from "cmdk";
import { useLiveQuery } from "dexie-react-hooks";
import {
  LayoutDashboard,
  Search,
  FileText,
  ListChecks,
  Link2,
  Upload,
  Store,
  Radar,
  Braces,
  Building2,
  MapPin,
  LineChart,
  ClipboardList,
  Megaphone,
} from "lucide-react";
import { db } from "@/lib/db";
import { rankStrings } from "@/lib/engine/search";
import { pageSearchText } from "@/lib/utils";
import { useAppState, type ViewKey } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { PositionBadge } from "@/components/PositionBadge";

// Every view the sidebar has, in its order — five of them (Client, Local, Rank
// Tracker, Work Plan, Campaigns) used to be missing, so "jump to a view"
// silently could not reach them.
const VIEWS: { key: ViewKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "today", label: "Today's Focus", icon: LayoutDashboard },
  { key: "client", label: "Client", icon: Building2 },
  { key: "schema", label: "Schema", icon: Braces },
  { key: "keywords", label: "Keywords", icon: Search },
  { key: "pages", label: "Pages", icon: FileText },
  { key: "local", label: "Local", icon: MapPin },
  { key: "backlinks", label: "Backlinks", icon: Link2 },
  { key: "serp", label: "SERP Tracker", icon: Radar },
  { key: "ranktracker", label: "Rank Tracker", icon: LineChart },
  { key: "workplan", label: "Work Plan", icon: ClipboardList },
  { key: "gameplan", label: "Game Plan", icon: ListChecks },
  { key: "imports", label: "Imports", icon: Upload },
  { key: "campaigns", label: "Campaigns", icon: Megaphone },
  { key: "marketplace", label: "Link Marketplace", icon: Store },
];

export function CommandBar({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { activeSnapshotId, setView } = useAppState();
  const { open: openDetail } = useDetail();
  const [q, setQ] = React.useState("");

  React.useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  const keywords =
    useLiveQuery(
      () =>
        activeSnapshotId && open
          ? db.queryRow.where("snapshotId").equals(activeSnapshotId).toArray()
          : [],
      [activeSnapshotId, open],
    ) ?? [];
  const pages =
    useLiveQuery(
      () =>
        activeSnapshotId && open ? db.pageRow.where("snapshotId").equals(activeSnapshotId).toArray() : [],
      [activeSnapshotId, open],
    ) ?? [];

  const kwMatches = React.useMemo(() => {
    if (!q) return [];
    return rankStrings(q, keywords.map((k) => k.query)).slice(0, 7).map((r) => keywords[r.index]);
  }, [q, keywords]);
  const pageMatches = React.useMemo(() => {
    if (!q) return [];
    return rankStrings(q, pages.map((p) => pageSearchText(p.page))).slice(0, 5).map((r) => pages[r.index]);
  }, [q, pages]);

  const viewMatches = q
    ? VIEWS.filter((v) => v.label.toLowerCase().includes(q.toLowerCase()))
    : VIEWS;

  function go(fn: () => void) {
    onOpenChange(false);
    fn();
  }

  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Command menu" shouldFilter={false}>
      <Command.Input value={q} onValueChange={setQ} placeholder="Search keywords, pages, or jump to a view…" />
      <Command.List>
        <Command.Empty>No results.</Command.Empty>

        {viewMatches.length > 0 && (
          <Command.Group heading="Go to">
            {viewMatches.map((v) => (
              <Command.Item key={v.key} value={`view:${v.key}`} onSelect={() => go(() => setView(v.key))}>
                <v.icon className="h-4 w-4 text-muted-foreground" />
                {v.label}
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {kwMatches.length > 0 && (
          <Command.Group heading="Keywords">
            {kwMatches.map((k) => (
              <Command.Item
                key={k.id}
                value={`kw:${k.id}`}
                onSelect={() => go(() => openDetail({ kind: "keyword", value: k.query }))}
              >
                <Search className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 truncate">{k.query}</span>
                <PositionBadge position={k.position} />
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {pageMatches.length > 0 && (
          <Command.Group heading="Pages">
            {pageMatches.map((p) => (
              <Command.Item
                key={p.id}
                value={`pg:${p.id}`}
                onSelect={() => go(() => openDetail({ kind: "page", value: p.page }))}
              >
                <FileText className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 truncate">{p.page.replace(/^https?:\/\/[^/]+/, "") || "/"}</span>
                <PositionBadge position={p.position} />
              </Command.Item>
            ))}
          </Command.Group>
        )}
      </Command.List>
    </Command.Dialog>
  );
}
