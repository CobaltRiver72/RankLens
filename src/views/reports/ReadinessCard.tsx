// "Is this report ready to approve?": a short, grouped list in plain words (2026-11-13: it was one run-on paragraph with raw keys). The Slack bot counts
// the same exceptions (src/lib/report/readinessWords.ts).
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import type { ReportReadiness } from "@/lib/report/health";
import { READINESS_WORDS, plainSourceStatus, readinessCount } from "@/lib/report/readinessWords";

export function ReadinessCard({ readiness, standard }: { readiness: ReportReadiness; standard?: { name?: string; version?: string } | null }) {
  const count = readinessCount(readiness);
  return (
    <Card className="space-y-2 p-4">
      <h3 className="font-semibold">
        Report readiness: {READINESS_WORDS[readiness.state] ?? readiness.state}
        {count ? <span className="ml-2 text-xs font-normal text-muted-foreground">{count}</span> : null}
      </h3>
      {readiness.exceptions.length > 0 && (
        <ul className="space-y-2">
          {readiness.exceptions.map((e) => (
            <li key={e.id}>
              <Note tone="warning">
                <span className="block">
                  {e.level === "invalid" && <strong>Fix before approving: </strong>}
                  {e.message}
                </span>
                <span className="block text-xs">What to do: {e.action}</span>
                {e.details && e.details.length > 0 && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs">Show the {e.details.length} items</summary>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                      {e.details.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </Note>
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary className="cursor-pointer text-sm">Sources and dates</summary>
        {standard?.name && <p className="mt-1 text-xs text-muted-foreground">Report standard: {standard.name}{standard.version ? ` (${standard.version})` : ""}</p>}
        {readiness.dataHealth.map((d) => (
          <p key={d.source} className="text-sm">
            <strong>{d.source}:</strong> {plainSourceStatus(d.source, d.state, d.reason)}
          </p>
        ))}
      </details>
    </Card>
  );
}
