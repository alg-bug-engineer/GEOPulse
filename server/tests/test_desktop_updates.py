"""Team update feed, using only generated test keys, tiny fake files and temporary storage."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi.testclient import TestClient
import pytest

SERVER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER))
import app
import desktop_updates as feed
from ops import desktop_release as cli

URL = "/api/v1/desktop-updates/team/darwin/arm64"
LATEST = URL + "/latest"
PACKAGES = URL + "/artifacts/"
COMMAND = [sys.executable, "-B", str(SERVER / "ops" / "desktop_release.py")]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_key(path, key):
    public = key.public_key()
    path.write_bytes(public.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo))
    return digest(public.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo))


def sign(folder, key, body):
    blob = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode() if isinstance(body, dict) else body
    encoded = json.dumps({"payload": base64.b64encode(blob).decode(),
                          "signature": base64.b64encode(key.sign(blob)).decode()}).encode()
    (folder / "manifest.json").write_bytes(encoded)
    return encoded


def candidate(ctx, version="1.5.5", label="release", signed=False):
    path = ctx.tmp / label
    path.mkdir()
    body = dict(schema=1, appId="com.brandcitelab.geopulse.desktop", channel="team", platform="darwin",
                arch="arm64", version=version, publishedAt="2026-12-13T23:59:59.123Z", notes="内部验证", signed=signed,
                files={})
    for ext in ("dmg", "zip"):
        data = f"synthetic bytes {version}-{label}.{ext}".encode()
        (path / f"{digest(data)}.{ext}").write_bytes(data)
        body["files"][ext] = dict(sha256=digest(data), size=len(data))
    sign(path, ctx.key, body)
    return path, body


def package_name(body, ext="dmg"):
    return body["files"][ext]["sha256"] + "." + ext


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    root, pem = tmp_path / "feed", tmp_path / "public.pem"
    monkeypatch.setenv("BCL_DESKTOP_UPDATE_DIR", str(root))
    monkeypatch.delenv("BCL_DESKTOP_UPDATES_PAUSED", raising=False)
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path / "unused.db"))
    monkeypatch.setenv("BCL_ANALYTICS_DB_PATH", str(tmp_path / "unused-analytics.db"))
    key = Ed25519PrivateKey.generate()
    key_id = write_key(pem, key)
    events = []
    monkeypatch.setattr(app, "record_request", lambda **event: events.append(event))
    # Exercise the real app router without starting its database lifespan.
    client = TestClient(app.app)
    headers = {"Authorization": "Bearer " + key_id}
    yield SimpleNamespace(root=root, key=key, pem=pem, key_id=key_id, headers=headers, events=events,
                          tmp=tmp_path, client=client)
    client.close()
    assert not (tmp_path / "unused.db").exists()


def test_bind_once_access_control_and_unpublished(ctx):
    assert ctx.client.get(LATEST).status_code == 401
    assert ctx.client.get(LATEST, headers=ctx.headers).status_code == 204
    assert not cli.run("status", ctx.root)["initialized"]
    assert not ctx.root.exists()
    cli.run("init", ctx.root, ctx.pem)
    assert cli.run("init", ctx.root, ctx.pem)["initialized"]
    other = ctx.tmp / "other.pem"
    other_id = write_key(other, Ed25519PrivateKey.generate())
    with pytest.raises(ValueError):
        cli.run("init", ctx.root, other)
    for path in (LATEST, PACKAGES + "0" * 64 + ".zip"):
        for invalid in ("", "Bearer invalid", "Bearer " + ctx.key_id.upper(), "Bearer " + other_id):
            response = ctx.client.get(path, headers={"Authorization": invalid})
            assert response.status_code == 401
            assert response.headers["cache-control"] == "private, no-store"
            assert ctx.key_id not in response.text and other_id not in response.text
    assert ctx.client.get(LATEST, headers=ctx.headers).status_code == 204
    assert ctx.key_id not in str(ctx.events) and other_id not in str(ctx.events)


def test_publish_envelope_and_conditional_range_downloads(ctx):
    folder, body = candidate(ctx)
    cli.run("init", ctx.root, ctx.pem)
    status = cli.run("publish", ctx.root, folder)
    assert status["version"] == "1.5.5" and status["signed"] is False
    latest = ctx.client.get(LATEST, headers=ctx.headers)
    assert latest.status_code == 200 and latest.content == (folder / "manifest.json").read_bytes()
    assert latest.headers["cache-control"] == "private, no-store"
    assert "authorization" in latest.headers["vary"].lower()
    assert ctx.key_id not in latest.text
    for ext in ("dmg", "zip"):
        name = package_name(body, ext)
        url = PACKAGES + name
        data = (folder / name).read_bytes()
        etag = '"' + digest(data) + '"'
        full = ctx.client.get(url, headers=ctx.headers)
        assert full.status_code == 200 and full.content == data
        assert full.headers["etag"] == etag and full.headers["accept-ranges"] == "bytes"
        assert full.headers["cache-control"] == "private, no-store"
        head = ctx.client.head(url, headers=ctx.headers)
        assert not head.content and head.headers["content-length"] == str(len(data))
        partial = ctx.client.get(url, headers={**ctx.headers, "Range": "bytes=2-7", "If-Range": etag})
        assert partial.status_code == 206 and partial.content == data[2:8]
        assert partial.headers["content-range"] == f"bytes 2-7/{len(data)}"
        assert partial.headers["cache-control"] == "private, no-store"
        complete = ctx.client.get(url, headers={**ctx.headers, "Range": "bytes=2-7", "If-Range": '"old"'})
        assert complete.status_code == 200 and complete.content == data
        assert ctx.client.get(url, headers={**ctx.headers, "If-None-Match": etag}).status_code == 304
        invalid = ctx.client.get(url, headers={**ctx.headers, "Range": "bytes=99999-"})
        assert invalid.status_code == 416 and invalid.headers["cache-control"] == "private, no-store"
    for name in ("current.json", "public-key.pem", package_name(body).upper(), "b" * 64 + ".zip"):
        assert ctx.client.get(PACKAGES + name, headers=ctx.headers).status_code == 404
    assert ctx.key_id not in str(ctx.events)


def test_pause_overrides_and_only_current_version_downloadable(ctx, monkeypatch):
    cli.run("init", ctx.root, ctx.pem)
    old, first = candidate(ctx, "1.9.9")
    cli.run("publish", ctx.root, old)
    assert cli.run("pause", ctx.root)["manualPause"]
    new, second = candidate(ctx, "1.10.0", "next", signed=True)
    assert cli.run("publish", ctx.root, new)["paused"]
    assert ctx.client.get(LATEST, headers=ctx.headers).status_code == 204
    assert ctx.client.get(PACKAGES + package_name(second), headers=ctx.headers).status_code == 404
    monkeypatch.setenv("BCL_DESKTOP_UPDATES_PAUSED", "1")
    status = cli.run("resume", ctx.root)
    assert status["paused"] and status["environmentPause"] and not status["manualPause"]
    assert ctx.client.get(LATEST, headers=ctx.headers).status_code == 204
    monkeypatch.delenv("BCL_DESKTOP_UPDATES_PAUSED")
    assert ctx.client.get(LATEST, headers=ctx.headers).content == (new / "manifest.json").read_bytes()
    assert ctx.client.get(PACKAGES + package_name(second), headers=ctx.headers).status_code == 200
    assert ctx.client.get(PACKAGES + package_name(first), headers=ctx.headers).status_code == 404
    assert (ctx.root / "artifacts" / package_name(first)).exists()
    another, _ = candidate(ctx, "1.10.0", "different")
    for invalid in (new, old, another):
        with pytest.raises(ValueError):
            cli.run("publish", ctx.root, invalid)
    assert cli.run("status", ctx.root)["version"] == "1.10.0"


@pytest.mark.parametrize("missing", [None, "current.json", "releases/1.10.0.json"])
def test_channel_cannot_revert_to_internal_build_after_apple_signing(ctx, missing):
    cli.run("init", ctx.root, ctx.pem)
    internal, _ = candidate(ctx, "1.9.9")
    cli.run("publish", ctx.root, internal)
    native, _ = candidate(ctx, "1.10.0", "native", signed=True)
    cli.run("publish", ctx.root, native)
    if missing:
        (ctx.root / missing).unlink()
    downgrade, body = candidate(ctx, "1.10.1", "downgrade", signed=False)
    with pytest.raises(ValueError, match="requires Apple-signed"):
        cli.run("publish", ctx.root, downgrade)
    assert not (ctx.root / "releases" / "1.10.1.json").exists()
    assert not (ctx.root / "artifacts" / package_name(body)).exists()
    if missing == "current.json":
        assert ctx.client.get(LATEST, headers=ctx.headers).status_code == 204
    else:
        assert ctx.client.get(LATEST, headers=ctx.headers).content == (native / "manifest.json").read_bytes()
    approved, _ = candidate(ctx, "1.10.1", "approved", signed=True)
    assert cli.run("publish", ctx.root, approved)["signed"] is True


@pytest.mark.parametrize("change", [
    {"schema": True}, {"appId": "test"}, {"platform": "linux"}, {"channel": "stable"}, {"arch": "x64"},
    {"version": "1.0"}, {"version": "1.02.3"}, {"version": "1.5.5-beta"}, {"version": "1000000.0.0"},
    {"publishedAt": "2026-12-13T01:02:03Z"}, {"publishedAt": "2026-02-29T01:02:03.400Z"},
    {"publishedAt": "2026-12-13T09:02:03.000+08:00"}, {"notes": "x" * 1001}, {"signed": 1},
    {"extra": "unexpected"}, {"files": {}},
])
def test_invalid_signed_contract_is_not_published(ctx, change):
    cli.run("init", ctx.root, ctx.pem)
    folder, body = candidate(ctx)
    sign(folder, ctx.key, {**body, **change})
    with pytest.raises(ValueError):
        cli.run("publish", ctx.root, folder)
    assert not (ctx.root / "current.json").exists()


def test_reject_wrong_signatures_ambiguous_json_and_invalid_files(ctx):
    cli.run("init", ctx.root, ctx.pem)
    folder, body = candidate(ctx)
    sign(folder, Ed25519PrivateKey.generate(), body)
    with pytest.raises(ValueError):
        cli.run("publish", ctx.root, folder)
    sign(folder, ctx.key, b'{"schema":1,' + json.dumps(body).encode()[1:])
    with pytest.raises(ValueError):
        cli.run("publish", ctx.root, folder)
    for change in (dict(size=0), dict(size=True), dict(size=1073741825), dict(sha256="A" * 64), dict(path="other")):
        invalid = dict(body, files=dict(body["files"], zip={**body["files"]["zip"], **change}))
        sign(folder, ctx.key, invalid)
        with pytest.raises(ValueError):
            cli.run("publish", ctx.root, folder)
    sign(folder, ctx.key, body)
    bad = folder / package_name(body, "zip")
    size = bad.stat().st_size
    for data in (b"short", b"x" * size):
        bad.write_bytes(data)
        with pytest.raises(ValueError):
            cli.run("publish", ctx.root, folder)
    bad.unlink()
    bad.symlink_to(folder / package_name(body, "dmg"))
    with pytest.raises(ValueError):
        cli.run("publish", ctx.root, folder)
    assert not (ctx.root / "current.json").exists() and not list((ctx.root / "artifacts").iterdir())


def test_invalid_live_manifest_and_artifact_fail_closed(ctx):
    cli.run("init", ctx.root, ctx.pem)
    folder, body = candidate(ctx)
    cli.run("publish", ctx.root, folder)
    url = PACKAGES + package_name(body)
    manifest = ctx.root / "current.json"
    manifest.write_bytes(sign(folder, Ed25519PrivateKey.generate(), body))
    for path in (LATEST, url):
        response = ctx.client.get(path, headers=ctx.headers)
        assert response.status_code == 503 and ctx.key_id not in response.text
    manifest.write_bytes(sign(folder, ctx.key, body))
    dest = ctx.root / "artifacts" / package_name(body)
    dest.write_bytes(b"truncated")
    assert ctx.client.get(url, headers=ctx.headers).status_code == 404
    assert ctx.client.get(LATEST, headers=ctx.headers).status_code == 503
    dest.unlink()
    dest.symlink_to(folder / package_name(body))
    assert ctx.client.get(url, headers=ctx.headers).status_code == 404


def test_failed_pointer_switch_preserves_previous_release_and_allows_exact_retry(ctx, monkeypatch):
    cli.run("init", ctx.root, ctx.pem)
    previous, _ = candidate(ctx)
    cli.run("publish", ctx.root, previous)
    current, body = candidate(ctx, "1.6.0", "new")
    original = cli._atomic_write

    def interrupt(dest, data):
        if dest.name == "current.json":
            raise OSError("simulated interruption")
        original(dest, data)

    with monkeypatch.context() as m:
        m.setattr(cli, "_atomic_write", interrupt)
        with pytest.raises(OSError):
            cli.run("publish", ctx.root, current)
    assert ctx.client.get(LATEST, headers=ctx.headers).content == (previous / "manifest.json").read_bytes()
    assert ctx.client.get(PACKAGES + package_name(body), headers=ctx.headers).status_code == 404
    other, _ = candidate(ctx, "1.6.0", "other")
    with pytest.raises(ValueError):
        cli.run("publish", ctx.root, other)
    assert cli.run("publish", ctx.root, current)["version"] == "1.6.0"
    assert ctx.client.get(LATEST, headers=ctx.headers).content == (current / "manifest.json").read_bytes()


def test_cli_lock_serializes_conflicting_publishers(ctx):
    def launch(*args):
        return subprocess.Popen([*COMMAND, *args], cwd=ctx.tmp, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True)

    root = ctx.tmp / "override"
    init = launch("--root", root, "init", ctx.pem)
    assert json.loads(init.communicate(timeout=20)[0])["initialized"]
    assert not ctx.root.exists()
    first, _ = candidate(ctx)
    second, _ = candidate(ctx, label="different")
    processes = [launch("publish", directory, "--root", root) for directory in (first, second)]
    for process in processes:
        out, err = process.communicate(timeout=20)
        assert ctx.key_id not in out + err
    assert sorted(p.returncode for p in processes) == [0, 2]
    winner = first if processes[0].returncode == 0 else second
    assert (root / "current.json").read_bytes() == (winner / "manifest.json").read_bytes()
    for command in ("pause", "resume", "status"):
        result = launch(command, "--root", root)
        assert json.loads(result.communicate(timeout=20)[0])["paused"] == (command == "pause")


@pytest.fixture
def publisher(ctx):
    """Only fake SSH/SCP are reachable through this isolated PATH."""
    import shutil
    tools = ctx.tmp / "tools"
    tools.mkdir()
    for name in ("bash", "node", "dirname", "cp", "rm", "mktemp"):
        target = shutil.which(name)
        if not target:
            pytest.skip(f"{name} is required for the local publication helper")
        (tools / name).symlink_to(target)
    remote = ctx.tmp / "mock server"
    (remote / "ops").mkdir(parents=True)
    (remote / ".venv" / "bin").mkdir(parents=True)
    shutil.copyfile(SERVER / "ops" / "desktop_release.py", remote / "ops" / "desktop_release.py")
    shutil.copyfile(SERVER / "desktop_updates.py", remote / "desktop_updates.py")

    def stub(path, body):
        path.write_text("#!/bin/bash\nset -euo pipefail\n" + body)
        path.chmod(0o700)

    stub(tools / "curl", r"""
