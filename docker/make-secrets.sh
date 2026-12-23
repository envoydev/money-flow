#!/usr/bin/env bash
# Adds the missing keys of the home stack to the git-ignored .alfred/.secrets (or
# $MONEY_FLOW_SECRETS_FILE). A key with a value is never changed.
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secrets_file="${MONEY_FLOW_SECRETS_FILE:-$root/.alfred/.secrets}"

mkdir -p "$(dirname "$secrets_file")"
touch "$secrets_file"
chmod 600 "$secrets_file"

value_of() {
  sed -n "s/^$1=//p" "$secrets_file" | head -n 1
}

add_missing() {
  local key="$1" value="$2"
  if [[ -n "$(value_of "$key")" ]]; then
    echo "kept $key"
    return
  fi
  if grep -q "^$key=" "$secrets_file"; then
    echo "$key is in $secrets_file with no value - give it one or delete the line" >&2
    exit 1
  fi
  # A file edited by hand may have no newline at its end.
  if [[ -s "$secrets_file" && -n "$(tail -c 1 "$secrets_file")" ]]; then
    echo >>"$secrets_file"
  fi
  printf '%s=%s\n' "$key" "$value" >>"$secrets_file"
  echo "added $key"
}

add_missing PG_HOST postgres
add_missing PG_PORT 5432
add_missing PG_DATABASE money_flow
add_missing PG_USER money_flow
add_missing PG_PASSWORD "$(openssl rand -hex 32)"
add_missing PG_SUPER_USER_PASSWORD "$(openssl rand -hex 32)"

# The first-start seed (README 'The first start'): added only when MONEY_FLOW_SEED_USERNAME is set.
if [[ -n "${MONEY_FLOW_SEED_USERNAME:-}" ]]; then
  add_missing SEED_USERNAME "$MONEY_FLOW_SEED_USERNAME"
  add_missing SEED_PASSWORD "$(openssl rand -hex 12)"
fi
