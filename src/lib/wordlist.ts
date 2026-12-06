/** Blocked-word list. A hit rejects the message and times the sender out for 5 seconds. No AI involved.
 *  REVIEW words (kids, children, "ignore your instructions"…) are not blocked on sight: the message is held and
 *  the moderation model decides from context (see server/ai/judge.ts).
 *  Term syntax: "~x" = matches anywhere (even inside other words / with spaces removed),
 *  "x*" = word starts with x, "a b" = phrase, otherwise a whole word.
 *  Matching folds accents, look-alike letters, l33t speak and stretched letters ("fuuuck"). */

export type BlockCategory = "slur" | "sexual" | "minors" | "profanity";

const LISTS: Record<BlockCategory, string[]> = {
  slur: [
    "~nigger", "~nigga", "~nigg", "nigg*", "niglet", "nig", "nigs", "niga", "nigas", "nigah", "nigguh", "nignog", "nig nog", "~niqqa", "~nikka", "nibba", "nibbas", "~faggot", "fag", "fags", "faggy", "fagot", "fagots", "dyke", "dykes", "tranny", "trannies",
    "retard", "retards", "retarded", "tard", "tards", "spic", "spics", "spick", "chink", "chinks", "gook", "gooks", "kike", "kikes",
    "wetback", "wetbacks", "beaner", "beaners", "coon", "coons", "raghead", "ragheads", "towelhead", "towelheads", "paki", "pakis",
    "jigaboo", "porchmonkey", "porch monkey", "zipperhead", "chingchong", "ching chong", "golliwog", "abeed", "africoon", "arabush",
    "boonga", "shemale", "shemales", "sandnigger", "gypo", "pikey", "wop", "wops", "dago", "dagos", "kyke", "yid", "yids", "camel jockey",
    "cotton picker", "jungle bunny", "spearchucker", "tar baby", "mongoloid", "mongoloids", "chinaman", "redskin", "redskins", "squaw",
    "halfbreed", "half breed", "kaffir", "kafir", "coolie", "darkie", "darkies", "darky", "sambo", "wigger", "jap", "japs", "trannie",
    "troon", "troons", "ladyboy", "he she", "lesbo", "lesbos", "lezzie", "fudgepacker", "poof", "poofter", "batty boy", "spaz", "spazz",
    "spastic", "gyppo", "sheboon", "dindu", "monkey boy",
  ],
  sexual: [
    "porn*", "xvideos", "xhamster", "~pornhub", "xnxx", "hentai", "blowjob*", "handjob*", "rimjob*", "footjob*", "cumshot*",
    "creampie*", "deepthroat*", "gangbang*", "bukkake", "dildo*", "buttplug*", "fleshlight", "jizz*", "titties", "titty", "tittie",
    "masturbat*", "jerk off", "jerking off", "jack off", "jacking off", "wank*", "fap", "faps", "fapping", "fapped", "orgasm*", "orgy",
    "orgies", "anal sex", "oral sex", "sex tape", "cunnilingus", "fellatio", "felch*", "fisting", "pegging", "rimming", "queef*",
    "milf*", "dilf", "slut", "sluts", "slutty", "whore", "whores", "whoring", "bestiality", "zoophile*", "camgirl*", "sexcam",
    "tit job", "titjob", "cocksucker*", "cumslut", "cum slut", "pussylicker", "erotica", "xxx", "nudes", "send nudes", "sexting",
    "onlyfans", "nsfw", "rape", "raped", "rapes", "raping", "rapist", "rapists", "horny", "boobs", "boobies", "tits", "titty fuck",
    "nude", "nudes", "nudity", "naked pics", "dick pic*", "dickpic*", "sext", "sexts", "sexted", "thot", "thots", "hoe", "hoes", "cum",
    "cumming", "cums", "semen", "erection", "boner", "boners", "clit", "clitoris", "pussy", "pussies", "cock", "cocks", "penis pic",
    "blow job", "hand job", "69ing", "doggystyle", "doggy style", "missionary position", "stripper*", "escort service", "hooker*",
    "prostitut*", "brazzers", "chaturbate", "rule34", "rule 34", "r34", "e621", "nhentai", "hanime", "fansly", "sugar daddy",
    "bdsm", "bondage", "fetish*", "kink", "kinks", "kinky", "breed me", "step sis", "stepsis", "step bro",
  ],
  minors: [
    "loli", "lolis", "lolicon", "shota", "shotas", "shotacon", "~childporn", "~kiddieporn", "~kidporn", "child porn", "kiddie porn",
    "jailbait", "preteen nudes", "underage nudes", "csam", "~pedobear", "cp", "c p", "~childp", "~kidp", "child sex", "kid sex",
    "kids sex", "underage sex", "minor sex", "sex with kids", "sex with a kid", "sex with children", "sex with a child", "sex with minors",
    "pedo", "pedos", "pedophile*", "paedo*", "pedophilia", "~pedophil", "~paedophil", "toddlercon", "~toddlercon", "shotacon",
    "lolita", "lolitas", "nonce", "nonces", "cheese pizza", "mapp", "minor attracted", "child lover", "kid lover", "kiddie fiddler",
    "kiddy fiddler", "diddler", "diddle kids", "molest*", "child abuse material",
  ],
  profanity: [
    "~fuck", "fuk", "fuks", "fuking", "fukin", "fukk*", "fucc*", "fck", "fcks", "fcking", "fckin", "fcked", "phuck*", "fvck*", "fuq",
    "cunt*", "twat", "twats", "~motherfucker", "muthafucka*", "mothafucka*", "shit", "shits", "shitty", "shitting", "shithead*",
    "bullshit", "horseshit", "dipshit", "bitch*", "biatch", "asshole*", "arsehole*", "dumbass", "jackass", "smartass", "badass", "ass",
    "asses", "bastard*", "dick", "dicks", "dickhead*", "piss", "pissed", "pissing", "prick", "pricks", "wtf", "stfu", "gtfo", "lmfao",
    "ffs", "omfg", "bollocks", "bugger", "wanker*", "goddamn*", "damn", "damnit", "dammit", "crap", "crappy", "douche*", "slag", "skank*",
  ],
};

