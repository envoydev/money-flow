#!/usr/bin/env bash
# Creates the git-ignored env files in private/secrets/ (or $MONEY_FLOW_SECRETS): database.env for
# compose.db.yaml and app.env for compose.yaml. An existing file is never overwritten.
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secrets_dir="${MONEY_FLOW_SECRETS:-$root/private/secrets}"

mkdir -p "$secrets_dir/tls"
chmod 700 "$secrets_dir" "$secrets_dir/tls"

database_env="$secrets_dir/database.env"
app_env="$secrets_dir/app.env"
# The single-stack secret files. An initialised volume keeps the passwords it was created with,
# so their values carry over into the new files. A present app.env holds the app password too.
old_superuser="$secrets_dir/postgres-superuser-password"
old_app_env="$secrets_dir/money-flow-db.env"

value_of() {
  sed -n "s/^$2=//p" "$1" 2>/dev/null | head -n 1
}

write_new() {
  local path="$1" text="$2"
  printf '%s' "$text" >"$path"
  chmod 600 "$path"
  echo "wrote $path"
}

if [[ -e "$database_env" ]]; then
  echo "kept $database_env"
else
  superuser=""
  app_password=""
  [[ -r "$old_superuser" ]] && superuser="$(head -n 1 "$old_superuser")"
  if [[ -e "$app_env" ]]; then
    app_password="$(value_of "$app_env" PGPASSWORD)"
    if [[ -z "$app_password" ]]; then
      echo "no PGPASSWORD in $app_env - database.env not written" >&2
      exit 1
    fi
  elif [[ -r "$old_app_env" ]]; then
    app_password="$(value_of "$old_app_env" PGPASSWORD)"
  fi
  [[ -n "$superuser" ]] || superuser="$(openssl rand -hex 32)"
  [[ -n "$app_password" ]] || app_password="$(openssl rand -hex 32)"
  write_new "$database_env" "POSTGRES_PASSWORD=$superuser
APP_DB_PASSWORD=$app_password
"
fi

if [[ -e "$app_env" ]]; then
  echo "kept $app_env"
else
  app_password="$(value_of "$database_env" APP_DB_PASSWORD)"
  if [[ -z "$app_password" ]]; then
    echo "no APP_DB_PASSWORD in $database_env - app.env not written" >&2
    exit 1
  fi
  write_new "$app_env" "PGHOST=postgres
PGPORT=5432
PGDATABASE=money_flow
PGUSER=money_flow
PGPASSWORD=$app_password
"
fi

# The first-start seed (README 'The first start'): written only when MONEY_FLOW_SEED_USERNAME is set.
seed_env="$secrets_dir/seed.env"
if [[ -e "$seed_env" ]]; then
  echo "kept $seed_env"
elif [[ -n "${MONEY_FLOW_SEED_USERNAME:-}" ]]; then
  write_new "$seed_env" "SEED_USERNAME=$MONEY_FLOW_SEED_USERNAME
SEED_PASSWORD=$(openssl rand -hex 12)
"
fi
