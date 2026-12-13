#!/usr/bin/env bash
# Start and stop the staging environment around a working session.
#
#   ./scripts/staging.sh up       bring both staging apps back (about a minute, then ~20s JVM start)
#   ./scripts/staging.sh down     stop them: no machines, nothing running, nothing billed for compute
#   ./scripts/staging.sh status   what is running, and whether the site answers
#
# `down` removes the machines rather than suspending them. A suspended machine wakes on any
# request — a crawler, a link preview — and runs until it idles out again; with no machine
# there is nothing to wake. `up` recreates them from the last deployed release, so secrets,
# the Tigris bucket, the Flycast address and the Neon staging branch are all untouched.
#
# Deploying new code is still `flyctl deploy --config fly.staging.toml` in backend/ and
# frontend/ (or the staging job in CI); a deploy on a stopped app starts it again.
set -euo pipefail

API=shivadri-staging-api
WEB=shivadri-staging
SITE=https://shivadri-staging.fly.dev

machines() {
  fly machines list -a "$1" --json 2>/dev/null \
    | python3 -c 'import sys,json; print(" ".join(m["state"] for m in json.load(sys.stdin)) or "none")'
}

status() {
  echo "api  ($API): $(machines "$API")"
  echo "web  ($WEB): $(machines "$WEB")"
}

case "${1:-status}" in
  up)
    # The API first: the site proxies to it, and a site with no API behind it is a 502.
    fly scale count 1 -a "$API" --yes
    fly scale count 1 -a "$WEB" --yes
    echo "Waiting for the API to answer (the JVM takes ~20-40s)..."
    for _ in $(seq 1 30); do
      if curl -s -m 10 -o /dev/null -w '%{http_code}' "https://$API.fly.dev/actuator/health" | grep -q 200; then
        echo "Staging is up: $SITE"
        exit 0
      fi
      sleep 5
    done
    echo "The API did not answer in time — check: fly logs -a $API" >&2
    exit 1
    ;;
  down)
    fly scale count 0 -a "$WEB" --yes
    fly scale count 0 -a "$API" --yes
    status
    echo "Staging is stopped. Bring it back with: ./scripts/staging.sh up"
    ;;
  status)
    status
    code=$(curl -s -m 15 -o /dev/null -w '%{http_code}' "$SITE/" || true)
    echo "site $SITE -> HTTP ${code:-none}"
    ;;
  *)
    echo "usage: $0 up | down | status" >&2
    exit 2
    ;;
esac
