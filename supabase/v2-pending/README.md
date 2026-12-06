# v2 schema (pending, DO NOT APPLY)

These files define the planned v2 schema (server_members, rooms, room_members, watch_state,
read_states, profile_private, mod_terms, ...). The app code still uses the legacy tables
(members, channels, convos, convo_members, watch_rooms, read_marks, blocked_messages, ...;
see ../legacy/). Applying these would break every API route.

They were moved out of supabase/migrations/ so `supabase db push` / `supabase migration up`
cannot pick them up by accident. Move them back only after the code is ported to v2.
