# Hallway full verification: prompt for a Sonnet agent

Paste everything below the line into a new Claude Code session (model: Sonnet), started in the `hallway/` folder.

---

You are checking the Hallway web app end to end. Your job is to **find and report what works and what is broken**. Do not fix anything unless it is a one-line, obvious build blocker, and list any such fix in your report.

## The project
- Path: `hallway/` (Next.js 15.5, React 19, TypeScript, Tailwind 4, Zod 4, Supabase, deployed on Vercel).
- Build output goes to `.next.nosync` (the folder lives in iCloud). Do not change that.
- Dev servers are in `.claude/launch.json`: `hallway` (`npm run dev:ai`, port 3210, real AI keys) and `hallway-local-db` (`npm run dev:local`, port 3211, local Supabase). **Use `hallway-local-db` for anything that writes data.** Start servers with the preview tools, not Bash.
- Background docs to read first (skim, don't rewrite): `docs/AUDIT.md`, `docs/REBUILD_PLAN.md`, `SECURITY_REPORT.md`, `docs/OWNER_FEATURES.md`. They list known issues. Confirm or rule out each one.

## Hard rules
- Never touch the production Supabase project or prod data. Never run migrations against a remote database.
- Never commit, push, or deploy. The branch has uncommitted work in `src/app/api/ask/route.ts` and `src/app/app/ask/page.tsx`; leave it alone.
- Never print, log, or copy secret values (`~/.claude/secrets/`, `SUPABASE_SERVICE_ROLE_KEY`, API keys). Env var names are fine.
- Use test accounts you create on the local DB only. Write any test credentials you create into a gitignored local file, not into chat.
- If a step needs something you don't have (missing key, local Supabase not running), note it as **BLOCKED** with the reason and move on.

## Step 1: Static checks
Run each and record pass/fail with the key errors:
1. `npm ci` (or `npm install` if no lockfile issue)
2. `npm run typecheck`
3. `npm run lint`
4. `npm test` (vitest: `tests/security.test.ts`, `tests/wordlist.test.ts`)
5. `npm run build`

## Step 2: Code review, feature by feature
For each feature, read the main files, check the logic, and note bugs, missing validation, dead code, or mismatches between client and server.

| Feature | Main files |
|---|---|
| Sign-up, login, Turnstile captcha | `src/app/(auth)/join/page.tsx`, `src/app/(auth)/login/page.tsx`, `src/components/captcha.tsx`, `src/lib/signup.ts`, `src/lib/store.tsx` |
| Age gate | `src/lib/signup.ts` (`ageFrom`, `validateSignup`), `src/app/api/profile/route.ts` |
| Chat, servers, rooms, threads, reactions, polls, pins, DMs, friends, invites | `src/lib/actions.ts` (`runAction`), `src/lib/action-schema.ts`, `src/components/chat.tsx`, `src/app/app/s/[sid]/page.tsx`, `src/app/app/s/[sid]/[cid]/page.tsx`, `src/app/app/dm/[id]/page.tsx`, `src/app/invite/[code]/page.tsx` |
| Moderation (word list, server moderation, blocked log, reports) | `src/lib/wordlist.ts`, `src/lib/filter.ts`, `src/lib/server/moderate.ts`, `src/app/api/admin/blocked/route.ts`, `src/components/admin-blocked.tsx`, `supabase/migrations/20261204000200_moderation.sql` |
| AI assistant ("Ask") | `src/app/app/ask/page.tsx`, `src/app/api/ask/route.ts`, `src/app/api/ask/history/route.ts`, `src/lib/server/ai/{router,providers,guard,web}.ts` |
| Media / watch together / YouTube | `src/components/player.tsx`, `src/components/watch.tsx`, `src/app/api/yt/route.ts`, `src/app/app/listen/page.tsx` |
| Games | `src/app/app/games/page.tsx`, `src/app/app/games/[id]/page.tsx`, `src/lib/games.ts`, `src/data/games.json`, `scripts/build-games.mjs` |
| Uploads, images, image moderation | `src/app/api/upload/route.ts`, `src/app/api/image/route.ts`, `src/app/api/moderate-image/route.ts` |
| Profiles, settings | `src/app/api/profile/route.ts`, `src/app/api/me/route.ts`, `src/app/app/settings/page.tsx`, `src/lib/server/settings.ts` |
| Admin | `src/app/app/admin/page.tsx`, `src/app/api/admin/ai/route.ts`, `src/lib/owners.ts` |
| Notifications | `src/components/notifier.tsx` |
| Rate limiting | `src/lib/server/ratelimit.ts` |
| Security headers / CSP | `next.config.ts` |
| Discover, home, legal pages | `src/app/page.tsx`, `src/app/app/page.tsx`, `src/app/app/discover/page.tsx`, `src/app/(legal)/{privacy,terms,safety,guidelines}/page.tsx` |
| Health | `src/app/api/health/route.ts` |

Security checks to do on every API route (`src/app/api/**/route.ts`) and every action in `runAction`:
- Is the user authenticated before anything happens?
- Are inputs validated with Zod (lengths, types, IDs)?
- Can user A read or change user B's data (IDOR)? Can a normal user reach admin actions?
- Is rate limiting applied where it should be?
- Are Supabase RLS policies in `supabase/migrations/` consistent with what the code assumes? Note any table without RLS.
- Is the service-role key only used on the server?

## Step 3: Run it and click through
Start `hallway-local-db` (port 3211). If local Supabase isn't up, try `hallway` (3210) for read-only pages only and mark write flows BLOCKED.

For each item, do it in the browser, then check console errors, network failures, and server logs:
1. Landing page and all four legal pages load.
2. Sign up a new test user. Try an under-age birth date (must be rejected) and a valid one. Check captcha behaviour.
3. Log out, log in again, wrong password shows a clean error.
4. Create a server, create rooms, send/edit/delete a message, react, pin, create a poll, start a thread.
5. Make a second test user. Friend request, accept, open a DM, send messages both ways. Block and confirm messages stop.
6. Create an invite, join via `/invite/[code]` as the second user.
7. Send a message with a word from the word list; confirm it's blocked or flagged and shows in the admin blocked log.
8. Report a message.
9. Upload an image; view it; check `/api/image` auth (log out and try the URL directly).
10. Ask page: send a question, check streaming works, regenerate (AUDIT says this duplicates questions; confirm), check history loads.
11. Listen / watch together: load a YouTube video, check `/api/yt`.
12. Games list and one game page load.
13. Settings: change profile fields, save, reload, confirm they stuck. Test mute (AUDIT mentions a mute overwrite bug).
14. Admin page: confirm a normal user is blocked from it. Check how admin is granted in `owners.ts` (AUDIT says by username match: say if that is exploitable, e.g. by signing up with an owner's username).
15. `/api/health` returns OK.
16. Phone width (375px): main pages usable, no horizontal scroll.

## Step 4: Known issues to confirm or rule out
From `docs/AUDIT.md` and `SECURITY_REPORT.md`:
- Image loading needs auth headers
- Whole database loaded on boot (check `store.tsx` / initial fetch size)
- Admin granted by username match
- Mute overwrite bug
- AI regenerate duplicates questions
- Image moderation does nothing without an Anthropic key
- `docs/SAFETY.md` referenced but missing
- Dead code: demo mode (`ALLOW_DEMO_MODE`), `games-ranked-1000.json`
- F-14 realtime typing leak, F-15 ad-supported games
- CSP not nonce-based

## Report format
Write the report to `docs/VERIFY_REPORT.md` and also give a short summary in chat:

1. **Summary**: one line per area: ✅ works / ⚠️ partly / ❌ broken / ⏸ blocked.
2. **Static checks**: result of each command.
3. **Bugs found**, most severe first. For each: severity (critical / high / medium / low), file:line, what happens, how to reproduce, suggested fix (one or two lines, don't apply it).
4. **Security findings**, same format.
5. **Known issues**: each item from Step 4 marked confirmed / fixed / can't tell.
6. **Blocked**: what you couldn't test and why.
7. **Files you changed**, if any (should be none or near none).

Be concrete. "Looks fine" is not a finding: say what you checked.
