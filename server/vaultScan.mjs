// ---------------------------------------------------------------------------
// A streaming pass over the vault file: `{ "table": [ row, row, … ], … }`, read in 1 MB chunks, never held whole and never turned into one string.
//
// The vault passed 512 MB on 2026-10-27 — past what V8 can make a string of, and past what the app's own tools (`tableSpans`, which holds the file as
// one Buffer) should hold on a small host. This walks the bytes with a small state machine (strings and escapes, nesting, commas) and
//   - hands each row of the tables named in `extract` to `onRow` as its JSON text (a row is a few KB: that is all that is ever in memory),
//   - counts every top-level table's rows and bytes (`tables`),
//   - and, given `out`, writes the vault back out WITHOUT the extracted tables' rows (`"name":[]` in their place): the bytes of every other table are
//     passed through untouched, so a rewritten vault is byte-for-byte the old one minus those rows.
//
// Like countsOf (vaultCore.mjs) it is a structural pass, not a grammar check: the file is JSON.stringify's own output. An extracted table that holds
// anything but objects is refused rather than guessed at.
// ---------------------------------------------------------------------------

import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { once } from "node:events";

const QUOTE = 0x22, BSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a;
const LBRACE = 0x7b, RBRACE = 0x7d, LBRACK = 0x5b, RBRACK = 0x5d;
const isWs = (c) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

const bad = (message, code = "bad-vault") => Object.assign(new Error(message), { code });

/**
 * @param {string} file
 * @param {{
 *   extract?: Set<string> | string[],
 *   strip?: Set<string> | string[],
 *   onRow?: (table: string, json: string) => void,
 *   afterChunk?: () => (void | Promise<void>),
 *   out?: import("node:stream").Writable | null,
 *   highWaterMark?: number,
 *   source?: import("node:stream").Readable,
 *   hash?: boolean,
 * }} [opts]  source: read this stream instead of opening `file` (one open handle, so the bytes are those of the mtime that was read).
 *            hash: also return `hashes`, a fingerprint per top-level value (the same as vaultPatch.tableHashes, without holding the file).
 * @returns {Promise<{ bytes: number, tables: Record<string, { rows: number, bytes: number }>, extracted: Record<string, number>, hashes: Record<string, string> }>}
 */
