#!/usr/bin/with-contenv bash
set -eu
umask 077
export HOME=/config
unset PASSWORD
exec s6-setuidgid abc /usr/local/bin/ptd-node /opt/ptd/web-server/main.mjs
