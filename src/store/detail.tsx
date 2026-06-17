import * as React from "react";

export interface DetailTarget {
  kind: "keyword" | "page";
  value: string;
}

interface DetailContextValue {
  target: DetailTarget | null;
  open: (t: DetailTarget) => void;
  close: () => void;
}

const DetailContext = React.createContext<DetailContextValue | null>(null);

export function DetailProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = React.useState<DetailTarget | null>(null);
  const value = React.useMemo<DetailContextValue>(
    () => ({ target, open: setTarget, close: () => setTarget(null) }),
    [target],
  );
  return <DetailContext.Provider value={value}>{children}</DetailContext.Provider>;
}

export function useDetail() {
  const ctx = React.useContext(DetailContext);
  if (!ctx) throw new Error("useDetail must be used within DetailProvider");
  return ctx;
}
