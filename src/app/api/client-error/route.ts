import { hitAll } from "@/lib/server/ratelimit";
import { clientIp } from "@/lib/server/ai/guard";
import { incident } from "@/lib/server/events";
import { json } from "@/lib/server/http";

/** The error pages ping this. It takes no details on purpose: an error message can contain what someone typed. */
export async function POST(req: Request) {
  const l = await hitAll([[`client-error:${clientIp(req)}`, 5, 600], ["client-error:all", 60, 600]]);
  if (l.ok) incident("client_error");
  return json({ ok: true });
}
