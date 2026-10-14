import * as React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { renameProject, TRASH_DAYS } from "@/lib/projects";
import { useAppState } from "@/store/appState";
import { PurgeError, type PurgeReport } from "@/lib/projectPurge";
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
import { Field } from "@/components/ui/field";
import { Note } from "@/components/ui/note";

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
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  // Seeded when the dialog opens (or is pointed at another project) — not on
  // every new copy of the row. A pull from the vault rewrites the project
  // table, and with `project` itself as the dependency that wiped whatever was
  // being typed.
  React.useEffect(() => {
    if (open && project) {
      setName(project.name);
      setClient(project.client ?? "");
      setError("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await renameProject(project.id, name.trim(), client.trim() || undefined);
      onOpenChange(false);
    } catch (err) {
      console.error("[ranklens] rename project failed:", err);
      setError("The name was not saved. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
            <DialogDescription>Update this project's name or website.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field label="Project name">
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Website (optional)">
              <Input value={client} onChange={(e) => setClient(e.target.value)} placeholder="acme.com" />
            </Field>
          </div>
          {error && <Note tone="bad">{error}</Note>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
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
      console.error("[ranklens] move to trash failed:", e);
      setError("Not moved to trash. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2 text-bad">
            <AlertTriangle className="h-5 w-5" />
            <DialogTitle>Delete project</DialogTitle>
          </div>
          <DialogDescription>
            Moves <span className="font-medium text-foreground">{done ?? project?.name}</span> to trash. Nothing is
            deleted yet: its keywords, backlinks, issues and Search Console history all stay as they are, and Restore
            is instant.
          </DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          After {TRASH_DAYS} days in trash it is deleted for good, here and on the server, unless it&apos;s restored
          first. Find it under the Trash heading of the project switcher.
        </p>
        {done ? (
          <Note tone="good">Moved {done} to trash.</Note>
        ) : (
          <div className="space-y-2">
            <Field label={<>Type <span className="font-mono font-semibold">{project?.name}</span> to confirm</>}>
              <Input
                autoFocus
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={project?.name}
                onKeyDown={(e) => e.key === "Enter" && matches && !busy && void doTrash()}
              />
            </Field>
            {error && <Note tone="bad">{error}</Note>}
          </div>
        )}
        <DialogFooter>
          {done ? (
            <Button onClick={() => onOpenChange(false)}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!matches || busy} onClick={doTrash}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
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
  const [previewFailed, setPreviewFailed] = React.useState(false);

  React.useEffect(() => {
    if (!open || !project) return;
    setConfirm("");
    setError("");
    setDone(null);
    setPreview(null);
    setPreviewFailed(false);
    let cancelled = false;
    void fetchPurgePreview(project)
      .then((p) => {
        if (!cancelled) setPreview(p);
      })
      .catch(() => {
        if (!cancelled) setPreviewFailed(true);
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
      console.error("[ranklens] permanent delete failed:", e);
      // A PurgeError already says what happened and what to do (signed out, server unreachable); anything else gets a plain line.
      setError(e instanceof PurgeError ? e.message : "Nothing was deleted. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2 text-bad">
            <AlertTriangle className="h-5 w-5" />
            <DialogTitle>Delete permanently</DialogTitle>
          </div>
          <DialogDescription>
            This permanently deletes <span className="font-medium text-foreground">{done?.name ?? project?.name}</span>{" "}
            and <span className="font-medium text-foreground">all of its data</span>. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Its keywords, pages, rankings, backlinks, issues and plans, here and on every device that shares this workspace.</li>
          <li>
            On the server:{" "}
            {preview ? (
              <>
                {preview.gscDays === null ? "its Search Console history (could not be checked)" : `${preview.gscDays} stored day${preview.gscDays === 1 ? "" : "s"} of Search Console history`}
                {" (unless another project uses the same property), "}
                {preview.backlinks === "present" ? "its saved backlinks, " : preview.backlinks === "none" ? "no saved backlinks, " : "saved backlinks (could not be checked), "}
                and{" "}
                {preview.activityCount === null
                  ? "Claude's activity entries (could not be checked)"
                  : `${preview.activityAtLeast ? "at least " : ""}${preview.activityCount} of Claude's activity ${preview.activityCount === 1 ? "entry" : "entries"}`}
                .
              </>
            ) : previewFailed ? (
              "could not check what is stored."
            ) : (
              "checking what's stored…"
            )}
          </li>
        </ul>
        <p className="text-xs text-muted-foreground">
          Before anything is deleted, a copy of all of this client&apos;s data is saved to the off-server backup and kept 13
          months. If that copy cannot be made, nothing is deleted.
        </p>
        {done ? (
          <Note tone="good">
            <p className="font-medium">Deleted {done.name}.</p>
            {done.report && (
              <ul className="mt-1 text-xs">
                <li>Copy of everything, before deleting: {done.report.archive}</li>
                <li>Search Console history: {done.report.gsc}</li>
                <li>Backlinks: {done.report.backlinks}</li>
                <li>Claude activity: {done.report.activity}</li>
              </ul>
            )}
          </Note>
        ) : (
          <div className="space-y-2">
            <Field label={<>Type <span className="font-mono font-semibold">{project?.name}</span> to confirm</>}>
              <Input
                autoFocus
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={project?.name}
                onKeyDown={(e) => e.key === "Enter" && matches && !busy && void doPurge()}
              />
            </Field>
            {error && <Note tone="bad">{error}</Note>}
          </div>
        )}
        <DialogFooter>
          {done ? (
            <Button onClick={() => onOpenChange(false)}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!matches || busy} onClick={doPurge}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                {busy ? "Deleting…" : "Delete permanently"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
