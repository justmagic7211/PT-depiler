#!/bin/bash
set -eu
: "${PTD_ADMIN_PASSWORD:?Set PTD_ADMIN_PASSWORD before starting the service}"
umask 077
profile="$HOME/.config/chromium"
mkdir -p "$profile" "$HOME/.ptd/instances"

# An unpacked extension keeps the same URL across builds. Chromium sometimes reuses
# the installed worker even though the JavaScript at that URL has changed.
expected=/opt/ptd/extension.sha256
marker="$profile/.ptd-extension.sha256"
if ! cmp -s -- "$expected" "$marker"; then
  grep -Eq '^[a-f0-9]{64}$' "$expected" || { echo 'Invalid extension digest' >&2; exit 1; }
  workers="$profile/Default/Service Worker"
  backup="$profile/.ptd-previous-worker-cache"
  for dir in "$profile/Default" "$workers" "$backup"; do
    [[ ! -L "$dir" ]] || { echo 'Unexpected symlink in Chromium profile' >&2; exit 1; }
  done
  for cache in Database ScriptCache; do
    if [[ -e "$workers/$cache" ]]; then
      mkdir -p -- "$backup"
      rm -rf -- "$backup/$cache"
      mv -T -- "$workers/$cache" "$backup/$cache"
    fi
  done
  # A stopped migration is retried before the next browser launch.
  tmp_marker=$(mktemp "$profile/.ptd-extension.sha256.XXXXXXXX")
  cp -- "$expected" "$tmp_marker"
  mv -fT -- "$tmp_marker" "$marker"
fi
# Chromium and its native host do not require access to the Web login secret.
env -u PTD_ADMIN_PASSWORD xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' \
  chromium --no-first-run --no-default-browser-check --disable-dev-shm-usage \
  --disable-extensions-except=/opt/ptd/extension --load-extension=/opt/ptd/extension \
  --user-data-dir="$profile" about:blank &
browser=$!
node /opt/ptd/web-server/main.mjs &
server=$!
trap 'kill "$server" "$browser" 2>/dev/null || true' EXIT
wait -n "$browser" "$server"
