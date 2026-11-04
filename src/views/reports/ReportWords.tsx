import * as React from "react";
import { Section } from "@/components/ui/section";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { reportWords, reportWordsSave, type ReportWords } from "@/lib/reports/client";
import { clientTextProblem } from "@/lib/report/custom";

/** Agency-wide words, saved on the server. Clients inherit these instead of
 * receiving their own copy. Reverting preserves previous versions in history. */
export function SharedReportWords() {
  const [words,setWords] = React.useState<ReportWords | null>(null);
  const [note,setNote] = React.useState("");
  const [term,setTerm] = React.useState("Ranking");
  const [newTerm,setNewTerm] = React.useState("");
  const [definition,setDefinition] = React.useState("");
  const [forms,setForms] = React.useState("");
  const [off,setOff] = React.useState(false);
  const [error,setError] = React.useState("");
  const [message,setMessage] = React.useState("");
  const [busy,setBusy] = React.useState(false);
  const load = React.useCallback((next:ReportWords) => {setWords(next); setNote(next.note.text);},[]);
  React.useEffect(() => {let active=true; void reportWords().then(r=>{if(active)load(r);}).catch(e=>{if(active)setError(e.message);}); return()=>{active=false;};},[load]);
  React.useEffect(() => {
    const chosen=words?.glossary.find(t=>t.term===term);
    setDefinition(chosen?.definition ?? ""); setForms(chosen?.forms.join(", ") ?? ""); setOff(chosen?.off ?? false);
  },[term,words]);
  async function save(patch:Parameters<typeof reportWordsSave>[0]) {
    setError(""); setMessage(""); setBusy(true);
    try { const r=await reportWordsSave(patch); load(r.defaults); setMessage(r.failed.length ? `Saved. ${r.failed.length} drafts could not be redrawn. Rebuild them to see the change.` : "Saved. Drafts now use these words. Approved reports stay locked."); }
    catch(e) {setError(e instanceof Error ? e.message : String(e));}
    finally {setBusy(false);}
  }
  const noteProblem=note ? clientTextProblem(note,{label:"The opening note",max:2000}) : "Enter the opening note.";
  const definitionProblem=definition ? clientTextProblem(definition,{label:"The definition",max:600}) : "Enter a definition.";
  return <Section title="Words shared by all client reports" description="Set the opening note and the words explained at the end. A client's own note and draft edits take priority.">
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <h3 className="font-semibold">The note before the short version</h3>
        <p className="text-sm text-muted-foreground">Shown by default. Use blank lines for paragraphs and **bold** for the title. Up to 2,000 characters.</p>
        <label className="block text-sm">Opening note<textarea className="mt-1 min-h-64 w-full rounded border bg-background p-2" value={note} onChange={e=>setNote(e.target.value)} maxLength={2000} disabled={!words || busy}/></label>
        {words && noteProblem && <p className="text-sm text-destructive">{noteProblem}</p>}
        <div className="flex gap-2"><Button disabled={!words || busy || !!noteProblem} onClick={()=>void save({note:{text:note}})}>Save shared note</Button><Button variant="outline" disabled={!words || busy} onClick={()=>void save({note:null})}>Revert to CEO's note</Button></div>
      </Card>
      <Card className="space-y-3 p-4">
        <h3 className="font-semibold">Words Used in This Report</h3>
        <p className="text-sm text-muted-foreground">Only words used in the finished report appear, in the order they are first used. Each definition should be one or two simple sentences.</p>
        <label className="block text-sm">Choose a word<select className="ml-2 rounded border bg-background p-2" value={term} onChange={e=>setTerm(e.target.value)} disabled={!words || busy}>{words?.glossary.map(t=><option key={t.term} value={t.term}>{t.term}{t.off ? " (off)" : ""}</option>)}<option value="">Add a word</option></select></label>
        {!term && <label className="block text-sm">Word<input className="ml-2 rounded border bg-background p-2" maxLength={100} value={newTerm} onChange={e=>setNewTerm(e.target.value)}/></label>}
        <label className="block text-sm">Also matches (separate with commas)<input className="mt-1 w-full rounded border bg-background p-2" value={forms} onChange={e=>setForms(e.target.value)} disabled={!words || busy}/></label>
        <label className="block text-sm">Definition<textarea className="mt-1 min-h-24 w-full rounded border bg-background p-2" maxLength={600} value={definition} onChange={e=>setDefinition(e.target.value)} disabled={!words || busy}/></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!off} onChange={e=>setOff(!e.target.checked)} disabled={!words || busy}/>Include this word when used</label>
        {words && definitionProblem && <p className="text-sm text-destructive">{definitionProblem}</p>}
        <div className="flex gap-2"><Button disabled={!words || busy || !!definitionProblem || (!term && !newTerm.trim())} onClick={()=>void save({entries:[{term:term || newTerm, definition, forms:forms.split(",").map(f=>f.trim()).filter(Boolean), off}]})}>Save word</Button><Button variant="outline" disabled={!words || busy || !term} onClick={()=>void save({entries:[{term,revert:true}]})}>Revert to starter words</Button></div>
      </Card>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </div>
  </Section>;
}
