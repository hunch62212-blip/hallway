# Hallway verification report

Date: 2026-12-04. Report-only run: no source file was changed, nothing committed, pushed or deployed. Prod Supabase was never touched.
Dev server on :3211 (local Supabase) was reused and left running. Files the other session was editing mid-run (wordlist, filter, actions, action route, player, ask route/page, store, shell, timeout popup) are treated as "in progress".

**Method.** Step 3 was done mostly at API level with `curl` against :3211 using 4 throwaway accounts created on the local DB (`vtest_a`, `vtest_b`, `vtest_c`, plus `nxghtmare3621`; the under-age `vtest_young` was rejected). Credentials are in the scratchpad, outside the repo, not printed. The browser pane was used for page loads and the 375px check; it was already signed in as another local user ("QA Alpha"), so I did not drive the signup/login UI, the captcha widget, the chat UI, or the visual streaming of Ask. Those are marked below.

## 1. Summary

| Area | Status | Note |
|---|---|---|
| Static checks | ✅ | all 5 pass (run in a scratch copy) |
| Landing, 4 legal pages, health | ✅ | all 200, no horizontal scroll at 375px |
| Auth / age gate | ⚠️ | under-13 rejected server-side; captcha UI untested; owner-username admin grant exploitable (S1) |
| Chat (send/edit/delete/react/pin/poll/thread) | ⚠️ | works; edit-after-delete and edit-while-muted bugs (B1, B2) |
| Servers / invites / roles | ✅ | permission checks held (non-member, non-admin, self-promote all refused) |
| Friends / DMs / block | ⚠️ | works; requester "accept" silently cancels (B5) |
| Moderation filter | ⚠️ | blocks words, phones, bio, edit; gaps on `playing` and server tags (B3) |
| Reports | ⚠️ | works; accepts non-existent targets (B6) |
| Ask AI | ⚠️ | auth, stream, history OK (Gemini answered); regenerate duplicates question (B4) |
| Media / YouTube | ⚠️ | /api/yt auth and lookup OK; any member can skip with `next` (B7); player UI untested |
| Games | ✅ | list loads (150); one game page not clicked through |
| Uploads / images | ⚠️ | JPEG-only, auth OK; images stay `pending` forever without an Anthropic key (K6); same upload path reusable (B8) |
| Profiles / settings | ⏸ | API patch works; save-then-reload persistence not exercised in UI |
| Admin | ⚠️ | normal user refused on all admin actions and routes; S1 aside |
| RLS / direct DB | ✅ | outsider sees 0 private rows, direct writes denied, sensitive profile columns not selectable |
| Rate limits | ✅ | 60/min action limit hit at call 40 (after earlier calls), 429 with message |
| Notifier, Discover page UI, Listen page UI, CSP nonce | ⏸ / ⚠️ | see sections 5-6 |

## 2. Static checks (scratch copy; real `.next.nosync` and `node_modules` left alone)

| Step | Result |
|---|---|
| `npm ci` | ✅ |
| typecheck | ✅ |
| lint | ✅ |
| test (vitest) | ✅ |
| build | ✅ |

Deviation from the brief: running `npm ci` / `build` in the real folder would delete `node_modules` and overwrite `.next.nosync` under the live dev server and the other session's edits, so all five ran in a copy of `hallway/` (no `.git`, `.next*`, `node_modules`).

## 3. Bugs (most severe first)

**B1 (medium)** `src/lib/actions.ts:368` `message.edit` has no `deleted` check (and no membership/mute check). Repro: send, delete, then edit the same id: `{"ok":true}`. A deleted message can be resurrected with new text. Fix: `if (m.deleted) fail(...)`, and run the same membership + mute checks as `message.send`.

**B2 (medium)** `src/lib/actions.ts:368` A muted user can still edit their old messages (admin muted B 1h, send refused, edit returned ok). The text filter still ran. Fix: reuse the mute check from `message.send`.

**B3 (medium)** Word filter not applied to every free-text field. `profile.update` `playing` and `server.create` `tags` accepted the test blocked word (`{"ok":true}`); `bio` and message edit were correctly blocked. Also seen in code: `channel.create` topic. Fix: run `textOrStrike` on `playing`, tags, topic.

**B4 (medium)** `src/app/app/ask/page.tsx:189` Regenerate calls `setActive(prev)` then `setTimeout(() => ask(q))`, but `ask` closes over the old `active`, so the old Q+A are kept and the question is appended again (duplicate question). Confirmed by reading the closure; not reproduced in the UI. Fix: make `ask` take the base chat as an argument.

**B5 (low)** `src/lib/actions.ts:428-434` `friend.respond` with `accept:true` by the requester falls into the `else` branch and deletes the request, returning `ok:true`. No privilege gain, but the UI would show success. Fix: reject accept from the requester.

**B6 (low)** `src/lib/actions.ts:473` `report.create` does not check the target exists or is visible to the reporter (a random UUID returned ok). Allows junk reports. Fix: look up the target first.

