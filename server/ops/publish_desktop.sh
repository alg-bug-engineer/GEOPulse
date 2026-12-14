#!/usr/bin/env bash
# Publish only a pre-built, signed team directory. This never builds or deploys the server.
set -euo pipefail

usage() {
  echo "Usage: bash server/ops/publish_desktop.sh --probe | [--dry-run] x.y.z" >&2
  exit 2
}

# Same fixed origin as the packaged client. Do not send a channel fingerprint,
# SSH key, session, cookies or version during this anonymous routing check.
probe_endpoint() {
  local http_code
  http_code="$(curl -q --silent --show-error --connect-timeout 5 --max-time 15 \
    --header 'Cache-Control: no-cache' --output /dev/null --write-out '%{http_code}' \
    https://brandcitelab.com/api/v1/desktop-updates/team/darwin/arm64/latest)" || {
      echo '更新服务连接失败，请检查网络和 HTTPS 代理。未上传。' >&2
      return 1
    }
  if [[ "$http_code" != 401 ]]; then
    echo "更新接口未就绪，匿名请求返回 HTTP ${http_code}，预期 401。请核对 FastAPI 路由和代理。未上传。" >&2
    return 1
  fi
  echo '更新接口匿名访问返回 401。仍需核对目标通道版本和暂停状态。'
}

if [[ "$#" == 1 && "$1" == --probe ]]; then
  probe_endpoint
  exit 0
fi
version=''
dry_run=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) [[ "$dry_run" == 0 ]] || usage; dry_run=1 ;;
    *) [[ -z "$version" && "$arg" =~ ^(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5})){2}$ ]] || usage
       version="$arg" ;;
  esac
