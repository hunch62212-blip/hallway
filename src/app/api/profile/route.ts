import { userFrom, sbAdmin } from "@/lib/server/supabase";
import { incident } from "@/lib/server/events";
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
  const { data: existing, error: lookup } = await sbAdmin().from("profiles").select("id").eq("id", uid).maybeSingle();
  if (lookup) {
    incident("profile_read", lookup.code);
    return json({ code: "PROFILE_UNAVAILABLE", error: "Couldn’t check your profile. Try again." }, 503);
  }
  if (existing) return json({ code: "PROFILE_EXISTS", error: "This account already has a profile." }, 409);
  const err = validateSignup(s);
  // Auth accounts may also belong to other applications. This route only creates Hallway profiles.
  if (err === "UNDER_13") return json({ code: "UNDER_13", error: err }, 403);
  if (err) return json({ error: err }, 400);
  // Slows bot sign-ups: a login without a profile can't read or do anything (supabase/sql/hardening_20261222.sql).
  const ip = clientIp(req);
  const net = await hitAll([[`signup:h:${ip}`, LIMITS.signupIpPerHour, 3600], [`signup:d:${ip}`, LIMITS.signupIpPerDay, 86400]]);
  if (!net.ok) return tooMany(net.retryAfter, "Too many new accounts from this network. Try again later.");
  const { data: code, error } = await sbAdmin().rpc("hallway_signup_v1", {
    p_actor: uid, p_username: s.username, p_name: s.display_name.trim() || s.username,
    p_year: Number(s.birthdate.slice(0, 4)),
  });
  if (code === "USERNAME_TAKEN") return json({ code, error: "That username is taken." }, 409);
  if (code === "PROFILE_EXISTS") return json({ code, error: "This account already has a profile." }, 409);
  if (error || code !== "OK") {
    incident("profile_setup", error?.code);
    return json({ code: "SETUP_FAILED", error: "Couldn’t create your profile. Try again." }, 503);
  }
  return json({ ok: true });
}
