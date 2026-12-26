export const dynamic = "force-dynamic";
/** Liveness only. /api/ready checks the database. */
export const GET = () => Response.json({ ok: true, build: process.env.HALLWAY_BUILD, home: !!process.env.HOME_NODE, t: Date.now() }, { headers: { "cache-control": "no-store" } });
