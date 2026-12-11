#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/brandcitelab}"
DATA_DIR="${DATA_DIR:-${APP_DIR}/data}"
BACKUP_DIR="${BACKUP_DIR:-${APP_DIR}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"

backup_one() {
  local db_file="$1"
  local label="$2"
  if [[ ! -f "$db_file" ]]; then
    return 0
  fi
  local tmp_file="${BACKUP_DIR}/${label}-${STAMP}.db"
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "$db_file" ".backup '${tmp_file}'"
  else
    python3 -c "import sqlite3; s=sqlite3.connect('${db_file}'); d=sqlite3.connect('${tmp_file}'); s.backup(d); d.close(); s.close()"
  fi
  gzip -f "$tmp_file"
  echo "[backup] created ${tmp_file}.gz"
}

backup_one "${DATA_DIR}/brandcitelab.db" "brandcitelab"
backup_one "${DATA_DIR}/analytics.db" "analytics"

find "$BACKUP_DIR" -type f -name "*.db.gz" -mtime +"$RETENTION_DAYS" -delete

if [[ -n "${BACKUP_S3_URI:-}" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$BACKUP_DIR" "$BACKUP_S3_URI" --include "*.db.gz"
  elif command -v aws >/dev/null 2>&1; then
    aws s3 sync "$BACKUP_DIR" "$BACKUP_S3_URI" --exclude "*" --include "*.db.gz"
  fi
fi
