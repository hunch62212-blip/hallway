# Hallway audit (2026-12-04, before rebuild)

Browser check (demo mode, localhost:3211, 1366x768) plus a full code read.

## Broken in the browser
- Clicking a server icon in the rail does nothing (stays on /app).
- Direct load of /app/s/<id> shows the 404 page; an unknown id (/app/s/x) hangs the request for minutes.
- Landing, /join signup (demo) and the Friends home render fine.

## Broken or risky in code (file:line from the old tree)
- Images never load in live mode: `<img src=/api/image>` needs an auth header (store.tsx:283, image/route.ts:7).
- Sends are slow: auth network call + profile select + rl_hit + insert + /api/me, no optimistic UI, sender waits for the realtime echo; LLM check runs on every message.
- Whole-DB loading: every profile + latest 1500 messages + 14 tables on boot; member/friend events trigger full reloads; no pagination.
- Every store change re-renders every consumer (memo on rows is useless).
- message.edit can edit deleted messages and skips membership checks (actions.ts:335).
- Anyone can skip in watch rooms (`next` has no vote) and every client races to send `ended`.
- Mutes get shortened (strike and 15s mute overwrite muted_until).
- Admin by username match (owners.ts) — a freed username becomes admin.
- Pending profile lives in localStorage: confirm email in another browser = account with no profile.
- profiles not in realtime publication; DELETE events may leak to all subscribers.
- Invite page shows "a server" for non-members; channel.delete orphans watch rooms; storage objects never cleaned.
- AI: regenerate duplicates the question; error text saved as an assistant turn; 60-message cap breaks around question 31; silent truncation at 90s/2048 tokens with no "continue"; Gemini safety at BLOCK_LOW blocks homework; output filter stops HTML/coding answers and any swear; regex injection guard has false positives and gives strikes; single-dollar math breaks prices; no tables (no remark-gfm), no code highlighting.
- Image moderation dead (no Anthropic key -> everything waits for admin). /api/moderate-image is dead in prod. docs/SAFETY.md cited but missing.
- Global AI limit 30/min for the whole site.
- Mobile (<768px): sidebar hidden with no replacement. Hover-only message actions. No delete confirmations. Modal has no focus trap.
- Dead code: demo mode, games-ranked-1000.json (1 MB, unused), unused icons, captcha with no key, @anthropic-ai/sdk only for dead image moderation.
