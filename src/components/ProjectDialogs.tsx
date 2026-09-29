import * as React from "react";
import { AlertTriangle } from "lucide-react";
import type { Project } from "@/lib/db";
import { renameProject } from "@/lib/projects";
import { useAppState } from "@/store/appState";
import type { PurgeReport } from "@/lib/projectPurge";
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

export function DeleteProjectDialog({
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

  React.useEffect(() => {
    if (open) {
      setConfirm("");
      setError("");
      setDone(null);
    }
  }, [open]);

  const matches = !!project && confirm.trim() === project.name;

  async function doDelete() {
    // `busy` too: Enter in the field used to start a second delete while the
    // first was still running, and deleting the last project twice created two
    // "My First Project"s.
    if (!project || !matches || busy) return;
    setBusy(true);
    setError("");
    try {
      const name = project.name;
      const report = await removeProject(project.id);
      // Say what went from the server too, so "deleted" is something to see, not take on trust.
      setDone({ name, report });
    } catch (e) {
      // The delete is one transaction, so a failure removed nothing. Say so,
      // instead of leaving the button on "Deleting…" forever.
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
            <DialogTitle>Delete project</DialogTitle>
          </div>
          <DialogDescription>
            This permanently deletes <span className="font-medium text-foreground">{done?.name ?? project?.name}</span> and{" "}
            <span className="font-medium text-foreground">all of its data</span>:
          </DialogDescription>
        </DialogHeader>
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
          <li>every snapshot, keyword, page, trend, backlink import, issue, work item, link plan, tracked keyword, SERP check, game-plan item, tag and note — here and, once it syncs, on every device that shares this workspace;</li>
          <li>on the server: its stored Search Console history (unless another project uses the same property), its backlink cache, and Claude&apos;s activity entries for it.</li>
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          The server&apos;s dated backups keep a copy for their usual 7 days, then it is gone. This cannot be undone from the app.
        </p>
        {done ? (
          <div className="mt-4 space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Deleted {done.name}.</p>
            {done.report && (
              <ul className="text-xs text-muted-foreground">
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
            onKeyDown={(e) => e.key === "Enter" && matches && !busy && void doDelete()}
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
              <Button variant="destructive" disabled={!matches || busy} onClick={doDelete}>
                {busy ? "Deleting…" : "Delete project"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
