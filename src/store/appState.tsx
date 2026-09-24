import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid, type Project } from "@/lib/db";
import { vaultSettled } from "@/lib/vault";
import { deleteProjectData } from "@/lib/projects";
import { isRangeId, resolveRange } from "@/lib/gsc/live";

export type ViewKey =
  | "today"
  | "client"
  | "schema"
  | "keywords"
  | "pages"
  | "local"
  | "gameplan"
  | "imports"
  | "pagekeywords"
  | "backlinks"
  | "serp"
  | "ranktracker"
  | "workplan"
  | "campaigns"
  | "marketplace";

/** Payload carried when deep-linking from a dashboard card into a table view. */
export interface NavPayload {
  preset?: string;
  search?: string;
  focusValue?: string; // open this row's detail drawer on arrival
}

interface AppStateContextValue {
  ready: boolean;
  projectId: string | null;
  view: ViewKey;
  activeSnapshotId: string | null;
  compareSnapshotId: string | null;
  navPayload: NavPayload | null;
  setProjectId: (id: string) => void;
  setView: (view: ViewKey, payload?: NavPayload) => void;
  /**
   * Register a veto over leaving the current view.
   *
   * A form with unsaved edits is the only thing with any business blocking
   * navigation, and it is also the one place where losing a click loses work.
   * The guard returns false to cancel. Returns its own unregister function so
   * registering and cleaning up are one expression at the call site.
   */
  registerNavGuard: (fn: (() => boolean) | null) => () => void;
  setActiveSnapshotId: (id: string | null) => void;
  setCompareSnapshotId: (id: string | null) => void;
  consumeNavPayload: () => NavPayload | null;
  createProject: (name: string, client?: string) => Promise<string>;
  removeProject: (id: string) => Promise<void>;
  focusedPage: string | null;
  openPageKeywords: (page: string) => void;
  /** Persisted per-view UI state (e.g. table preset + search). */
  filters: Record<string, unknown>;
  setFilter: (key: string, value: unknown) => void;
}

const AppStateContext = React.createContext<AppStateContextValue | null>(null);

