#!/bin/bash
# Creates or updates the money_flow role and database. Safe to rerun by hand:
#   docker compose -f compose.db.yaml exec postgres bash /docker-entrypoint-initdb.d/10-money-flow.sh
set -Eeuo pipefail

secret_file=/run/secrets/database_env

if [ ! -r "$secret_file" ]; then
  echo "money-flow init: cannot read secret file $secret_file" >&2
  exit 1
fi
if ! sed -n 's/^APP_DB_PASSWORD=//p' "$secret_file" | grep -q .; then
  echo "money-flow init: no APP_DB_PASSWORD value in $secret_file" >&2
  exit 1
fi

# The password is read inside psql, so it never reaches argv, the environment or a log line.
# \gexec runs the generated SQL because psql variables do not interpolate inside DO $$ blocks.
# The server logs the text of a failing statement, so the session raises that level first.
psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres <<'SQL'
SET log_min_error_statement = panic;
\set app_password `sed -n 's/^APP_DB_PASSWORD=//p' /run/secrets/database_env`
SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'money_flow') AS role_exists \gset
\if :role_exists
  SELECT format('ALTER ROLE money_flow LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_password') \gexec
  \echo money-flow init: role money_flow updated
\else
  SELECT format('CREATE ROLE money_flow LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_password') \gexec
  \echo money-flow init: role money_flow created
\endif
SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'money_flow') AS db_exists \gset
\if :db_exists
  \echo money-flow init: database money_flow exists
\else
  CREATE DATABASE money_flow OWNER money_flow;
  \echo money-flow init: database money_flow created
\endif
REVOKE ALL ON DATABASE money_flow FROM PUBLIC;
SQL
