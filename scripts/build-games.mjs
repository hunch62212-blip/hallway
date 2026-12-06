// Builds the games catalog from GameMonetize's public publisher feed (games licensed for embedding).
// 1. Fetch the 1000 most-played games.  2. Drop titles unsuitable for a 13+ school audience.
// 3. Score each for Chromebook performance (heuristic, NOT a benchmark).  4. Keep the top 150 friendly ones.
// Usage: node scripts/build-games.mjs [path-to-cached-feed.json]
import fs from "node:fs";
import path from "node:path";

const FEED = "https://gamemonetize.com/feed.php?format=0&num=1000&page=1&popularity=mostplayed";
const OUT_DIR = path.resolve(import.meta.dirname, "../src/data");

const UNSUITABLE = /\b(kiss(es|ing)?|dating|bikini|sexy|lingerie|casino|slots?|poker|roulette|blackjack|bet|betting|gambl(e|ing)|blood(y)?|gore|horror|scary|zombies?|killer|murder|drunk|beer|vodka|cigarettes?|weed|drugs?|mafia|nsfw|pregnan(t|cy)|surgery)\b/i;

const HEAVY_CATEGORIES = new Set(["3D", "Racing", "Shooting", "Multiplayer"]);
const LIGHT_CATEGORIES = new Set(["Puzzle", "Clicker", "Hypercasual", "Arcade", "Girls", "Boys", "Stickman", "Cooking", "Soccer", "Sports", "Adventure", "Action"]);

function chromebookScore(g) {
  const tags = (g.tags || "").toLowerCase();
  const text = `${g.title} ${g.description}`.toLowerCase();
  let s = 0;
  const why = [];
  if (/\b2d\b/.test(tags)) { s += 2; why.push("2D"); }
  if (/\b3d\b/.test(tags) || /\b3d\b/.test(text) || g.category === "3D") { s -= 3; why.push("3D rendering"); }
  if (/unity|webgl/.test(tags + text)) { s -= 2; why.push("Unity/WebGL"); }
  if (/open world|realistic|simulator|multiplayer|online/.test(tags + text)) { s -= 1; why.push("heavy scene/netcode"); }
  if (LIGHT_CATEGORIES.has(g.category)) { s += 1; why.push(`${g.category} genre`); }
  if (HEAVY_CATEGORIES.has(g.category)) { s -= 1; why.push(`${g.category} genre`); }
  if (/pixel|canvas|match ?3|puzzle|clicker|idle|card|word|block|tetris|2048|platformer/.test(tags + text)) { s += 1; why.push("light assets"); }
  if (Number(g.width) * Number(g.height) > 1280 * 720) { s -= 1; why.push("high base resolution"); }
  return { score: s, why };
}

const raw = process.argv[2]
  ? JSON.parse(fs.readFileSync(process.argv[2], "utf8"))
  : await (await fetch(FEED)).json();

const ranked = raw.map((g, i) => {
  const unsuitable = UNSUITABLE.test(`${g.title} ${g.tags} ${g.description}`);
  const { score, why } = chromebookScore(g);
  return {
    rank: i + 1,
    id: String(g.id),
    title: g.title.trim(),
    category: g.category,
    tags: (g.tags || "").split(",").map((t) => t.trim()).filter((t) => t && !/games?$/i.test(t) && !/^\d{4}/.test(t)).slice(0, 6),
    description: g.description.trim().slice(0, 400),
    instructions: (g.instructions || "").trim().slice(0, 300),
    url: g.url,
    thumb: g.thumb,
    width: Number(g.width) || 960,
    height: Number(g.height) || 540,
    chromebook_score: score,
    chromebook_friendly: score >= 1,
    chromebook_reasons: why,
    school_safe: !unsuitable,
  };
});

// Keep the most-played friendly + safe games; cap any one category at 35 so the shelf has variety.
const perCat = {};
const top = [];
for (const g of ranked) {
  if (!g.chromebook_friendly || !g.school_safe) continue;
  if ((perCat[g.category] = (perCat[g.category] || 0) + 1) > 35) continue;
  top.push(g);
  if (top.length === 150) break;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, "games-ranked-1000.json"), JSON.stringify(ranked, null, 1));
fs.writeFileSync(path.join(OUT_DIR, "games.json"), JSON.stringify(top));
const friendly = ranked.filter((g) => g.chromebook_friendly).length;
const unsafe = ranked.filter((g) => !g.school_safe).length;
console.log(`ranked ${ranked.length} | chromebook-friendly ${friendly} | removed as unsuitable ${unsafe} | kept ${top.length}`);
console.log(Object.entries(perCat).map(([k, v]) => `${k}:${Math.min(v, 35)}`).join(" "));
