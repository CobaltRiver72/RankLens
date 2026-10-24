// Byte → text decoding for backlink exports.
//
// Ahrefs' "UTF-16 for Excel" option emits UTF-16LE with a BOM (and tab
// delimiters); European locales sometimes emit UTF-8/UTF-16 too. We sniff the
// BOM first, then fall back to a NUL-density heuristic for BOM-less UTF-16,
// then default to UTF-8. TextDecoder strips its own leading BOM by default.

/** Bytes we scan when guessing a BOM-less UTF-16 file. */
const SNIFF_BYTES = 2048;
/** Above this share of NUL bytes in the sniff window, treat as UTF-16. */
const NUL_RATIO = 0.3;

/** TextDecoder label per detected encoding (utf-8-bom decodes as plain utf-8). */
function decoderLabel(encoding: string): string {
  return encoding === "utf-8-bom" ? "utf-8" : encoding;
}

/**
 * Decode raw file bytes into text, detecting the encoding first.
 *
 * Detection order: BOM sniff (FF FE → utf-16le, FE FF → utf-16be, EF BB BF →
 * utf-8-bom) → BOM-less UTF-16 (NUL bytes > 30% of the first 2KB; big-endian
 * when byte[0] is NUL) → strict UTF-8 → Windows-1252 when that fails.
 */
export function decodeSmart(buf: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buf);

  let encoding = "utf-8";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    encoding = "utf-16le";
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    encoding = "utf-16be";
  } else if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    encoding = "utf-8-bom";
  } else {
    const window = Math.min(SNIFF_BYTES, bytes.length);
    let nul = 0;
    for (let i = 0; i < window; i++) {
      if (bytes[i] === 0x00) nul++;
    }
    if (window > 0 && nul / window > NUL_RATIO) {
      encoding = bytes[0] === 0x00 ? "utf-16be" : "utf-16le";
    }
  }

  // BOM-less, NUL-less bytes are usually UTF-8 — but a CSV saved from Excel on
  // Windows is Windows-1252, and decoding that as UTF-8 turned every "é" in an
  // anchor or title into U+FFFD for good. Strict UTF-8 first; bytes that are not
  // valid UTF-8 are read as Windows-1252 instead.
  if (encoding === "utf-8") {
    try {
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding };
    } catch {
      return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
    }
  }

  const text = new TextDecoder(decoderLabel(encoding)).decode(bytes);
  return { text, encoding };
}

/**
 * The delimiter, read from the header line. Papa's own guess looks at the data rows too, and an Ahrefs "UTF-16 for Excel"
 * export (tab-separated) whose titles and context are full of commas was read as comma-separated: every row broke and the
 * file came back "Unrecognized" (So Fresh So Clean, 2026-10-23). A header never holds a comma inside a column name.
 */
export function headerDelimiter(text: string): string {
  const first = text.slice(0, 20000).split(/\r?\n/).find((l) => l.trim()) ?? "";
  const count = (ch: string) => first.split(ch).length - 1;
  const tabs = count("\t");
  const commas = count(",");
  const semis = count(";");
  if (tabs > 0 && tabs >= commas && tabs >= semis) return "\t";
  if (semis > commas) return ";";
  return commas > 0 ? "," : "";
}
