#!/usr/bin/env bash
# Build and (re)start Keri + Attendee. Safe to run from cron for weekly updates.
#   ./update.sh        pull Keri, fetch pinned Attendee, rebuild, restart
#   ./update.sh keys   print fresh DJANGO_SECRET_KEY / CREDENTIALS_ENCRYPTION_KEY for .env
set -euo pipefail
cd "$(dirname "$0")"

# Pinned upstream Attendee commit (2026-10-22). Bump deliberately: Meet/Teams UI fixes land upstream,
# but our ARM Dockerfile must still build against it.
ATTENDEE_REF="${ATTENDEE_REF:-94976b9dca695a0dae82d8d2a79b53d24052fe42}"

if [[ "${1:-}" == "keys" ]]; then
  python3 - <<'PY'
import base64, os, secrets
print("DJANGO_SECRET_KEY=" + secrets.token_urlsafe(50))
print("CREDENTIALS_ENCRYPTION_KEY=" + base64.urlsafe_b64encode(os.urandom(32)).decode())
PY
  exit 0
fi

[[ -f .env ]] || { echo "deploy/.env missing: cp .env.example .env and fill it in"; exit 1; }

git -C .. pull --ff-only || echo "warning: could not pull Keri, building current checkout"

if [[ ! -d attendee-src/.git ]]; then
  git clone https://github.com/attendee-labs/attendee attendee-src
fi
git -C attendee-src fetch --depth 1 origin "$ATTENDEE_REF"
git -C attendee-src checkout --force FETCH_HEAD

docker compose build
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps
