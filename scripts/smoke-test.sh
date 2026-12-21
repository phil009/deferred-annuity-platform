#!/usr/bin/env bash
# Checks that a deployment is up, reaches its database, and sends its security headers.
#   scripts/smoke-test.sh https://example.vercel.app
# VERCEL_AUTOMATION_BYPASS_SECRET lets it through Vercel's deployment protection, when set.
set -euo pipefail

url="${1:?Usage: smoke-test.sh <deployment url>}"
headers=()
if [[ -n "${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ]]; then
  headers=(-H "x-vercel-protection-bypass: ${VERCEL_AUTOMATION_BYPASS_SECRET}")
fi

# The health route answers 200 only when the database responds.
body=$(curl --silent --show-error --fail --retry 5 --retry-delay 3 --retry-all-errors --max-time 20 \
  ${headers[@]+"${headers[@]}"} "$url/api/health")
if [[ "$body" != *'"status":"ok"'* ]]; then
  echo "Unexpected health response. Is deployment protection blocking the request?" >&2
  exit 1
fi

# Only present when APP_URL was an https address at build time.
page_headers=$(curl --silent --show-error --fail --max-time 20 --dump-header - --output /dev/null \
  ${headers[@]+"${headers[@]}"} "$url/")
if ! grep -qi '^content-security-policy:.*upgrade-insecure-requests' <<<"$page_headers"; then
  echo "The Content-Security-Policy header is missing or incomplete. Is APP_URL set to an https address?" >&2
  exit 1
fi

echo "Healthy: $url"
