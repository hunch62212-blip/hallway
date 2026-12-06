# Hallway: Security & Launch Readiness Report

## Executive summary

**Verdict: CONDITIONAL GO.** The code-level Critical and High issues are fixed and tested. Before launch, you still have to do the five items in "You must do before launch" (A1–A5). They are config and dashboard steps that I can't do from here, or that touch production. Until A1 (run migration 002) and A2 (turn on CAPTCHA and auth rate limits in Supabase) are done, the verdict stays **NO-GO**.

| | Count |
|---|---|
| Critical found / fixed | 1 / 1 |
| High found / fixed | 5 / 5 (F-04 fully fixed once migration 002 is run) |
| Medium found / fixed | 8 / 5 (3 need your decision) |
| Low | 3 (accepted or need your decision) |

Rescan after the fixes (2026-12-03):

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `eslint` | clean |
| `next build` | OK, 27 routes |
| `vitest` | **17/17 pass** (`tests/security.test.ts`) |
| `npm audit` (all deps) | **0 vulnerabilities** (postcss and katex pinned via `overrides`) |
| semgrep (typescript, nextjs, react, secrets, owasp-top-ten) | 0 findings, 73 files |
| gitleaks: parent repo git history | no leaks |
| gitleaks: `hallway/` working tree | 9 hits, all Next-generated keys in `.next/` (gitignored build output) → false positives |
| Client bundle grep for secret names and key patterns | none; no source maps shipped |
| Live check on the dev server | no console or CSP errors on `/join` or `/app`; CSP, X-Frame-Options DENY and HSTS headers present; prompt injection on `/api/ask` blocked with 400 |

No secret was found in the code or the history, so **no key rotation is needed**.

---

## Assumptions (verify these)
- The scope is `hallway/` only. Hosting is Vercel. Data, auth, storage and realtime are on Supabase. Users are 13–18; under-13s are refused at sign-up.
- The live Supabase schema matches `supabase/schema.sql`. I did not test against your live or staging project; all testing was local or in demo mode.
- `hallway/` is not in git yet (it shows as untracked in the parent repo).

## Stack and entry points
- Next.js 15.5 App Router plus route handlers.
- Supabase: Auth (email and password), Postgres with RLS where clients can only read and all writes go through `/api/action` with the service role, a private Storage bucket, and Realtime.
- LLM chain: Gemini → Groq → OpenRouter → Ollama (your home Mac mini) and OpenAI. Image moderation uses Anthropic Haiku.

| Route | Auth (after fixes) | Rate limit (after fixes) |
|---|---|---|
| `POST /api/action` | Bearer JWT + zod schema | 60/min per user; `invite.use` 20/h |
| `POST /api/ask` | Bearer (demo header only outside production) | 30/h and 120/day per user, 200/h per IP, 30/min and 3000/day site-wide, kill switch |
| `GET /api/ask` | none (provider up/down list) | none (see L-01) |
| `GET/PUT/DELETE /api/ask/history` | Bearer + ownership check | 200/h |
| `POST /api/upload` | Bearer | 30/h; size and JPEG magic checks |
| `GET /api/image` | Bearer + membership | n/a |
| `POST /api/moderate-image` | **404 in production** (demo-only) | per IP |
| `POST /api/profile` | Bearer + zod | 5/h |
| `GET /api/yt` | Bearer | 60/h |

---

## Findings

Status key: **Fixed** = changed in code and covered by a test or rescan. **Needs my decision** = needs you. **Accepted risk** = low impact, left as is and documented.

