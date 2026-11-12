import * as React from "react";
import { Command } from "cmdk";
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
  ShieldAlert,
  Coins,
  Newspaper,
  Briefcase,
  Swords,
  Sparkles,
  ListTodo,
  Wallet, Settings2, Inbox,
  History,
  FlaskConical,
  Target,
} from "lucide-react";
import { rankStrings } from "@/lib/engine/search";
import { pageSearchText } from "@/lib/utils";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useQueryRows, usePageRows } from "@/lib/useData";
import { useAppState, type ViewKey } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { PositionBadge } from "@/components/PositionBadge";

// Every view the sidebar has, in its order — five of them (Client, GMB, Rank
// Tracker, Work Plan, Campaigns) used to be missing, so "jump to a view"
// silently could not reach them.
const VIEWS: { key: ViewKey; label: string; icon: typeof LayoutDashboard; tab?: string; also?: string }[] = [
  { key: "today", label: "Today's Focus", icon: LayoutDashboard },
  { key: "client", label: "Client", icon: Building2 },
  { key: "schema", label: "Schema", icon: Braces },
  { key: "keywords", label: "Search Console keywords", icon: Search },
  // Local's Demand tab (cities that search for the client's services) lives here since 2026-10-21; "demand" still finds it.
  { key: "keywords", tab: "bycity", label: "Search Console keywords → By city", icon: MapPin, also: "demand cities local target" },
  { key: "pages", label: "Pages", icon: FileText },
  // The screen id stays "local" (old links); the name is GMB (Google Business Profile). "local" and "business profile" still find it.
  { key: "local", label: "GMB", icon: MapPin, also: "local google business profile maps grid" },
  { key: "backlinks", label: "Backlinks", icon: Link2 },
  { key: "market", label: "Market", icon: Target },
  { key: "serp", label: "SERP Explorer", icon: Radar },
  { key: "ranktracker", label: "SERP Tracker", icon: LineChart },
  { key: "competitors", label: "Competitors", icon: Swords },
  { key: "timeline", label: "Timeline", icon: History },
  { key: "whatworked", label: "What worked", icon: FlaskConical },
  { key: "ai", label: "AI Visibility", icon: Sparkles },
  { key: "issues", label: "Issues", icon: ShieldAlert },
  { key: "workplan", label: "Work Plan", icon: ClipboardList },
  { key: "linkplan", label: "Link Plan", icon: Coins },
  { key: "pr", label: "Monthly PR", icon: Newspaper },
  { key: "gameplan", label: "Game Plan", icon: ListChecks },
  { key: "activity", label: "Change Log", icon: History },
  { key: "imports", label: "Imports", icon: Upload },
  { key: "portfolio", label: "Portfolio", icon: Briefcase },
  { key: "linkspend", label: "Link spend", icon: Coins },
  { key: "costs", label: "Costs", icon: Wallet },
  { key: "requests", label: "Requests", icon: Inbox },
  { key: "settings", label: "Settings", icon: Settings2 },
  { key: "reports", label: "Reports", icon: FileText },
  { key: "workacross", label: "Work · all clients", icon: ListTodo },
  { key: "campaigns", label: "Campaigns", icon: Megaphone },
  { key: "marketplace", label: "Link Marketplace", icon: Store },
  { key: "fleetissues", label: "Issues · all clients", icon: ShieldAlert },
];

export function CommandBar({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { activeSnapshotId, setView, openKeyword, projectId } = useAppState();
  const { open: openDetail } = useDetail();
  const [q, setQ] = React.useState("");

  React.useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  const keywordRows = useQueryRows(open ? activeSnapshotId : null);
  const pageRows = usePageRows(open ? activeSnapshotId : null);
  const keywords = React.useMemo(() => keywordRows ?? [], [keywordRows]);
  const pages = React.useMemo(() => pageRows ?? [], [pageRows]);

  const kwMatches = React.useMemo(() => {
    if (!q) return [];
    return rankStrings(q, keywords.map((k) => k.query)).slice(0, 7).map((r) => keywords[r.index]);
  }, [q, keywords]);
  // Tracked keywords Search Console has no row for (a keyword with no impressions yet) are found too: the Keyword page shows what exists.
  const trackedRows = useLiveQuery(() => (open && projectId ? db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray() : []), [open, projectId]) ?? [];
  const trackedMatches = React.useMemo(() => {
    if (!q) return [];
    const seen = new Set(kwMatches.map((k) => k.query.toLowerCase()));
    const needle = q.toLowerCase();
    return trackedRows.filter((t) => !seen.has(t.query.toLowerCase()) && t.query.toLowerCase().includes(needle)).slice(0, 5);
  }, [q, trackedRows, kwMatches]);
  const pageMatches = React.useMemo(() => {
    if (!q) return [];
    return rankStrings(q, pages.map((p) => pageSearchText(p.page))).slice(0, 5).map((r) => pages[r.index]);
  }, [q, pages]);

  const viewMatches = q
    ? VIEWS.filter((v) => `${v.label} ${v.also ?? ""}`.toLowerCase().includes(q.toLowerCase()))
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
              <Command.Item key={`${v.key}|${v.tab ?? ""}`} value={`view:${v.key}${v.tab ? `:${v.tab}` : ""}`} onSelect={() => go(() => setView(v.key, v.tab ? { tab: v.tab } : undefined))}>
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
                onSelect={() => go(() => openKeyword(k.query))}
              >
                <Search className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 truncate">{k.query}</span>
                <PositionBadge position={k.position} />
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {trackedMatches.length > 0 && (
          <Command.Group heading="Tracked keywords">
            {trackedMatches.map((t) => (
              <Command.Item key={t.id} value={`tk:${t.id}`} onSelect={() => go(() => openKeyword(t.query))}>
                <Search className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 truncate">{t.query}</span>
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
