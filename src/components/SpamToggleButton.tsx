import { useLiveQuery } from "dexie-react-hooks";
import { ShieldCheck, Skull } from "lucide-react";
import { db } from "@/lib/db";
import { clearDomainFlag, quarantineReason, REASON_LABEL, setDomainFlag } from "@/lib/backlinks/quarantine";
import { cn } from "@/lib/utils";

/**
 * Move one domain across the Domains / Spam divide.
 *
 * On the Spam tab the only useful action is "this is fine, put it back", so that
 * is the whole control: it writes a global `clean` override, which beats both
 * Ahrefs' flag and the toxic verdict. On the Domains tab it is the reverse.
 *
 * The override is global, and the button says so, because the alternative — a
 * per-client correction — would mean fixing the same wrong flag once per client
 * and is how a wrong flag survives forever. Ahrefs flags 570 of 1,062 domains on
 * one real profile, linktr.ee and usatoday.com among them, so being able to
 * overrule it once and for all is what makes the split usable rather than
 * something to work around.
 */
export function SpamToggleButton({
  domainKey,
  host,
  spamLinks,
  verdict,
  mode,
}: {
  domainKey: string;
  host: string;
  spamLinks?: number;
  verdict?: string;
  mode: "clean" | "spam";
}) {
  const flag = useLiveQuery(() => db.domainFlag.get(domainKey.toLowerCase()), [domainKey]);
  const reason = quarantineReason({ spamLinks, verdict, flag: flag?.flag });

  if (mode === "spam") {
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          void setDomainFlag(domainKey, "clean");
        }}
        title={`${reason ? REASON_LABEL[reason] : "Quarantined"}.\nRestore ${host} to Domains — applies to every client.`}
        aria-label={`Restore ${host} to Domains`}
        className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
      >
        <ShieldCheck className="h-3.5 w-3.5" /> Not spam
      </button>
    );
  }

  // Domains tab. A cleared domain keeps a visible marker, otherwise the operator
  // cannot tell "never flagged" from "I already looked at this and overruled it".
  if (flag?.flag === "clean") {
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          void clearDomainFlag(domainKey);
        }}
        title={`You marked ${host} as not spam. Click to undo that and let the flags decide again.`}
        aria-label={`Undo not-spam for ${host}`}
        className="inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-[11px] text-emerald-700/70 transition-colors hover:border-emerald-300 hover:bg-emerald-50 dark:text-emerald-400/70"
      >
        <ShieldCheck className="h-3.5 w-3.5" /> Cleared
      </button>
    );
  }

  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        void setDomainFlag(domainKey, "spam");
      }}
      title={`Move ${host} to the Spam tab — applies to every client.`}
      aria-label={`Move ${host} to Spam`}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] transition-colors",
        "border-transparent text-muted-foreground/50 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40",
      )}
    >
      <Skull className="h-3.5 w-3.5" />
    </button>
  );
}
