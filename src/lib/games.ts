import data from "@/data/games.json";
export interface Game { rank: number; id: string; title: string; category: string; tags: string[]; description: string; instructions: string; url: string; thumb: string; width: number; height: number; chromebook_score: number; chromebook_friendly: boolean; chromebook_reasons: string[]; school_safe: boolean; }
export const GAMES = data as Game[];
export const CATEGORIES = [...new Set(GAMES.map((g) => g.category))].sort((a, b) => GAMES.filter((g) => g.category === b).length - GAMES.filter((g) => g.category === a).length);
const FAV = "hallway:fav-games", RECENT = "hallway:recent-games";
const read = (k: string): string[] => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch { return []; } };
export const favorites = () => read(FAV);
export const recents = () => read(RECENT);
export function toggleFavorite(id: string) { const f = favorites(); localStorage.setItem(FAV, JSON.stringify(f.includes(id) ? f.filter((x) => x !== id) : [id, ...f])); }
export function markPlayed(id: string) { localStorage.setItem(RECENT, JSON.stringify([id, ...recents().filter((x) => x !== id)].slice(0, 12))); }
