#!/bin/bash
# Exports POSTGRES_PASSWORD from the database_env secret, then hands over to the image's entrypoint.
# The image reads a *_FILE secret only when it holds the bare value, and database.env holds two keys.
set -Eeuo pipefail

secret_file=/run/secrets/database_env

if [ ! -r "$secret_file" ]; then
  echo "money-flow entrypoint: cannot read secret file $secret_file" >&2
  exit 1
fi
POSTGRES_PASSWORD="$(sed -n 's/^POSTGRES_PASSWORD=//p' "$secret_file" | head -n 1)"
if [ -z "$POSTGRES_PASSWORD" ]; then
  echo "money-flow entrypoint: no POSTGRES_PASSWORD value in $secret_file" >&2
  exit 1
fi
export POSTGRES_PASSWORD

exec docker-entrypoint.sh "$@"
