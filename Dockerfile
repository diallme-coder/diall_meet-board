# SmartShare Classroom web server with a ClamAV virus scanner for uploads.
# Needs about 1.5 GB of memory (ClamAV keeps its signatures in memory): use a Render Standard plan or larger.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends clamav clamav-daemon clamav-freshclam ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /var/run/clamav /var/lib/clamav \
 && chown -R clamav:clamav /var/run/clamav /var/lib/clamav

COPY docker/clamd.conf /etc/clamav/clamd.conf
COPY docker/freshclam.conf /etc/clamav/freshclam.conf

WORKDIR /app
COPY --chown=node:node server.js package.json ./
COPY --chown=node:node lib ./lib
COPY --chown=node:node js ./js
COPY --chown=node:node css ./css
COPY --chown=node:node assets ./assets
COPY --chown=node:node *.html sw.js ./
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh

ENV NODE_ENV=production CLAMD_HOST=127.0.0.1 CLAMD_PORT=3310 REQUIRE_FILE_SCAN=1 PORT=10000
EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
