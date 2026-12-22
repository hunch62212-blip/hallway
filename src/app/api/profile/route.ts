import { userFrom, sbAdmin } from "@/lib/server/supabase";
import { validateSignup } from "@/lib/signup";
import { hit, hitAll, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { clientIp } from "@/lib/server/ai/guard";
import { json, readJson } from "@/lib/server/http";
import { z } from "zod";

const Body = z.object({ username: z.string().max(40), display_name: z.string().max(64), birthdate: z.string().max(10) });

export async function POST(req: Request) {
  const uid = await userFrom(req);
  if (!uid) return json({ error: "unauthorized" }, 401);
  const l = await hit(`profile:${uid}`, LIMITS.profilePerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter);
  const body = await readJson(req, 2000, Body);
  if (!body.ok) return body.res;
  const s = body.data;
  // An account that already has a profile is never deleted from here (re-posting the signup form with a
  // different birthdate must not wipe an existing user), and gets a clear answer instead of "username taken".
  const { data: existing } = await sbAdmin().from("profiles").select("id").eq("id", uid).maybeSingle();
  if (existing) return json({ error: "You already have a profile. Sign in instead." }, 409);
  const err = validateSignup(s);
  if (err === "UNDER_13") {
    // Don't keep any data for under-13s: delete the auth user we just created.
    await sbAdmin().auth.admin.deleteUser(uid);
    return json({ error: "UNDER_13" }, 403);
  }
  if (err) return json({ error: err }, 400);
  // Slows bot sign-ups: a login without a profile can't read or do anything (supabase/sql/hardening_20261222.sql).
  const ip = clientIp(req);
  const net = await hitAll([[`signup:h:${ip}`, LIMITS.signupIpPerHour, 3600], [`signup:d:${ip}`, LIMITS.signupIpPerDay, 86400]]);
  if (!net.ok) return tooMany(net.retryAfter, "Too many new accounts from this network. Try again later.");
  const sb = sbAdmin();
  const { data: lounge } = await sb.from("servers").select("id").eq("featured", true).order("created_at").limit(1).maybeSingle();
  const { error } = await sb.from("profiles").insert({
    id: uid, username: s.username, display_name: s.display_name.trim() || s.username, birth_year: Number(s.birthdate.slice(0, 4)), is_admin: false,
  });
  if (error) {
    if (error.code === "23505") {
      // Two signups racing for the same account id: tell them apart from a username clash.
      const { data: mine } = await sb.from("profiles").select("id").eq("id", uid).maybeSingle();
      return json({ error: mine ? "You already have a profile. Sign in instead." : "That username is taken." }, 409);
    }
    console.error(`[profile] insert failed: ${error.code}`);
    return json({ error: "Couldn't create your profile. Try again." }, 500);
  }
  if (lounge) await sb.from("members").insert({ server_id: lounge.id, user_id: uid });
  return json({ ok: true });
}
