const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { isBlockedAddress } = await import(`${R}/companion/net.mjs`);
const { isPrivateAddress } = await import(`${R}/server/syndication.mjs`);
const v4 = [];
// every /8 boundary and the edges of each reserved block, sampled
for (let a = 0; a < 256; a++) for (const b of [0, 1, 15, 16, 31, 32, 64, 100, 127, 128, 168, 169, 254, 255]) for (const c of [0, 2, 88, 99, 100, 113, 255]) v4.push(`${a}.${b}.${c}.1`);
const v6 = ["::", "::1", "::2", "::7f00:1", "::127.0.0.1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:0:7f00:1", "::ffff:0:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::7f00:1", "64:ff9b::8.8.8.8", "64:ff9b:1::1", "2002:7f00:1::", "2002:0808:0808::1", "2001::1", "2001:200::1", "2001:db8::1", "3fff::1", "3fff:ffff::1", "fc00::1", "fd12::1", "fe80::1", "fec0::1", "ff02::1", "100::1", "2606:4700::1111", "2a00:1450:4001::", "4000::1", "5f00::1", "8000::1", "e000::1", "1::1"];
const diffs = [];
for (const ip of [...v4, ...v6]) { const a = isBlockedAddress(ip), b = isPrivateAddress(ip); if (a !== b) diffs.push(`${ip} net.mjs=${a} syndication=${b}`); }
console.log("compared", v4.length + v6.length, "addresses; disagreements:", diffs.length);
for (const d of [...new Set(diffs)].slice(0, 40)) console.log(d);
