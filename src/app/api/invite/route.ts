import { NextResponse } from "next/server";
import { sbAdmin } from "@/lib/server/supabase";
import { clientIp } from "@/lib/server/ai/guard";
import { hit, tooMany, LIMITS } from "@/lib/server/ratelimit";

// Lets the invite page check a code before anyone signs in. Only whether it works and the server's public name leave here.
export async function GET(req: Request) {
  const code = (new URL(req.url).searchParams.get("code") ?? "").trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,40}$/.test(code)) return NextResponse.json({ valid: false });
  // No sign-in here, so cap lookups per network: codes can't be guessed in bulk.
  const l = await hit(`invite-look:${clientIp(req)}`, LIMITS.inviteLookPerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter);
  const sb = sbAdmin();
  const { data: inv } = await sb.from("invites").select("server_id,expires_at,max_uses,uses").eq("code", code).maybeSingle();
  if (!inv || (inv.expires_at && inv.expires_at < new Date().toISOString()) || (inv.max_uses && inv.uses >= inv.max_uses)) return NextResponse.json({ valid: false });
  const { data: s } = await sb.from("servers").select("name,description").eq("id", inv.server_id).maybeSingle();
  return s ? NextResponse.json({ valid: true, name: s.name, description: s.description ?? "" }) : NextResponse.json({ valid: false });
}
