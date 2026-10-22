// Reports → All clients: the CEO portfolio. Every client's starting point against its newest frozen monthly summary, one line each, with totals and the playbook
// table. INTERNAL: it is never sent to a client, and it is built on demand (nothing is stored or approved).

import * as React from "react";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toolbar } from "@/components/ui/toolbar";
import { portfolioOf } from "@/lib/reports/client";
import { fmtInt } from "@/lib/utils";
import { isoDay } from "@/lib/placement/results";
import { reportFileName, withHtmlTitle } from "@/lib/reports/fileName";
import { ErrorNote, FullScreenReport, PreparedByField, Reading, ReportFrame, ReportViewButtons, fail, printReport, usePreparedBy, type Failure } from "@/views/reports/parts";

export function PortfolioReport() {
  // Typed here only for this screen: the agency name is not remembered from the portfolio.
  const [preparedBy, setPreparedBy] = usePreparedBy(false);
  const [out, setOut] = React.useState<{ html: string; compared: number; clients: number } | null>(null);
  const [error, setError] = React.useState<Failure | null>(null);
  const [busy, setBusy] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [full, setFull] = React.useState(false);
  // The day it was read is in the name: "RankLens-Portfolio-October-2026".
  const fileName = reportFileName({ kind: "portfolio", asOf: isoDay(Date.now()) });
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const load = React.useCallback(async () => {
    setBusy(true);
    try {
      const r = await portfolioOf(preparedBy.trim() || undefined);
      if (!alive.current) return;
      setOut({ html: r.html, compared: r.report.totals.compared, clients: r.report.totals.clients });
      setError(null);
    } catch (e) {
      if (alive.current) setError(fail(e, "build the all-clients report"));
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [preparedBy]);
  React.useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="space-y-3">
      <Toolbar
        className="items-end"
        left={<PreparedByField value={preparedBy} onChange={setPreparedBy} />}
        right={
          <>
            <Button variant="outline" disabled={busy} onClick={() => void load()}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}Refresh
            </Button>
            <ReportViewButtons disabled={!out} onDownload={() => printReport(frame.current, fileName)} onFull={() => setFull(true)} />
          </>
        }
      />
      <p className="text-xs text-muted-foreground">Every client, start against now, one line each, with totals and what has worked best across them. Internal: it may name your agency and is never sent to a client.</p>
      <ErrorNote error={error} />
      {!out ? (
        error ? null : <Reading />
      ) : (
        <>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <FileText className="h-3.5 w-3.5" aria-hidden /> {fmtInt(out.compared)} of {fmtInt(out.clients)} clients have a starting point and a monthly summary to compare.
          </p>
          <ReportFrame ref={frame} title="All clients" html={withHtmlTitle(out.html, fileName)} />
          <FullScreenReport open={full} onClose={() => setFull(false)} title="All clients" html={withHtmlTitle(out.html, fileName)} fileName={fileName} />
        </>
      )}
    </div>
  );
}