**B7 (low)** `src/lib/actions.ts:561` watch `next` has no vote or permission check; a plain member (B) skipped the video. Fix: require the host or a skip-vote quorum.

**B8 (low)** The same `pending/<uid>/<id>.jpg` path can be attached to several messages by its uploader (second send returned ok). Other users' paths are correctly refused. Fix: clear or consume the path on first use.

**B9 (low)** `src/app/api/profile/route.ts` returns "That username is taken." for any 23505 and the client stores `hallway:pending-signup` in localStorage; not exercised. Listed from code review.

## 4. Security findings

**S1 (high, exploitable)** Admin by username match. `src/app/api/profile/route.ts:28` sets `is_admin: isOwnerName(s.username)`, and `src/lib/owners.ts` hardcodes `nxghtmare3621`. Repro: on the local DB I signed up a fresh account with that username and `/api/me` returned `is_admin:true`, after which `/api/admin/blocked` returned data. In production this is safe only while that name is already registered; if that account is ever deleted or the name is released, anyone can claim admin and owner rights (owner can also `admin.grant`). Fix: drop the username rule; set the owner flag by auth user id or email from an env var, or grant by SQL.

**S2 (medium)** F-14: typing indicators go over a global Realtime broadcast channel `eph` (`src/lib/store.tsx:243-249`, `src/components/chat.tsx:246-249`). Any signed-in user can subscribe and see every room's typing events and user ids. Not exercised against a live socket; from code. Fix: private per-room channels with authorization, or drop typing for private rooms.

**S3 (medium)** `src/lib/store.tsx:211-225` the browser loads 14 whole tables plus the last 1500 messages on boot. RLS stops outsiders (checked with a third account: 0 private rows), but it will not scale and every reload refetches all of it.

**S4 (low)** CSP uses `'unsafe-inline'` for scripts (`next.config.ts:13`); `'unsafe-eval'` only in dev. `frame-ancestors 'none'` is set. No nonce.

**S5 (info)** Under-13 rejection is enforced in the server route (auth user deleted), but the birth date is self-declared; a direct API caller can lie. That is inherent.

Checked and fine: every `/api/*` route returns 401 without a token (`me`, `yt`, `image`, `upload`, `ask`, `ask/history`); admin routes and all `admin.*` actions return "Admins only." for a normal user; `profile.update` with `is_admin` is rejected by the strict schema; non-members cannot send, react, change roles, create channels or delete servers; a non-participant cannot post in a DM; a blocked user cannot DM; the 16KB body cap returns 413; the service-role key is only read in `server-only` code; direct PostgREST writes are denied; `chat-images` bucket listing returns nothing for a normal user.

## 5. Known issues

| Issue | Verdict |
|---|---|
| Image auth headers | ✅ fixed: `/api/image` needs a bearer token (401 logged out), then redirects to a signed URL for allowed viewers (403 otherwise) |
| Whole DB loaded on boot | ❌ confirmed (S3) |
| Admin by username match | ❌ confirmed, exploitable on a fresh DB (S1) |
| Mute overwrite (shortening) | ✅ fixed: a blocked word while muted does not shorten `muted_until` |
| AI regenerate duplicates | ❌ confirmed by code (B4) |
| Image moderation inert without Anthropic key | ❌ confirmed: uploaded image stayed `pending`, and 403 for sender and members until an admin approves |
| Missing `docs/SAFETY.md` | ❌ still missing (`docs/` has AUDIT, OWNER_FEATURES, REBUILD_PLAN, VERIFY_PROMPT) |
| Dead demo mode / `games-ranked-1000.json` | ❌ still there: DemoBackend in `store.tsx`, `repo.ts` MemoryRepo, `src/data/games-ranked-1000.json` (about 1 MB, not referenced) |
| F-14 typing leak | ❌ open (S2) |
| F-15 ad-supported games | can't tell: game list loads; not inspected for ads |
| CSP not nonce-based | ❌ open (S4) |

## 6. Blocked / not covered

- ⏸ Signup, login and logout UI, wrong-password message, Turnstile widget: the browser session was already signed in as another user and I did not sign it out. Under-age and valid signup were tested through `/api/profile` only.
- ⏸ Chat UI, reactions/pins/polls/threads visuals, realtime updates: tested through `/api/action` only.
- ⏸ Listen/watch player in the browser, one game in an iframe, Settings save then reload, notifier, Discover interactions.
- ⏸ Ask streaming in the UI: the API stream worked, the page was not driven. History list returned `[]` (200).
- ⏸ Admin blocked-log component: the route returned rows for an admin; the table exists locally now (earlier it did not).
- ⏸ Mid-edit files may change these results once the other session finishes.
- Schema note: code and the local DB use `supabase/legacy/`; `supabase/migrations/` (v2) is not what the code uses, so RLS in v2 was not tested.

## 7. Files changed

Only `hallway/docs/VERIFY_REPORT.md` (this file). Test accounts live in the scratchpad `test-accounts.env` outside the repo. Local DB now has the extra test users `vtest_a/b/c`, `nxghtmare3621`, and their test server/messages.
