import * as React from "react";
import { Loader2 } from "lucide-react";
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
import { Field } from "@/components/ui/field";
import { Note } from "@/components/ui/note";

export function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { createProject } = useAppState();
  const [name, setName] = React.useState("");
  const [client, setClient] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setName("");
      setClient("");
      setError("");
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await createProject(name.trim(), client.trim() || undefined);
      onOpenChange(false);
    } catch (err) {
      console.error("[ranklens] create project failed:", err);
      setError("The project was not created. Check the name and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>One project per client. Saved in this browser and synced to your private RankLens vault.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field label="Project name">
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Plumbing" />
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
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
