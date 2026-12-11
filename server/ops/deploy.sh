#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
SSH_KEY="${SSH_KEY:-${ROOT_DIR}/.secrets/tencentgeo.pem}"
REMOTE_HOST="${REMOTE_HOST:-ubuntu@43.160.211.17}"
REMOTE_DIR="${REMOTE_DIR:-/opt/brandcitelab}"

if [[ ! -f "$SSH_KEY" ]]; then
  echo "SSH key not found: $SSH_KEY" >&2
  exit 1
fi

python3 "${ROOT_DIR}/server/ops/build_english.py"
python3 "${ROOT_DIR}/server/ops/build_extension.py"

echo "Syncing server/ -> ${REMOTE_HOST}:${REMOTE_DIR}..."
rsync -avz --delete \
  --exclude ".venv/" \
  --exclude "data/" \
  --exclude "backups/" \
  --exclude "tests/" \
  --exclude "__pycache__/" \
  --exclude ".env" \
  -e "ssh -i ${SSH_KEY}" \
  "${ROOT_DIR}/server/" "${REMOTE_HOST}:${REMOTE_DIR}/"

ssh -i "$SSH_KEY" "$REMOTE_HOST" bash -s <<'EOF'
set -euo pipefail
cd /opt/brandcitelab
if [[ ! -d .venv ]]; then
  python3 -m venv .venv
fi
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
chmod +x ops/backup_sqlite.sh ops/parse_caddy_logs.py

sudo mkdir -p /var/log/caddy
sudo chown -R caddy:caddy /var/log/caddy || true
sudo cp Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy

sudo cp brandcitelab.service /etc/systemd/system/brandcitelab.service
sudo cp ops/brandcitelab-backup.service /etc/systemd/system/
sudo cp ops/brandcitelab-backup.timer /etc/systemd/system/
sudo cp ops/brandcitelab-telemetry.service /etc/systemd/system/
sudo cp ops/brandcitelab-telemetry.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now brandcitelab.service brandcitelab-backup.timer brandcitelab-telemetry.timer
sudo systemctl restart brandcitelab.service
EOF

echo "Deployment complete!"
