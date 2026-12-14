#!/usr/bin/env bash
# Keeps bulky, regenerable folders (node_modules, dist, the corepack cache) out of a
# home directory with a small file-count quota by symlinking them to another disk.
# Only needed on machines with such a quota; elsewhere plain `pnpm install` is enough.
#
#   scripts/link-storage.sh [TARGET_DIR]     default: /var/tmp/$USER-pocketpad (local disk, survives reboots)
set -euo pipefail

target="${1:-/var/tmp/${USER}-pocketpad}"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

mkdir -p "$target/node_modules" "$target/dist" "$target/corepack"
chmod 700 "$target"

link() { # link <path-in-repo-or-home> <real-dir>
  local from="$1" to="$2"
  if [ -L "$from" ]; then
    ln -sfn "$to" "$from"
  elif [ -e "$from" ]; then
    echo "skip: $from exists and is not a symlink" >&2
  else
    mkdir -p "$(dirname "$from")"
    ln -s "$to" "$from"
  fi
}

link "$repo/node_modules" "$target/node_modules"
link "$repo/dist" "$target/dist"
# corepack downloads pnpm itself (about a thousand files) into this cache.
link "${XDG_CACHE_HOME:-$HOME/.cache}/node/corepack" "$target/corepack"

echo "linked node_modules, dist and the corepack cache to $target"
