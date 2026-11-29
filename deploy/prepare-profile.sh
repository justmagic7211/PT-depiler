#!/bin/bash
set -eu
umask 077
profile=${1:?Missing browser profile directory}
mkdir -p -- "$profile" "$HOME/.ptd/instances"

# An unpacked extension keeps its URL between builds. Refresh the service worker
# when its content changes, retaining the previous cache for recovery.
expected=/opt/ptd/extension.sha256
marker="$profile/.ptd-extension.sha256"
if cmp -s -- "$expected" "$marker"; then exit 0; fi
grep -Eq '^[a-f0-9]{64}$' "$expected" || { echo 'Invalid extension digest' >&2; exit 1; }
workers="$profile/Default/Service Worker"
backup="$profile/.ptd-previous-worker-cache"
for dir in "$profile/Default" "$workers" "$backup"; do
  [[ ! -L "$dir" ]] || { echo 'Unexpected symlink in browser profile' >&2; exit 1; }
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
