import { NextResponse } from "next/server";
import { userFrom, profileOf } from "@/lib/server/supabase";

export async function GET(req: Request) {
  const uid = await userFrom(req);
  if (!uid) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const me = await profileOf(uid);
  return me ? NextResponse.json(me) : NextResponse.json({ error: "no profile" }, { status: 404 });
}
