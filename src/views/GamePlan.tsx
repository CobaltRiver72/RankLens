import { ListChecks } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";

export function GamePlan() {
  return (
    <ScrollView>
      <PageHeader title="Game Plan" subtitle="Your prioritized to-do list, built from keywords and pages." />
      <EmptyState
        icon={ListChecks}
        title="Your game plan is empty"
        description="Send keywords or pages here from their detail drawer to build a prioritized action list. (Phase 6)"
      />
    </ScrollView>
  );
}
