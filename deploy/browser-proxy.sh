#!/bin/bash
browser_proxy_args() {
  local args
  PTD_BROWSER_PROXY_ARGS=()
  args=$(node /opt/ptd/proxy-args.mjs) || return 1
  if [[ -n "$args" ]]; then
    mapfile -t PTD_BROWSER_PROXY_ARGS <<< "$args"
  fi
}
