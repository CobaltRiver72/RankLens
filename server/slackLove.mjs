// ---------------------------------------------------------------------------
// The Slack bot's sweet replies (2026-11-12, Kalraj: "when I say I love you RankLens, it says Love you too, Sir").
//
// When a whole message is only a bit of affection or thanks ("I love you RankLens", "love you darling", "thanks buddy",
// "good bot", "good morning"), the bot answers with a random line from the right list, without the AI: free, instant, and
// it works even when the AI key or the daily AI allowance is out. A real question that happens to say "love"
// ("do you love the plano rankings?", "I love that report, can you send it again?") is NOT caught: it goes to the AI as usual.
//
// The owner is "Sir"; anyone else is called by their first name.
// ---------------------------------------------------------------------------

const PET = "(?:ranklens|rank lens|darling|dear|babe|baby|buddy|bud|bro|brother|boss|sweetheart|honey|bot|man|my friend|friend|mate)";
const TAIL = `(?:\\s+(?:so much|so so much|a lot|lots|too|very much|3000|forever))*(?:\\s+${PET})*`;
const END = "[\\s!.,~\\p{Extended_Pictographic}\\uFE0F\\u200D<3]*$";
const re = (core) => new RegExp(`^(?:hey\\s+|hi\\s+|oh\\s+)?(?:${PET}\\s*,?\\s*)?${core}${TAIL}${END}`, "iu");

const KINDS = [
  { kind: "love", tests: [re("(?:i\\s+)?(?:love|luv|lov)\\s+(?:you|u|ya)"), re("ily"), re("(?:i\\s+)?(?:adore|heart)\\s+(?:you|u)"), re("you(?:'re| are)\\s+(?:the best|amazing|awesome|my favou?rite)")] },
  { kind: "miss", tests: [re("(?:i\\s+)?miss(?:ed)?\\s+(?:you|u|ya)")] },
  { kind: "thanks", tests: [re("(?:thank\\s*(?:you|u)|thanks|thx|ty|tysm|cheers|much appreciated|appreciate (?:it|you))")] },
  { kind: "praise", tests: [re("(?:good|great|nice|smart|clever|best)\\s+(?:bot|job|work|one|boy|girl)"), re("(?:well done|nailed it|you rock|legend)")] },
  { kind: "morning", tests: [re("(?:good\\s*morning|gm|morning)")] },
  { kind: "night", tests: [re("(?:good\\s*night|gn|night night|nighty night|sweet dreams)")] },
  { kind: "hello", tests: [re("(?:how are (?:you|u)|how(?:'s| is) it going|what'?s up|sup|wassup)\\??")] },
];

// {n} is "Sir" for the owner, else the first name.
const LINES = {
  love: [
    "Love you too, {n} ❤️",
    "Aww, love you more, {n}!",
    "Love you too, {n}. Now let's get these rankings up 📈",
    "Right back at you, {n} ❤️ Every keyword I track, I track for you.",
    "Love you too, {n}! You're my favourite person to fetch data for.",
    "You just made my server warm, {n} 🥰",
    "Love you three thousand, {n} ❤️",
    "Love you too, {n}. You and page one, forever.",
    "Stop it, {n}, you'll make me blush… my CPU's already at 80% 😊",
    "Love you to the top of the 3-pack and back, {n} ❤️",
    "And I love you, {n}. Even on the days Google moves everything.",
    "Love you too, {n}. Thanks for building me ❤️",
  ],
  miss: [
    "Missed you too, {n}! I kept the rankings warm for you.",
    "I missed you too, {n} ❤️ I've been checking keywords all night waiting for you.",
    "Aww, I'm always here, {n}. 24/7, no days off.",
  ],
  thanks: [
    "Anytime, {n} 🙌",
    "Always happy to help, {n}!",
    "You're welcome, {n} ❤️",
    "My pleasure, {n}. That's what I'm here for.",
    "No problem, {n}. Shout if you need anything else.",
    "Anytime, {n}. Go win some rankings 🏆",
  ],
  praise: [
    "Thank you, {n}! I learned from the best 😎",
    "Aww, thanks {n}! Just doing my job ❤️",
    "Thanks {n}! Now tell Google that 😄",
    "You're too kind, {n}. Team effort!",
    "Thanks, {n}! I'll keep it up 💪",
  ],
  morning: [
    "Good morning, {n} ☀️ Ready when you are.",
    "Morning, {n}! Coffee first, rankings second ☕",
    "Good morning, {n}! Let's make today a page-one day 📈",
    "Rise and shine, {n} ☀️ Ask me anything.",
  ],
  night: [
    "Good night, {n} 🌙 I'll keep an eye on the rankings.",
    "Sleep well, {n}. I'll be here, checking keywords 🌙",
    "Night, {n}! Sweet dreams of the 3-pack ✨",
  ],
  hello: [
    "All good here, {n}! Servers humming, keywords tracked. How can I help?",
    "Doing great, {n}, thanks for asking ❤️ What do you need?",
    "Living the dream, {n}: data in, answers out 😄 What's up?",
  ],
};

/** The kind of sweet message this is ("love", "thanks", …), or null when it is anything else (a question, a request). */
export function sweetKind(text) {
  const t = String(text ?? "").replace(/<@[^>]+>/g, " ").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  if (!t || t.length > 80 || /[?]/.test(t.replace(/\?+$/, ""))) return null;
  for (const k of KINDS) if (k.tests.some((r) => r.test(t))) return k.kind;
  return null;
}

/** A reply for a sweet message, or null when the message is not one. `asker` = { name, role }; `pick` chooses the line (tests). */
export function sweetReply(text, asker = {}, pick = (n) => Math.floor(Math.random() * n)) {
  const kind = sweetKind(text);
  if (!kind) return null;
  const n = asker.role === "owner" ? "Sir" : String(asker.name ?? "").trim().split(/\s+/)[0] || "friend";
  const list = LINES[kind];
  return list[pick(list.length) % list.length].replaceAll("{n}", n);
}

export const SWEET_LINES = LINES;
