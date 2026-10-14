// ---------------------------------------------------------------------------
// SERP Explorer → History → "Show every check": every stored check as one flat, sortable table (so it can be exported), in a TableFrame;
// below 1100 px, or in a box too narrow for its columns, the same checks as phone cards (docs/DESIGN-SYSTEM.md §3.6). A row opens the check's
// snapshot (the detail sheet). The page's search, switch and "Check all again" ride in the table's toolbar (or above the cards).
// ---------------------------------------------------------------------------

import * as React from "react";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { CheckCostText, CheckStatus, GoogleResult, PackResult, searchOf, serpCheckColumnsFor, type SerpCheckRow } from "@/views/serp/columns";
import { CommonNote, commonSearch, deviceWord, fmtWhen, isCommon, useFits } from "@/views/serp/shared";

/** The visible columns' widths, plus the table's border: below this a table would scroll sideways in its box. */
const NEED_PX = COL_W.primary + COL_W.status * 2 + COL_W.number * 3 + 2;
/** Cards shown at first on a phone, and added by each "Show more". */
const CARD_PAGE = 50;

export function EveryCheck({
  rows,
  search,
  onSearchChange,
  toolbarLeft,
  onOpen,
  onVisible,
}: {
  rows: SerpCheckRow[];
  search: string;
  onSearchChange: (v: string) => void;
  /** The switch and "Check all again", left of the search. */
  toolbarLeft?: React.ReactNode;
  onOpen: (r: SerpCheckRow) => void;
  /** The checks shown after the search: "Check these again" re-runs those searches. */
  onVisible?: (rows: SerpCheckRow[]) => void;
}) {
  const common = React.useMemo(() => commonSearch(rows.map(searchOf)), [rows]);
  const columns = React.useMemo(() => serpCheckColumnsFor(common), [common]);
  const mq = useMediaQuery(TABLE_MEDIA);
  const [boxRef, fits] = useFits(NEED_PX);
  const wide = mq && fits === true;
  const q = search.trim().toLowerCase();
  const matched = React.useMemo(() => (q ? rows.filter((r) => `${r.keyword} ${r.locationName}`.toLowerCase().includes(q)) : rows), [rows, q]);
  const [limit, setLimit] = React.useState(CARD_PAGE);
  React.useEffect(() => setLimit(CARD_PAGE), [q]);
  // The table reports what it shows itself; as cards, what matched is what is shown.
  React.useEffect(() => {
    if (fits !== null && !wide) onVisible?.(matched);
  }, [fits, wide, matched, onVisible]);

  return (
    <div className="space-y-3">
      <CommonNote common={common} />
      <div ref={boxRef} className="min-w-0">
        {fits === null ? null : wide ? (
          // Sized to the rows (up to 12), so two checks do not sit in a tall empty box.
          <TableFrame rows={rows.length} density="twoLine">
            <DataTable<SerpCheckRow>
              data={rows}
              columns={columns}
              getRowId={(r) => r.id}
              searchText={(r) => `${r.keyword} ${r.locationName}`}
              search={search}
              onSearchChange={onSearchChange}
              searchPlaceholder="Search checks by keyword or place…"
              exportName="ranklens-google-results"
              totalCount={rows.length}
              density="twoLine"
              toolbarLeft={toolbarLeft}
              onVisibleRowsChange={onVisible}
              onRowClick={onOpen}
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            {toolbarLeft && <Toolbar left={toolbarLeft} />}
            <SearchInput value={search} onChange={onSearchChange} placeholder="Search by keyword or place…" label="Search the checks by keyword or place" className="sm:max-w-none" />
            <PhoneCards
              rows={matched.slice(0, limit)}
              getId={(r) => r.id}
              title={(r) => (
                <>
                  <div className="truncate font-medium" title={r.keyword}>
                    {r.keyword}
                  </div>
                  {!isCommon(common, searchOf(r)) && (
                    <div className="truncate text-[11px] text-muted-foreground" title={`${r.locationName} · ${deviceWord(r.device)}`}>
                      {r.locationName} · {deviceWord(r.device)}
                    </div>
                  )}
                </>
              )}
              stats={(r) => [
                { label: "Google", value: <GoogleResult row={r} /> },
                { label: "3-pack", value: <PackResult row={r} /> },
                { label: "Checked", value: fmtWhen(r.checkedAt) },
                { label: "Cost", value: <CheckCostText row={r} /> },
                { label: "Status", value: r.error ? <CheckStatus row={r} /> : null },
              ]}
              onOpen={onOpen}
              empty={q ? `No check matches “${search.trim()}”.` : "No checks."}
            />
            {matched.length > limit && (
              <Button type="button" variant="outline" className="w-full" onClick={() => setLimit((n) => n + CARD_PAGE)}>
                Show more · {fmtInt(matched.length - limit)} left
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Click a check to see what Google showed for it.</p>
    </div>
  );
}
