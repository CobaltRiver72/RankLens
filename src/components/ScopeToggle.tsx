import { Segmented } from "@/components/ui/segmented";

export type Scope = "active" | "all";

const OPTIONS = [
  { value: "active" as const, label: "This snapshot" },
  { value: "all" as const, label: "All snapshots" },
];

/** Beside a page title, so it takes a header control's height (see Segmented). */
export function ScopeToggle({
  value,
  onChange,
  disabled,
}: {
  value: Scope;
  onChange: (s: Scope) => void;
  disabled?: boolean;
}) {
  return (
    <Segmented
      options={OPTIONS}
      value={value}
      onChange={onChange}
      disabled={disabled}
      size="default"
      label="Which snapshots to show"
    />
  );
}
