import * as React from "react";
import { liveQuery } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid, type Project } from "@/lib/db";
import { flushSync, vaultSettled } from "@/lib/vault";
import { purgeServerData, type PurgeReport } from "@/lib/projectPurge";
import { deleteProjectData, trashProject as trashProjectData, restoreProject as restoreProjectData } from "@/lib/projects";
import { PER_CLIENT_FILTERS, clientFilterKey } from "./clientFilters";
import { isRangeId, resolveRange } from "@/lib/gsc/live";
import { afterChange, entryKey, entryOf, movedTab, replayable, stepOnLoad, urlFor, type NavEntry } from "@/lib/navHistory";

export type ViewKey =
  | "today"
  | "client"
  | "schema"
  | "keywords"
  | "pages"
  | "cannibal"
  | "local"
  | "gameplan"
  | "imports"
  | "pagekeywords"
  | "backlinks"
  | "market"
  | "serp"
  | "ranktracker"
  | "competitors"
  | "ai"
  | "workplan"
  | "campaigns"
  | "workacross"
  | "marketplace"
  | "issues"
  | "fleetissues"
  | "linkplan"
  | "pr"
  | "activity"
  | "fleetactivity"
  | "portfolio"
  | "linkspend"
  | "costs"
  | "settings"
  | "requests"
  | "timeline"
  | "whatworked"
  | "reports"
  | "keyword";

/** Payload carried when deep-linking from a dashboard card into a table view. */
export interface NavPayload {
  preset?: string;
  search?: string;
  focusValue?: string; // open this row's detail drawer on arrival
  month?: string; // yyyy-mm — the month to open on (Campaigns, Link Plan)
  /** SERP Explorer → Check now with exactly these tracked keywords ticked (SERP Tracker's "Re-check Google deeper"), at this depth. */
  checkKeywordIds?: string[];
  checkDepth?: number;
  /** The screen tab to open on (set with the view, so the screen's own "first tab" never races it). */
  tab?: string;
}

interface AppStateContextValue {
  ready: boolean;
  projectId: string | null;
  view: ViewKey;
  activeSnapshotId: string | null;
  compareSnapshotId: string | null;
  navPayload: NavPayload | null;
  setProjectId: (id: string) => void;
  /** False when a dirty form kept the screen (its guard said no): a tab set right after must not be set then. */
  setView: (view: ViewKey, payload?: NavPayload) => boolean;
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
  /** Permanently deletes the project here, in the vault, and on the server (Search Console history, backlink cache, activity). Only called for an already-trashed project — see trashProject. */
  removeProject: (id: string) => Promise<PurgeReport | null>;
  /** Moves a project to trash: reversible for TRASH_DAYS, nothing deleted yet. */
  trashProject: (id: string) => Promise<void>;
  /** Undoes trashProject(), before purgeAt. */
  restoreProject: (id: string) => Promise<void>;
  focusedPage: string | null;
  openPageKeywords: (page: string) => void;
  /** The keyword the Keyword page shows (the address's `kw`). */
  focusedKeyword: string | null;
  /** Open the Keyword page on one keyword (everything about it on one screen). */
  openKeyword: (query: string) => void;
  /** The tab open inside the current screen (null until the screen says): part of back and forward. Use useScreenTab(). */
  screenTab: string | null;
  setScreenTab: (tab: string, o?: { quiet?: boolean }) => void;
  /** Persisted per-view UI state (e.g. table preset + search). */
  filters: Record<string, unknown>;
  setFilter: (key: string, value: unknown) => void;
}

