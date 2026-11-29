#!/bin/bash
set -eu
: "${PTD_ADMIN_PASSWORD:?Set PTD_ADMIN_PASSWORD before starting the service}"
umask 077
mkdir -p "$HOME/.config/chromium" "$HOME/.ptd/instances"
# Chromium and its native host do not require access to the Web login secret.
env -u PTD_ADMIN_PASSWORD xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' \
  chromium --no-first-run --no-default-browser-check --disable-dev-shm-usage \
  --disable-extensions-except=/opt/ptd/extension --load-extension=/opt/ptd/extension \
  --user-data-dir="$HOME/.config/chromium" about:blank &
browser=$!
node /opt/ptd/web-server/main.mjs &
server=$!
trap 'kill "$server" "$browser" 2>/dev/null || true' EXIT
wait -n "$browser" "$server"
