#!/bin/bash
# Deploys one commit of Hallway to the Dell and to Vercel, so both run the same code.
# Usage: scripts/deploy.sh   (commit and push first). Undo: scripts/rollback.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SITE=https://hallwayalpha.vercel.app SCOPE=harshans-projects-9cb07fd2
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
SHA=$(git rev-parse HEAD); BRANCH=$(git branch --show-current)
git fetch -q origin "$BRANCH"; [ "$(git rev-parse FETCH_HEAD)" = "$SHA" ] || { echo "Push first."; exit 1; }

echo "== Tests"
env -u SUPABASE_SERVICE_ROLE_KEY -u NEXT_PUBLIC_SUPABASE_URL -u HOME_NODE CI=1 npm run check

echo "== Does the live database have what this version needs?"
READY=$(ssh dell-nas 'set -a; . ~/hallway.env; curl -s -m 15 -X POST "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/rpc/hallway_ready_v1" -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H "content-type: application/json" -d "{}"')
[ "$READY" = true ] || { echo "No. Run scripts/migrate.sh first. Nothing was deployed."; exit 1; }

# What to go back to. .vercel/ is never committed.
OLD_SHA=$(ssh dell-nas 'docker inspect -f "{{.Config.Image}}" hallway' | cut -d: -f2)
OLD_URL=$(vercel inspect "$SITE" --scope "$SCOPE" --json 2>/dev/null | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).url')
[ "$OLD_SHA" = "$SHA" ] || echo "$OLD_SHA $OLD_URL" > .vercel/previous-release
echo "Before this: $OLD_SHA on $OLD_URL"

echo "== Dell"
ssh dell-nas "set -e; cd ~/hallway; git fetch -q origin $BRANCH; git checkout -q --detach $SHA; set -a; . ~/hallway.env; HALLWAY_BUILD=$SHA; set +a; docker compose build -q; docker compose up -d --wait"
echo "== Vercel (also carries the Dell build's static files, so pages from either host find their scripts)"
ssh dell-nas 'docker exec hallway tar -C /app/.next/static -czf - .' > home-static.tgz
trap 'rm -f home-static.tgz' EXIT
vercel deploy --prod --yes --scope "$SCOPE" --build-env HALLWAY_BUILD="$SHA"

echo "== Does Vercel have every file the Dell needs?"
MISSING=$(ssh dell-nas 'docker exec hallway sh -c "cd .next/static && find . -type f"' | while read -r f; do
  p=$(printf %s "${f#./}" | sed 's/\[/%5B/g;s/\]/%5D/g;s/(/%28/g;s/)/%29/g')
  [ "$(curl -s -o /dev/null -w '%{http_code}' "$SITE/_next/static/$p")" = 200 ] || echo "$f"
done)
if [ -n "$MISSING" ]; then
  echo "$MISSING"; echo "Files are missing, so the Dell copy was stopped. Vercel is serving Hallway."
  ssh dell-nas 'docker stop hallway >/dev/null'; exit 1
fi

echo "== Is the site really working?"
for _ in 1 2 3 4 5 6; do
  BODY=$(curl -s -m 15 "$SITE/api/ready" || true)
  case "$BODY" in *'"ok":true'*"$SHA"*) echo "Yes. Done."; exit 0;; esac
  sleep 5
done
echo "No: $BODY"; echo "Go back with scripts/rollback.sh"; exit 1
