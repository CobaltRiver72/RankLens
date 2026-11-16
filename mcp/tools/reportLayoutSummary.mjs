// report_layout `summary: true` (FIX 21): the SHAPE of a client's report layout instead of all of it. One client's layout runs to 800K characters (the
// editable copy of every sentence, the candidates of every picker); every edit call that starts with a full read is slow. The summary says which sections
// there are and what is shown, the choice keys of each selection with their sizes, and how big each top-level part is, so a caller reads one part by name.
// Pure: the MCP and the tests load it.

const size = (v) => {
  try {
    return JSON.stringify(v ?? null).length;
  } catch {
    return 0;
  }
};
const keysOf = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : []);

/** The summary of a layout (the server's answer without `ok`). */
export function layoutSummary(layout) {
  const top = Object.entries(layout ?? {})
    .map(([key, value]) => ({ key, chars: size(value), ...(Array.isArray(value) ? { items: value.length } : {}) }))
    .sort((a, b) => b.chars - a.chars);
  return {
    month: layout?.month ?? null,
    status: layout?.status ?? null,
    locked: !!layout?.locked,
    totalChars: size(layout),
    sections: (layout?.sections ?? []).map((s) => ({ id: s.id, heading: s.heading ?? null, group: s.group ?? null, shown: !!s.shown, position: s.position ?? null, ...(s.hiddenBy ? { hiddenBy: s.hiddenBy } : {}) })),
    selections: (layout?.selections ?? []).map((s) => ({
      section: s.section,
      supports: s.supports ?? null,
      clientDefaultKeys: keysOf(s.clientDefault),
      draftKeys: keysOf(s.draft),
      effectiveKeys: keysOf(s.effective),
      chars: { clientDefault: size(s.clientDefault), draft: size(s.draft), effective: size(s.effective), available: size(s.available) },
      ...(s.available && typeof s.available === "object" ? { availableLists: Object.fromEntries(Object.entries(s.available).map(([k, v]) => [k, Array.isArray(v) ? v.length : keysOf(v).length])) } : {}),
    })),
    editableItems: Array.isArray(layout?.editable) ? layout.editable.length : 0,
    preferenceKeys: keysOf(layout?.preferences),
    draftEditKeys: keysOf(layout?.draftEdits),
    parts: top,
    warnings: layout?.warnings ?? [],
  };
}
