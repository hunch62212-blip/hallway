/** The always-on host runs the small maintenance sweep. Other instances share its DB lease. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.HOME_NODE || !process.env.SUPABASE_SERVICE_ROLE_KEY
    || process.env.NEXT_PHASE === "phase-production-build") return;
  const g = globalThis as typeof globalThis & { hallwayWorker?: NodeJS.Timeout };
  if (g.hallwayWorker) return;
  const { maintain } = await import("./lib/server/maintenance");
  g.hallwayWorker = setInterval(() => { void maintain(); }, 4 * 60_000);
  g.hallwayWorker.unref();
  void maintain();
}
