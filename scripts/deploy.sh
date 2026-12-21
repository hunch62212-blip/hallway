#!/bin/bash
# Deploys one commit of Hallway to the Dell and to Vercel, so both run the same code.
# Usage: scripts/deploy.sh   (commit and push first)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
SHA=$(git rev-parse HEAD); BRANCH=$(git branch --show-current)
git fetch -q origin "$BRANCH"; [ "$(git rev-parse FETCH_HEAD)" = "$SHA" ] || { echo "Push first."; exit 1; }
echo "== Dell"
ssh dell-nas "set -e; cd ~/hallway; git fetch -q origin $BRANCH; git checkout -q --detach $SHA; set -a; . ~/hallway.env; HALLWAY_BUILD=$SHA; set +a; docker compose build -q; docker compose up -d --wait"
echo "== Vercel (also carries the Dell build's static files, so pages from either host find their scripts)"
ssh dell-nas 'docker exec hallway tar -C /app/.next/static -czf - .' > home-static.tgz
trap 'rm -f home-static.tgz' EXIT
vercel deploy --prod --yes --scope harshans-projects-9cb07fd2 --build-env HALLWAY_BUILD="$SHA"

echo "== Does Vercel have every file the Dell needs?"
MISSING=$(ssh dell-nas 'docker exec hallway sh -c "cd .next/static && find . -type f"' | while read -r f; do
  p=$(printf %s "${f#./}" | sed 's/\[/%5B/g;s/\]/%5D/g;s/(/%28/g;s/)/%29/g')
  [ "$(curl -s -o /dev/null -w '%{http_code}' "https://hallwayalpha.vercel.app/_next/static/$p")" = 200 ] || echo "$f"
done)
if [ -n "$MISSING" ]; then
  echo "$MISSING"; echo "Files are missing, so the Dell copy was stopped. Vercel is serving Hallway."
  ssh dell-nas 'docker stop hallway >/dev/null'; exit 1
fi
echo "Yes. Done."
