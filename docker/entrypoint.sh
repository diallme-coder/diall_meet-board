#!/bin/sh
# Start the web server at once; uploads answer "scanner starting" until ClamAV has loaded its signatures.
set -e
(
  freshclam --stdout --quiet || echo "freshclam: first update failed; retrying in the background"
  clamd
  freshclam -d --stdout
) &
exec setpriv --reuid=node --regid=node --init-groups node /app/server.js