| ID | Sev | Where | Issue | Repro (before fix) | Status | Fix |
|---|---|---|---|---|---|---|
| F-01 | **Critical** | `src/lib/actions.ts` (profile/server/channel update) | The client's `patch` was spread straight into a service-role update, so any user could set `is_admin`, `banned`, `strikes` and `birth_year`, take over a server through `owner_id`/`featured`, or move a channel into another server through `server_id` | `POST /api/action {"type":"profile.update","patch":{"is_admin":true}}` → you become site admin | Fixed | `ActionSchema` (zod `strictObject`, unknown keys rejected) + `pick()` allowlists in `actions.ts`. Role `owner` can't be assigned. Tests: "F-01 …" |
| F-02 | High | `src/app/api/ask/history/route.ts` | PUT upserted on a client-chosen `id`, so you could overwrite another user's AI chat and take it over (IDOR) | PUT with someone else's chat id → their chat is replaced and becomes yours | Fixed | Ownership lookup first; a foreign id returns 404. Update uses `match({id,user_id})`. Migration 002 adds the `ai_chats_keep_owner` trigger |
| F-03 | High | `src/app/api/moderate-image/route.ts` | Unauthenticated endpoint that calls the paid Anthropic API | `curl -XPOST /api/moderate-image` with any image → you pay | Fixed | 404 unless `DEMO_ALLOWED`; IP rate limit; size cap |
| F-04 | High | `src/lib/server/ai/guard.ts`, `router.ts` | Rate limits and spend caps lived in in-memory `Map`s, so they didn't hold across Vercel instances. No limits at all on action, upload, profile, history or yt | Parallel requests land on new instances → limits reset | Fixed (needs A1) | Postgres `rl_hit` shared limiter (`src/lib/server/ratelimit.ts`, `supabase/migrations/002_security.sql`) on every write route. Falls back to memory and logs once if the migration hasn't been run |
| F-05 | High | `src/app/api/ask/route.ts` | If `NEXT_PUBLIC_SUPABASE_URL` was missing, the server trusted the `x-demo-user` header, which meant open AI access | Deploy without the env var → anyone can use the AI | Fixed | `DEMO_ALLOWED` (`src/lib/server/http.ts`) is false in production unless `ALLOW_DEMO_MODE=1` |
| F-06 | High | `src/app/api/action/route.ts:11` (old) | No runtime validation (`as Action`); wrong types caused 500s and leaked raw DB errors | `{"type":"message.send","content":5}` → 500 | Fixed | `readJson()` with a 16 KB cap + `ActionSchema`; generic 500 with the detail logged server-side |
| F-07 | Medium | `src/lib/actions.ts` (`poll.vote`, `reaction.toggle`) | Users could vote on or react to messages in rooms they can't see; the poll option index wasn't checked | Vote with a message id from a private server | Fixed | `canSeeMessage()`; the option index is checked against the poll. Test: "poll/reaction IDOR" |
| F-08 | Medium | `src/lib/actions.ts` (`message.send`) | `reply_to`/`thread_root` could point at a message in another room, leaking its preview | Reply to a DM message id from a public channel | Fixed | Same-room check. Test: "reply_to cross-room" |
| F-09 | Medium | `next.config.ts` | No CSP, HSTS, frame-ancestors, Referrer-Policy or Permissions-Policy | Response headers | Fixed | Full header set; source maps off; `no-store` on `/api` |
| F-10 | Medium | `src/app/api/ask/route.ts:46` (old) | Self-harm in an AI chat showed crisis numbers but staff were never told | Send a self-harm message to the AI | Fixed | `escalateSelfHarm()` creates a critical report (with no chat text), at most once per 6 h per user |
| F-11 | Medium | `src/app/api/yt/route.ts` | Unauthenticated use of your YouTube API quota; no timeout | Loop `GET /api/yt?q=…` | Fixed | Auth + 60/h + 8 s timeout |
| F-12 | Medium | `src/lib/server/ai/guard.ts` (`clientIp`) | Used the left-most `x-forwarded-for`, which the client can spoof, so per-IP limits could be dodged | Send `X-Forwarded-For: 1.2.3.4` | Fixed | Prefers `x-vercel-forwarded-for`, then `x-real-ip`, then the right-most XFF entry. Test covers it |
| F-13 | Medium | Supabase Auth (`src/lib/store.tsx` sign-up and sign-in) | No CAPTCHA and no app-side limits on sign-up or login, so bots can mass-register and brute-force | Scripted sign-ups | Fixed in code / **Needs my decision (A2)** | Turnstile widget (`src/components/captcha.tsx`) passes `captchaToken`; login error no longer reveals whether an account exists. Enforcement has to be switched on in the Supabase dashboard |
| F-14 | Medium | `src/lib/store.tsx:236` (Supabase channel `eph`) | The typing-indicator broadcast channel is global: any signed-in user receives every room's and DM's typing events (room id + user id) and can fake them. It leaks who is DMing whom | Subscribe to `eph` from the browser console | **Needs my decision** | Move to private per-room channels with RLS on `realtime.messages`. This is a bigger change, so I haven't done it yet |
| F-15 | Medium | `src/data/games.json` (gamemonetize iframes, allowed in `next.config.ts:18`) | Ad-supported third-party game embeds shown to minors, with ad tracking inside an app for under-18s | Open Games | **Needs my decision** | Remove the feature, or switch to ad-free self-hosted games. AADC/COPPA risk |
| F-16 | Medium | LLM providers (`src/lib/server/ai/providers.ts`) | The Gemini free tier may use prompts for training; student chats go to 4–5 third parties | Provider terms | **Needs my decision (A4)** | Paid tiers or zero-retention agreements, or drop providers that don't offer them |
| L-01 | Low | `GET /api/ask` | Shows which AI providers are up or down, with no auth | `curl /api/ask` | Accepted risk | No secrets or user data in it |
| L-02 | Low | `next.config.ts` CSP | `script-src 'unsafe-inline'` is still there (Next hydration + theme script) | Header | Accepted risk (for now) | Follow-up: nonce-based CSP via middleware |
| L-03 | Low | `guard.ts` | Concurrency gate, burst gap, injection-strike lockout and the Gemini daily counter are still kept per instance | Many instances | Accepted risk | The hard caps (per user, per IP, site-wide daily) are shared now; these extra layers are best-effort |

