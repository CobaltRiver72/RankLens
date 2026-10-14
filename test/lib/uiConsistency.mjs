// The scanner behind test/ui_consistency_check.mjs (docs/DESIGN-SYSTEM.md §12): which lines of a view file break a rule the guide
// makes checkable by text. Pure (a path and its text in, hits out), so the check can test it on samples.

/** The kinds, the rule each one enforces, and the line pattern that finds it. Each hit is one line. */
export const KINDS = {
  "raw-height": {
    rule: "§3.1",
    why: "a pixel/vh/calc height around a table or list: use TableFrame (tableHeight), not h-[…] / max-h-[…]",
    // only where the file draws a table: a dialog or menu body may cap its own height
    test: (line, file) => file.hasTable && /\b(?:max-|min-)?h-\[[^\]]*\]/.test(line) && !/\bh-\[\d+%\]/.test(line),
  },
  "inline-height": {
    rule: "§3.1",
    why: "an inline style={{ height }} outside a chart bar: a table's height is TableFrame's",
    // a percent height (a bar in a bar chart) and a CSS variable are fine
    test: (line) => /style=\{\{[^}]*\bheight\s*:/.test(line) && !/\bheight\s*:\s*(?:`[^`]*%`|"[^"]*%"|'[^']*%')/.test(line),
  },
  "second-table": {
    rule: "§3",
    why: "a second table component: use DataTable (a hand-written <table> only for a short fixed grid)",
    test: (line) => /<table(?:[\s>]|$)/.test(line) || /\buseReactTable\s*\(/.test(line),
  },
  "bare-select": {
    rule: "§6",
    why: "a <select> not drawn by the shared Select",
    test: (line) => /<select(?:[\s>]|$)/.test(line),
  },
  "old-claude-badge": {
    rule: "§1.1",
    why: "the old Claude badge (text 'by Claude', a violet pill): use <ClaudeBadge row={…}> (✦)",
    test: (line) => /\b(?:[Bb]y|written by|added by|made by) Claude\b/.test(line) || /\bviolet-\d/.test(line) || /\bSparkles\b[^;]*Claude/.test(line),
  },
  "palette-colour": {
    rule: "§1.1",
    why: "a palette colour instead of a meaning token (good / warning / bad / info / muted)",
    test: (line) => /\b(?:bg|text|border|ring|from|to|fill|stroke)-(?:emerald|green|red|rose|amber|orange|yellow|sky|blue|cyan|teal|indigo|violet|purple|pink|lime|fuchsia)-\d{2,3}\b/.test(line),
  },
  "dark-variant": {
    rule: "§1.1",
    why: "a dark: variant (the app has no dark theme; it will be added once, at the tokens)",
    test: (line) => /\bdark:[a-z]/.test(line),
  },
  "off-scale-text": {
    rule: "§1.2",
    why: "a font size or weight off the type scale (text-[10px], text-lg, text-3xl, font-bold)",
    test: (line) => /\btext-\[(?!11px\])[0-9.]+(?:px|rem)\]/.test(line) || /\btext-(?:lg|3xl|4xl)\b/.test(line) || /\bfont-bold\b/.test(line),
  },
};

export const KIND_NAMES = Object.keys(KINDS);

/** A line that is only a comment is not code. */
const isComment = (line) => /^\s*(?:\/\/|\/\*|\*|\{\/\*)/.test(line);

/** The hits in one file: `{ [kind]: [lineNumber, …] }`. */
export function scanSource(path, text) {
  const lines = text.split("\n");
  const file = { path, hasTable: /\bDataTable\b|<table(?:[\s>]|$)|\bTableFrame\b/.test(text) };
  const out = {};
  lines.forEach((line, i) => {
    if (isComment(line)) return;
    for (const [kind, k] of Object.entries(KINDS)) {
      if (k.test(line, file)) (out[kind] ??= []).push(i + 1);
    }
  });
  return out;
}

/** Counts per kind, per file, from a map of path → text. */
export function countAll(files) {
  const counts = {};
  for (const [path, text] of Object.entries(files)) {
    const hits = scanSource(path, text);
    for (const [kind, lines] of Object.entries(hits)) (counts[path] ??= {})[kind] = lines.length;
  }
  return counts;
}

/**
 * Compare counts with the allowlist. A file may have up to the allowed count of a kind (a new file allows none); more is a break.
 * Fewer is progress: `shrinkable` lists them so the allowlist can be lowered (it never rises).
 */
export function compare(counts, allow) {
  const breaks = [];
  const shrinkable = [];
  for (const [path, kinds] of Object.entries(counts)) {
    for (const [kind, n] of Object.entries(kinds)) {
      const a = allow[path]?.[kind] ?? 0;
      if (n > a) breaks.push({ path, kind, found: n, allowed: a });
    }
  }
  for (const [path, kinds] of Object.entries(allow)) {
    for (const [kind, a] of Object.entries(kinds)) {
      const n = counts[path]?.[kind] ?? 0;
      if (n < a) shrinkable.push({ path, kind, found: n, allowed: a });
    }
  }
  return { breaks, shrinkable };
}

/** The allowlist after fixes: every count lowered to what is found now, zeros dropped, nothing raised. */
export function shrink(counts, allow) {
  const next = {};
  for (const [path, kinds] of Object.entries(allow)) {
    for (const [kind, a] of Object.entries(kinds)) {
      const n = Math.min(a, counts[path]?.[kind] ?? 0);
      if (n > 0) (next[path] ??= {})[kind] = n;
    }
  }
  return next;
}