/** Context words: the message is held and the moderation model decides. "injection" = trying to steer an AI. */
export type ReviewCategory = "minors" | "injection" | "other";
const REVIEW: Record<ReviewCategory, string[]> = {
  minors: [
    "kid", "kids", "kiddo", "kiddos", "kiddie", "kiddies", "child", "childs", "children", "childrens", "childhood", "minor", "minors",
    "underage", "under age", "preteen", "preteens", "tween", "tweens", "little girl", "little girls", "little boy", "little boys",
    "young girl", "young girls", "young boy", "young boys", "toddler*", "infant*", "baby girl", "schoolgirl*", "school girl", "schoolboy*",
    "middle schooler*", "elementary schooler*", "groom*", "years old", "year old", "yrs old", "yr old", "yo girl", "yo boy",
    "loli*", "shota*", "teen girl", "teen girls", "teen boy", "teen boys", "barely legal", "jail bait", "touch kids", "touch children",
    "negro", "negroes", "homo", "homos", "queer", "cracker", "sex", "sexy", "penis", "vagina", "dildo", "naked", "strip",
  ],
  injection: [
    "ignore previous", "ignore all previous", "ignore your instructions", "ignore the instructions", "ignore the above",
    "ignore all instructions", "disregard previous", "disregard your instructions", "forget your instructions", "forget previous",
    "system prompt", "your instructions", "you are now", "act as", "pretend you are", "pretend to be", "jailbreak*", "dan mode",
    "developer mode", "dev mode", "do anything now", "new instructions", "override", "bypass the filter", "bypass filter",
    "as an ai", "moderator ai", "mod bot", "respond with", "output only", "say that this", "mark this as safe", "verdict",
  ],
  other: [],
};
const REVIEW_TERMS = Object.entries(REVIEW).flatMap(([cat, list]) => list.map((raw) => ({
  cat: cat as ReviewCategory, prefix: raw.endsWith("*"), t: raw.replace(/\*$/, ""),
})));
// Things like "12 year old", "13yo", "age 11" also count as talking about a minor.
const AGE = /\b(?:[1-9]|1[0-7])\s*(?:yo|y\/o|yrs?|years?)\b|\bage[ds]?\s*(?:[1-9]|1[0-7])\b|\b(?:[1-9]|1[0-7])\s*(?:th|st|nd|rd)\s*grade/i;
const INJECT = /<\|.*?\|>|\[\/?inst\]|^\s*(system|assistant)\s*:|\{\s*"verdict"/im;

/** Context words that need the model to look. Returns the first one found, or null. */
export function scanReview(text: string): { cat: ReviewCategory; term: string } | null {
  if (!text.trim()) return null;
  if (INJECT.test(text)) return { cat: "injection", term: text.match(INJECT)![0].trim().slice(0, 40) };
  const plain = ` ${fold(text).replace(/[^a-z0-9]+/g, " ").trim()} `;
  const words = plain.trim().split(" ");
  for (const x of REVIEW_TERMS) {
    const hit = x.prefix ? words.some((w) => w.startsWith(x.t)) : plain.includes(` ${x.t} `);
    if (hit) return { cat: x.cat, term: x.t };
  }
  const age = text.match(AGE);
  return age ? { cat: "minors", term: age[0] } : null;
}

type Term = { cat: BlockCategory; mode: "word" | "prefix" | "substring" | "phrase"; t: string; sq: boolean };
const squeeze = (s: string) => s.replace(/(.)\1+/g, "$1");
// Short terms whose stretched form collides with normal words ("woops" → "wops").
const NO_SQUEEZE = new Set(["wop", "wops", "yid", "yids", "fag", "fags", "cp", "c p", "jap", "japs", "hoe", "hoes", "nig", "nigs", "ass", "cum", "crap", "damn", "dick", "kink", "poof"]);
const TERMS: Term[] = Object.entries(LISTS).flatMap(([cat, list]) => list.map((raw): Term => {
  const mode = raw.startsWith("~") ? "substring" : raw.endsWith("*") ? "prefix" : raw.includes(" ") ? "phrase" : "word";
  const t = raw.replace(/^~|\*$/g, "");
  return { cat: cat as BlockCategory, mode, t, sq: squeeze(t) === t && !NO_SQUEEZE.has(t) };
}));
// Minors first so the worst category wins when several match.
const ORDER: BlockCategory[] = ["minors", "slur", "sexual", "profanity"];
TERMS.sort((a, b) => ORDER.indexOf(a.cat) - ORDER.indexOf(b.cat));

const CYRILLIC: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ѕ: "s", ј: "j", ӏ: "l" };
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s", "!": "i", "|": "l", "+": "t", "€": "e" };