[[ "$1" == "-q" && "${!#}" == https://brandcitelab.com/api/v1/desktop-updates/team/darwin/arm64/latest ]]
[[ "$*" != *Authorization* && "$*" != *--location* && "$*" != *--insecure* ]]
[[ "${NO_NETWORK:-}" != 1 ]] || exit 22
echo "${PROBE_HTTP:-401}"
""")

    checks = r"""
[[ " $* " == *" StrictHostKeyChecking=yes "* && " $* " == *" BatchMode=yes "* ]]
if [[ "$1" == "-T" ]]; then shift; fi
while [[ "$1" == "-o" ]]; do shift 2; done
[[ "$1" == "-i" && "$2" == "$SSH_KEY" ]]
shift 2
"""
    stub(tools / "ssh", checks + r"""
[[ "$#" == 2 && "$1" == "test@local.invalid" && "$2" == "bash -s -- "* ]]
echo "ssh" >> "$TRACE"
exec /bin/bash -c "$2"
""")
    stub(tools / "rsync", r"""
[[ "$*" == *"--inplace --partial --checksum"* && "$*" == *"StrictHostKeyChecking=yes"* ]]
shift 6
stage="${!#}"
[[ "$stage" == test@local.invalid:/tmp/geopulse-team.*/ ]]
stage="${stage#*:}"
if [[ "$1" == *.zip && ! -e "$TRACE.partial" ]]; then
    echo "partial" > "$stage/${1##*/}"
    echo "$stage" > "$TRACE.partial"
    exit 12
fi
[[ "${BREAK_RSYNC:-}" != 1 ]] || exit 12
while [[ $# -gt 1 ]]; do cp "$1" "$stage/"; shift; done
""")
    stub(tools / "scp", checks + r"""
[[ "$#" == 5 && "$5" == test@local.invalid:/tmp/geopulse-team.*/ ]]
stage="${5#*:}"
[[ -d "$stage" && ! -L "$stage" && -O "$stage" ]]
echo "$stage" >> "$TRACE"
for f in "$1" "$2" "$3" "$4"; do
    echo "${f##*/}" >> "$TRACE"
    cp "$f" "$stage/"
    if [[ "${BREAK_SCP:-}" == 1 ]]; then exit 17; fi
done
""")
    stub(remote / ".venv" / "bin" / "python", r"""
echo "$5" >> "$TRACE"
exec "$TEST_PYTHON" "$@"
""")
    script = SERVER / "ops" / "publish_desktop.sh"
    keys, builds = ctx.tmp / "test keys", ctx.tmp / "builds"
    keys.mkdir()
    builds.mkdir()
    public = keys / "desktop-update-public.pem"
    public.write_bytes(ctx.pem.read_bytes())
    (keys / "desktop-update-private.pem").write_text("must never transfer")
    identity = ctx.tmp / "dummy-identity"
    identity.touch()
    trace = ctx.tmp / "commands.log"
    source, body = candidate(ctx)
    dest = builds / body["version"]
    source.rename(dest)
    (dest / "unrelated.env").write_text("not part of the signed team release")
    root = ctx.tmp / "private feed"
    env = dict(HOME=str(ctx.tmp), PATH=str(tools), TEST_PYTHON=sys.executable, TRACE=str(trace),
               REMOTE_HOST="test@local.invalid", SSH_KEY=str(identity), REMOTE_DIR=str(remote),
               BCL_DESKTOP_UPDATE_DIR=str(root), GEOPULSE_TEAM_KEY_DIR=str(keys),
               GEOPULSE_TEAM_RELEASE_DIR=str(builds))

    def run(*args, **environment):
        return subprocess.run(["bash", script, *args], env={**env, **environment}, text=True,
                              cwd=ctx.tmp, capture_output=True, timeout=30)
    return SimpleNamespace(run=run, root=root, trace=trace, public=public, dest=dest, body=body)


def test_publisher_dry_run_is_local_only_and_rejects_invalid_input(publisher):
    p = publisher
    for args in (("--dry-run", "1.5.5"), ("1.5.5", "--dry-run")):
        result = p.run(*args, SSH_KEY="missing", NO_NETWORK="1")
        assert result.returncode == 0, result.stderr
        assert "manifest.json" in result.stdout and "desktop-update-public.pem" in result.stdout
        assert package_name(p.body) in result.stdout and package_name(p.body, "zip") in result.stdout
        assert "unrelated.env" not in result.stdout and "desktop-update-private" not in result.stdout
    for key, value in [("BCL_DESKTOP_UPDATE_DIR", "relative"), ("REMOTE_DIR", "/unsafe'path"),
                       ("REMOTE_HOST", "-option"), ("REMOTE_DIR", "/tmp/../other")]:
        assert p.run("1.5.5", **{key: value}).returncode != 0
    assert p.run("1.05.5").returncode != 0
    original = p.public.read_bytes()
    p.public.write_bytes(original + original)
    assert p.run("1.5.5").returncode != 0
    p.public.write_bytes(original)
    artifact = p.dest / package_name(p.body)
    artifact.write_bytes(b"x" * artifact.stat().st_size)
    assert p.run("1.5.5").returncode != 0
    assert not p.trace.exists() and not p.root.exists()


def test_missing_feed_stops_before_ssh_and_probe_does_not_publish(publisher):
    p = publisher
    assert p.run("--probe", SSH_KEY="missing").returncode == 0
    for value in ("404", "301", "200", "204", "500"):
        result = p.run("1.5.5", PROBE_HTTP=value)
        assert result.returncode != 0 and value in result.stderr
    assert p.run("1.5.5", NO_NETWORK="1").returncode != 0
    assert p.run("--probe", "1.5.5").returncode != 0
    assert not p.trace.exists() and not p.root.exists()


def test_publisher_fake_transfer_exact_files_preserves_pause_and_cleans_up(publisher):
    p = publisher
    cli.run("pause", p.root)
    result = p.run("1.5.5")
    assert result.returncode == 0, result.stderr
    calls = p.trace.read_text().splitlines()
    assert calls[2:6] == ["desktop-update-public.pem", "manifest.json", package_name(p.body), package_name(p.body, "zip")]
    assert calls[6:] == ["ssh", "init", "publish", "status", "ssh"]
    assert not Path(calls[1]).exists()
    status = cli.run("status", p.root)
    assert status["version"] == "1.5.5" and status["paused"]
    p.trace.unlink()
    assert p.run("1.5.5").returncode != 0
    assert not Path(p.trace.read_text().splitlines()[1]).exists()


def test_publisher_fake_transfer_interruption_cleans_staging(publisher):
    p = publisher
    result = p.run("1.5.5", BREAK_SCP="1")
    assert result.returncode == 17, result.stderr
    calls = p.trace.read_text().splitlines()
    assert calls[-1] == "ssh" and "init" not in calls
    assert not Path(calls[1]).exists() and not p.root.exists()


def test_public_download_center(ctx, monkeypatch):
    url = "/downloads/brandcitelab-mac.dmg"
    assert ctx.client.get(url).status_code == 404
    assert url not in ctx.client.get("/downloads").text
    folder, body = candidate(ctx)
    cli.run("init", ctx.root, ctx.pem)
    cli.run("publish", ctx.root, folder)
    data = (folder / package_name(body)).read_bytes()
    for page in ("/downloads", "/en/downloads"):
        html = ctx.client.get(page).text
        assert "BrandCiteLab Desktop" in html and "geopulse" not in html.lower()
        assert url + "?version=1.5.5" in html
        assert "Windows" in html and 'class="btn" disabled' in html
        assert '/downloads/brandcitelab-chrome.zip' in html
        assert ctx.key_id not in html and package_name(body, "zip") not in html
        assert digest(data) in html
    assert ctx.client.get(url + "?version=1.5.4").status_code == 404
    assert ctx.client.get(url + "?version=1.5.5").content == data
    legacy = ctx.client.get("/downloads/geopulse-mac.dmg")
    assert legacy.content == data
    assert "BrandCiteLab-Desktop-1.5.5-arm64.dmg" in legacy.headers["content-disposition"]
    assert int(ctx.client.head(url).headers["content-length"]) == len(data)
    part = ctx.client.get(url, headers={"Range": "bytes=1-3"})
    assert part.status_code == 206 and part.content == data[1:4]
    assert ctx.client.get(LATEST).status_code == 401
    assert ctx.client.get(PACKAGES + package_name(body)).status_code == 401
    cli.run("pause", ctx.root)
    assert ctx.client.get(url).status_code == 404
    assert url not in ctx.client.get("/en/downloads").text
    cli.run("resume", ctx.root)
    installed = ctx.root / "artifacts" / package_name(body)
    installed.write_bytes(b"x" * len(data))
    assert ctx.client.get(url).status_code == 404
    installed.write_bytes(data)
    assert ctx.client.get(url).content == data
    (ctx.root / "current.json").write_text("{}")
    assert ctx.client.get(url).status_code == 404
    assert url not in ctx.client.get("/downloads").text


@pytest.mark.parametrize("broken", ["0", "1"])
def test_resumable_publisher_retries_only_staging(publisher, broken):
    p = publisher
    result = p.run("1.5.5", BCL_DESKTOP_RSYNC="1", BREAK_RSYNC=broken)
    assert (result.returncode == 0) == (broken == "0"), result.stderr
    assert "attempt 1/3" in result.stderr
    assert not Path(Path(str(p.trace) + ".partial").read_text().strip()).exists()
    assert p.trace.read_text().splitlines().count("publish") == (1 if broken == "0" else 0)
