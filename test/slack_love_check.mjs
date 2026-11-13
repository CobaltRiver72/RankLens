// The Slack bot's sweet replies (server/slackLove.mjs): "I love you RankLens" → "Love you too, Sir ❤️" for the owner, the first name
// for anyone else; thanks, praise, good morning / night, miss you, how are you. A real question or request that says "love" is left to the AI.
// Run: node test/slack_love_check.mjs
import assert from "node:assert/strict";
import { sweetKind, sweetReply, SWEET_LINES } from "../server/slackLove.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const owner = { name: "Kalraj Virk", role: "owner" };
const team = { name: "Maria Lopez", role: "team" };

const kinds = {
  love: ["I love you RankLens", "i love you darling", "love you", "Love u ranklens ❤️", "ily", "I love you so much RankLens!!", "love you bro", "ranklens, i love you", "I LOVE YOU", "I love ya babe 😘", "you're the best", "Love you too", "hey ranklens love you 3000"],
  miss: ["I missed you", "miss you buddy"],
  thanks: ["thanks", "Thank you RankLens!", "thx bro", "ty", "appreciate it", "thank u so much"],
  praise: ["good bot", "great job", "nice work ranklens", "you rock", "well done"],
  morning: ["Hi, Buddy, Good Morning", "Hey, good morning, darling", "Buddy, good morning", "good morning", "Good morning RankLens ☀️", "gm", "morning boss"],
  night: ["good night", "gn ranklens", "sweet dreams"],
  hello: ["how are you?", "how's it going ranklens", "what's up", "How are you? Sweetheart!", "@RankLens how are you?"],
  hi: ["Hi", "hello", "Hey RankLens", "hi buddy!", "Assalam o Alaikum"],
  loveSeo: ["do you love SEO?", "ranklens do you love seo", "do you like rankings?"],
  loveMost: ["who do you love most ranklens or seo or me?", "Who do you love more, SEO or me?", "who is your favourite", "who's your crush ranklens?"],
  loveMe: ["do you love me?", "am I your favourite?"],
  marry: ["will you marry me", "are you single?", "do you have a girlfriend"],
  google: ["do you love google?"],
  rivals: ["are you smarter than chatgpt?", "do you like semrush"],
  sleep: ["do you sleep?", "are you tired"],
  favKeyword: ["whats your favourite keyword", "what's your fav keyword?"],
  real: ["are you real?", "are you human"],
  maker: ["who made you?", "who's your daddy"],
  hate: ["what do you hate?"],
  joke: ["tell me a joke", "tell me an seo joke", "make me laugh"],
  life: ["what is the meaning of life?"],
  happy: ["are you happy?", "r u ok"],
};
for (const [k, list] of Object.entries(kinds)) for (const t of list) assert.equal(sweetKind(t), k, `"${t}" → ${k}`);
ok("love, miss, thanks, praise, morning, night and how-are-you are recognised, with pet names, emoji and any case");

for (const t of [
  "do you love the plano rankings?",
  "I love that report, can you send it again?",
  "love you, now pull the fresno rankings",
  "thanks, what about 407 sunset?",
  "how are the rankings for nvs?",
  "good morning, run a scan for fick's",
  "What is the love score for ppf fresno",
  "",
  "ranklens",
  "hi, can you send the 407 report?",
  "hello what's the ranking for ppf fresno",
  "who do you think ranks first for ppf fresno?",
  "are you sure about that ranking?",
  "who ranks #1 for tint fresno?",
  "do you have the report for nvs?",
  "what's the ranking for ppf fresno?",
]) assert.equal(sweetKind(t), null, `"${t}" is a real message`);
ok("a question or request that says love / thanks / morning goes to the AI, not the sweet reply");

assert.equal(sweetReply("I love you RankLens", owner, () => 0), "Love you too, Sir ❤️");
assert.equal(sweetReply("I love you RankLens", team, () => 0), "Love you too, Maria ❤️");
assert.equal(sweetReply("thanks", { name: "", role: "team" }, () => 0), "Anytime, friend 🙌");
assert.equal(sweetReply("what's the ranking for ppf fresno?", owner), null);
for (const [k, lines] of Object.entries(SWEET_LINES)) {
  assert.ok(lines.length >= 3, `${k} has a few lines`);
  for (const l of lines) assert.ok(l.includes("{n}") || l.includes("{maker}"), `every line names the person: ${l}`);
}
assert.equal(sweetReply("who made you?", owner, () => 0), "You did! Built with love (and a lot of coffee) ☕❤️");
assert.equal(sweetReply("who made you?", team, () => 0), "Kalraj did! Built with love (and a lot of coffee) ☕❤️");
assert.match(sweetReply("who do you love most ranklens or seo or me?", owner, () => 0), /^You, Sir\./);
const seen = new Set(Array.from({ length: 300 }, () => sweetReply("love you", owner)));
assert.ok(seen.size >= 6, "replies vary");
ok("the owner is Sir, anyone else their first name; replies vary; every line names the person");

console.log("slack_love_check: all passed");