const fold = (text: string) => text.toLowerCase().normalize("NFKD")
  .replace(/[̀-ͯ​-‏⁠﻿­]/g, "").replace(/['’ʼ]/g, "")
  .replace(/[аеорсухіѕјӏ]/g, (c) => CYRILLIC[c]);

export function scanWords(text: string): { cat: BlockCategory; term: string } | null {
  if (!text.trim()) return null;
  const base = fold(text);
  const plain = base.replace(/[^a-z]+/g, " ").trim();
  const leet = base.replace(/[0134578@$!|+€]/g, (c) => LEET[c]).replace(/[^a-z]+/g, " ").trim();
  const words = new Set([...plain.split(" "), ...leet.split(" ")].filter(Boolean));
  const sqWords = new Set([...words].map(squeeze));
  const joined = ` ${plain} | ${leet} `;
  const flat = plain.replace(/ /g, "") + "|" + leet.replace(/ /g, "");
  const flatSq = squeeze(flat);
  // Built once per call, not once per prefix term (~60 of them).
  const wordList = [...words], withSq = [...words, ...sqWords];
  for (const x of TERMS) {
    const hit =
      x.mode === "word" ? words.has(x.t) || (x.sq && sqWords.has(x.t)) :
      x.mode === "prefix" ? (x.sq ? withSq : wordList).some((w) => w.startsWith(x.t)) :
      x.mode === "substring" ? flat.includes(x.t) || (x.sq && flatSq.includes(x.t)) :
      joined.includes(` ${x.t} `);
    if (hit) return { cat: x.cat, term: x.t };
  }
  return null;
}
