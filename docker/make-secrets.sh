#!/usr/bin/env bash
# Creates the git-ignored deployment secrets in secrets/. An existing file is never overwritten.
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secrets_dir="$root/secrets"

mkdir -p "$secrets_dir/tls"
chmod 700 "$secrets_dir" "$secrets_dir/tls"

write_once() {
  local path="$1" prefix="$2"
  if [[ -e "$path" ]]; then
    echo "kept $path"
    return
  fi
  printf '%s%s\n' "$prefix" "$(openssl rand -hex 32)" >"$path"
  chmod 600 "$path"
  echo "wrote $path"
}

write_once "$secrets_dir/postgres-superuser-password" ""
write_once "$secrets_dir/money-flow-db.env" "PGPASSWORD="
