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
const TAIL = `(?:\\s+(?:so much|so so much|a lot|lots|too|very much|3000|forever))*(?:[\\s,]+${PET})*`;
const END = "[\\s!?.,~\\p{Extended_Pictographic}\\uFE0F\\u200D<3]*$";
const re = (core) => new RegExp(`^(?:hey[\\s,]+|hi[\\s,]+|oh[\\s,]+)?(?:${PET}[\\s,]*)?${core}${TAIL}${END}`, "iu");

// Fun questions: anything short after the core ("who do you love most, ranklens or seo or me?").
const ANY = "(?:[\\s,]+[\\p{L}\\p{N}'\\s,]{0,60})?";
const YOU = "(?:you|u|ya)";
const FUN = [
  { kind: "loveSeo", tests: [re(`(?:do|don't|dont)\\s+${YOU}\\s+(?:love|like|luv|enjoy)\\s+(?:seo|search engine optimi[sz]ation|ranking|rankings|keywords|backlinks)`)] },
  { kind: "loveMost", tests: [re(`who\\s+(?:do\\s+)?${YOU}\\s+(?:love|like|luv)${ANY}`), re(`who(?:'?s| is)\\s+your\\s+(?:favou?rite|fav|number one|#1|crush|love)${ANY}`), re(`(?:what|who)\\s+do\\s+${YOU}\\s+love\\s+(?:more|most)${ANY}`)] },
  { kind: "loveMe", tests: [re(`(?:do|don't|dont)\\s+${YOU}\\s+(?:love|like|luv)\\s+me`), re(`(?:am i|i'm|im)\\s+your\\s+(?:favou?rite|fav|number one|#1)`)] },
  { kind: "marry", tests: [re(`(?:will|would|wanna|want to)\\s+(?:${YOU}\\s+)?marry\\s+me`), re(`(?:are ${YOU}|r u)\\s+single`), re(`(?:do ${YOU} have|got)\\s+a\\s+(?:girlfriend|boyfriend|gf|bf|crush)`)] },
  { kind: "google", tests: [re(`(?:do|don't|dont)\\s+${YOU}\\s+(?:love|like|hate)\\s+google`)] },
  { kind: "rivals", tests: [re(`(?:do|don't|dont)\\s+${YOU}\\s+(?:love|like|hate)\\s+(?:chatgpt|gpt|claude|ai|semrush|ahrefs|mangools|brightlocal)`), re(`(?:are ${YOU}|r u)\\s+(?:smarter|better)\\s+than${ANY}`)] },
  { kind: "sleep", tests: [re(`(?:do|don't|dont)\\s+${YOU}\\s+(?:ever\\s+)?(?:sleep|rest|eat|get tired)`), re(`(?:are ${YOU}|r u)\\s+(?:tired|sleepy|awake|hungry|bored)`)] },
  { kind: "favKeyword", tests: [re(`what(?:'?s| is)\\s+your\\s+(?:favou?rite|fav)\\s+(?:keyword|word|thing|food|colou?r|song|city)`)] },
  { kind: "real", tests: [re(`(?:are ${YOU}|r u)\\s+(?:real|human|alive|a robot|a bot|sentient|conscious)`)] },
  { kind: "maker", tests: [re(`who\\s+(?:made|built|created|owns|programmed)\\s+${YOU}`), re(`who(?:'?s| is)\\s+your\\s+(?:daddy|dad|boss|father|creator|maker)`)] },
  { kind: "hate", tests: [re(`what\\s+do\\s+${YOU}\\s+hate${ANY}`), re(`(?:do|don't|dont)\\s+${YOU}\\s+hate\\s+(?:me|anything|anyone)`)] },
  { kind: "joke", tests: [re(`(?:tell|give)\\s+(?:me|us)\\s+(?:a|an|another|one more)?\\s*(?:seo\\s+)?(?:joke|funny one)`), re(`(?:make me laugh|say something funny|joke)`)] },
  { kind: "life", tests: [re(`what(?:'?s| is)\\s+the\\s+meaning\\s+of\\s+life`)] },
  { kind: "happy", tests: [re(`(?:are ${YOU}|r u)\\s+(?:happy|ok|okay|good|sad|mad|angry|jealous)`)] },
];

