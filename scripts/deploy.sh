#!/bin/bash
# Deploys one commit of Hallway to the Dell and to Vercel, so both run the same build.
# Usage: scripts/deploy.sh   (commit and push first)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
SHA=$(git rev-parse HEAD); BRANCH=$(git branch --show-current)
git fetch -q origin "$BRANCH"; [ "$(git rev-parse FETCH_HEAD)" = "$SHA" ] || { echo "Push first."; exit 1; }
echo "== Dell"
ssh dell-nas "set -e; cd ~/hallway; git fetch -q origin $BRANCH; git checkout -q --detach $SHA; set -a; . ~/hallway.env; HALLWAY_BUILD=$SHA; set +a; docker compose build -q; docker compose up -d --wait"
echo "== Vercel"
vercel deploy --prod --yes --scope harshans-projects-9cb07fd2 --build-env HALLWAY_BUILD="$SHA"
