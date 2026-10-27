// A test that seeds a vault with `backlinkRow` rows (what an older build saved) puts them where the app now keeps them, by the same one-time move the
// live server makes (server/backlinkMigrate.mjs). Call `beforeSeed` before the PUT (a server that already moved them refuses a vault that carries rows)
// and `afterSeed` after it.
const hdr = (cookie) => ({ cookie, "sec-fetch-site": "same-origin" });

export async function beforeSeed(base, cookie) {
  await fetch(`${base}/api/backlinks/migrate/rollback?confirm=1`, { method: "POST", headers: hdr(cookie) });
}

export async function afterSeed(base, cookie) {
  const m = await fetch(`${base}/api/backlinks/migrate?confirm=1`, { method: "POST", headers: hdr(cookie) });
  if (m.status !== 202) throw new Error(`the backlink move did not start: ${m.status} ${await m.text()}`);
  for (const end = Date.now() + 60_000; ; ) {
    const st = await (await fetch(`${base}/api/backlinks/migrate`, { headers: hdr(cookie) })).json();
    if (st.state === "done" || st.moved) return st;
    if (st.state === "failed") throw new Error(`the backlink move failed: ${st.error}`);
    if (Date.now() > end) throw new Error("the backlink move did not finish");
    await new Promise((r) => setTimeout(r, 50));
  }
}
