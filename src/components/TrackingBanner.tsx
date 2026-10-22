// The "tracking first" banner (docs/ONBOARDING-PLAN.md §1.4): shown on the screens that start PR, link and site work while the client's tracking is
// not ready, with the way to finish. Shows nothing for a ready or an unlocked client (an unlocked one gets one quiet line saying so).
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { useAppState } from "@/store/appState";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { fmtDate } from "@/lib/ui/format";

export function TrackingBanner({ projectId, what }: { projectId: string | null | undefined; /** What is switched off here, in a few words: "New releases and approvals are off." */ what?: string }) {
  const { setView } = useAppState();
  const lock = useTrackingLock(projectId);
  if (!lock.locked && !lock.unlocked) return null;
  const goSetup = () => {
    void setView("client", { tab: "setup" });
  };
  if (lock.unlocked && lock.override) {
    return (
      <Note
        tone="info"
        actions={
          <Button size="sm" variant="outline" onClick={goSetup}>
            Open setup <ArrowRight aria-hidden />
          </Button>
        }
      >
        Tracking isn't ready for {lock.status?.name ?? "this client"}, but {lock.override.by} unlocked it on {fmtDate(lock.override.at)}: “{lock.override.reason}”
      </Note>
    );
  }
  return (
    <Note
      tone="warning"
      actions={
        <Button size="sm" variant="outline" onClick={goSetup}>
          Finish setup <ArrowRight aria-hidden />
        </Button>
      }
    >
      {lock.message} {what}
    </Note>
  );
}
