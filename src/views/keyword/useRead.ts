// One read of the Keyword page, with its own loading and error state, so a part that fails never takes the page with it (docs: the page
// loads its parts in parallel). `load` runs when the key changes; `reload` runs it again. A stale answer (the key changed meanwhile) is dropped.

import * as React from "react";

export interface Read<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useRead<T>(load: (() => Promise<T>) | null, key: string): Read<T> {
  const [state, setState] = React.useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null });
  const [tick, setTick] = React.useState(0);
  const loadRef = React.useRef(load);
  loadRef.current = load;
  const on = load != null;
  React.useEffect(() => {
    if (!loadRef.current) return;
    let live = true;
    setState((s) => (s.key === key ? { ...s, error: null } : { key, data: null, error: null }));
    loadRef.current().then(
      (data) => live && setState({ key, data, error: null }),
      (e) => live && setState({ key, data: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [key, tick, on]);
  const fresh = state.key === key;
  return { data: fresh ? state.data : null, loading: on && (!fresh || (state.data == null && state.error == null)), error: fresh ? state.error : null, reload: () => setTick((n) => n + 1) };
}
