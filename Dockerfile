# SmartShare Classroom web server with a ClamAV virus scanner for uploads.
# Needs about 1.5 GB of memory (ClamAV keeps its signatures in memory): use a Render Standard plan or larger.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends clamav clamav-daemon clamav-freshclam ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /var/run/clamav /var/lib/clamav /var/log/clamav \
 && chown -R node:node /var/run/clamav /var/lib/clamav /var/log/clamav

COPY docker/clamd.conf /etc/clamav/clamd.conf
COPY docker/freshclam.conf /etc/clamav/freshclam.conf

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.js ./
COPY lib ./lib
COPY js ./js
COPY css ./css
COPY assets ./assets
COPY *.html sw.js ./
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh

# Everything (web server, ClamAV and its updater) runs as the unprivileged "node" user; app files stay root-owned (read-only to it).
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENV NODE_ENV=production CLAMD_HOST=127.0.0.1 CLAMD_PORT=3310 REQUIRE_FILE_SCAN=1 PORT=10000
EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