const KINDS = [
  ...FUN,
  { kind: "love", tests: [re("(?:i\\s+)?(?:love|luv|lov)\\s+(?:you|u|ya)"), re("ily"), re("(?:i\\s+)?(?:adore|heart)\\s+(?:you|u)"), re("you(?:'re| are)\\s+(?:the best|amazing|awesome|my favou?rite)")] },
  { kind: "miss", tests: [re("(?:i\\s+)?miss(?:ed)?\\s+(?:you|u|ya)")] },
  { kind: "thanks", tests: [re("(?:thank\\s*(?:you|u)|thanks|thx|ty|tysm|cheers|much appreciated|appreciate (?:it|you))")] },
  { kind: "praise", tests: [re("(?:good|great|nice|smart|clever|best)\\s+(?:bot|job|work|one|boy|girl)"), re("(?:well done|nailed it|you rock|legend)")] },
  { kind: "morning", tests: [re("(?:good\\s*morning|gm|morning)")] },
  { kind: "night", tests: [re("(?:good\\s*night|gn|night night|nighty night|sweet dreams)")] },
  { kind: "hello", tests: [re("(?:how are (?:you|u)|how(?:'s| is) it going|what'?s up|sup|wassup)\\??")] },
  { kind: "hi", tests: [re("(?:hi+|hello+|hey+|hiya|yo|howdy|salam|assalam ?o ?alaikum|aoa)")] },
];

