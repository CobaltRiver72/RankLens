// Reports → All clients: the CEO portfolio. Every client's starting point against its newest frozen monthly summary, one line each, with totals and the playbook
// table. INTERNAL: it is never sent to a client, and it is built on demand (nothing is stored or approved).

import * as React from "react";
import { FileText, Loader2, Printer } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { PREPARED_KEY, portfolioOf } from "@/lib/reports/client";

export function PortfolioReport({ tabs }: { tabs: React.ReactNode }) {
  const [preparedBy, setPreparedBy] = React.useState(() => {
    try {
      return localStorage.getItem(PREPARED_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [out, setOut] = React.useState<{ html: string; compared: number; clients: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const load = React.useCallback(async () => {
    setBusy(true);
    try {
      const r = await portfolioOf(preparedBy.trim() || undefined);
      setOut({ html: r.html, compared: r.report.totals.compared, clients: r.report.totals.clients });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [preparedBy]);
  React.useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <FillView>
      <PageHeader
        title="Reports"
        subtitle="Every client, start against now, one line each, with totals and what has worked best across them. Internal: it may name your agency and is never sent to a client."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="pf-by" className="text-xs font-medium text-muted-foreground">
                Prepared by (optional)
              </label>
              <input id="pf-by" value={preparedBy} onChange={(e) => setPreparedBy(e.target.value)} placeholder="Your agency's name" className="h-9 w-48 rounded-md border bg-background px-2 text-sm" />
            </div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
              {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Refresh
            </Button>
            <Button size="sm" variant="outline" disabled={!out} onClick={() => frame.current?.contentWindow?.print()}>
              <Printer className="mr-1 h-4 w-4" /> Print / save as PDF
            </Button>
          </div>
        }
      />
      {tabs}
      {error && <div className="text-sm text-rose-600">{error}</div>}
      {!out ? (
        error ? null : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : (
        <>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <FileText className="h-3.5 w-3.5" /> {out.compared} of {out.clients} clients have a starting point and a monthly summary to compare.
          </p>
          <iframe ref={frame} title="Portfolio" srcDoc={out.html} sandbox="allow-same-origin allow-modals" className="min-h-[30rem] w-full flex-1 rounded-lg border bg-white" />
        </>
      )}
    </FillView>
  );
}
