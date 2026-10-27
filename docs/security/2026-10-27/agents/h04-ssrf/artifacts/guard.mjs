import http from "node:http";
import { isBlockedAddress, safeFetch } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/companion/net.mjs";
import { isPrivateAddress, assertPublicUrl } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/syndication.mjs";
const addrs = ["127.0.0.1","::ffff:127.0.0.1","::ffff:7f00:1","::127.0.0.1","::7f00:1","0:0:0:0:0:ffff:7f00:1","::ffff:169.254.169.254","64:ff9b::7f00:1","2002:7f00:1::","fd00::1","fe80::1","::","::1","10.1.2.3","169.254.169.254","100.64.0.1","255.255.255.255","192.0.0.170","198.19.0.1","8.8.8.8","2606:4700::1111","::ffff:0:7f00:1","2001:0:4136:e378:8000:63bf:3fff:fdd2","fec0::1","::ffff:8.8.8.8","1.2.3.4%eth0"];
for (const a of addrs) console.log(a.padEnd(40), "net:", isBlockedAddress(a), "syn:", isPrivateAddress(a));
// URL forms
for (const u of ["http://2130706433/","http://0x7f.1/","http://127.1/","http://[::ffff:127.0.0.1]/","http://[::ffff:7f00:1]:80/","http://localhost./","http://foo.localhost/","http://0/","http://017700000001/"]) {
  try { const r = await safeFetch(u,{timeoutMs:2000}); console.log("safeFetch", u, "->", r.status, "NOT BLOCKED"); r.cancel(); } catch(e){ console.log("safeFetch", u, "->", e.code||e.name, String(e.message).slice(0,70)); }
  try { await assertPublicUrl(u); console.log("  assertPublicUrl PASSED", u);} catch(e){ console.log("  assertPublicUrl", e.message); }
}
