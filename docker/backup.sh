#!/usr/bin/env bash
# Saves one checked dump of the home database a day in private/secrets/backups/daily/ (or $MONEY_FLOW_SECRETS/backups/daily/).
# Usage: docker/backup.sh             one backup now
#        docker/backup.sh --schedule  one backup each day at 13:00, through launchd
#        docker/backup.sh --stop      no more daily backups; the saved ones stay
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
backup_dir="${MONEY_FLOW_SECRETS:-$root/private/secrets}/backups/daily"
keep_days=30
label="local.money-flow.backup"
plist="$HOME/Library/LaunchAgents/$label.plist"

postgres() {
  docker compose -f "$root/compose.db.yaml" exec -T postgres "$@"
}

schedule() {
  mkdir -p "$backup_dir" "$(dirname "$plist")"
  rm -f "$plist"
  plutil -create xml1 "$plist"
  plutil -insert Label -string "$label" "$plist"
  plutil -insert ProgramArguments -json '[]' "$plist"
  plutil -insert ProgramArguments.0 -string /bin/bash "$plist"
  plutil -insert ProgramArguments.1 -string "$root/docker/backup.sh" "$plist"
  plutil -insert EnvironmentVariables -json '{}' "$plist"
  plutil -insert EnvironmentVariables.PATH -string "$(dirname "$(command -v docker)"):/usr/bin:/bin:/usr/sbin:/sbin" "$plist"
  if [[ -n "${MONEY_FLOW_SECRETS:-}" ]]; then
    plutil -insert EnvironmentVariables.MONEY_FLOW_SECRETS -string "$MONEY_FLOW_SECRETS" "$plist"
  fi
  plutil -insert StartCalendarInterval -json '{"Hour":13,"Minute":0}' "$plist"
  plutil -insert StandardOutPath -string "$backup_dir/backup.log" "$plist"
  plutil -insert StandardErrorPath -string "$backup_dir/backup.log" "$plist"
  launchctl bootout "gui/$UID/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$UID" "$plist"
  echo "scheduled: each day at 13:00, or when the Mac wakes after it"
}

stop() {
  launchctl bootout "gui/$UID/$label" 2>/dev/null || true
  rm -f "$plist"
  echo "stopped: the saved backups stay in $backup_dir"
}

finish() {
  local status=$?
  rm -f "$new_dump"
  if ((status == 0)); then return; fi
  echo "$(date '+%F %T') FAILED: no backup was saved" >&2
  osascript -e 'display notification "The daily backup was not saved. Is Docker running?" with title "Money Flow"' >/dev/null 2>&1 || true
}

backup() {
  local dump tables
  mkdir -p "$backup_dir"
  new_dump="$(mktemp "$backup_dir/.new.XXXXXX")"
  trap finish EXIT

  postgres pg_dump -U postgres -Fc money_flow >"$new_dump"
  tables="$(postgres pg_restore --list <"$new_dump" | grep -c 'TABLE DATA')"
  # Reads every row of the dump, so a damaged one never replaces a good one.
  postgres pg_restore -f /dev/null <"$new_dump"

  dump="$backup_dir/money_flow-$(date +%F).dump"
  mv "$new_dump" "$dump"
  find "$backup_dir" -maxdepth 1 -type f -name 'money_flow-????-??-??.dump' -mtime "+$keep_days" -delete
  echo "$(date '+%F %T') saved $(basename "$dump"): $tables tables, $(find "$backup_dir" -maxdepth 1 -name 'money_flow-*.dump' | wc -l | tr -d ' ') backups kept"
}

case "${1:-}" in
  "") backup ;;
  --schedule) schedule ;;
  --stop) stop ;;
  *) echo "usage: docker/backup.sh [--schedule | --stop]" >&2; exit 2 ;;
esac
