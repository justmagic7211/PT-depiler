#!/bin/bash
set -eu
: "${PTD_ADMIN_PASSWORD:?Set the Web administrator password}"
: "${PASSWORD:?Set the HTTPS desktop password}"
export CUSTOM_USER="${CUSTOM_USER:-admin}"

# Selkies keeps a user's existing compositor autostart on subsequent boots.
if [[ "${PIXELFLUX_WAYLAND:-}" == true ]]; then
  session=labwc
  default=/defaults/autostart_wayland
else
  session=openbox
  default=/defaults/autostart
fi
saved="/config/.config/$session/autostart"
if [[ -f "$saved" ]] && ! cmp -s "$saved" "$default"; then
  echo "Using saved $session autostart. Keep microsoft-edge in the foreground so the desktop can restart it." >&2
fi
exec /init "$@"
