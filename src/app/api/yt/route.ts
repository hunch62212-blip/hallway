import { userFrom, profileOf } from "@/lib/server/supabase";
import { hit, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { json, LIVE, DEMO_ALLOWED } from "@/lib/server/http";
import { clientIp } from "@/lib/server/ai/guard";
import { checkText } from "@/lib/filter";

// Metadata only (titles/thumbnails). Videos themselves always play from YouTube's official embed.
// Search is free: it uses YouTube's / YouTube Music's own public web search (no API key, no quota).
// If YOUTUBE_API_KEY is set, video search falls back to the official Data API when the free path fails.

export interface YtResult { id: string; title: string; channel: string; duration?: string; live?: boolean }

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const runs = (t: J | undefined) => (t?.runs as J[] | undefined)?.map((r) => r.text).join("") ?? t?.simpleText ?? "";

async function innertube(host: string, client: { clientName: string; clientVersion: string }, query: string, params: string): Promise<J> {
  const r = await fetch(`https://${host}/youtubei/v1/search?prettyPrint=false`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": UA, origin: `https://${host}`, referer: `https://${host}/` },
    body: JSON.stringify({ context: { client: { ...client, hl: "en", gl: "US" } }, query, params }),
    next: { revalidate: 3600 }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`yt ${r.status}`);
  return r.json();
}

async function searchVideos(q: string): Promise<YtResult[]> {
  // params = "Type: Video" filter
  const d = await innertube("www.youtube.com", { clientName: "WEB", clientVersion: "2.20241201.00.00" }, q, "EgIQAQ%3D%3D");
  const sections: J[] = d?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
  const out: YtResult[] = [];
  for (const s of sections) for (const i of s?.itemSectionRenderer?.contents ?? []) {
    const v = i?.videoRenderer; if (!v?.videoId) continue;
    const live = (v.badges ?? []).some((b: J) => /LIVE/.test(b?.metadataBadgeRenderer?.style ?? "")) || !v.lengthText;
    out.push({ id: v.videoId, title: runs(v.title), channel: runs(v.ownerText), duration: v.lengthText?.simpleText, live });
  }
  return out;
}

async function searchMusic(q: string): Promise<YtResult[]> {
  // params = "Songs" filter on YouTube Music
  const d = await innertube("music.youtube.com", { clientName: "WEB_REMIX", clientVersion: "1.20241127.01.00" }, q, "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D");
  const sections: J[] = d?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];
  const out: YtResult[] = [];
  for (const s of sections) for (const it of s?.musicShelfRenderer?.contents ?? []) {
    const r = it?.musicResponsiveListItemRenderer;
    const id = r?.playlistItemData?.videoId ?? r?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
    if (!id) continue;
    const explicit = (r.badges ?? []).some((b: J) => b?.musicInlineBadgeRenderer?.icon?.iconType === "MUSIC_EXPLICIT_BADGE");
    if (explicit) continue; // school-appropriate: skip songs YouTube Music marks explicit
    const col = (n: number) => runs(r.flexColumns?.[n]?.musicResponsiveListItemFlexColumnRenderer?.text);
    const parts = col(1).split(" • ").map((x: string) => x.trim()).filter(Boolean);
    const duration = parts.find((p: string) => /^\d+:\d{2}(:\d{2})?$/.test(p));
    out.push({ id, title: col(0), channel: parts.filter((p: string) => p !== duration).join(" · "), duration });
  }
  return out;
}

async function searchDataApi(q: string, key: string): Promise<YtResult[]> {
  const r = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&safeSearch=strict&maxResults=12&q=${encodeURIComponent(q)}&key=${key}`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("data api");
  const j = await r.json();
  return (j.items ?? []).map((i: { id: { videoId: string }; snippet: { title: string; channelTitle: string } }) => ({ id: i.id.videoId, title: i.snippet.title, channel: i.snippet.channelTitle }));
}

export async function GET(req: Request) {
  let who: string | null;
  if (LIVE) who = await userFrom(req);
  else who = DEMO_ALLOWED ? `ip:${clientIp(req)}` : null;
  if (!who) return json({ error: "Sign in first." }, 401);
  if (LIVE) {
    const profile = await profileOf(who).catch(() => undefined);
    if (profile === undefined) return json({ error: "Profile service unavailable. Try again." }, 503);
    if (!profile || profile.banned) return json({ error: "Active profile required." }, 403);
  }
  const l = await hit(`yt:${who}`, LIMITS.ytPerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter);

  const u = new URL(req.url);
  const q = u.searchParams.get("q")?.trim().slice(0, 100);
  const id = u.searchParams.get("id");
  const kind = u.searchParams.get("kind") === "music" ? "music" : "video";
  try {
    if (id) {
      if (!/^[\w-]{11}$/.test(id)) return json({ error: "bad id" }, 400);
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${id}`, { next: { revalidate: 86400 }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return json({ error: "Video not found or not embeddable." }, 404);
      const j = await r.json();
      return json({ id, title: String(j.title ?? "").slice(0, 200), channel: String(j.author_name ?? "").slice(0, 100) });
    }
    if (q) {
      if (!checkText(q).ok) return json({ results: [] });
      let results: YtResult[] = [];
      try { results = kind === "music" ? await searchMusic(q) : await searchVideos(q); }
      catch {
        const key = process.env.YOUTUBE_API_KEY;
        if (kind === "video" && key) results = await searchDataApi(q, key);
        else return json({ error: "Search is unavailable right now. Try again, or paste a link.", results: [] }, 502);
      }
      results = results
        .filter((r) => checkText(r.title).ok)
        .slice(0, 20)
        .map((r) => ({ ...r, title: r.title.slice(0, 200), channel: r.channel.slice(0, 100) }));
      return json({ results });
    }
  } catch { return json({ error: "YouTube didn't respond. Try again." }, 504); }
  return json({ error: "missing q or id" }, 400);
}
