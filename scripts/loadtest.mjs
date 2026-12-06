// 30 simulated students for 20s: each loads pages and hits the API like a browsing session.
const base = process.argv[2] || "http://localhost:3300", users = 30, secs = 20;
const paths = ["/", "/login", "/app", "/app/games", "/app/ask", "/api/health"];
const lat = []; let err = 0, n = 0; const end = Date.now() + secs * 1000;
async function user() {
  while (Date.now() < end) {
    const p = paths[Math.floor(Math.random() * paths.length)], t = performance.now();
    try { const r = await fetch(base + p); await r.arrayBuffer(); if (r.status >= 400) err++; } catch { err++; }
    lat.push(performance.now() - t); n++;
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
  }
}
await Promise.all(Array.from({ length: users }, user));
lat.sort((a, b) => a - b); const q = (x) => lat[Math.floor(lat.length * x)].toFixed(0);
console.log(`${users} users, ${n} requests, ${err} errors, p50 ${q(0.5)}ms p95 ${q(0.95)}ms p99 ${q(0.99)}ms max ${lat.at(-1).toFixed(0)}ms`);
