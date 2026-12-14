#!/usr/bin/env bash
# First-time setup of Pocketpad on a fresh Ubuntu or Debian server (for example a small
# AWS Lightsail instance). Installs Node and Caddy, builds the app as its own user, and
# runs it as a systemd service behind Caddy, which gets the HTTPS certificate itself.
#
#   sudo deploy/setup.sh <domain> <git-url> [branch]
#   sudo deploy/setup.sh play.example.com https://github.com/you/pocketpad.git main
#
# Before running: point the domain's DNS record at this server and open ports 80 and 443.
# Not yet run on a real server.
set -euo pipefail

domain="${1:?usage: setup.sh <domain> <git-url> [branch]}"
repo="${2:?usage: setup.sh <domain> <git-url> [branch]}"
branch="${3:-main}"
app=/opt/pocketpad
node_major=22

[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }

apt-get update
apt-get install -y ca-certificates curl git gnupg debian-keyring debian-archive-keyring apt-transport-https

# Node, from NodeSource.
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "$node_major" ]; then
  curl -fsSL "https://deb.nodesource.com/setup_${node_major}.x" | bash -
  apt-get install -y nodejs
fi
corepack enable

# Caddy, from its own package repository.
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

# The app, owned and built by its own user.
id pocketpad >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/pocketpad --shell /usr/sbin/nologin pocketpad
mkdir -p "$app"
chown pocketpad:pocketpad "$app"
if [ ! -d "$app/.git" ]; then
  sudo -u pocketpad git clone --branch "$branch" "$repo" "$app"
fi
cd "$app"
sudo -u pocketpad env COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile --prod=false
sudo -u pocketpad env COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm build

# The service. Rooms are mirrored to /var/lib/pocketpad, so a restart keeps them.
cat > /etc/systemd/system/pocketpad.service <<UNIT
[Unit]
Description=Pocketpad
After=network-online.target
Wants=network-online.target

[Service]
User=pocketpad
WorkingDirectory=$app
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=ROOM_FILE=/var/lib/pocketpad/rooms.json
# One proxy in front (Caddy). Make it 2 if Cloudflare's proxy is switched on for the domain.
Environment=TRUSTED_PROXIES=1
ExecStart=/usr/bin/node dist/server/index.js
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
UNIT

# HTTPS in front. reverse_proxy passes WebSockets through as they are.
cat > /etc/caddy/Caddyfile <<CADDY
$domain {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
CADDY

systemctl daemon-reload
systemctl enable --now pocketpad
systemctl reload caddy || systemctl restart caddy

sleep 2
curl -fsS http://127.0.0.1:3000/healthz && echo
echo "Pocketpad is running. Open https://$domain"
