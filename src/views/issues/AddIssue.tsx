// ---------------------------------------------------------------------------
// "Add issue": record a problem found on this client's site by hand (docs/ISSUES-HISTORY-PLAN.md §6). Title, category, severity, the page,
// the evidence and a note; the line a client reads about it is optional (without one the report uses a standard line for the category).
// Recorded as found "manual", first seen today. The server writes the first entry of its history when the save lands.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Plus } from "lucide-react";
import { CATEGORY_LABEL, ISSUE_CATEGORIES, ISSUE_SEVERITIES, SEVERITY_LABEL, type IssueCategory, type IssueSeverity } from "@/lib/issues/model";
import { addIssue } from "@/lib/issues/store";
import { ruleBrokenBy } from "@/lib/placement/guards";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";

export function AddIssueDialog({ open, onOpenChange, projectId, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; onAdded?: (id: string) => void }) {
  const [title, setTitle] = React.useState("");
  const [category, setCategory] = React.useState<IssueCategory>("technical");
  const [severity, setSeverity] = React.useState<IssueSeverity>("medium");
  const [url, setUrl] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [clientLine, setClientLine] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setTitle("");
    setCategory("technical");
    setSeverity("medium");
    setUrl("");
    setEvidence("");
    setNotes("");
    setClientLine("");
    setError(null);
  }, [open]);

  async function save() {
    setError(null);
    if (!title.trim()) return setError("Give the issue a title.");
    const broken = ruleBrokenBy(`${title} ${clientLine} ${notes} ${evidence} ${url}`);
    if (broken) return setError(broken === "disavow" ? "No disavow, anywhere: take that word out." : "The agency name never goes on a client's record: take it out.");
    setBusy(true);
    try {
      const row = await addIssue({ projectId, title, category, severity, url: url || undefined, evidence: evidence || undefined, notes: notes || undefined, clientLine: clientLine || undefined });
      onAdded?.(row.id);
      onOpenChange(false);
    } catch (e) {
      setError("The issue was not saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add an issue</DialogTitle>
          <DialogDescription>A problem you found on this client's site. It is kept with its evidence, and every change to it is dated in its history.</DialogDescription>
        </DialogHeader>
        <Field label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="e.g. Two H1s on the ceramic coating page" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <Select value={category} onChange={(e) => setCategory(e.target.value as IssueCategory)} className="w-full">
              {ISSUE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Severity">
            <Segmented
              label="Severity"
              size="default"
              options={ISSUE_SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))}
              value={severity}
              onChange={setSeverity}
            />
          </Field>
        </div>
        <Field label="Page (optional)">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… (leave empty for the whole site)" />
        </Field>
        <Field label="Evidence (optional)">
          <Textarea value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={2} maxLength={2000} placeholder="What you saw, and where" />
        </Field>
        <Field label="Note (optional)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
        </Field>
        <Field label="Line for the client's report (optional)">
          <Input value={clientLine} onChange={(e) => setClientLine(e.target.value)} maxLength={240} placeholder="What was wrong and why it mattered, in plain words. No tool names." />
        </Field>
        {error && <Note tone="bad">{error}</Note>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            Add issue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The button on the Issues page. */
export function AddIssueButton({ projectId, onAdded }: { projectId: string; onAdded?: (id: string) => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} title="Record a problem found on this site">
        <Plus aria-hidden />
        <span>Add issue</span>
      </Button>
      <AddIssueDialog open={open} onOpenChange={setOpen} projectId={projectId} onAdded={onAdded} />
    </>
  );
}