done
[[ -n "$version" ]] || usage

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd -P)"
SSH_KEY="${SSH_KEY:-${ROOT_DIR}/.secrets/tencentgeo.pem}"
REMOTE_HOST="${REMOTE_HOST:-ubuntu@43.160.211.17}"
REMOTE_DIR="${REMOTE_DIR:-/opt/brandcitelab}"
UPDATE_DIR="${BCL_DESKTOP_UPDATE_DIR:-}"
KEY_DIR="${GEOPULSE_TEAM_KEY_DIR:-${HOME}/.config/geopulse/team-release}"
RELEASE_DIR="${GEOPULSE_TEAM_RELEASE_DIR:-${ROOT_DIR}/desktop/release/team}"
case "$KEY_DIR" in /*) ;; *) KEY_DIR="$PWD/$KEY_DIR" ;; esac
case "$RELEASE_DIR" in /*) ;; *) RELEASE_DIR="$PWD/$RELEASE_DIR" ;; esac
folder="$RELEASE_DIR/$version"
public="$KEY_DIR/desktop-update-public.pem"

# The only interpolated remote arguments are single-quoted absolute paths.
remote_path() {
  [[ "$1" == /* && "$1" != "/" && "$1" != *"'"* && "$1" != *$'\n'* && "$1" != *$'\r'* && "/$1/" != */../* ]]
}
if [[ ! "$REMOTE_HOST" =~ ^([a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] ||
   ! remote_path "$REMOTE_DIR" || { [[ -n "$UPDATE_DIR" ]] && ! remote_path "$UPDATE_DIR"; }; then
  echo "Invalid remote host or directory. Use absolute remote paths." >&2
  exit 2
fi

# Validate the exact input files before any network activity. No key directory
# enumeration, recursive transfers, local private key access or builds.
verified_files() {
  node --input-type=module - "$folder" "$public" "$version" <<'NODE'
import { createHash, createPublicKey, verify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
const [folder, publicFile, version] = process.argv.slice(2)
function check(ok) { if (!ok) throw Error() }
function regular(file, limit) {
  const s = fs.lstatSync(file)
  check(s.isFile() && s.nlink === 1 && s.size > 0 && s.size <= limit)
  return s.size
}
function exact(obj, fields) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === fields.length && fields.every(k => Object.hasOwn(obj,k)))
}
function parse(bytes) {
  const raw = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes)
  let fields = 0
  const result = JSON.parse(raw, (_, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) fields += Object.keys(value).length
    return value
  })
  check((raw.replace(/"(?:\\.|[^"\\])*"/g, '').match(/:/g) || []).length === fields)
  return result
}
function decode(text) {
  check(typeof text === 'string')
  const bytes = Buffer.from(text, 'base64')
  check(bytes.toString('base64') === text)
  return bytes
}
try {
  check(fs.lstatSync(folder).isDirectory() && fs.lstatSync(path.dirname(publicFile)).isDirectory())
  regular(publicFile, 4096)
  const pem = fs.readFileSync(publicFile, 'utf8').trim().replaceAll('\r\n','\n')
  check(pem.startsWith('-----BEGIN PUBLIC KEY-----\n'))
  const key = createPublicKey(pem)
  check(key.asymmetricKeyType === 'ed25519' && key.export({type:'spki', format:'pem'}).trim() === pem)
  const manifest = path.join(folder, 'manifest.json')
  regular(manifest, 32768)
  const envelope = parse(fs.readFileSync(manifest))
  exact(envelope, ['payload','signature'])
  const payload = decode(envelope.payload)
  check(verify(null, payload, key, decode(envelope.signature)))
  const data = parse(payload)
  exact(data, ['schema','appId','channel','platform','arch','version','publishedAt','notes','signed','files'])
  check(data.schema === 1 && data.appId === 'com.brandcitelab.geopulse.desktop' && data.version === version &&
    data.channel === 'team' && data.platform === 'darwin' && data.arch === 'arm64' &&
    typeof data.signed === 'boolean' && typeof data.notes === 'string' && Array.from(data.notes).length <= 1000 &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(data.publishedAt) && !data.publishedAt.startsWith('0000') &&
    new Date(data.publishedAt).toISOString() === data.publishedAt)
  exact(data.files, ['dmg', 'zip'])
  const files = []
  for (const ext of ['dmg','zip']) {
    const artifact = data.files[ext]
    exact(artifact, ['sha256','size'])
    const {sha256,size} = artifact
    check(typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256))
    const name = sha256 + '.' + ext
    const file = path.join(folder, name)
    check(regular(file, 1024 ** 3) === size)
    const hash = createHash('sha256')
    for await (const bytes of fs.createReadStream(file)) hash.update(bytes)
    check(hash.digest('hex') === sha256)
    files.push(name)
  }
  console.log(files.join(' '))
} catch {
  console.error('Check the team public key, signed manifest, version and both package files.')
  process.exitCode = 1
}
NODE
}
names="$(verified_files)"
read -r dmg zip <<< "$names"
[[ "$dmg" =~ ^[0-9a-f]{64}\.dmg$ && "$zip" =~ ^[0-9a-f]{64}\.zip$ ]] || exit 1
printf 'Team %s -> %s (%s)\n' "$version" "$REMOTE_HOST" "${UPDATE_DIR:-$REMOTE_DIR/data/desktop-updates}"
printf '  %s\n' desktop-update-public.pem manifest.json "$dmg" "$zip"
echo 'Remote actions: init, publish, status. Pause state stays unchanged.'
if [[ "$dry_run" == 1 ]]; then
  echo "Dry run complete. No connection made."
  exit 0
fi

[[ -f "$SSH_KEY" ]] || { echo "SSH identity file not found." >&2; exit 1; }
probe_endpoint
options=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes
         -o ForwardAgent=no -o ClearAllForwardings=yes -o ConnectTimeout=15 -i "$SSH_KEY")
remote() {
  ssh -T "${options[@]}" "$REMOTE_HOST" "$@"
}

remote_stage() {
  remote "bash -s -- '$REMOTE_DIR'" <<'REMOTE'
set -euo pipefail
cd -- "$1"
[[ -x .venv/bin/python && -f ops/desktop_release.py && -f desktop_updates.py ]] ||
  { echo 'The server update CLI is not installed.' >&2; exit 1; }
umask 077
mktemp -d /tmp/geopulse-team.XXXXXXXXXXXX
REMOTE
}
stage="$(remote_stage)"
[[ "$stage" =~ ^/tmp/geopulse-team\.[a-zA-Z0-9]{12}$ ]] ||
  { echo "Unexpected remote staging directory." >&2; exit 1; }

# Also clean up if transfer or verification fails before the remote CLI returns.
cleanup() {
  local status=$?
  trap - EXIT
  if ! remote "bash -s -- '$stage'" <<'REMOTE'
set -euo pipefail
[[ "$1" =~ ^/tmp/geopulse-team\.[a-zA-Z0-9]{12}$ && -d "$1" && ! -L "$1" && -O "$1" ]] || exit 1
rm -rf -- "$1"
REMOTE
  then
    echo "Could not clean up remote staging directory $stage" >&2
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
if [[ "${BCL_DESKTOP_RSYNC:-0}" == 1 ]]; then
  # Restrict -e to single-word options even with macOS openrsync.
  [[ "$SSH_KEY" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Use an absolute SSH key path without spaces for rsync.' >&2; exit 2; }
  printf -v transport '%s ' ssh "${options[@]}" -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o IPQoS=none
  # Only the private staging directory may contain partial files. Never retry the publish step.
  transfer() {
    local attempt
    for attempt in 1 2 3; do
      if rsync --inplace --partial --checksum --timeout=120 -e "$transport" "$@" "$REMOTE_HOST:$stage/"; then
        return 0
      fi
      echo "Staging transfer failed (attempt $attempt/3): ${1##*/}" >&2
    done
    return 1
  }
  transfer "$folder/$dmg" "$public" "$folder/manifest.json" &
  first=$!
  transfer "$folder/$zip" &
  second=$!
  failed=0
  wait "$first" || failed=1
  wait "$second" || failed=1
  [[ "$failed" == 0 ]] || exit 1
else
  scp "${options[@]}" "$public" "$folder/manifest.json" "$folder/$dmg" "$folder/$zip" "$REMOTE_HOST:$stage/"
fi
remote "bash -s -- '$REMOTE_DIR' '$UPDATE_DIR' '$stage'" <<'REMOTE'
set -euo pipefail
cd -- "$1"
[[ "$3" =~ ^/tmp/geopulse-team\.[a-zA-Z0-9]{12}$ && -d "$3" && ! -L "$3" && -O "$3" ]] || exit 1
cli=(.venv/bin/python -B ops/desktop_release.py)
if [[ -n "$2" ]]; then cli+=(--root "$2"); fi
"${cli[@]}" init "$3/desktop-update-public.pem"
"${cli[@]}" publish "$3"
"${cli[@]}" status
REMOTE