---

## What I fixed (files)
- `src/lib/action-schema.ts` (new): strict zod schema for every action type.
- `src/lib/actions.ts`: patch allowlists, `canSeeMessage()`, same-room reply check, poll option check, field trimming.
- `src/lib/server/http.ts` (new): `DEMO_ALLOWED`, `readJson()` (size cap + schema), no-store JSON.
- `src/lib/server/ratelimit.ts` (new): shared Postgres limiter + `LIMITS` (all can be tuned with env vars).
- `supabase/migrations/002_security.sql` (new):
  - `rate_limits` table + `rl_hit()` (service role only).
  - Revokes all client writes.
  - Chat owner can't be changed.
- API routes hardened:
  - `action`, `ask`, `ask/history`, `upload`, `profile`, `moderate-image`, `yt`, `image`.
- `src/lib/server/ai/guard.ts`, `router.ts`: safer client IP; old in-memory per-user limits removed.
- `src/components/captcha.tsx` (new), `login/page.tsx`, `join/page.tsx`, `store.tsx`: Turnstile + generic login error.
- `src/components/watch.tsx`: sends the auth header to `/api/yt`.
- `next.config.ts`: CSP and security headers, no source maps.
- `package.json`:
  - `test` and `typecheck` scripts.
  - `overrides` for postcss and katex.
  - vitest 5 + @types/node 24.
- `tests/security.test.ts`, `vitest.config.ts` (new): 17 regression tests.

Example diff (F-01, the critical one):
```diff
- case "profile.update": {
-   await db.from("profiles").update({ ...a.patch }).eq("id", uid);
+ case "profile.update": {
+   const patch = pick(a.patch, PROFILE_KEYS);           // allowlist, plus zod strictObject upstream
+   if (!Object.keys(patch).length) return fail("Nothing to update.");
+   await db.from("profiles").update(patch).eq("id", uid);
```

---

## You must do before launch
| # | What | Why |
|---|---|---|
| A1 | Run `supabase/migrations/002_security.sql` on **staging first**, test, then prod | Turns on the shared rate limiter and revokes client writes (F-02, F-04) |
| A2 | In Supabase → Auth: turn on CAPTCHA (Turnstile, add the secret key there) and set rate limits for sign-ups, sign-ins and OTP. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in Vercel | Bot sign-ups and brute force (F-13) |
| A3 | Don't set `ALLOW_DEMO_MODE` in production. Check that prod has `NEXT_PUBLIC_SUPABASE_URL` set; if not, the demo endpoints now return 404 | F-05 |
| A4 | Choose LLM providers with no training on data or zero retention; sign DPAs | Student privacy (F-16) |
| A5 | Decide on F-14 (realtime typing leak) and F-15 (ad-supported games) | Minors' privacy |

## Recommended (not blocking)
- Put Cloudflare (WAF + bot fight mode) in front of Vercel, or turn on Vercel Firewall rules for `/api/*`.
- Turn on Supabase daily backups / PITR and test a restore.
- Monitoring: alert on 429 spikes, on `[ratelimit] shared store unavailable` in the logs, and on new critical reports.
- Privacy:
  - Privacy policy + AI disclosure.
  - Export and delete-my-account flow.
  - A written retention schedule (AI chats are already 14 days).
  - Parent contact and a process for school (FERPA) requests.
- Incident response: a one-page runbook. Kill switches: `AI_KILL_SWITCH=1` for the AI and the Supabase service-key rotation steps.
- Nonce-based CSP (L-02).

## Launch checklist
- [x] Critical/High code fixes merged locally, tests pass (17/17)
- [x] Typecheck, lint, build clean
- [x] 0 known vulnerable dependencies
- [x] No secrets in code, bundle or git history
- [x] Security headers live
- [ ] A1: migration 002 on staging → prod
- [ ] A2: Supabase CAPTCHA + auth rate limits + Turnstile key
- [ ] A3: `ALLOW_DEMO_MODE` unset in prod
- [ ] A4: LLM provider data terms
- [ ] A5: decisions on F-14, F-15
- [ ] Backups + monitoring + incident runbook
- [ ] Commit `hallway/` to git (it's untracked now) and deploy to staging for a final smoke test
