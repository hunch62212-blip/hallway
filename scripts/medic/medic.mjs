// Hallway medic. launchd runs this every minute on the Mac mini. When a Hallway alert arrives, Sonnet finds the cause
// and hands a report to Opus, Opus edits a private copy of the code, this script tests it, and Nyx texts the owner.
// It never releases anything: that is `~/.hallway-medic/ship <id>`.
//
// Alert text is never shown to the agents: it only picks one of the fixed descriptions below, because anyone who
// learns the alert topic's name can post to it. The agents get file tools inside the copy and nothing else.
import { execFileSync, spawnSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";

const HOME = process.env.HOME, ROOT = `${HOME}/.hallway-medic`;
const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const cfg = { repo: "https://github.com/hunch62212-blip/hallway.git", branch: "dell-hosting", health: "https://hallwayalpha.vercel.app/api/ready",
  dir: `${ROOT}/repo`, log: "", cooldownMin: 60, perDay: 4, ...read(`${ROOT}/config.json`, {}) };
const log = m => appendFileSync(`${ROOT}/medic.log`, `${new Date().toISOString()} ${m}\n`);
const secrets = f => Object.fromEntries(readFileSync(`${HOME}/.claude/secrets/${f}`, "utf8").split("\n").filter(l => /^\w+=/.test(l)).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const CLEAN = { HOME, USER: process.env.USER, PATH: "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin", CI: "1" };
const sh = (cmd, args, opt = {}) => execFileSync(cmd, args, { encoding: "utf8", env: CLEAN, timeout: 600_000, ...opt });

const EVENTS = ["quota_unavailable", "action_failed", "profile_read", "profile_setup", "settings_read", "attachment_review",
  "review_backlog", "maintenance_failed", "readiness", "home_down", "safety_report", "client_error", "history_failed",
  "blocked_log", "ai_failed", "storage_failed", "admin_read"];
const SAID = { "a safety report could not be saved": "safety_report", "a critical report or a photo": "review_backlog",
  "the Dell's cleanup job has stopped": "home_down", "the cleanup and photo review job": "maintenance_failed",
  "the shared limiter is unreachable": "quota_unavailable", "profiles can't be read": "profile_read",
  "the database or configuration check failed": "readiness" };
function classify(m) {
  if (m.title === "Hallway" && m.message?.startsWith("Hallway is not working")) return "outage";
  if (m.title !== "Hallway problem") return null;
  const repeated = /^repeated errors \(([a-z ]+)\)/.exec(m.message ?? "")?.[1]?.replaceAll(" ", "_");
  if (EVENTS.includes(repeated)) return repeated;
  return Object.entries(SAID).find(([text]) => m.message?.startsWith(text))?.[1] ?? null;
}

function text(body) {
  const r = spawnSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "dell-nas", "sh ~/hallway/scripts/nyx-text.sh"], { input: body, encoding: "utf8", env: CLEAN, timeout: 60_000 });
  log(r.status === 0 ? "texted the owner" : `text failed (${r.status}): ${body.slice(0, 200)}`);
}

const health = async url => { try { const r = await fetch(url, { signal: AbortSignal.timeout(20_000) }); return `${r.status} ${(await r.text()).slice(0, 200)}`; } catch (e) { return `no answer (${e.name})`; } };

function agent(model, mode, tools, prompt) {
  const out = sh("/opt/homebrew/bin/claude", ["-p", "--model", model, "--tools", tools, "--permission-mode", mode, "--setting-sources", "project",
    "--strict-mcp-config", "--no-session-persistence", "--output-format", "json"], { cwd: cfg.dir, input: prompt, timeout: 900_000 });
  const j = JSON.parse(out);
  if (j.is_error || !j.result) throw new Error(`${model}: ${String(j.result ?? j.subtype).slice(0, 200)}`);
  return j.result;
}

