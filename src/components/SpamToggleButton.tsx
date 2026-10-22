import { useLiveQuery } from "dexie-react-hooks";
import { ShieldCheck, Skull } from "lucide-react";
import { db } from "@/lib/db";
import { clearDomainFlag, quarantineReason, REASON_LABEL, setDomainFlag } from "@/lib/backlinks/quarantine";
import { Button } from "@/components/ui/button";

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
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={(e) => {
          e.stopPropagation();
          void setDomainFlag(domainKey, "clean");
        }}
        title={`${reason ? REASON_LABEL[reason] : "Quarantined"}.\nRestore ${host} to Links — applies to every client.`}
        aria-label={`Restore ${host} to Links`}
        className="text-good"
      >
        <ShieldCheck /> Not spam
      </Button>
    );
  }

  // Domains tab. A cleared domain keeps a visible marker, otherwise the operator
  // cannot tell "never flagged" from "I already looked at this and overruled it".
  if (flag?.flag === "clean") {
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={(e) => {
          e.stopPropagation();
          void clearDomainFlag(domainKey);
        }}
        title={`You marked ${host} as not spam. Click to undo that and let the flags decide again.`}
        aria-label={`Undo not-spam for ${host}`}
        className="text-good"
      >
        <ShieldCheck /> Cleared
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={(e) => {
        e.stopPropagation();
        void setDomainFlag(domainKey, "spam");
      }}
      title={`Move ${host} to Your links → Spam — applies to every client.`}
      aria-label={`Move ${host} to Spam`}
      className="text-muted-foreground hover:text-bad"
    >
      <Skull /> Mark as spam
    </Button>
  );
}
