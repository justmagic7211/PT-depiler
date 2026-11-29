#!/bin/bash
set -eu
umask 077
unset PTD_ADMIN_PASSWORD PASSWORD
export PATH="/opt/ptd/bin:$PATH"
profile="$HOME/.config/microsoft-edge"

# Browser links and desktop relaunches reuse the existing profile. Only clean
# stale process locks when the previous Edge is no longer running.
if ! pgrep -x -u "$(id -u)" msedge >/dev/null; then
  bash /opt/ptd/prepare-profile.sh "$profile"
  rm -f -- "$profile/SingletonLock" "$profile/SingletonCookie" "$profile/SingletonSocket"
fi
source /opt/ptd/browser-proxy.sh
browser_proxy_args
args=(--no-first-run --no-default-browser-check --password-store=basic
  --disable-extensions-except=/opt/ptd/extension --load-extension=/opt/ptd/extension
  "--user-data-dir=$profile")
if [[ "${PIXELFLUX_WAYLAND:-}" == true ]]; then args+=(--ozone-platform=wayland); fi
if [[ "${PELORUS:-}" == true ]]; then args+=(--force-renderer-accessibility); fi

# The default desktop opens the options page from the actual extension build.
# Explicit URLs from the user's launch configuration or desktop links still work.
open_options=true
for arg in "$@"; do
  if [[ "$arg" != -* ]]; then open_options=false; break; fi
done
if $open_options; then set -- "$@" "$(< /opt/ptd/extension-options.url)"; fi
exec /usr/bin/microsoft-edge-real "${args[@]}" "${PTD_BROWSER_PROXY_ARGS[@]}" "$@"
