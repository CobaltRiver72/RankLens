import { useLiveQuery } from "dexie-react-hooks";
import * as React from "react";
import {
  LayoutDashboard,
  Search,
  FileText,
  MapPin,
  ListChecks,
  Link2,
  Upload,
  Plus,
  ChevronsUpDown,
  Check,
  Pencil,
  Trash2,
  Tags,
  Download,
  Store,
  Radar,
  LineChart,
  ClipboardList,
  Megaphone, Building2, Braces, ShieldAlert, Coins, Newspaper, GitCompareArrows, RotateCcw, Briefcase, Swords, Sparkles, ChevronDown, ListTodo, Wallet, Settings2, History, FlaskConical, Target, Inbox,} from "lucide-react";
import { downloadProjectJson } from "@/lib/exportData";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db } from "@/lib/db";
import type { Project } from "@/lib/db";
import { gscHealth, HEALTH_DOT, HEALTH_LABEL, snapshotCounts } from "@/lib/gsc/projectHealth";
import { useLiveStatusAll } from "@/lib/gsc/live";
import {
  allowShrinkOnNextSave,
  getLastBlock,
  getSyncDetail,
  subscribeSync,
  type SyncStatus as SyncStatusValue,
} from "@/lib/vault";
import { useAppState, type ViewKey } from "@/store/appState";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RenameProjectDialog, TrashProjectDialog, PurgeProjectDialog } from "@/components/ProjectDialogs";
import { TRASH_DAYS } from "@/lib/projects";
import { EnrichmentRulesDialog } from "@/components/EnrichmentRulesDialog";
import { LocalPlacesDialog } from "@/components/LocalPlacesDialog";
import { plainClick, urlFor } from "@/lib/navHistory";
import { SyncHover } from "@/components/layout/SyncHoverCard";

type NavItem = { key: ViewKey; label: string; icon: typeof LayoutDashboard };

/**
 * The sidebar in groups (2026-10-09): a flat list of 24 screens made everything look equally important. The three screens used
 * most stay on top; the client's screens are grouped by the job they do; screens that cover every client sit apart at the bottom.
 * Names are unchanged, so nothing is harder to find. (Data session 1's Timeline goes in "Plan & deliver".)
 */
const TOP_NAV: NavItem[] = [
  { key: "portfolio", label: "Portfolio", icon: Briefcase },
  { key: "today", label: "Today's Focus", icon: LayoutDashboard },
  { key: "reports", label: "Reports", icon: FileText },
];

const NAV_GROUPS: { id: string; label: string; items: NavItem[] }[] = [
  {
    id: "visibility",
    label: "Search & visibility",
    items: [
      { key: "market", label: "Market", icon: Target },
      { key: "ranktracker", label: "SERP Tracker", icon: LineChart },
      { key: "serp", label: "SERP Explorer", icon: Radar },
      { key: "local", label: "GMB", icon: MapPin },
      { key: "competitors", label: "Competitors", icon: Swords },
      { key: "ai", label: "AI Visibility", icon: Sparkles },
    ],
  },
  {
    id: "gsc",
    label: "Search Console data",
    items: [
      { key: "keywords", label: "Search Console keywords", icon: Search },
      { key: "pages", label: "Pages", icon: FileText },
      { key: "cannibal", label: "Cannibalisation", icon: GitCompareArrows },
    ],
  },
  {
    id: "improve",
    label: "Improve & build",
    items: [
      { key: "issues", label: "Issues", icon: ShieldAlert },
      { key: "schema", label: "Schema", icon: Braces },
      { key: "backlinks", label: "Backlinks", icon: Link2 },
      { key: "linkplan", label: "Link Plan", icon: Coins },
      { key: "pr", label: "Monthly PR", icon: Newspaper },
    ],
  },
  {
    id: "plan",
    label: "Plan & deliver",
    items: [
      { key: "gameplan", label: "Game Plan", icon: ListChecks },
      { key: "workplan", label: "Work Plan", icon: ClipboardList },
      { key: "timeline", label: "Timeline", icon: History },
    ],
  },
  {
    id: "setup",
    label: "Client setup",
    items: [
      { key: "client", label: "Client", icon: Building2 },
      { key: "imports", label: "Imports", icon: Upload },
    ],
  },
];

