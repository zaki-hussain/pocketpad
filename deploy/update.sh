#!/usr/bin/env bash
# Updates a server set up by deploy/setup.sh to the latest commit of its branch.
# Rooms in progress come back from the room file after the restart.
#
#   sudo /opt/pocketpad/deploy/update.sh
#
# Not yet run on a real server.
set -euo pipefail

app=/opt/pocketpad
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }

cd "$app"
sudo -u pocketpad git pull --ff-only
sudo -u pocketpad env COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile --prod=false
sudo -u pocketpad env COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm build
systemctl restart pocketpad

sleep 2
curl -fsS http://127.0.0.1:3000/healthz && echo
