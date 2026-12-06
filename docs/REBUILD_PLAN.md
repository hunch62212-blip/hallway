# Hallway rebuild plan (living doc — update the checklist as you go)

## Decisions (from the user)
- Keep stack: Next 15 App Router + Supabase + Vercel Hobby. Prod = Supabase project "FITNESS APP" (us-west-2, ES256 JWT so getClaims verifies locally), site hallwayalpha.vercel.app.
- Prod data: drop/recreate Hallway public tables; keep owner's auth user, profile and 2 ai_chats. Never touch auth.users.
- Test env: LOCAL Supabase (Colima + `supabase start` in hallway/, config in supabase/config.toml, site_url localhost:3211). Keys: ~/.claude/secrets/supabase-local.env. Old schema moved to supabase/legacy/.
- AI tone: blunt + casual, light swearing ok, does homework; hard lines: sexual content, minors, weapon/drug steps, self-harm methods, filter bypass.
- 13+ checkbox only (no DOB). Moderation: obscenity-style block list + long flag list; ONLY flagged messages go to the LLM (15s budget); bad -> delete + 15s timeout + report. CSAM zero tolerance. Official embeds only.

## Architecture
- Writes: browser -> Supabase security-definer RPCs (send_message, create_server, open_dm, ...). Rules in SQL: bans, timeouts, membership, slowmode, burst limits, blocks, mod_scan(body) against table mod_terms (tiers block/flag; modes word/prefix/substring/phrase; normalization NFKC+lower+leet+homoglyphs; squeeze-safe repeats).
- Flagged message -> inserted as mod_state='held' (visible to sender + admins), client pings POST /api/mod/check (idempotent) -> LLM verdict -> release, or delete + timeout + report. LLM timeout -> release + auto-report.
- Realtime: Broadcast from Database via triggers (realtime.send), private channels, RLS on realtime.messages. Topics: room:<id> (messages, reactions, typing), server:<id> (structure + activity pings), user:<uid> (DMs, mentions, friend events, mod notices), presence channel for online.
- Data: profiles, servers, server_members, rooms(kind text|watch|dm|group), room_members, messages(bigint id, thread_root, reply_to, attachments, poll, pinned, mod_state, FTS), reactions, poll_votes, read_states, mentions, friendships, blocks, invites, reports, audit_log, mod_terms, watch_state, ai_chats, ai_messages, ai_health, app_settings, rate_limits, game_favorites, game_recents. Profile row created by trigger on auth.users.
- Client: TanStack Query (server cache, infinite message pages of 50, optimistic sends), zustand (player, prefs, modals), one realtime manager patching the cache in rAF batches.
- AI: providers (OpenAI-compatible: Groq/OpenRouter/OpenAI; native Gemini with google_search + relaxed safety; native Ollama), health/circuit breaker in ai_health, per-chat pin, SSE meta/delta/notice/done/error, finish=length -> Continue, server-owned history, regenerate/stop/saved chats, canary leak check, untrusted blocks, no regex strikes. Markdown: react-markdown + remark-gfm + remark-math (no single $) + rehype-katex + lazy highlight.js, Unicode chemistry.
- Images: /api/upload -> OpenAI omni-moderation (Gemini fallback, fail closed) -> public `media` bucket (approved) or private `quarantine`; sexual/minors -> reject, ban, critical report, keep evidence; docs/SAFETY.md.
- Design: Mona Sans (UI) + Hubot Sans (display) + Martian Mono (meta) + Doto (dot-matrix numerals, sparingly). OKLCH tokens, graphite dark + paper light, one hall-pass yellow accent, layered surfaces with inner highlight, no glass/gradients/emoji headings. Refs: Linear (density), Teenage Engineering / Nothing (labels, dot-matrix), Raycast (layered depth). CSS-only motion (120/180/240ms), skeletons everywhere, reduced motion respected.
- Remove: demo mode, LocalRepo/MemoryRepo, owners.ts, captcha, @anthropic-ai/sdk, geist, games-ranked-1000.json, DDG web scraper.

## Checklist
- [x] Backup (../backups/hallway-pre-rebuild-2026-12-03.tar.gz)
- [x] Local Supabase running; keys in secrets; audit written (docs/AUDIT.md)
- [ ] Schema v2 migration + SQL tests (local DB)
- [ ] Auth (@supabase/ssr, middleware, join/login/reset)
- [ ] Design system + primitives + skeletons
- [ ] Shell, realtime manager, queries
- [ ] Chat: optimistic send, pagination, threads, pins, search, reactions, mentions, typing, unread, images, polls
- [ ] Servers, invites, DMs/groups, friends, profiles, discover
- [ ] AI rebuild
- [ ] Media (player, watch rooms, listen, /api/yt), games (search, favorites, recents, share)
- [ ] Admin (reports, held, images, users, servers, AI health/model control, flag terms, audit), settings, notifications
- [ ] Moderation module + SAFETY.md
- [ ] Tests, 40-user load test, 1366x768 / 1920x1080 checks
- [ ] Prod migration (keep owner + 2 ai_chats), Vercel env (+OPENAI_API_KEY), deploy, recheck live
