#!/bin/bash
# Nightly backup of the whole Supabase project (Hallway and TalkQuote share it). Runs on the Dell from crontab.
# Every backup is restored into a throwaway database before it counts. Kept 14 days in ~/hallway-backups.
# Left out on purpose: AI chats (they must be gone after 14 days), login sessions and rate-limit counters.
# ~/hallway-backup.env (mode 600) has PGHOST, PGPORT, PGUSER, PGPASSWORD: a login that can only read.
set -euo pipefail
umask 077
KEEP=14 IMG=postgres:17-alpine DIR="$HOME/hallway-backups" STAMP=$(date +%F-%H%M) TEST="hallway-restore-$$"
set -a; . "$HOME/hallway.env"; . "$HOME/hallway-backup.env"; set +a
mkdir -p "$DIR/db" "$DIR/files/tq-files" "$DIR/files/chat-images" "$DIR/removed"
exec 9>"$DIR/.lock"; flock -n 9 || exit 0
STEP="start"
finish() {
  code=$?
  docker rm -f "$TEST" >/dev/null 2>&1 || true
  rm -f "$DIR"/db/*.part
  [ $code = 0 ] || curl -s -m 10 -o /dev/null -H "Title: Hallway backup failed" -H "Priority: high" \
    -d "Last night's backup stopped at: $STEP. Older backups are still there." "$ALERT_URL" || true
}
trap finish EXIT
pg() { docker run --rm -i -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE=postgres -e PGSSLMODE=require -e PGCONNECT_TIMEOUT=20 "$IMG" "$@"; }

STEP="copying the database"
OUT="$DIR/db/$STAMP.dump"
SKIP=(public.ai_chats public.rate_limits auth.sessions auth.refresh_tokens auth.one_time_tokens auth.flow_state
  auth.mfa_amr_claims auth.audit_log_entries auth.oauth_client_states)
timeout 600 docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE=postgres -e PGSSLMODE=require "$IMG" \
  pg_dump -Fc -n public -n auth -n storage -n hangout "${SKIP[@]/#/--exclude-table-data=}" > "$OUT.part"

STEP="test restore"
docker run -d --name "$TEST" --network none -m 1g --cpus 2 --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust "$IMG" >/dev/null
# The image restarts Postgres once while setting up, so wait for the real one (it listens on TCP).
for _ in $(seq 60); do docker exec "$TEST" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 1; done
docker exec -i "$TEST" psql -q -v ON_ERROR_STOP=1 -U postgres <<'SQL'
create role anon; create role authenticated; create role service_role; create role supabase_auth_admin; create role supabase_storage_admin;
drop schema public cascade; create schema extensions; create extension pgcrypto schema extensions; create extension "uuid-ossp" schema extensions;
SQL
docker exec -i "$TEST" pg_restore -U postgres -d postgres --no-owner --no-privileges --exit-on-error < "$OUT.part"
COUNTS=$(docker exec "$TEST" psql -U postgres -AtF' ' -c "select (select count(*) from auth.users),(select count(*) from public.profiles),(select count(*) from public.messages),(select count(*) from public.servers),(select count(*) from public.tq_quotes),(select count(*) from public.ai_chats)")
read -r users profiles messages servers quotes chats <<<"$COUNTS"
[ "$users" -gt 0 ] && [ "$profiles" -gt 0 ] && [ "$servers" -gt 0 ] && [ "$chats" = 0 ]
mv "$OUT.part" "$OUT"

STEP="copying uploaded files"
LIST=$(mktemp); 
pg psql -AtF$'\t' -v ON_ERROR_STOP=1 > "$LIST" <<'SQL'
select o.bucket_id||'/'||o.name, extract(epoch from o.updated_at)::bigint from storage.objects o
where o.bucket_id='tq-files' or (o.bucket_id='chat-images' and exists (select from public.hallway_assets a where a.path=o.name and a.state='approved' and not a.hold))
SQL
n=0
while IFS=$'\t' read -r name changed; do
  [ -n "$name" ] || continue
  case "/$name/" in */../*|*/./*) echo "skipped an odd file name"; continue;; esac
  f="$DIR/files/$name"
  [ -f "$f" ] && [ "$(stat -c %Y "$f")" -ge "$changed" ] && continue
  mkdir -p "$(dirname "$f")"
  url=$(printf %s "$name" | jq -sRr 'split("/")|map(@uri)|join("/")')
  curl -sf -m 120 --retry 2 -o "$f.part" -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" "$NEXT_PUBLIC_SUPABASE_URL/storage/v1/object/$url"
  mv "$f.part" "$f"; n=$((n + 1))
done < "$LIST"
# Deleted chat photos go now. Deleted TalkQuote files wait 14 days in case it was a mistake.
find "$DIR/files" -type f -printf '%P\n' | while IFS= read -r f; do
  cut -f1 "$LIST" | grep -qxF -- "$f" && continue
  case "$f" in chat-images/*) rm -f "$DIR/files/$f";; *) mkdir -p "$DIR/removed/$(dirname "$f")"; mv "$DIR/files/$f" "$DIR/removed/$f"; touch "$DIR/removed/$f";; esac
done
rm -f "$LIST"

STEP="removing old backups"
find "$DIR/db" -name '*.dump' -mtime +$((KEEP - 1)) -delete
find "$DIR/removed" -type f -mtime +$((KEEP - 1)) -delete
touch "$DIR/last-ok"
echo "$STAMP ok: $(du -h "$OUT" | cut -f1), users $users, profiles $profiles, messages $messages, servers $servers, quotes $quotes, new files $n"