export async function scanVault(file, opts = {}) {
  const extract = opts.extract instanceof Set ? opts.extract : new Set(opts.extract ?? []);
  const { onRow, afterChunk, out } = opts;
  // Tables whose rows are left out of `out` (default: the ones handed to onRow). A table can be read without being removed.
  const strip = opts.strip instanceof Set ? opts.strip : opts.strip ? new Set(opts.strip) : extract;

  let depth = 0; // 0 outside the root object; 1 between its members; 2 inside a table's value; 3+ inside a row
  let closed = false;
  let inStr = false;
  let esc = false;
  let expectKey = false;
  let readingKey = false;
  let keyBytes = [];
  let curKey = null;
  let valueOpen = false; // a top-level value has begun and not yet ended
  let valueStart = 0;
  let objectValue = false; // the value is an object, not an array (nothing in the vault is: skipped safely)
  let rowsHere = 0;
  let needElem = false;
  let extracting = false;
  let elemActive = false;
  let elemParts = [];
  let elemStart = 0;
  let suppress = false;
  let emitStart = 0;
  let pos = 0; // bytes consumed before this chunk

  const tables = {};
  const extracted = {};
  const hashes = {};
  let hashObj = null; // the running fingerprint of the value being read
  let segStart = 0; // where, in the current chunk, the bytes not yet hashed begin

  // `localEnd`: the end of the value within this chunk (exclusive).
  const endValue = (endOffset, localEnd) => {
    if (!valueOpen) return;
    tables[curKey] = { rows: rowsHere, bytes: endOffset - valueStart };
    if (hashObj) {
      hashObj.update(buf.subarray(segStart, localEnd));
      hashes[curKey] = hashObj.digest("base64url").slice(0, 20);
      hashObj = null;
    }
    valueOpen = false;
  };
  // The first thing of an element of an array: counted as a row.
  const elementBegins = (isObject) => {
    rowsHere++;
    needElem = false;
    if (extracting && !isObject) throw bad(`${curKey} holds something other than objects`);
  };

  const stream = opts.source ?? createReadStream(file, { highWaterMark: opts.highWaterMark ?? 1024 * 1024 });
  let buf = null; // the current chunk (endValue reads it)
  try {
    for await (const chunk of stream) {
      buf = chunk;
      const n = buf.length;
      if (hashObj) segStart = 0; // a value still open from the chunk before
      emitStart = 0;
      if (elemActive) elemStart = 0;
      for (let i = 0; i < n; i++) {
        const c = buf[i];
        if (inStr) {
          if (esc) {
            esc = false;
            if (readingKey) keyBytes.push(c);
          } else if (c === BSLASH) {
            esc = true;
            if (readingKey) keyBytes.push(c);
          } else if (c === QUOTE) {
            inStr = false;
            if (readingKey) {
              readingKey = false;
              curKey = JSON.parse(`"${Buffer.from(keyBytes).toString("utf8")}"`);
              keyBytes = [];
            }
          } else if (readingKey) keyBytes.push(c);
          continue;
        }
        if (isWs(c)) continue;

        if (depth === 0) {
          if (closed || c !== LBRACE) throw bad(closed ? "bytes after the vault's closing brace" : "the vault is not a JSON object", "not-object");
          depth = 1;
          expectKey = true;
          continue;
        }

        if (depth === 1) {
          if (expectKey) {
            if (c === RBRACE) {
              depth = 0;
              closed = true;
              continue;
            }
            if (c !== QUOTE) throw bad(`expected a table name at byte ${pos + i}`);
            inStr = true;
            readingKey = true;
            keyBytes = [];
            expectKey = false;
            continue;
          }
          if (c === COLON) continue;
          if (c === COMMA) {
            endValue(pos + i, i);
            expectKey = true;
            continue;
          }
          if (c === RBRACE) {
            endValue(pos + i, i);
            depth = 0;
            closed = true;
            continue;
          }
          if (valueOpen) continue; // the rest of a number, a literal or a string value
          // The first byte of a table's value.
          valueOpen = true;
          valueStart = pos + i;
          rowsHere = 0;
          if (opts.hash) {
            hashObj = createHash("sha1");
            segStart = i;
          }
          objectValue = false;
          if (c === LBRACK) {
            depth = 2;
            needElem = true;
            if (extract.has(curKey)) {
              extracting = true;
              extracted[curKey] = 0;
            }
            if (out && strip.has(curKey)) {
              out.write(buf.subarray(emitStart, i + 1));
              suppress = true;
            }
          } else if (c === LBRACE) {
            depth = 2;
            needElem = false;
            objectValue = true;
          } else if (c === QUOTE) inStr = true;
          continue;
        }

        // depth >= 2: inside a table's value
        if (c === QUOTE) {
          inStr = true;
          if (depth === 2 && !objectValue && needElem) elementBegins(false);
          continue;
        }
        if (c === LBRACE || c === LBRACK) {
          if (depth === 2 && !objectValue && needElem) {
            elementBegins(c === LBRACE);
            if (extracting) {
              elemActive = true;
              elemParts = [];
              elemStart = i;
            }
          }
          depth++;
          continue;
        }
        if (c === RBRACE || c === RBRACK) {
          depth--;
          if (depth === 2 && elemActive) {
            // a row's closing brace
            elemParts.push(buf.subarray(elemStart, i + 1));
            const json = (elemParts.length === 1 ? elemParts[0] : Buffer.concat(elemParts)).toString("utf8");
            elemParts = [];
            elemActive = false;
            extracted[curKey]++;
            onRow?.(curKey, json);
          } else if (depth === 1) {
            // the table's closing bracket
            extracting = false;
            if (suppress) {
              suppress = false;
              emitStart = i;
            }
            objectValue = false;
            needElem = false;
            endValue(pos + i + 1, i + 1);
          }
          continue;
        }
        if (c === COMMA) {
          if (depth === 2 && !objectValue) needElem = true;
          continue;
        }
        if (depth === 2 && !objectValue && needElem) elementBegins(false); // a number or a literal
      }
      if (hashObj) hashObj.update(buf.subarray(segStart, n));
      if (elemActive) elemParts.push(buf.subarray(elemStart, n));
      if (out && !suppress) {
        const piece = buf.subarray(emitStart, n);
        if (piece.length && !out.write(piece)) await once(out, "drain");
      }
      pos += n;
      if (afterChunk) await afterChunk();
    }
  } finally {
    stream.destroy();
  }
  if (!closed || inStr || elemActive || depth !== 0) throw bad("the vault file is truncated or not well formed");
  return { bytes: pos, tables, extracted, hashes };
}
