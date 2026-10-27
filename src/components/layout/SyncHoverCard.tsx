// ---------------------------------------------------------------------------
// The hover on the sidebar's sync indicator: what is waiting to upload, the last save that worked, the last refusal and what to do about it.
// Its numbers come from src/lib/vault.ts (recorded as each save is built and answered; the pending count is read from the change log only
// while this card is open) and its wording from src/lib/vaultSyncInfo.ts, which has the tests.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { getPendingSummary, getSyncInfo, subscribeSyncInfo, type SyncStatus } from "@/lib/vault";
import {
  activityOf,
  biggestTables,
  formatBytes,
  formatRows,
  refusalAdvice,
  tableLabel,
  type PendingSummary,
  type SyncInfo,
} from "@/lib/vaultSyncInfo";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { useOwnerZone } from "@/lib/ui/useOwnerZone";
import { cn } from "@/lib/utils";

function useSyncInfo(): SyncInfo {
  return React.useSyncExternalStore(subscribeSyncInfo, getSyncInfo, getSyncInfo);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t px-3 py-2 first:border-t-0">
      <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}

/** One "name ... number" line per table. */
function TableLines({ rows }: { rows: { name: string; left: string; right?: string }[] }) {
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => (
        <li key={r.name} className="flex items-baseline justify-between gap-3 tabular-nums">
          <span className="min-w-0 truncate font-mono text-[11px]">{r.name}</span>
          <span className="shrink-0 text-muted-foreground">
            {r.left}
            {r.right ? ` · ${r.right}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function When({ at, now }: { at: number; now: number }) {
  return (
    <>
      {fmtAgo(at, now)} <span className="text-muted-foreground">({fmtDateTime(at)})</span>
    </>
  );
}

function CardBody({ status, explain }: { status: SyncStatus; explain: string }) {
  useOwnerZone(); // re-draw the times when the owner's zone changes
  const info = useSyncInfo();
  const [pending, setPending] = React.useState<PendingSummary | null>(null);
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  // Counted when the card opens and again whenever a save finishes or the status moves; never while it is closed.
  React.useEffect(() => {
    let live = true;
    void getPendingSummary().then((p) => live && setPending(p));
    return () => {
      live = false;
    };
  }, [status, info.lastSave?.at]);

  const refusal = info.lastRefusal;
  const activity = activityOf(status, pending ? pending.total : null, refusal);
  const advice = refusal ? refusalAdvice(refusal) : null;
  const resolved = !!refusal && refusal.resolvedAt != null;
  const big = biggestTables(info.lastPayload);
  const payload = info.lastPayload;
  const lastSave = info.lastSave;

  return (
    <div className="max-h-[min(34rem,calc(100vh-2rem))] w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto text-xs leading-snug">
      <Section title="Now">
        <p className="font-medium text-foreground">{activity.text}</p>
        <p className="mt-1 whitespace-pre-line text-muted-foreground">{explain}</p>
      </Section>

      <Section title="Waiting to upload">
        {pending === null ? (
          <p className="text-muted-foreground">Counting…</p>
        ) : pending.total === 0 ? (
          <p>Nothing waiting. Every change in this browser has been saved.</p>
        ) : (
          <>
            <p>
              {pending.capped ? "At least " : ""}
              {formatRows(pending.total)} changed in {pending.tableCount} {pending.tableCount === 1 ? "table" : "tables"}
              {pending.oldest != null && (
                <>
                  , the oldest <When at={pending.oldest} now={now} />
                </>
              )}
              .
            </p>
            <div className="mt-1">
              <TableLines rows={pending.tables.map((t) => ({ name: tableLabel(t.table), left: formatRows(t.rows) }))} />
              {pending.more > 0 && <p className="mt-0.5 text-muted-foreground">+{pending.more} more ({formatRows(pending.moreRows)})</p>}
            </div>
          </>
        )}
        {payload ? (
          <div className="mt-2">
            <p>
              A save sends the whole backup: about <b>{formatBytes(payload.sentBytes)}</b>
              {payload.gzipped ? " compressed" : " (this browser cannot compress)"}, {formatBytes(payload.rawBytes)} before compression.{" "}
              <span className="text-muted-foreground">Measured {fmtAgo(payload.at, now)}, when the last save was built.</span>
            </p>
            {big.shown.length > 0 && (
              <div className="mt-1">
                <TableLines rows={big.shown.map((t) => ({ name: tableLabel(t.table), left: formatRows(t.rows), right: formatBytes(t.bytes) }))} />
                {big.more > 0 && <p className="mt-0.5 text-muted-foreground">+{big.more} more tables ({formatBytes(big.moreBytes)})</p>}
              </div>
            )}
          </div>
        ) : (
          <p className="mt-2 text-muted-foreground">The size of a save is measured when one is built; this tab has not built one yet.</p>
        )}
      </Section>

      <Section title="Last successful save">
        {lastSave ? (
          <p>
            <When at={lastSave.at} now={now} />. It carried {formatBytes(lastSave.bytes)} ({formatRows(lastSave.rows)} in {lastSave.tables} tables).
          </p>
        ) : (
          <p className="text-muted-foreground">None from this tab since it opened.</p>
        )}
      </Section>

      {refusal && advice && (
        <Section title={resolved ? "Last refusal (resolved)" : "Last refusal"}>
          <div className={cn("space-y-1", resolved && "text-muted-foreground")}>
            <p className={cn("font-medium", !resolved && "text-foreground")}>{advice.headline}</p>
            <p>
              Refused <When at={refusal.at} now={now} />. <span className="font-mono text-[11px]">{refusal.status ? `HTTP ${refusal.status} ` : ""}{refusal.code}</span>
            </p>
            {resolved ? (
              <p>Resolved: a later save worked {fmtAgo(refusal.resolvedAt, now)} ({fmtDateTime(refusal.resolvedAt)}).</p>
            ) : (
              <>
                <p>{advice.what}</p>
                <p className="text-foreground">
                  <b>What to do:</b> {advice.todo}
                </p>
              </>
            )}
          </div>
        </Section>
      )}
    </div>
  );
}

/** Wraps the indicator: the card opens on hover or keyboard focus. */
export function SyncHover({ status, explain, children }: { status: SyncStatus; explain: string; children: React.ReactElement }) {
  return (
    <Tooltip.Provider delayDuration={250} skipDelayDuration={400}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={8}
            className="z-50 rounded-xl border bg-popover p-0 text-popover-foreground shadow-md"
          >
            <CardBody status={status} explain={explain} />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
