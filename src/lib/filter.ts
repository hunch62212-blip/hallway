import { scanWords, scanReview, type BlockCategory, type ReviewCategory } from "./wordlist";
import { RegExpMatcher, englishDataset, englishRecommendedTransformers, DataSet, pattern } from "obscenity";

// Profanity, slurs and explicit sexual terms: blocked outright (obscenity handles l33t, spacing, repeats).
const blocked = new DataSet<{ originalWord: string }>()
  .addAll(englishDataset)
  .addPhrase((p) => p.setMetadata({ originalWord: "nudes" }).addPattern(pattern`|nude`).addPattern(pattern`|nudes`).addPattern(pattern`|naked`))
  .addPhrase((p) => p.setMetadata({ originalWord: "sexting" }).addPattern(pattern`|sext`).addPattern(pattern`sexting`).addPattern(pattern`|nsfw|`))
  .addPhrase((p) => p.setMetadata({ originalWord: "porn" }).addPattern(pattern`porn`).addPattern(pattern`|hentai`).addPattern(pattern`|onlyfans`));

const matcher = new RegExpMatcher({ ...blocked.build(), ...englishRecommendedTransformers });

// Grooming / exploitation risk phrases: message goes through but is auto-reported for moderator review.
const RISK: [RegExp, string][] = [
  [/\b(send|show|trade)\s+(me\s+)?(a\s+)?(pics?|pictures?|photos?|selfies?)\b/i, "asking for photos"],
  [/\b(don'?t|do not|dont)\s+tell\s+(your|ur)\s+(mom|dad|parents?|teacher|anyone)\b/i, "secrecy request"],
  [/\b(how old are (you|u)|what'?s? (your|ur) age|\basl\b)/i, "asking age"],
  [/\b(meet\s*(up|irl)|come over|where do (you|u) live|(your|ur) address)\b/i, "meetup / location"],
  [/\b(snap|snapchat|insta|telegram|kik|whatsapp|discord)\s*(me|\?|id|user|handle)/i, "moving to another app"],
  [/\b(our (little )?secret|keep (this|it) (between us|secret))\b/i, "secrecy request"],
  [/\b(kill (yo)?urself|kys|go die)\b/i, "self-harm encouragement"],
];
const SELF_HARM = /\b(i want to die|kill myself|end it all|self[- ]?harm|cut myself|suicid)/i;
// Phone numbers: only phone-shaped text counts, so scores, IDs, timestamps and math answers (any 10 digits) pass.
// Formatted: "+1 555 123 4567", "(555) 123-4567", "555-123-4567", "555.123.4567", "555 123 4567".
const PHONE_FORMATTED = /(?<![\w.])(?:\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}|\(\d{3}\)\s?\d{3}[\s.-]?\d{4}|\d{3}([\s.-])\d{3}\1\d{4})(?![\w.]\d)/;
// A bare run of 10-11 digits only when a phone word is nearby ("text me 5551234567", "my number is …").
const PHONE_WORD = /\b(phone|cell|mobile|number|num|call|text|txt|dial|whats ?app|signal|ring)\b[^\n]{0,30}?(?<!\d)\d{10,11}(?!\d)|(?<!\d)\d{10,11}(?!\d)[^\n]{0,15}?\b(call|text|txt|phone|cell|whats ?app)\b/i;
const PHONE = { test: (t: string) => PHONE_FORMATTED.test(t) || PHONE_WORD.test(t) };
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

export interface TextCheck {
  ok: boolean; reason?: string; risk?: string; selfHarm?: boolean; timeout?: boolean;
  category?: BlockCategory | "profanity" | "contact"; term?: string;
  /** Passed the word list but mentions something the moderation model has to look at first. */
  review?: { cat: ReviewCategory; term: string };
}

export const TIMEOUT_SECONDS = 5;
export const INJECTION_TIMEOUT_SECONDS = 60;
const WORD_REASON = "That isn't allowed on Hallway. You've been timed out for 5 seconds.";

export function checkText(text: string, opts: { allowContact?: boolean } = {}): TextCheck {
  const w = scanWords(text);
  if (w) return { ok: false, reason: WORD_REASON, timeout: true, category: w.cat, term: w.term };
  const m = matcher.getAllMatches(text)[0];
  if (m) return { ok: false, reason: WORD_REASON, timeout: true, category: "profanity", term: text.slice(m.startIndex, m.endIndex + 1) };
  if (!opts.allowContact && (PHONE.test(text) || EMAIL.test(text)))
    return { ok: false, reason: "For your safety, phone numbers and emails can't be shared in chat.", category: "contact", term: PHONE.test(text) ? "phone number" : "email" };
  const risk = RISK.find(([re]) => re.test(text));
  return { ok: true, risk: risk?.[1], selfHarm: SELF_HARM.test(text), review: scanReview(text) ?? undefined };
}

/** Just the hard block list (word list + obscenity), without the risk/review/contact passes. Used on AI output. */
export function isBlocked(text: string): boolean {
  return !!scanWords(text) || matcher.hasMatch(text);
}

export function checkName(text: string): string | null {
  if (!text.trim()) return "Can't be empty.";
  if (scanWords(text) || matcher.hasMatch(text)) return "Pick a different name — that one isn't allowed.";
  return null;
}

/** Link safety: only well-known domains get previews / are clickable without a warning. */
export const SAFE_DOMAINS = ["youtube.com", "youtu.be", "wikipedia.org", "khanacademy.org", "github.com", "desmos.com", "quizlet.com", "docs.google.com", "spotify.com", "soundcloud.com"];
export function isSafeLink(url: string) {
  try { const h = new URL(url).hostname.replace(/^www\./, ""); return SAFE_DOMAINS.some((d) => h === d || h.endsWith("." + d)); }
  catch { return false; }
}