// Filters that belong to one client: src/store/clientFilters.ts.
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
  const [focusedKeyword, setFocusedKeyword] = React.useState<string | null>(null);
  const [screenTab, setScreenTabState] = React.useState<string | null>(null);
  // A tab set without the user choosing it (the screen's first tab, a deep link): it fills in the current history step.
  const quietTab = React.useRef<string | null>(null);
  const setScreenTab = React.useCallback((tab: string, o?: { quiet?: boolean }) => {
    quietTab.current = o?.quiet ? tab : null;
    setScreenTabState(tab);
  }, []);
  const navRef = React.useRef<NavPayload | null>(null);
  const [navSeq, forceNav] = React.useState(0);
  // The active project, readable from async continuations: an answer that
  // arrives after the operator switched client has to be able to tell.
  const projectIdRef = React.useRef<string | null>(null);
  // Bumped by every change of active snapshot, so a lookup that started
  // earlier and lands later is dropped instead of overwriting the newer one.
  const snapSeq = React.useRef(0);

  // Bootstrap: load persisted view state, or create a first project.
  React.useEffect(() => {
    let cancelled = false;
    // Read before anything can write a step: the one this browser tab was on before a reload (src/lib/navHistory.ts).
    const onHistory = window.history.state;
    (async () => {
      const saved = await db.viewState.get(VIEW_STATE_ID);
      let projects = await db.project.toArray();
      // A reload comes back to its own step: client, screen and tab. The saved pointer is shared by every tab of this browser and
      // written a moment late, so it is only for a fresh open.
      const step = stepOnLoad(onHistory, (id) => projects.some((p) => p.id === id && !p.trashedAt), window.location.search);
      let pid = step?.projectId ?? saved?.lastProjectId ?? null;

      // A trashed project is never picked as active — the saved pointer from a
      // session before it was trashed falls through to the next non-trashed one.
      if (pid && !projects.some((p) => p.id === pid && !p.trashedAt)) pid = null;
      if (!pid) pid = projects.find((p) => !p.trashedAt)?.id ?? null;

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
        const verdict = await vaultSettled();
        if (cancelled) return;
        projects = await db.project.toArray();
        pid = projects.find((p) => !p.trashedAt)?.id ?? null;
        // Only a vault that has delivered — or that does not exist — may
        // conclude there are no clients. After "timeout", "signed-out" or
        // "unavailable" the stored copy simply has not arrived: creating a
        // project then is the phantom "My First Project" that every device
        // then received. Render with none; the effect below picks one the
        // moment the pull lands.
        if (!pid && (verdict === "off" || verdict === "seeded" || verdict === "hydrated")) {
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
      projectIdRef.current = pid;
      setProjectIdState(pid);
      setViewState(step?.view ?? (saved?.lastView as ViewKey) ?? "today");
      if (step) {
        setScreenTabState(step.tab);
        if (step.view === "pagekeywords") setFocusedPage(step.focusedPage);
        if (step.view === "keyword") setFocusedKeyword(step.focusedKeyword ?? null);
        // Kept on the step for back and forward; not handed to the screen, whose own saved filters already show what it had.
        stepPayload.current = step.payload;
      }
      setActiveSnapshotIdState(snapId);
      // The saved comparison is the saved client's: another client (this tab's own, after a reload) starts without one.
      setCompareSnapshotIdState(pid === (saved?.lastProjectId ?? null) ? (saved?.compareSnapshotId ?? null) : null);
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
  //
  // The list is only a hint. useLiveQuery keeps its previous answer while the
  // next one loads, so right after startup or a client switch it is the OLD
  // project's list (at startup: the empty one) — and acting on it cleared the
  // snapshot just chosen, leaving "No snapshot" on screen. It also trails a
  // write by a moment, so a freshly imported snapshot, selected as soon as it
  // was saved, could be swapped for an older one. So the answer is tagged with
  // the project it is for, and a snapshot is only given up after the database
  // itself says it is gone.
  const projectSnapshots = useLiveQuery(
    async () => (projectId ? { projectId, ids: await db.snapshot.where("projectId").equals(projectId).primaryKeys() } : null),
    [projectId],
  );
  React.useEffect(() => {
    if (!ready || !projectId || projectSnapshots?.projectId !== projectId) return;
    const ids = new Set<string>(projectSnapshots.ids as string[]);
    // Live range ids are never stored snapshots; only real ones can vanish.
    const missing = (id: string | null): id is string => !!id && !isRangeId(id) && !ids.has(id);
    const activeMissing = missing(activeSnapshotId);
    const compareMissing = missing(compareSnapshotId);
    if (!activeMissing && !compareMissing) return;
    const seq = snapSeq.current;
    let cancelled = false;
    void (async () => {
      const [active, compare, snaps] = await Promise.all([
        activeMissing ? db.snapshot.get(activeSnapshotId) : undefined,
        compareMissing ? db.snapshot.get(compareSnapshotId) : undefined,
        db.snapshot.where("projectId").equals(projectId).toArray(),
      ]);
      if (cancelled) return;
      if (activeMissing && !active && seq === snapSeq.current) {
        const newest = snaps.sort((a, b) => b.importedAt - a.importedAt)[0];
        setActiveSnapshotIdState(newest?.id ?? null);
      }
      if (compareMissing && !compare) setCompareSnapshotIdState(null);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ready, projectId, projectSnapshots, activeSnapshotId, compareSnapshotId]);

  const setFilter = React.useCallback((key: string, value: unknown) => {
    const stored = clientFilterKey(key, projectIdRef.current);
    setFilters((prev) => ({ ...prev, [stored]: value }));
  }, []);
  // What the screens see: the per-client filters of the active client under their plain names.
  const visibleFilters = React.useMemo(() => {
    const out: Record<string, unknown> = { ...filters };
    for (const key of PER_CLIENT_FILTERS) out[key] = projectId ? filters[clientFilterKey(key, projectId)] : undefined;
    return out;
  }, [filters, projectId]);

  // A ref, not state: the guard changes on every keystroke in a dirty form, and
  // re-rendering the whole app for that would be absurd.
  const navGuardRef = React.useRef<(() => boolean) | null>(null);
  const registerNavGuard = React.useCallback((fn: (() => boolean) | null) => {
    navGuardRef.current = fn;
    return () => {
      if (navGuardRef.current === fn) navGuardRef.current = null;
    };
  }, []);

  /** Make `id` the active project. Every switch goes through here; none of them asks. */
  const switchProject = React.useCallback((id: string, pickLatestSnapshot: boolean) => {
    projectIdRef.current = id;
    const seq = ++snapSeq.current;
    setProjectIdState(id);
    setActiveSnapshotIdState(null);
    setCompareSnapshotIdState(null);
    if (!pickLatestSnapshot) return;
    // Most-recent snapshot of the newly selected project — unless the operator
    // switched again, or chose a snapshot, before this answered.
    void db.snapshot
      .where("projectId")
      .equals(id)
      .toArray()
      .then((snaps) => {
        if (seq !== snapSeq.current) return;
        snaps.sort((a, b) => b.importedAt - a.importedAt);
        setActiveSnapshotIdState(snaps[0]?.id ?? null);
      })
      .catch(() => {});
  }, []);

  const setProjectId = React.useCallback(
    (id: string) => {
      // Switching client leaves the view as surely as clicking the sidebar does.
      if (navGuardRef.current && navGuardRef.current() === false) return;
      // A keyword belongs to its client: the Keyword page asks for one again.
      setFocusedKeyword(null);
      switchProject(id, true);
    },
    [switchProject],
  );

  // No project because the stored copy was still on its way at bootstrap:
  // pick one the moment it lands, rather than leaving the app empty until a
  // reload.
  React.useEffect(() => {
    if (!ready || projectId) return;
    const sub = liveQuery(() => db.project.orderBy("updatedAt").reverse().toArray()).subscribe({
      next: (all) => {
        const p = all.find((x) => !x.trashedAt);
        if (p && !projectIdRef.current) switchProject(p.id, true);
      },
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, [ready, projectId, switchProject]);

  /**
   * The backstop for every caller: a snapshot of another client never becomes
   * the active one. Views load rows by snapshotId alone, so a late answer from
   * a sync started for client A, landing after a switch to client B, used to
   * show A's keywords under B's name.
   *
   * A live range id (range:<project>:…) is not a stored snapshot, so it is
   * judged by the project it names instead of by a database lookup — which
   * would find nothing and refuse every live range. And a comparison chosen for
   * one live range (e.g. "same period last year") is meaningless for the next,
   * so picking a new range resets it to the default.
   */
  const setActiveSnapshotId = React.useCallback((id: string | null) => {
    const seq = ++snapSeq.current;
    if (id === null) {
      setActiveSnapshotIdState(null);
      return;
    }
    if (isRangeId(id)) {
      const owner = resolveRange(id)?.projectId;
      if (owner !== projectIdRef.current) {
        console.warn(
          `[ranklens] refused to activate range ${id}: it belongs to ${owner ?? "no project"}, ` +
            `not the active ${projectIdRef.current ?? "(none)"}`,
        );
        return;
      }
      setActiveSnapshotIdState(id);
      setCompareSnapshotIdState(null);
      return;
    }
    void db.snapshot
      .get(id)
      .then((s) => {
        if (seq !== snapSeq.current) return; // a newer choice was made meanwhile
        if (!s || s.projectId !== projectIdRef.current) {
          console.warn(
            `[ranklens] refused to activate snapshot ${id}: it belongs to ${s ? s.projectId : "no project"}, ` +
              `not the active ${projectIdRef.current ?? "(none)"}`,
          );
          return;
        }
        setActiveSnapshotIdState(id);
      })
      .catch(() => {});
  }, []);

  const setView = React.useCallback((asked: ViewKey, askedPayload?: NavPayload): boolean => {
    // A link to a tab that moved to another screen (Local's Demand → Search Console keywords' By city) lands on its new place.
    const moved = movedTab(asked, askedPayload?.tab);
    const next = moved.view;
    const payload = moved.view === asked ? askedPayload : { ...askedPayload, tab: moved.tab ?? undefined };
    if (navGuardRef.current && navGuardRef.current() === false) return false;
    navRef.current = payload ?? null;
    stepPayload.current = replayable(payload);
    if (next !== viewRef.current || payload?.tab) setScreenTabState(payload?.tab ?? null);
    setViewState(next);
    forceNav((n) => n + 1);
    return true;
  }, []);

  const openPageKeywords = React.useCallback((page: string) => {
    // A change of view like any other: a dirty form gets its say first.
    if (navGuardRef.current && navGuardRef.current() === false) return;
    setFocusedPage(page);
    setScreenTabState(null);
    setViewState("pagekeywords");
  }, []);

  const openKeyword = React.useCallback((query: string) => {
    // A change of view like any other: a dirty form gets its say first.
    if (navGuardRef.current && navGuardRef.current() === false) return;
    setFocusedKeyword(query);
    setScreenTabState(null);
    setViewState("keyword");
  }, []);

  // ---- Back and forward (src/lib/navHistory.ts) ----------------------------------------------------------------------------------
  // How the screen being opened was opened (its preset, search, month), for the history step; read once by the effect below.
  const stepPayload = React.useRef<NavPayload | null>(null);
  // Set while the screen is being put back to a step the browser went back or forward to: nothing is pushed until it is there.
  const restoring = React.useRef<NavEntry | null>(null);
  const current = React.useRef<NavEntry | null>(null);
  const viewRef = React.useRef<ViewKey>(view);
  React.useEffect(() => {
    if (!ready) return;
    viewRef.current = view;
    const now: NavEntry = { projectId, view, tab: screenTab, focusedPage: view === "pagekeywords" ? focusedPage : null, ...(view === "keyword" ? { focusedKeyword } : {}), payload: stepPayload.current };
    stepPayload.current = null;
    if (restoring.current) {
      if (entryKey(restoring.current) !== entryKey(now)) return; // the client switch and the screen change land one after the other
      restoring.current = null;
    }
    // The first screen after a load is the step the browser is on (the bootstrap put it back): it never adds one.
    const opening = !current.current;
    current.current = now;
    const step = afterChange(now, entryOf(window.history.state), quietTab.current, opening);
    // The screen's first tab is set in the same moment the screen opens: it waits for the step after the screen's own.
    if (quietTab.current === now.tab) quietTab.current = null;
    const state = { ...(window.history.state ?? {}), rl: now };
    const href = urlFor(now, window.location.search);
    if (step === "replace") window.history.replaceState(state, "", href);
    else if (step === "push") window.history.pushState({ rl: now }, "", href);
  }, [ready, projectId, view, screenTab, focusedPage, focusedKeyword]);

  React.useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const to = entryOf(e.state);
      if (!to || !current.current) return;
      // A form with unsaved edits gets its say when back or forward LEAVES its screen, as it does for a click; "stay" puts the step it
      // was on back. Another tab of the same screen keeps the form, so it isn't asked.
      const leaving = to.view !== current.current.view || to.projectId !== current.current.projectId;
      if (leaving && navGuardRef.current && navGuardRef.current() === false) {
        window.history.pushState({ rl: current.current }, "", urlFor(current.current, window.location.search));
        return;
      }
      // Already there (nothing would change, so nothing would clear the flag): just remember where we are.
      if (entryKey(to) === entryKey(current.current)) {
        current.current = to;
        return;
      }
      restoring.current = to;
      const show = () => {
        navRef.current = to.payload;
        // A step with no page or keyword (the picker) puts that back too: left alone, the one from the step we came from would stay, and
        // the screen would never equal the step restoring waits for.
        if (to.view === "pagekeywords") setFocusedPage(to.focusedPage);
        if (to.view === "keyword") setFocusedKeyword(to.focusedKeyword ?? null);
        setScreenTabState(to.tab);
        setViewState(to.view);
        forceNav((n) => n + 1);
      };
      if (!to.projectId || to.projectId === projectIdRef.current) return show();
      // Back to another client: only one that still exists and isn't in the trash.
      void db.project.get(to.projectId).then(
        (p) => {
          if (p && !p.trashedAt) {
            switchProject(p.id, true);
            show();
          } else {
            restoring.current = null;
            if (current.current) window.history.replaceState({ rl: current.current }, "", urlFor(current.current, window.location.search));
          }
        },
        () => {
          restoring.current = null;
        },
      );
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [switchProject]);

  const consumeNavPayload = React.useCallback(() => {
    const p = navRef.current;
    navRef.current = null;
    return p;
  }, []);

  const createProject = React.useCallback(
    async (name: string, client?: string) => {
      // Switching to the new project leaves the current view, so a dirty form
      // there gets its say — it used to be skipped, and the Client form's draft
      // then showed (and saved) under the new project. "Stay" still creates the
      // project; it just doesn't switch to it.
      const switchTo = !navGuardRef.current || navGuardRef.current() !== false;
      const now = Date.now();
      const project: Project = { id: uid(), name, client, createdAt: now, updatedAt: now };
      await db.project.add(project);
      // A brand-new project has no snapshots, so there is nothing to pick — and
      // picking would race a follow-up import that sets the active snapshot.
      if (switchTo) switchProject(project.id, false);
      return project.id;
    },
    [switchProject],
  );

  const removeProject = React.useCallback(
    async (id: string) => {
      // The real, permanent purge: server first (it needs the client id the
      // registry drops with the project — a failure there throws and nothing
      // is deleted), then the local cascade. Only ever reached for a project
      // that has been sitting in trash past its purgeAt, or from an explicit
      // "Delete permanently now" — never directly from the project switcher,
      // which calls trashProject() instead. See the expiry-sweep effect below.
      const all = await db.project.toArray();
      const target = all.find((p) => p.id === id);
      // Before its purge date this is the explicit "Delete permanently now": the server is told so (it refuses an early delete otherwise),
      // and the trash is saved first, because the server checks ITS copy is in the trash.
      const early = !!target && !(target.purgeAt && target.purgeAt <= Date.now());
      if (early) await flushSync().catch(() => false);
      const report = target ? await purgeServerData(target, all.filter((p) => p.id !== id), { now: early }) : null;
      await deleteProjectData(id);
      // Deleting some other project leaves the selection alone.
      if (projectIdRef.current !== null && projectIdRef.current !== id) return report;
      // The project is gone, so there is nothing of it left to protect: switch
      // without asking. Asking let "Cancel" leave the app pointed at a client
      // that no longer existed. A trashed one is skipped too — it's not
      // showable as "active" even though its data is still there.
      const remaining = (await db.project.toArray()).filter((p) => !p.trashedAt);
      if (remaining.length > 0) {
        remaining.sort((a, b) => b.updatedAt - a.updatedAt);
        switchProject(remaining[0].id, true);
        return report;
      } else {
        // Nothing left — recreate a fresh empty project so the app is never broken.
        const now = Date.now();
        const project: Project = { id: uid(), name: "My First Project", createdAt: now, updatedAt: now };
        await db.project.add(project);
        switchProject(project.id, false);
      }
      return report;
    },
    [switchProject],
  );

  /** Move a project to trash (see src/lib/projects.ts). If it was the active one, switch off it first — a trashed project is never shown as active. */
  const trashProject = React.useCallback(
    async (id: string) => {
      await trashProjectData(id);
      if (projectIdRef.current !== id) return;
      const remaining = (await db.project.toArray()).filter((p) => !p.trashedAt && p.id !== id);
      remaining.sort((a, b) => b.updatedAt - a.updatedAt);
      if (remaining[0]) {
        switchProject(remaining[0].id, true);
      } else {
        const now = Date.now();
        const project: Project = { id: uid(), name: "My First Project", createdAt: now, updatedAt: now };
        await db.project.add(project);
        switchProject(project.id, false);
      }
    },
    [switchProject],
  );

  /** Undo trashProject(); no-op past purgeAt, when the real purge has already run. */
  const restoreProject = React.useCallback(async (id: string) => {
    await restoreProjectData(id);
  }, []);

  // Expiry sweep: a project left in trash past its purgeAt gets the real purge
  // run for it — automatically, once the app is open to notice. This is a
  // client-driven sweep (the server only knows sites/clients, not "projects"
  // with a trash timer), so it runs from whichever device is on, on load and
  // then hourly; `sweeping` guards against overlap if a run takes a while.
  const sweeping = React.useRef(false);
  React.useEffect(() => {
    if (!ready) return;
    const sweep = async () => {
      if (sweeping.current) return;
      sweeping.current = true;
      try {
        // Only once this browser holds the workspace as the server has it. `ready` can be set from the local copy alone, before the
        // first pull: a laptop opened after the purge date with a stale copy (where a client is still in trash, though another device has
        // since restored it) would archive it, delete its server history, and then win the next sync with its own delete.
        const verdict = await vaultSettled(60_000);
        if (verdict !== "hydrated" && verdict !== "seeded" && verdict !== "off") return;
        const now = Date.now();
        const due = (await db.project.toArray()).filter((p) => p.trashedAt && p.purgeAt && p.purgeAt <= now);
        for (const p of due) {
          try {
            await removeProject(p.id);
          } catch (e) {
            // Leave it in trash — it will be retried on the next sweep. A
            // half-purged project (server done, local not, or vice versa) is
            // worse than one that is simply late.
            console.warn(`[ranklens] expiry purge of ${p.name} failed, will retry: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      } finally {
        sweeping.current = false;
      }
    };
    void sweep();
    const timer = setInterval(sweep, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [ready, removeProject]);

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
      trashProject,
      restoreProject,
      focusedPage,
      openPageKeywords,
      focusedKeyword,
      openKeyword,
      screenTab,
      setScreenTab,
      filters: visibleFilters,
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
      setActiveSnapshotId,
      consumeNavPayload,
      createProject,
      removeProject,
      trashProject,
      restoreProject,
      focusedPage,
      openPageKeywords,
      focusedKeyword,
      openKeyword,
      screenTab,
      setScreenTab,
      visibleFilters,
      setFilter,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

/**
 * The tab inside a screen, as a history step: switching tabs is a step back and forward go through, like switching screens.
 * `first` is the tab the screen opens on (it fills in the screen's step quietly). `set(tab, { quiet: true })` for a tab the app
 * picks rather than the user (a deep link landing on the right tab): it changes the step instead of adding one.
 */
export function useScreenTab<T extends string>(first: T, tabs?: readonly T[]): [T, (tab: T, o?: { quiet?: boolean }) => void] {
  const { screenTab, setScreenTab } = useAppState();
  const known = screenTab != null && (!tabs || (tabs as readonly string[]).includes(screenTab));
  const tab = (known ? screenTab : first) as T;
  React.useEffect(() => {
    if (!known) setScreenTab(first, { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known]);
  const set = React.useCallback(
    (t: T, o?: { quiet?: boolean }) => {
      if (t !== tab) setScreenTab(t, o);
    },
    [tab, setScreenTab],
  );
  return [tab, set];
}

export function useAppState() {
  const ctx = React.useContext(AppStateContext);
  if (!ctx) throw new Error("useAppState must be used within AppStateProvider");
  return ctx;
}
