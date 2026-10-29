// A provider's error never shows a key: Semrush answers a bad key with the key itself ("invalid api key: semrtkn-pat-…"), and
// Imports → Keys and tokens showed it whole (2026-10-29). Run: node test/api_keys_redact_check.mjs
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { createApiKeys, redactSecrets } from "../server/apiKeys.mjs";

const key = "semrtkn-pat-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd-XtKU";
const env = { SEMRUSH_API_KEY: key };
const msg = redactSecrets(`{"errors":[{"field":"key","message":"invalid api key: ${key}"}]}`, env);
assert.ok(!msg.includes(key) && !msg.includes("ABCDEFGHIJ"), msg);
assert.ok(msg.includes("…XtKU"), "the last 4 stay, so the key can be recognised");
assert.ok(!redactSecrets("invalid api key: semrtkn-pat-someOtherToken123", {}).includes("someOtherToken"), "a token that is not the saved one is masked too");
assert.equal(redactSecrets("Connected as kalraj@shoppositioner.com. Balance $99.98.", env), "Connected as kalraj@shoppositioner.com. Balance $99.98.");
console.log("  ✓ a key in a provider's message is masked to its last 4");

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "keys-"));
const fetchImpl = async () => new Response(`{"errors":[{"field":"key","message":"invalid api key: ${key}"}]}`, { status: 403 });
const keys = createApiKeys({ dir, env: { ...env }, fetchImpl });
await keys.load?.();
const r = await keys.test("semrush");
assert.equal(r.ok, false);
assert.ok(!r.message.includes(key), r.message);
console.log("  ✓ Test connection shows the error without the key");
await fs.rm(dir, { recursive: true, force: true });
console.log("api key redaction checks passed");