const VIEW_STATE_ID = "global";

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = React.useState(false);
  const [projectId, setProjectIdState] = React.useState<string | null>(null);
  const [view, setViewState] = React.useState<ViewKey>("today");
  const [activeSnapshotId, setActiveSnapshotIdState] = React.useState<string | null>(null);
  const [compareSnapshotId, setCompareSnapshotIdState] = React.useState<string | null>(null);
  const [filters, setFilters] = React.useState<Record<string, unknown>>({});
  const [focusedPage, setFocusedPage] = React.useState<string | null>(null);
  const navRef = React.useRef<NavPayload | null>(null);
  const [navSeq, forceNav] = React.useState(0);

  // Bootstrap: load persisted view state, or create a first project.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await db.viewState.get(VIEW_STATE_ID);
      let pid = saved?.lastProjectId ?? null;

      let projects = await db.project.toArray();
      if (pid && !projects.some((p) => p.id === pid)) pid = null;
      if (!pid) pid = projects[0]?.id ?? null;

      // ONLY the decision to create a default project waits for the vault.
      //
      // Deliberately not the whole bootstrap. initVault() re-hydrates the entire
      // snapshot on every load, Dexie serialises on one connection, and awaiting
      // it up front put this query behind a 235,000-row bulkPut — so `ready`
      // never flipped and the app sat on "Loading your workspace…". main.tsx's
      // contract is mount first, hydrate in the background; this keeps it.
      //
      // An empty database still must not be read as "this user has no clients",
      // because on a hosted first load the snapshot is merely still arriving,
      // and creating a project then leaves an empty "My First Project" sitting
      // beside the real ones. So: render immediately, and only pause on the one
      // branch that would write something wrong.
      if (!pid) {
        await vaultSettled();
        if (cancelled) return;
        projects = await db.project.toArray();
        pid = projects[0]?.id ?? null;
        if (!pid) {
          const now = Date.now();
          const project: Project = {
            id: uid(),
            name: "My First Project",
            createdAt: now,
            updatedAt: now,
          };
          await db.project.add(project);
          pid = project.id;
        }
      }

      // Resolve a sensible active snapshot for the project.
      let snapId = saved?.activeSnapshotId ?? null;
      if (pid) {
        const snaps = await db.snapshot.where("projectId").equals(pid).toArray();
        // A saved live range for this project is kept as is — it is a question
        // for the server, not a row that has to exist here.
        const liveForProject = isRangeId(snapId) && resolveRange(snapId)?.projectId === pid;
        if (!liveForProject && (!snapId || !snaps.some((s) => s.id === snapId))) {
          snaps.sort((a, b) => b.importedAt - a.importedAt);
          snapId = snaps[0]?.id ?? null;
        }
      }

      if (cancelled) return;
      setProjectIdState(pid);
      setViewState((saved?.lastView as ViewKey) ?? "today");
      setActiveSnapshotIdState(snapId);
      setCompareSnapshotIdState(saved?.compareSnapshotId ?? null);
      setFilters((saved?.filters as Record<string, unknown>) ?? {});
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist view state whenever it changes (after ready). Debounced: filters
  // update on EVERY keystroke in table search boxes, and an IndexedDB write per
  // character caused visible typing lag on large projects.
  React.useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      void db.viewState.put({
        id: VIEW_STATE_ID,
        lastProjectId: projectId ?? undefined,
        lastView: view,
        activeSnapshotId: activeSnapshotId ?? undefined,
        compareSnapshotId: compareSnapshotId ?? undefined,
        filters,
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [ready, projectId, view, activeSnapshotId, compareSnapshotId, filters]);

  // A snapshot can disappear while it is on screen: a newer copy of the same
  // window supersedes it (see writeParsedSnapshot), or it is deleted. Follow
  // to the newest one instead of leaving every view empty until a reload.
  const projectSnapshots = useLiveQuery(
    () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
    [projectId],
  );
  React.useEffect(() => {
    if (!ready || !projectSnapshots) return;
    const ids = new Set(projectSnapshots.map((s) => s.id));
    // Live range ids are never stored snapshots; only real ones can vanish.
    if (activeSnapshotId && !isRangeId(activeSnapshotId) && !ids.has(activeSnapshotId)) {
      const newest = [...projectSnapshots].sort((a, b) => b.importedAt - a.importedAt)[0];
      setActiveSnapshotIdState(newest?.id ?? null);
    }
    if (compareSnapshotId && !isRangeId(compareSnapshotId) && !ids.has(compareSnapshotId)) setCompareSnapshotIdState(null);
  }, [ready, projectSnapshots, activeSnapshotId, compareSnapshotId]);

  // A comparison chosen for one live range (e.g. "same period last year") is
  // meaningless for the next, so picking a new range resets it to the default.
  const setActiveSnapshotId = React.useCallback((id: string | null) => {
    setActiveSnapshotIdState(id);
    if (isRangeId(id)) setCompareSnapshotIdState(null);
  }, []);

  const setFilter = React.useCallback((key: string, value: unknown) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }, []);

  // A ref, not state: the guard changes on every keystroke in a dirty form, and
  // re-rendering the whole app for that would be absurd.
  const navGuardRef = React.useRef<(() => boolean) | null>(null);
  const registerNavGuard = React.useCallback((fn: (() => boolean) | null) => {
    navGuardRef.current = fn;
    return () => {
      if (navGuardRef.current === fn) navGuardRef.current = null;
    };
  }, []);

  const setProjectId = React.useCallback((id: string) => {
    // Switching client leaves the view as surely as clicking the sidebar does.
    if (navGuardRef.current && navGuardRef.current() === false) return;
    setProjectIdState(id);
    setActiveSnapshotIdState(null);
    setCompareSnapshotIdState(null);
    // Pick most-recent snapshot of the newly selected project.
    void (async () => {
      const snaps = await db.snapshot.where("projectId").equals(id).toArray();
      snaps.sort((a, b) => b.importedAt - a.importedAt);
      setActiveSnapshotIdState(snaps[0]?.id ?? null);
    })();
  }, []);

  const setView = React.useCallback((next: ViewKey, payload?: NavPayload) => {
    if (navGuardRef.current && navGuardRef.current() === false) return;
    navRef.current = payload ?? null;
    setViewState(next);
    forceNav((n) => n + 1);
  }, []);

  const openPageKeywords = React.useCallback((page: string) => {
    setFocusedPage(page);
    setViewState("pagekeywords");
  }, []);

  const consumeNavPayload = React.useCallback(() => {
    const p = navRef.current;
    navRef.current = null;
    return p;
  }, []);

  const createProject = React.useCallback(async (name: string, client?: string) => {
    const now = Date.now();
    const project: Project = { id: uid(), name, client, createdAt: now, updatedAt: now };
    await db.project.add(project);
    // A brand-new project has no snapshots, so set state directly rather than
    // running setProjectId's async "pick most-recent snapshot" (which would race
    // a follow-up import that sets the active snapshot explicitly).
    setProjectIdState(project.id);
    setActiveSnapshotIdState(null);
    setCompareSnapshotIdState(null);
    return project.id;
  }, []);

  const removeProject = React.useCallback(
    async (id: string) => {
      await deleteProjectData(id);
      const remaining = await db.project.toArray();
      if (remaining.length > 0) {
        remaining.sort((a, b) => b.updatedAt - a.updatedAt);
        setProjectId(remaining[0].id); // also picks that project's latest snapshot
      } else {
        // Nothing left — recreate a fresh empty project so the app is never broken.
        const now = Date.now();
        const project: Project = { id: uid(), name: "My First Project", createdAt: now, updatedAt: now };
        await db.project.add(project);
        setProjectIdState(project.id);
        setActiveSnapshotIdState(null);
        setCompareSnapshotIdState(null);
      }
    },
    [setProjectId],
  );

  // Memoized: a fresh object every render forced EVERY useAppState() consumer
  // (incl. one QueueButton per visible table row) to re-render on any state
  // change — a large part of the search-box typing lag.
  const value: AppStateContextValue = React.useMemo(
    () => ({
      ready,
      projectId,
      view,
      activeSnapshotId,
      compareSnapshotId,
      navPayload: navRef.current,
      setProjectId,
      setView,
      registerNavGuard,
      setActiveSnapshotId,
      setCompareSnapshotId: setCompareSnapshotIdState,
      consumeNavPayload,
      createProject,
      removeProject,
      focusedPage,
      openPageKeywords,
      filters,
      setFilter,
    }),
    // navRef.current is intentionally read via navSeq (bumped by setView) so a
    // new payload still propagates despite the ref not being reactive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      ready,
      projectId,
      view,
      activeSnapshotId,
      compareSnapshotId,
      navSeq,
      setProjectId,
      setView,
      consumeNavPayload,
      createProject,
      removeProject,
      focusedPage,
      openPageKeywords,
      filters,
      setFilter,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = React.useContext(AppStateContext);
  if (!ctx) throw new Error("useAppState must be used within AppStateProvider");
  return ctx;
}
