#!/bin/bash
set -eu
: "${PTD_ADMIN_PASSWORD:?Set PTD_ADMIN_PASSWORD before starting the service}"
umask 077
profile="$HOME/.config/chromium"
bash /opt/ptd/prepare-profile.sh "$profile"
# Chromium and its native host do not require access to the Web login secret.
source /opt/ptd/browser-proxy.sh
browser_proxy_args
env -u PTD_ADMIN_PASSWORD xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' \
  chromium --no-first-run --no-default-browser-check --disable-dev-shm-usage \
  --disable-extensions-except=/opt/ptd/extension --load-extension=/opt/ptd/extension \
  --user-data-dir="$profile" "${PTD_BROWSER_PROXY_ARGS[@]}" about:blank &
browser=$!
node /opt/ptd/web-server/main.mjs &
server=$!
trap 'kill "$server" "$browser" 2>/dev/null || true' EXIT
wait -n "$browser" "$server"
