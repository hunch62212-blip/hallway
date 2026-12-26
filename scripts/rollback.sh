#!/bin/bash
# Puts both hosts back on the version before the last deploy. The database needs no change: its upgrades only add things.
# Usage: scripts/rollback.sh   or   scripts/rollback.sh <commit> <vercel deployment url>
set -euo pipefail
cd "$(dirname "$0")/.."
if [ $# -ge 2 ]; then SHA=$1 URL=$2; else read -r SHA URL < .vercel/previous-release; fi
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "No earlier release recorded."; exit 1; }
echo "Going back to $SHA"
ssh dell-nas "set -e; docker image inspect hallway:$SHA >/dev/null; cd ~/hallway; git checkout -q --detach $SHA; set -a; . ~/hallway.env; HALLWAY_BUILD=$SHA; set +a; docker compose up -d --no-build --wait"
vercel rollback "$URL" --yes --scope harshans-projects-9cb07fd2
curl -s https://hallwayalpha.vercel.app/api/health; echo
