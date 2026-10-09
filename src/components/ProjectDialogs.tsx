import * as React from "react";
import { AlertTriangle } from "lucide-react";
import type { Project } from "@/lib/db";
import { renameProject, TRASH_DAYS } from "@/lib/projects";
import { useAppState } from "@/store/appState";
import type { PurgeReport } from "@/lib/projectPurge";
import { fetchPurgePreview, type PurgePreview } from "@/lib/projectDeleteCounts";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function RenameProjectDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project | undefined;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [name, setName] = React.useState("");
  const [client, setClient] = React.useState("");

  // Seeded when the dialog opens (or is pointed at another project) — not on
  // every new copy of the row. A pull from the vault rewrites the project
  // table, and with `project` itself as the dependency that wiped whatever was
  // being typed.
  React.useEffect(() => {
    if (open && project) {
      setName(project.name);
      setClient(project.client ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !name.trim()) return;
    await renameProject(project.id, name.trim(), client.trim() || undefined);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
            <DialogDescription>Update this project's name or client.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Project name</label>
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Client (optional)</label>
              <Input value={client} onChange={(e) => setClient(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Delete project" from the switcher — moves it to trash, nothing removed yet.
 * TRASH_DAYS to restore it (see src/lib/projects.ts); after that (or from an
 * explicit "Delete permanently now" in the Trash list — see PurgeProjectDialog
 * below) the real, permanent purge runs.
 */
export function TrashProjectDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project | undefined;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { trashProject } = useAppState();
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setConfirm("");
      setError("");
      setDone(null);
    }
  }, [open]);

  const matches = !!project && confirm.trim() === project.name;

  async function doTrash() {
    if (!project || !matches || busy) return;
    setBusy(true);
    setError("");
    try {
      const name = project.name;
      await trashProject(project.id);
      setDone(name);
    } catch (e) {
      setError(`Not moved to trash: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            <DialogTitle>Delete project</DialogTitle>
          </div>
          <DialogDescription>
            Moves <span className="font-medium text-foreground">{done ?? project?.name}</span> to trash. Nothing is
            deleted yet — every snapshot, keyword, backlink, issue, and the server&apos;s Search Console history all
            stay exactly as they are, and Restore is instant.
          </DialogDescription>
        </DialogHeader>
        <p className="mt-2 text-xs text-muted-foreground">
          After {TRASH_DAYS} days in trash it is purged for good — here and on the server — unless it&apos;s restored
          first. Find it under the project switcher&apos;s Trash section.
        </p>
        {done ? (
          <div className="mt-4 rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Moved {done} to trash.</p>
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            <label className="text-sm">
              Type <span className="font-mono font-semibold">{project?.name}</span> to confirm:
            </label>
            <Input
              autoFocus
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder={project?.name}
              onKeyDown={(e) => e.key === "Enter" && matches && !busy && void doTrash()}
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}
        <DialogFooter className="mt-6">
          {done ? (
            <Button onClick={() => onOpenChange(false)}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!matches || busy} onClick={doTrash}>
                {busy ? "Moving to trash…" : "Move to trash"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The real, permanent purge — reached only from a project already sitting in
 * trash. Shows what will actually be removed, read fresh (see
 * fetchPurgePreview), not the generic wording the old immediate-delete dialog
 * used to show.
 */
export function PurgeProjectDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project | undefined;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { removeProject } = useAppState();
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState<{ name: string; report: PurgeReport | null } | null>(null);
  const [preview, setPreview] = React.useState<PurgePreview | null>(null);

  React.useEffect(() => {
    if (!open || !project) return;
    setConfirm("");
    setError("");
    setDone(null);
    setPreview(null);
    let cancelled = false;
    void fetchPurgePreview(project).then((p) => {
      if (!cancelled) setPreview(p);
    });
    return () => {
      cancelled = true;
    };
  }, [open, project]);

  const matches = !!project && confirm.trim() === project.name;

  async function doPurge() {
    if (!project || !matches || busy) return;
    setBusy(true);
    setError("");
    try {
      const name = project.name;
      const report = await removeProject(project.id);
      setDone({ name, report });
    } catch (e) {
      setError(`Nothing was deleted: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            <DialogTitle>Delete permanently</DialogTitle>
          </div>
          <DialogDescription>
            This permanently deletes <span className="font-medium text-foreground">{done?.name ?? project?.name}</span>{" "}
            and <span className="font-medium text-foreground">all of its data</span>. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
          <li>every snapshot, keyword, page, trend, backlink import, issue, work item, link plan, tracked keyword, SERP check, game-plan item, tag and note — here and, once it syncs, on every device that shares this workspace;</li>
          <li>
            on the server:{" "}
            {preview ? (
              <>
                {preview.gscDays === null ? "its stored Search Console history (could not be checked)" : `${preview.gscDays} stored day${preview.gscDays === 1 ? "" : "s"} of Search Console history`}
                {" (unless another project uses the same property), "}
                {preview.backlinks === "present" ? "its backlink cache, " : preview.backlinks === "none" ? "no backlink cache, " : "a backlink cache (could not be checked), "}
                and{" "}
                {preview.activityCount === null
                  ? "Claude's activity entries (could not be checked)"
                  : `${preview.activityAtLeast ? "at least " : ""}${preview.activityCount} of Claude's activity ${preview.activityCount === 1 ? "entry" : "entries"}`}
                .
              </>
            ) : (
              "checking what's actually stored…"
            )}
          </li>
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          Before anything is deleted, a copy of this client's data from every store (Search Console, rankings, map scans,
          AI answers, reports, the vault) is saved to the off-server backup and kept 13 months. If that copy cannot be
          made, nothing is deleted. Once this completes, {done?.name ?? project?.name} is gone for good from the app.
        </p>
        {done ? (
          <div className="mt-4 space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Deleted {done.name}.</p>
            {done.report && (
              <ul className="text-xs text-muted-foreground">
                <li>Copy of everything, before deleting: {done.report.archive}</li>
                <li>Search Console history: {done.report.gsc}</li>
                <li>Backlink cache: {done.report.backlinks}</li>
                <li>Claude activity: {done.report.activity}</li>
              </ul>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            <label className="text-sm">
              Type <span className="font-mono font-semibold">{project?.name}</span> to confirm:
            </label>
            <Input
              autoFocus
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder={project?.name}
              onKeyDown={(e) => e.key === "Enter" && matches && !busy && void doPurge()}
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}
        <DialogFooter className="mt-6">
          {done ? (
            <Button onClick={() => onOpenChange(false)}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!matches || busy} onClick={doPurge}>
                {busy ? "Deleting…" : "Delete permanently"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