function freshCopy() {
  if (!existsSync(`${cfg.dir}/.git`)) sh("git", ["clone", "-q", "--branch", cfg.branch, cfg.repo, cfg.dir]);
  else if (!cfg.drill) sh("git", ["fetch", "-q", "origin", cfg.branch], { cwd: cfg.dir });
  sh("git", ["checkout", "-q", "-f", cfg.drill ? cfg.branch : "FETCH_HEAD"], { cwd: cfg.dir });
  sh("git", ["clean", "-qfd"], { cwd: cfg.dir });
  const lock = `${cfg.dir}/package-lock.json`;
  if (!existsSync(`${cfg.dir}/node_modules`) || (!cfg.drill && statSync(lock).mtimeMs > statSync(`${cfg.dir}/node_modules`).mtimeMs))
    sh("npm", ["ci", "--no-audit", "--no-fund"], { cwd: cfg.dir });
}

/** Starts the fixed copy for a moment and asks its readiness check. */
async function proves() {
  const keys = secrets("supabase.env"); delete keys.SUPABASE_ACCESS_TOKEN;
  const app = spawn("node_modules/.bin/next", ["dev", "-p", "3499"], { cwd: cfg.dir, env: { ...CLEAN, CI: "", ...keys }, stdio: "ignore", detached: true });
  try {
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 2000));
      const h = await health("http://localhost:3499/api/ready");
      if (h.startsWith("200")) return true;
      if (h.startsWith("503")) return false;
    }
    return false;
  } finally { try { process.kill(-app.pid); } catch {} }
}

async function handle(kind, at) {
  const t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
  const id = new Date().toISOString().replace(/\D/g, "").slice(4, 12) + "-" + kind;
  const now = await health(cfg.health);
  if (["outage", "readiness"].includes(kind) && now.startsWith("200")) {
    log(`${kind}: healthy again, nothing to fix`);
    return text(`*Hallway medic*\nThe ${kind} alert cleared on its own. The site is healthy now, so I changed nothing.`);
  }
  log(`${kind}: starting (${id})`);
  freshCopy();
  let errors = "";
  try {
    errors = cfg.log ? readFileSync(cfg.log, "utf8") : sh("ssh", ["-o", "BatchMode=yes", "dell-nas", "docker logs --since 40m hallway 2>&1"], { timeout: 40_000 });
    errors = errors.split("\n").filter(l => l.startsWith('{"event"')).slice(-30).join("\n");
  } catch { errors = "(could not read the server log)"; }
  const recent = sh("git", ["log", "--oneline", "-8"], { cwd: cfg.dir });

  const report = agent("claude-sonnet-5-6", "dontAsk", "Read,Grep,Glob", `You are the first responder for Hallway, a chat app for students (Next.js and Supabase). The source is the current folder.
An automatic alert fired: ${kind.replaceAll("_", " ")} at ${at}.
Health check right now: ${now}
Error events from the server:
${errors || "(none)"}
Recent commits:
${recent}
Find the cause by reading the code. You cannot run anything or edit. Write a short report for the engineer who will fix it: what is failing, the file and line, why, and the smallest fix. If the code is not at fault (database down, missing setting, network), say so and what the owner should check.
The first line must be exactly "SUMMARY: " and one plain sentence a student would understand. The last line must be exactly "CODE_BUG: yes" or "CODE_BUG: no".`);
  const sonnetAt = secs(), summary = s => /SUMMARY:\s*(.+)/.exec(s)?.[1].slice(0, 300) ?? s.trim().split("\n")[0].slice(0, 300);
  writeFileSync(`${ROOT}/reports/${id}.md`, `# Sonnet (${sonnetAt}s)\n\n${report}\n`);
  log(`${kind}: sonnet reported after ${sonnetAt}s`);
  if (!/CODE_BUG:\s*yes/i.test(report)) return text(`*Hallway medic*\nSomething is wrong, but it is not a code bug.\n${summary(report)}\nI changed nothing. Full report: ${ROOT}/reports/${id}.md`);

  const fix = agent("claude-opus-5-6", "acceptEdits", "Read,Grep,Glob,Edit,Write", `You are fixing a bug in Hallway, a chat app for students. The source is the current folder. A first responder investigated an alert and reported:
---
${report}
---
Check the report against the code, then make the smallest fix. Edit only files under src/. You cannot run anything; tests run after you. If the report is wrong and you find no bug, change nothing.
The first line of your answer must be exactly "SUMMARY: " and one plain sentence saying what you changed.`);
  appendFileSync(`${ROOT}/reports/${id}.md`, `\n# Opus (${secs()}s)\n\n${fix}\n`);
  log(`${kind}: opus finished after ${secs()}s`);

  const changed = sh("git", ["status", "--porcelain", "-uall"], { cwd: cfg.dir }).split("\n").filter(Boolean).map(l => l.slice(3)).filter(f => f !== "node_modules");
  if (!changed.length) return text(`*Hallway medic*\n${summary(report)}\nNo code change was made. Report: ${ROOT}/reports/${id}.md`);
  const outside = changed.filter(f => !f.startsWith("src/"));
  if (outside.length) return text(`*Hallway medic*\nThe fix touched files it shouldn't (${outside.join(", ").slice(0, 150)}), so I threw it out. Report: ${ROOT}/reports/${id}.md`);
  let tests = true;
  try { sh("npm", ["run", "check"], { cwd: cfg.dir, stdio: "pipe" }); } catch (e) { tests = false; appendFileSync(`${ROOT}/reports/${id}.md`, `\n# Tests failed\n${String(e.stdout).slice(-3000)}\n`); }
  const ready = tests && ["outage", "readiness"].includes(kind) ? await proves() : null;
  if (!tests || ready === false) return text(`*Hallway medic*\n${summary(report)}\nOpus tried a fix but it did not pass ${tests ? "the health check" : "the tests"}. Nothing was released. Report: ${ROOT}/reports/${id}.md`);
  sh("git", ["checkout", "-q", "-b", `medic/${id}`], { cwd: cfg.dir });
  sh("git", ["add", "--", ...changed], { cwd: cfg.dir });
  sh("git", ["-c", "user.name=Hallway medic", "-c", "user.email=medic@localhost", "commit", "-q", "-m", `Medic fix for ${kind} alert\n\n${summary(fix)}`], { cwd: cfg.dir });
  log(`${kind}: fix ready on medic/${id} after ${secs()}s`);
  text(`*Hallway medic*${cfg.drill ? " (DRILL)" : ""}\nProblem: ${summary(report)}\nFix: ${summary(fix)}\nTests passed${ready ? ", health check passed" : ""}. Took ${secs()}s (Sonnet ${sonnetAt}s).\nNOT live yet. To release, run on the Mac:\n~/.hallway-medic/ship ${id}`);
}

