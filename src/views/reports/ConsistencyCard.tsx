// FIX 17: "Numbers disagree". The finished report is compared with itself when it is built (src/lib/report/consistency.ts); anything that says two things
// is listed here, in the page's own words, and Approve stays off until a rebuild finds none. The client's page never shows this.
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { disagreementWhere, type ConsistencyFinding } from "@/lib/report/consistency";

/** Things worth a look that do NOT stop Approve (a title that is already published, a line the owner wrote). */
export function ConsistencyNotes({ notes }: { notes: readonly ConsistencyFinding[] }) {
  return (
    <Card className="space-y-2 p-4">
      <h3 className="font-semibold">
        Worth a look
        <span className="ml-2 text-xs font-normal text-muted-foreground">Approve is not affected</span>
      </h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {notes.map((n, i) => (
          <li key={i}>
            <strong>{n.where}:</strong> {n.what}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ConsistencyCard({ findings }: { findings: readonly ConsistencyFinding[] }) {
  return (
    <Card className="space-y-2 p-4">
      <h3 className="font-semibold">
        Numbers disagree: {disagreementWhere(findings)}
        <span className="ml-2 text-xs font-normal text-muted-foreground">{findings.length} {findings.length === 1 ? "thing" : "things"} to fix</span>
      </h3>
      <Note tone="warning">
        <strong>Fix before approving: </strong>
        the report says two different things about the same fact. Approve is off until the draft is rebuilt and the numbers agree.
      </Note>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {findings.map((f, i) => (
          <li key={i}>
            <strong>{f.where}:</strong> {f.what}
          </li>
        ))}
      </ul>
    </Card>
  );
}
