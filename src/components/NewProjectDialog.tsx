import * as React from "react";
import { useAppState } from "@/store/appState";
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

export function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { createProject } = useAppState();
  const [name, setName] = React.useState("");
  const [client, setClient] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setName("");
      setClient("");
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await createProject(name.trim(), client.trim() || undefined);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>One project per client. Everything is stored locally on this device.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Project name</label>
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Plumbing" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Client (optional)</label>
              <Input value={client} onChange={(e) => setClient(e.target.value)} placeholder="acme.com" />
            </div>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
