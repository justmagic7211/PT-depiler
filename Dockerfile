FROM rust:1-trixie AS native
WORKDIR /src
ARG PTD_CLI_REV=ccf4bee07402a1b11a9a7ba9b93a2f7e7151680b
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

FROM node:26-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium chromium-sandbox xvfb xauth tini ca-certificates fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/ptd
COPY --from=native /src/target/release/ptd-host /usr/local/bin/ptd-host
COPY --from=build /src/dist-bridge-host.json /etc/chromium/native-messaging-hosts/com.ptd.native.json
COPY --from=build /src/dist-bridge ./extension
# Hash the installed paths and their contents in a stable order, including lazy chunks
# and assets. The manifest version alone can stay constant between local builds.
RUN bash -euo pipefail -c 'cd /opt/ptd/extension; find -L . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum --zero -- | sha256sum | cut -d " " -f 1 > /opt/ptd/extension.sha256'
COPY --from=build /src/dist-web ./dist-web
COPY web-server ./web-server
COPY LICENSE deploy/start-container.sh ./
RUN install -d -o node -g node -m 700 /home/node/.config/chromium
ENV NODE_ENV=production PTD_BIND=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node","-e","fetch('http://127.0.0.1:8080/api/session').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini","-g","--","/bin/bash","/opt/ptd/start-container.sh"]
