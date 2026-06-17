import { Upload } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";

export function Imports() {
  return (
    <div className="space-y-6">
      <PageHeader title="Imports" subtitle="Bring in GSC exports. Each import becomes a dated snapshot." />
      <EmptyState
        icon={Upload}
        title="Import pipeline arrives in Phase 2"
        description="Drag-drop a GSC ZIP, CSV, or XLSX — or load sample data — to create your first snapshot."
      />
    </div>
  );
}
