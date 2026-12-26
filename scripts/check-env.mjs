// Public configuration is baked into the client. Never print its values.
const required = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"];
if (process.argv.includes("--runtime")) required.push("SUPABASE_SERVICE_ROLE_KEY");
if (process.env.HOME_ORIGIN || process.env.HOME_NODE && process.argv.includes("--runtime")) required.push("HOME_SECRET");
for (const key of required) {
  if (!process.env[key]?.trim()) throw new Error("Missing production configuration: " + key);
}
const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("Production Supabase must use HTTPS");
if (process.env.NEXT_PUBLIC_REALTIME_PRIVATE === "0" || process.env.ALLOW_DEMO_MODE === "1")
  throw new Error("Demo or public realtime settings are not allowed in a production build");
