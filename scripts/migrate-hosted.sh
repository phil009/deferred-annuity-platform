#!/usr/bin/env bash
# Applies pending migrations to the hosted database. Run it before merging a change that adds one:
# Vercel deploys main but does not migrate.
#   pnpm db:deploy:hosted            # reads .env.hosted
#   pnpm db:deploy:hosted other.env
# The file needs DATABASE_URL (Supabase's session pooler, port 5432, nothing after the database name)
# and DATABASE_CA_CERT (the certificate's path, or its contents).
set -euo pipefail

file="${1:-.env.hosted}"
[[ -f "$file" ]] || { echo "No $file. See docs/deployment.md." >&2; exit 1; }

# Read single keys rather than sourcing the file: values may contain characters the shell would interpret.
read_key() { grep -E "^$1=" "$file" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -E 's/^"(.*)"$/\1/'; }

url=$(read_key DATABASE_URL)
cert=$(read_key DATABASE_CA_CERT)
[[ -n "$url" && -n "$cert" ]] || { echo "$file must set DATABASE_URL and DATABASE_CA_CERT." >&2; exit 1; }
[[ "$url" != *"?"* ]] || { echo "DATABASE_URL must end at the database name." >&2; exit 1; }

if [[ ! -f "$cert" ]]; then
  tmp=$(mktemp)
  trap 'rm -f "$tmp"' EXIT
  printf '%s\n' "$cert" >"$tmp"
  cert="$tmp"
fi

# Prisma's migration engine checks the server's certificate only with these options; it ignores
# sslmode=verify-full.
DATABASE_URL="$url?sslmode=require&sslaccept=strict&sslcert=$cert" pnpm exec prisma migrate deploy