mkdirSync(`${ROOT}/reports`, { recursive: true });
const lock = `${ROOT}/lock`;
try { mkdirSync(lock); } catch {
  if (Date.now() - statSync(lock).mtimeMs < 3600_000) process.exit(0);
  rmSync(lock, { recursive: true }); mkdirSync(lock);
}
try {
  const state = read(`${ROOT}/state.json`, { since: String(Math.floor(Date.now() / 1000)), runs: [] });
  const { NTFY_URL, NTFY_TOPIC } = secrets("ntfy.env");
  const res = await fetch(`${NTFY_URL}/${NTFY_TOPIC}/json?poll=1&since=${state.since}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`alert service ${res.status}`);
  const messages = (await res.text()).split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(m => m.event === "message");
  const save = () => writeFileSync(`${ROOT}/state.json`, JSON.stringify(state));
  for (const m of messages) {
    state.since = m.id;
    const kind = classify(m), now = Date.now();
    state.runs = state.runs.filter(r => now - r.at < 86400_000);
    if (!kind || now - m.time * 1000 > 6 * 3600_000) { save(); continue; }
    if (state.runs.some(r => r.kind === kind && now - r.at < cfg.cooldownMin * 60_000) || state.runs.length >= cfg.perDay) { log(`${kind}: skipped (already handled, or daily limit)`); save(); continue; }
    state.runs.push({ kind, at: now }); save();
    try { await handle(kind, new Date(m.time * 1000).toISOString()); }
    catch (e) { log(`${kind}: medic failed: ${e.message.slice(0, 400)}`); text(`*Hallway medic*\nI got a ${kind.replaceAll("_", " ")} alert but could not work on it. See ${ROOT}/medic.log`); }
  }
  save();
} catch (e) { log(`poll failed: ${e.message.slice(0, 200)}`); }
finally { rmSync(lock, { recursive: true, force: true }); }