// Shown regardless of which client project is active — a shared, agency-wide
// resource, not part of any one client's workspace. Kept in its own group
// (at the bottom) so that distinction is visible, not just conceptual.
const GLOBAL_NAV: NavItem[] = [
  { key: "marketplace", label: "Link Marketplace", icon: Store },
  { key: "linkspend", label: "Link spend", icon: Coins },
  { key: "costs", label: "Costs", icon: Wallet },
  { key: "requests", label: "Requests", icon: Inbox },
  { key: "settings", label: "Settings", icon: Settings2 },
  { key: "whatworked", label: "What worked", icon: FlaskConical },
  { key: "workacross", label: "Work · all clients", icon: ListTodo },
  { key: "campaigns", label: "Campaigns", icon: Megaphone },
  { key: "fleetissues", label: "Issues · all clients", icon: ShieldAlert },
];

/** Which groups are closed: remembered in this browser (a convenience; everything works without it). */
const CLOSED_KEY = "ranklens.sidebar.closed";
function useClosedGroups(): [Set<string>, (id: string) => void] {
  const [closed, setClosed] = React.useState<Set<string>>(() => {
    try {
      const v = JSON.parse(window.localStorage.getItem(CLOSED_KEY) ?? "[]");
      return new Set(Array.isArray(v) ? v.map(String) : []);
    } catch {
      return new Set();
    }
  });
  const toggle = React.useCallback((id: string) => {
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]));
      } catch {
        /* private window or blocked storage: it just isn't remembered */
      }
      return next;
    });
  }, []);
  return [closed, toggle];
}

/** Work Plan items still open and planned for this month or before: the number beside Work Plan. */
function useWorkDue(projectId: string | null): number {
  return (
    useLiveQuery(async () => {
      if (!projectId) return 0;
      const d = new Date();
      const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const rows = await db.workItem.where("projectId").equals(projectId).toArray();
      return rows.filter((w) => (w.status === "planned" || w.status === "doing") && !!w.plannedFor && w.plannedFor <= month).length;
    }, [projectId]) ?? 0
  );
}

/**
 * A screen in the sidebar: a real link to the screen's address (src/lib/navHistory.ts), so Cmd/Ctrl+click, a middle click or
 * right-click → "Open in new tab" opens it in a new tab and this one stays put. A plain click moves this tab, as before.
 */
function NavButton({ item, active, badge, badgeTitle, href, onPick }: { item: NavItem; active: boolean; badge?: number; badgeTitle?: string; href: string; onPick: () => void }) {
  const Icon = item.icon;
  return (
    <a
      href={href}
      onClick={(e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        onPick();
      }}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
      {!!badge && (
        <Chip variant="info" title={badgeTitle}>
          {badge}
        </Chip>
      )}
    </a>
  );
}

/** The vault's status, for the indicator and the footer alike. */
function useSyncStatus(): SyncStatusValue {
  const [status, setStatus] = React.useState<SyncStatusValue>("off");
  React.useEffect(() => subscribeSync((s) => setStatus(s)), []);
  return status;
}

/**
 * A refused shrink is a decision, not an error: the save would remove a large
 * share of the stored rows, which is what a wiped browser looks like — and
 * also what deleting a big client looks like. Nothing is saved until someone
 * says which.
 */
function ShrinkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const detail = getSyncDetail() ?? "The backup refused this save because it would remove a large number of rows.";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save refused</DialogTitle>
          <DialogDescription>{detail}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          If you deleted a client or other data on purpose, save it anyway. Otherwise keep it on hold: nothing has been overwritten, and
          your changes stay in this browser.
        </p>
        <DialogFooter className="flex-wrap items-center">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Keep on hold
          </Button>
          <ConfirmCost
            label="Save anyway"
            variant="destructive"
            onConfirm={() => {
              allowShrinkOnNextSave();
              onOpenChange(false);
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Tiny sync indicator. Hidden entirely when this build has no vault at all
 *  (a dev build without the plugin), so nothing changes for pure-IndexedDB use. */
function SyncStatus({ status }: { status: SyncStatusValue }) {
  const [reviewOpen, setReviewOpen] = React.useState(false);
  if (status === "off") return null;
  const cfg: Record<Exclude<SyncStatusValue, "off">, { label: string; dot: string }> = {
    synced: { label: "Synced", dot: "bg-good" },
    saving: { label: "Saving…", dot: "bg-warning animate-pulse" },
    loading: { label: "Syncing…", dot: "bg-primary animate-pulse" },
    // Deliberately loud, not silently swallowed — a save/pull failure used
    // to still report "Synced" here, which meant a real problem could hide
    // behind a green dot indefinitely.
    error: { label: "Backup failed — retrying…", dot: "bg-bad animate-pulse" },
    // These cannot be fixed by retrying, so they must not look like the
    // retrying state, and above all must not look like "off" (which renders
    // nothing at all — an invisible failure is the whole thing we're avoiding).
    "signed-out": { label: "Signed out — changes kept here", dot: "bg-bad" },
    blocked: { label: "Save refused — needs review", dot: "bg-bad" },
    unavailable: { label: "Backup unavailable — retrying", dot: "bg-bad" },
    outdated: { label: "New version — reload this tab", dot: "bg-warning" },
  };
  const { label, dot } = cfg[status];
  const TITLES: Record<Exclude<SyncStatusValue, "off">, string> = {
    synced: "Your data is backed up to the RankLens vault and shared with every browser that opens this app.",
    saving: "Writing your changes to the backup.",
    loading: "Reading the shared copy.",
    error:
      "The backup couldn't save or load just now — retrying automatically, less often each time. Your data in this browser is safe, and every change is kept until it saves.",
    "signed-out":
      "Your session expired, so nothing is being backed up right now. Your changes are kept in this browser — sign in again (reload the page) and they will save. Do not clear site data.",
    blocked: "The backup refused this save. Nothing was overwritten, and your changes are kept in this browser.",
    unavailable:
      "The backup service can't be used right now. Nothing has been overwritten; your changes are kept in this browser and will save when it is back.",
    outdated:
      "A newer version of RankLens has been deployed. This tab has stopped saving so that it cannot drop data it doesn't know about. Reload it — your unsaved changes are kept and will save after the reload.",
  };
  const detail = getSyncDetail();
  const title = detail ? `${TITLES[status]}\n\n${detail}` : TITLES[status];
  const block = status === "blocked" ? getLastBlock() : null;
  const reviewable = typeof block === "object" && block !== null && (block as { code?: unknown }).code === "shrink-refused";
  const action = "shrink-0 rounded-md px-1.5 py-0.5 font-medium text-foreground hover:bg-accent";
  return (
    <SyncHover status={status} explain={title}>
    <div className="mt-3 flex items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0}>
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {status === "outdated" && (
        <button type="button" className={action} onClick={() => window.location.reload()}>
          Reload
        </button>
      )}
      {reviewable && (
        <button type="button" className={action} onClick={() => setReviewOpen(true)}>
          Review
        </button>
      )}
      {reviewable && <ShrinkDialog open={reviewOpen} onOpenChange={setReviewOpen} />}
    </div>
    </SyncHover>
  );
}

/**
 * GSC health dot for one client.
 *
 * A red dot means "this client will never sync until you pick a property" — the
 * failure that looks exactly like missing data from inside the app. Amber means
 * linked but never pulled. Both carry a title saying what to do, because a
 * coloured dot on its own is a puzzle, and colour alone is not an accessible
 * signal.
 */
function GscDot({ project, snapshotCount }: { project: Project; snapshotCount: number }) {
  const { state, title } = gscHealth(project, snapshotCount);
  if (state === "ok") return null; // healthy is the default; only problems earn ink
  return (
    <span
      title={title}
      aria-label={`${project.name}: ${HEALTH_LABEL[state]}`}
      className={cn("h-2 w-2 shrink-0 rounded-full", HEALTH_DOT[state])}
    />
  );
}

export function Sidebar({
  onNewProject,
  onNavigate,
}: {
  onNewProject: () => void;
  /**
   * A page or a client was picked. The phone drawer closes on it: it already
   * closed when the view changed, but picking the page you were on changed
   * nothing and left it open over the page.
   */
  onNavigate?: () => void;
}) {
  const { projectId, view, setProjectId, setView, restoreProject } = useAppState();
  const allProjects = useLiveQuery(() => db.project.toArray(), []) ?? [];
  const projects = React.useMemo(() => allProjects.filter((p) => !p.trashedAt), [allProjects]);
  const trashed = React.useMemo(
    () => allProjects.filter((p) => p.trashedAt).sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0)),
    [allProjects],
  );
  const sync = useSyncStatus();
  const [closed, toggleGroup] = useClosedGroups();
  const workDue = useWorkDue(projectId);
  const pick = (key: ViewKey) => {
    setExportError(false);
    // setView says no when an unsaved form keeps the screen: then the drawer stays too.
    if (setView(key)) onNavigate?.();
  };

  const [exportError, setExportError] = React.useState(false);
  const [projectQuery, setProjectQuery] = React.useState("");
  const [menuOpen, setMenuOpen] = React.useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);

  /**
   * Hand the opening menu's focus to the search box.
   *
   * DropdownMenu.Content forwards its props to react-menu's MenuContent, which
   * accepts onOpenAutoFocus — the dropdown package just does not re-export it in
   * its own prop types, hence the cast. Doing it here rather than in an effect
   * avoids racing Radix's own focus call: that race was sometimes lost, leaving
   * a search box that looked focused, showed a caret, and silently dropped every
   * keystroke into the menu's jump-to-item typeahead instead.
   */
  const focusSearchOnOpen = {
    onOpenAutoFocus: (e: Event) => {
      e.preventDefault();
      searchRef.current?.focus();
    },
  } as unknown as React.ComponentProps<typeof DropdownMenu.Content>;
  /** Name OR domain, case-insensitive substring — not fuzzy: a wrong client is
   *  worse than no match when every view is scoped to whichever one is active. */
  const shownProjects = React.useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.client ?? "").toLowerCase().includes(q),
    );
  }, [projects, projectQuery]);
  const active = projects.find((p) => p.id === projectId);

  // One pass over snapshots for every project's health dot. Reading the whole
  // table is cheaper than a per-project count query and it live-updates, so the
  // dot turns green the moment a first sync lands.
  const snapshots = useLiveQuery(() => db.snapshot.toArray(), []) ?? [];
  // Days held in the server's lifetime store count as synced too: a client
  // synced there has no snapshots here at all, and must not look unsynced.
  const live = useLiveStatusAll();
  const counts = React.useMemo(() => {
    const c = snapshotCounts(snapshots);
    if (live?.available) for (const [pid, lc] of live.byProject) if (lc.stored?.daysWithData) c.set(pid, (c.get(pid) ?? 0) + 1);
    return c;
  }, [snapshots, live]);
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [trashOpen, setTrashOpen] = React.useState(false);
  const [rulesOpen, setRulesOpen] = React.useState(false);
  const [localPlacesOpen, setLocalPlacesOpen] = React.useState(false);
  const [purgeTarget, setPurgeTarget] = React.useState<Project | undefined>(undefined);

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r bg-card/60">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Search className="h-4 w-4" />
        </div>
        <span className="text-base font-semibold tracking-tight">RankLens</span>
      </div>

      {/* Project switcher */}
      <div className="px-3">
        <DropdownMenu.Root
          open={menuOpen}
          onOpenChange={(o) => {
            setMenuOpen(o);
            // A stale filter would make the menu look half-empty next time.
            if (!o) setProjectQuery("");
          }}
        >
          <DropdownMenu.Trigger asChild>
            <button className="flex w-full items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-left text-sm shadow-sm transition-colors hover:bg-accent">
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2">
                  {active && <GscDot project={active} snapshotCount={counts.get(active.id) ?? 0} />}
                  <span className="truncate font-medium">{active?.name ?? "No project"}</span>
                </span>
                {active?.client && (
                  <span className="block truncate text-xs text-muted-foreground">{active.client}</span>
                )}
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="start"
              sideOffset={6}
              // The client list grows without limit — 28 and counting. An
              // unbounded Content ran off the bottom of the screen, and because
              // the ACTIONS (New project, Rename, Delete) sit under the list,
              // they went with it and became unreachable. Two fixes, both
              // needed: cap the whole menu to the viewport, and give the list
              // its own scroll area so the actions stay pinned and visible no
              // matter how many clients there are.
              className="z-50 flex max-h-[min(70vh,32rem)] min-w-[16rem] flex-col rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
              {...focusSearchOnOpen}
            >
              {/* Finding one client among 35 by scrolling is the whole problem.
                  Matches the domain as well as the name, because a client is as
                  likely to be remembered as precisiontintga.com as by its name. */}
              <div className="shrink-0 px-1 pb-1 pt-0.5">
                <Input
                  ref={searchRef}
                  aria-label="Search client or domain"
                  value={projectQuery}
                  onChange={(e) => setProjectQuery(e.target.value)}
                  /**
                   * Two phases, deliberately.
                   *
                   * Radix acts on Enter before a bubble handler here ever runs,
                   * so Enter has to be caught on CAPTURE. But capturing EVERY
                   * key and stopping it breaks the field outright: React listens
                   * at the root, so a capture-phase stopPropagation prevents the
                   * event reaching the input at all and the character is never
                   * typed — the box stays empty while looking focused.
                   *
                   * So: only the keys Radix steals are taken on capture, and
                   * everything else is stopped on the way back up, which is
                   * enough to keep the menu's jump-to-item typeahead from
                   * swallowing ordinary typing.
                   */
                  onKeyDownCapture={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (shownProjects.length > 0) {
                        setProjectId(shownProjects[0].id);
                        // Closing it ourselves bypasses onOpenChange, which is
                        // what clears the filter — so clear it here too.
                        setMenuOpen(false);
                        setProjectQuery("");
                        onNavigate?.();
                      }
                    } else if (e.key === "Escape" && projectQuery) {
                      // Clear the filter first; a second Escape closes the menu.
                      e.preventDefault();
                      e.stopPropagation();
                      setProjectQuery("");
                    }
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="Search client or domain…"
                  spellCheck={false}
                />
              </div>
              <div className="relative min-h-0 flex-1 overflow-y-auto scrollbar-thin">
              {shownProjects.length === 0 && (
                <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                  No client matches “{projectQuery}”.
                </p>
              )}
              {shownProjects.map((p) => (
                // A link to this client on the screen you're on: Cmd/Ctrl+click or right-click → "Open in new tab" opens it beside this
                // one. A plain click (or Enter, which Radix turns into a click) switches this tab, as before.
                <DropdownMenu.Item key={p.id} asChild>
                <a
                  href={urlFor({ projectId: p.id, view })}
                  onClick={(e) => {
                    if (!plainClick(e)) return;
                    e.preventDefault();
                    setMenuOpen(false);
                    setProjectQuery(""); // closing it ourselves bypasses onOpenChange, which clears the search
                    setProjectId(p.id);
                    onNavigate?.();
                  }}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <GscDot project={p} snapshotCount={counts.get(p.id) ?? 0} />
                    {/* Domain shown, not just the name: searching by domain is
                        no help if you cannot see which domain matched. */}
                    <span className="min-w-0">
                      <span className="block truncate">{p.name}</span>
                      {p.client && (
                        <span className="block truncate text-xs text-muted-foreground">{p.client}</span>
                      )}
                    </span>
                  </span>
                  {p.id === projectId && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </a>
                </DropdownMenu.Item>
              ))}
              </div>
              <DropdownMenu.Separator className="my-1 h-px shrink-0 bg-border" />
              <DropdownMenu.Item
                onSelect={onNewProject}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
              >
                <Plus className="h-4 w-4" /> New project
              </DropdownMenu.Item>
              {active && (
                <>
                  <DropdownMenu.Item
                    onSelect={() => setRenameOpen(true)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                  >
                    <Pencil className="h-4 w-4" /> Rename project
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    onSelect={() => setRulesOpen(true)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                  >
                    <Tags className="h-4 w-4" /> Client terms
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    onSelect={() => setLocalPlacesOpen(true)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                  >
                    <MapPin className="h-4 w-4" /> Map grid places
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    onSelect={() => {
                      if (!active) return;
                      // Fire-and-forget used to swallow a failure whole: no file, no word.
                      setExportError(false);
                      void downloadProjectJson(active.id, active.name).catch((e: unknown) => {
                        console.error("[ranklens] export failed:", e);
                        setExportError(true);
                      });
                    }}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                  >
                    <Download className="h-4 w-4" /> Export client data
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    onSelect={() => setTrashOpen(true)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-bad outline-none hover:bg-bad-soft"
                  >
                    <Trash2 className="h-4 w-4" /> Delete project
                  </DropdownMenu.Item>
                </>
              )}
              {trashed.length > 0 && (
                <>
                  <DropdownMenu.Separator className="my-1 h-px shrink-0 bg-border" />
                  <p className="px-2 pb-1 pt-0.5 text-xs font-medium text-muted-foreground">
                    Trash — restorable, purged automatically after {TRASH_DAYS} days
                  </p>
                  {trashed.map((p) => {
                    const daysLeft = p.purgeAt ? Math.max(0, Math.ceil((p.purgeAt - Date.now()) / 86_400_000)) : 0;
                    return (
                      <div key={p.id} className="flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-sm">
                        <span className="min-w-0">
                          <span className="block truncate">{p.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {daysLeft === 0 ? "purging soon" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Restore"
                            aria-label={`Restore ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void restoreProject(p.id);
                            }}
                          >
                            <RotateCcw />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Delete permanently now"
                            aria-label={`Delete ${p.name} permanently now`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPurgeTarget(p);
                              setMenuOpen(false);
                            }}
                            className="hover:bg-bad-soft hover:text-bad"
                          >
                            <Trash2 />
                          </Button>
                        </span>
                      </div>
                    );
                  })}
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {/* Nav */}
      {/* Scrolls on its own. Without min-h-0 + overflow the list pushed the
          sidebar past the window, and focusing a lower item scrolled the WHOLE
          app up, top bar included, with no way to scroll it back. */}
      <nav className="relative mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-2 scrollbar-thin" aria-label="Screens">
        <div className="space-y-0.5">
          {TOP_NAV.map((item) => (
            <NavButton key={item.key} item={item} active={view === item.key} href={urlFor({ projectId, view: item.key })} onPick={() => pick(item.key)} />
          ))}
        </div>

        {NAV_GROUPS.map((g) => {
          // The group holding the screen you're on is always open.
          const holdsCurrent = g.items.some((i) => i.key === view);
          const open = holdsCurrent || !closed.has(g.id);
          return (
            <div key={g.id} className="mt-3">
              <button
                type="button"
                onClick={() => !holdsCurrent && toggleGroup(g.id)}
                aria-expanded={open}
                className={cn("flex w-full items-center justify-between rounded-md px-3 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground", !holdsCurrent && "hover:text-foreground")}
                title={holdsCurrent ? "The screen you're on is in this group" : open ? "Hide this group" : "Show this group"}
              >
                {g.label}
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90", holdsCurrent && "opacity-30")} />
              </button>
              {open && (
                <div className="mt-0.5 space-y-0.5">
                  {g.items.map((item) => (
                    <NavButton
                      key={item.key}
                      item={item}
                      active={view === item.key}
                      href={urlFor({ projectId, view: item.key })}
                      onPick={() => pick(item.key)}
                      {...(item.key === "workplan" && workDue ? { badge: workDue, badgeTitle: `${workDue} open item${workDue === 1 ? "" : "s"} planned for this month or earlier` } : {})}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}

        <div className="mt-4 border-t pt-3">
          <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">All clients</p>
          <div className="space-y-0.5">
            {GLOBAL_NAV.map((item) => (
              <NavButton key={item.key} item={item} active={view === item.key} href={urlFor({ projectId, view: item.key })} onPick={() => pick(item.key)} />
            ))}
          </div>
        </div>
      </nav>

      <div className="p-3">
        <Button variant="outline" size="sm" className="w-full" onClick={onNewProject}>
          <Plus className="h-4 w-4" /> New project
        </Button>
        {exportError && (
          <Note tone="bad" className="mt-2">
            The export did not finish. Try again in a moment.
          </Note>
        )}
        <SyncStatus status={sync} />
        <p className="mt-1.5 px-1 text-xs leading-tight text-muted-foreground">
          {sync === "off"
            ? "100% local & private. Your data never leaves this device."
            : "Stored in this browser and synced to your private RankLens vault."}
        </p>
      </div>

      <RenameProjectDialog project={active} open={renameOpen} onOpenChange={setRenameOpen} />
      <TrashProjectDialog project={active} open={trashOpen} onOpenChange={setTrashOpen} />
      <PurgeProjectDialog project={purgeTarget} open={!!purgeTarget} onOpenChange={(v) => !v && setPurgeTarget(undefined)} />
      <EnrichmentRulesDialog project={active} open={rulesOpen} onOpenChange={setRulesOpen} />
      <LocalPlacesDialog project={active} open={localPlacesOpen} onOpenChange={setLocalPlacesOpen} />
    </aside>
  );
}