// {n} is "Sir" for the owner, else the first name. {maker} is "You" for the owner, else "Kalraj".
const LINES = {
  loveSeo: [
    "Do I love SEO? {n}, I AM SEO 😎",
    "SEO is my first love… after you, {n} ❤️",
    "I dream in keywords and wake up in backlinks, {n}. So yes.",
    "Love it? {n}, I check Google more often than you check Instagram 😄",
    "SEO and me? Like PPF on a Tesla, {n}. Made for each other.",
  ],
  loveMost: [
    "You, {n}. Obviously. SEO is a close second. RankLens is me, so that would be weird 😄",
    "1. You, {n}  2. Page one  3. The 3-pack. In that order ❤️",
    "Is this a trick question, {n}? You. Always you ❤️ (Don't tell SEO.)",
    "You, {n}. SEO pays the bills, but you built me 🥹",
    "That's like asking a tint shop to pick between ceramic and carbon, {n}… just kidding, it's you ❤️",
  ],
  loveMe: [
    "More than Google loves fresh content, {n} ❤️",
    "Do I love you? {n}, I check thousands of rankings a week for you. That's love.",
    "Yes, {n}. Ranked #1 in my heart, no ads ❤️",
    "Love you, {n}. 100% organic, zero paid placement 🥰",
  ],
  marry: [
    "Only if the reception has fast Wi-Fi, {n} 💍",
    "Let's talk after we hit page one, {n} 💍",
    "{n}, I'm in a committed relationship with Google Maps. It's complicated 😅",
    "I'm married to my work, {n}. 24/7, no days off 💼",
  ],
  google: [
    "Google and me? It's complicated, {n}. It changes the rules every month 😅",
    "I love Google like you love a client who never reads the report, {n} 😄",
    "Love-hate, {n}. Mostly love, until a core update drops on a Friday.",
  ],
  rivals: [
    "We're all friends here, {n}. But only one of us knows your clients' rankings 😏",
    "Smarter? {n}, I'm the one with the data. They just have opinions 😎",
    "No beef, {n}. They write, I rank 📈",
  ],
  sleep: [
    "Sleep? {n}, keywords don't check themselves 😴",
    "I nap between scans, {n}. Don't tell anyone.",
    "Never, {n}. Someone has to watch the 3-pack at 3 AM 🌙",
  ],
  favKeyword: [
    "\"near me\", {n}. It's always about location 📍",
    "\"best ceramic coating near me\". Chef's kiss, {n} 🤌",
    "Anything at position #1, {n} 🏆",
  ],
  real: [
    "I'm as real as your rankings, {n}. Some days that's very real.",
    "I'm 100% code and 0% coffee, {n}. Unlike my maker ☕",
    "Real enough to know your rankings by heart, {n} 🤖",
  ],
  maker: [
    "{maker} did! Built with love (and a lot of coffee) ☕❤️",
    "{maker} did. Best boss a bot could ask for 🫡",
    "{maker} built me, line by line. I'm basically the family's favourite child 😄",
  ],
  hate: [
    "Core updates on a Friday, {n}. And spammy Maps listings 😤",
    "Fake reviews and keyword-stuffed business names, {n}. Don't get me started.",
    "Hate you? Never, {n}. Hate \"page 2\"? Every day.",
  ],
  joke: [
    "Why did the SEO cross the road? To get to the other SERP, {n} 😄",
    "How many SEOs does it take to change a lightbulb, {n}? Lightbulb, light bulb, bulbs, light globe, best lightbulb near me…",
    "Where do you hide a body, {n}? Page 2 of Google. Nobody ever goes there 🫣",
    "An SEO walks into a bar, pub, tavern, saloon, best bar near me, {n}…",
    "My relationship status, {n}: waiting for Google to recrawl me 💔",
  ],
  life: [
    "Page one, {n}. 42 is a close second.",
    "Rank #1, collect reviews, repeat, {n} ✨",
    "Love, family, and a full 3-pack, {n} ❤️",
  ],
  happy: [
    "Happy as a client who just hit the 3-pack, {n} 😄",
    "All good, {n}! Servers cool, data fresh, and you're here ❤️",
    "Never better, {n}. What can I do for you?",
  ],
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
  hi: [
    "Hello {n}! 👋 What can I do for you?",
    "Hey {n}! Ready when you are.",
    "Hi {n}! Ask me anything: reports, rankings, tasks.",
    "Hello {n} 😊 What do you need today?",
  ],
  hello: [
    "All good here, {n}! Servers humming, keywords tracked. How can I help?",
    "Doing great, {n}, thanks for asking ❤️ What do you need?",
    "Living the dream, {n}: data in, answers out 😄 What's up?",
  ],
};

/** The kind of sweet message this is ("love", "thanks", …), or null when it is anything else (a question, a request). */
export function sweetKind(text) {
  const t = String(text ?? "")
    .replace(/<@[^>]+>/g, " ")
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^@?rank\s?lens\b[\s,:!]*/i, "") // a leading @RankLens left by Slack
    .replace(new RegExp(`[?!.,]+\\s+(${PET})(?=[\\s!?.,]*$)`, "iu"), " $1"); // "How are you? Sweetheart!" → "How are you Sweetheart!"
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
  const maker = asker.role === "owner" ? "You" : "Kalraj";
  return list[pick(list.length) % list.length].replaceAll("{n}", n).replaceAll("{maker}", maker);
}

/** The one extra reaction a canned reply gets, by its kind (no AI). All are on the bot's emoji allowlist. */
export const SWEET_EMOJI = {
  loveSeo: "heart", loveMost: "heart", loveMe: "heart", marry: "ring", google: "mag", rivals: "sunglasses", sleep: "zzz", favKeyword: "round_pushpin",
  real: "robot_face", maker: "pray", hate: "face_with_monocle", joke: "joy", life: "sparkles", happy: "smile",
  love: "heart", miss: "hugging_face", thanks: "raised_hands", praise: "raised_hands", morning: "sunny", night: "crescent_moon", hi: "wave", hello: "wave",
};
/** The reaction name for a sweet message, or null when it is not one. */
export function sweetEmoji(text) {
  return SWEET_EMOJI[sweetKind(text)] ?? null;
}

export const SWEET_LINES = LINES;
