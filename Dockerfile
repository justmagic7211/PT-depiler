FROM rust:1-trixie AS native
WORKDIR /src
ARG PTD_CLI_REV=5e5cc1f6cdbe94d8ae3f743555c9e13870acffca
RUN git init . && git remote add origin https://github.com/justmagic7211/ptd-cli.git \
    && git fetch --depth 1 origin "$PTD_CLI_REV" && git checkout --detach FETCH_HEAD \
    && test "$(git rev-parse HEAD)" = "$PTD_CLI_REV" \
    && cargo test --locked && cargo build --release --locked --bin ptd-host

FROM node:26-trixie AS build
WORKDIR /src
ENV HUSKY=0
RUN npm install -g pnpm@12.18.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build:bridge && pnpm build:web && pnpm test:web

FROM node:26-trixie-slim AS assets
WORKDIR /opt/ptd
COPY --from=native /src/target/release/ptd-host /usr/local/bin/ptd-host
COPY --from=build /src/dist-bridge-host.json ./native-host.json
COPY --from=build /src/dist-bridge ./extension
# Hash the installed paths and their contents in a stable order, including lazy chunks
# and assets. The manifest version alone can stay constant between local builds.
RUN bash -euo pipefail -c 'cd /opt/ptd/extension; find -L . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum --zero -- | sha256sum | cut -d " " -f 1 > /opt/ptd/extension.sha256'
COPY --from=build /src/dist-web ./dist-web
COPY web-server ./web-server
COPY LICENSE deploy/prepare-profile.sh deploy/browser-proxy.sh deploy/proxy-args.mjs ./
RUN node -e "const fs=require('node:fs'), origin=require('./native-host.json').allowed_origins[0], page=require('./extension/manifest.json').options_ui.page; fs.accessSync('extension/'+page); fs.writeFileSync('extension-options.url',new URL(page,origin).href+'\n')"

# Official linux/amd64 build 158.0.4370.45-1-ls219 (2026-11-26).
FROM lscr.io/linuxserver/msedge@sha256:9d13447e006c574c89d7638166451f6e57f62dff21505d66e56d2305a2cc6ba1 AS edge
WORKDIR /opt/ptd
COPY --from=assets /opt/ptd ./
COPY --from=assets /usr/local/bin/node /usr/local/bin/ptd-node
COPY --from=assets /usr/local/bin/ptd-host /usr/local/bin/ptd-host
COPY deploy/edge ./edge
RUN install -Dm644 native-host.json /etc/opt/edge/native-messaging-hosts/com.ptd.native.json \
    && test -x /usr/bin/microsoft-edge-real && test -x /init \
    && test -f /defaults/autostart && test -f /defaults/autostart_wayland \
    && chmod 755 edge/*.sh \
    && install -m755 edge/launch-edge.sh /usr/bin/microsoft-edge \
    && install -Dm755 edge/web-service.sh /etc/s6-overlay/s6-rc.d/svc-ptd-web/run \
    && echo longrun > /etc/s6-overlay/s6-rc.d/svc-ptd-web/type \
    && mkdir /etc/s6-overlay/s6-rc.d/svc-ptd-web/dependencies.d \
    && touch /etc/s6-overlay/s6-rc.d/svc-ptd-web/dependencies.d/init-services \
             /etc/s6-overlay/s6-rc.d/user/contents.d/svc-ptd-web \
    && mkdir -p /opt/ptd/bin && ln -s /usr/local/bin/ptd-node /opt/ptd/bin/node \
    && /usr/local/bin/ptd-node --version
ENV NODE_ENV=production PTD_BIND=0.0.0.0 PORT=8080 HARDEN_DESKTOP=true RESTART_APP=true
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["ptd-node","-e","fetch('http://127.0.0.1:8080/api/session').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/opt/ptd/edge/entrypoint.sh"]

# Keep the original headless Chromium deployment as the default build target.
FROM assets AS chromium
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium chromium-sandbox xvfb xauth tini ca-certificates fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && install -Dm644 native-host.json /etc/chromium/native-messaging-hosts/com.ptd.native.json
COPY deploy/start-container.sh ./
RUN install -d -o node -g node -m 700 /home/node/.config/chromium
ENV NODE_ENV=production PTD_BIND=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node","-e","fetch('http://127.0.0.1:8080/api/session').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini","-g","--","/bin/bash","/opt/ptd/start-container.sh"]
