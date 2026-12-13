#!/usr/bin/env bash
set -euo pipefail

: "${ASTRA_STORAGE_SERVICE:?Set ASTRA_STORAGE_SERVICE in the environment file}"
: "${ASTRA_STORAGE_DATA_DIR:?Set ASTRA_STORAGE_DATA_DIR in the environment file}"
: "${ASTRA_STORAGE_BACKUP_DIR:?Set ASTRA_STORAGE_BACKUP_DIR in the environment file}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
NODE_BIN="${NODE_BIN:-node}"
RETENTION_DAYS="${ASTRA_STORAGE_BACKUP_RETENTION_DAYS:-14}"
if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || (( RETENTION_DAYS < 1 )); then
  echo "ASTRA_STORAGE_BACKUP_RETENTION_DAYS must be a positive integer." >&2
  exit 2
fi

was_active=0
restart_storage() {
  if (( was_active )); then
    systemctl start "$ASTRA_STORAGE_SERVICE"
  fi
}
trap restart_storage EXIT

if systemctl is-active --quiet "$ASTRA_STORAGE_SERVICE"; then
  was_active=1
  systemctl stop "$ASTRA_STORAGE_SERVICE"
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
destination="$ASTRA_STORAGE_BACKUP_DIR/astra-storage-$stamp"
mkdir -p -- "$ASTRA_STORAGE_BACKUP_DIR"
"$NODE_BIN" "$SCRIPT_DIR/backup.mjs" verify "$ASTRA_STORAGE_DATA_DIR"
"$NODE_BIN" "$SCRIPT_DIR/backup.mjs" backup "$ASTRA_STORAGE_DATA_DIR" "$destination"
find "$ASTRA_STORAGE_BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d \
  -name 'astra-storage-*' -mtime "+$RETENTION_DAYS" -exec rm -rf -- {} +
echo "ASTRA storage backup created: $destination"
