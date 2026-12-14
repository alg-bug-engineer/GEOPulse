"""Local operations for the team macOS update feed. Supply a public key only.

    python ops/desktop_release.py init /path/to/public-key.pem
    python ops/desktop_release.py publish /path/to/signed-directory
    python ops/desktop_release.py pause
    python ops/desktop_release.py resume
    python ops/desktop_release.py status

Use --root DIR to override BCL_DESKTOP_UPDATE_DIR. The service and the CLI
must use the same private directory. Publishing preserves the pause state.
"""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile

from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktop_updates import VERSION, key_id, paused, public_key, update_root, verified_release


def _sync_directory(directory):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


@contextmanager
def _locked(root):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError("Use a real directory for the update feed")
    fd = os.open(root / ".release.lock", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _atomic_write(destination, content):
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
        staged = Path(temp.name)
        try:
            temp.write(content)
            temp.flush()
            os.fsync(temp.fileno())
            os.replace(staged, destination)
            _sync_directory(destination.parent)
        finally:
            staged.unlink(missing_ok=True)


def _initialize(root, pem):
    key = public_key(pem)
    destination = root / "public-key.pem"
    if destination.exists() or destination.is_symlink():
        if key_id(public_key(destination)) != key_id(key):
            raise ValueError("A different public key is already bound to this feed")
        return
    if (root / "current.json").exists() or (root / "releases").exists():
        raise ValueError("Existing feed is missing its key. Restore the original public key")
    _atomic_write(destination, key.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo))


def _verify(path, package, output=None):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or package.size != info.st_size:
        raise ValueError("Package length or file type does not match the manifest")
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            total += len(chunk)
            if total > package.size:
                raise ValueError("Package size changed during publication")
            digest.update(chunk)
            if output is not None:
                output.write(chunk)
    if total != package.size or digest.hexdigest() != package.sha256:
        raise ValueError("Package SHA-256 or size does not match the signed manifest")


def _version(text):
    return tuple(map(int, text.split(".")))


def _publish(root, directory):
    key = public_key(root / "public-key.pem")
    if not stat.S_ISDIR(directory.lstat().st_mode):
        raise ValueError("Expected a release directory")
    raw, release = verified_release(directory / "manifest.json", key)
    current = root / "current.json"
    incoming = _version(release.version)
    if current.exists() or current.is_symlink():
        _, live = verified_release(current, key)
        if incoming <= _version(live.version):
            raise ValueError("Release version must be strictly greater than the current version")
        if live.signed and not release.signed:
            raise ValueError("This channel requires Apple-signed releases")

    history, artifacts = root / "releases", root / "artifacts"
    for folder in (history, artifacts):
        folder.mkdir(mode=0o700, exist_ok=True)
        if not stat.S_ISDIR(folder.lstat().st_mode):
            raise ValueError("Expected regular release and artifact directories")
    # Keep the high-water mark even if current.json was lost. An interrupted
    # pointer switch can be retried only with the exact same signed manifest.
    record = history / (release.version + ".json")
    for entry in history.glob("*.json"):
        if not re.fullmatch(VERSION, entry.stem):
            continue
        if _version(entry.stem) > incoming:
            raise ValueError("Cannot publish below a previously recorded version")
        # Native clients cannot install internal builds. Enforce the transition
        # even after a lost current.json or a downgrade by an older publisher.
        if not release.signed:
            _, prior = verified_release(entry, key)
            if prior.version != entry.stem:
                raise ValueError("Release history version does not match its filename")
            if prior.signed:
                raise ValueError("This channel requires Apple-signed releases")
    if record.exists() or record.is_symlink():
        if verified_release(record, key)[0] != raw:
            raise ValueError("A different manifest already has this version")

    with tempfile.TemporaryDirectory(dir=artifacts) as temporary:
        for filename, package in release.packages():
            target = artifacts / filename
            if target.exists() or target.is_symlink():
                _verify(directory / filename, package)
                _verify(target, package)
            else:
                with (Path(temporary) / filename).open("xb") as output:
                    _verify(directory / filename, package, output)
                    output.flush()
                    os.fsync(output.fileno())
        for pending in Path(temporary).iterdir():
            os.replace(pending, artifacts / pending.name)
    _sync_directory(artifacts)
    if not record.exists():
        _atomic_write(record, raw)
    _atomic_write(current, raw)


def _status(root):
    initialized = (root / "public-key.pem").exists()
    if initialized:
        key = public_key(root / "public-key.pem")
    release = None
    if (root / "current.json").exists():
        if not initialized:
            raise ValueError("Public key missing")
        _, release = verified_release(root / "current.json", key)
    return dict(initialized=initialized, version=release.version if release else None,
                publishedAt=release.publishedAt if release else None, signed=release.signed if release else None,
                paused=paused(root), manualPause=(root / "paused").exists(),
                environmentPause=os.getenv("BCL_DESKTOP_UPDATES_PAUSED", "").strip() == "1")


def run(command, root, source=None):
    if command == "status":
        return _status(root)
    with _locked(root):
        if command == "init":
            _initialize(root, source)
        elif command == "publish":
            _publish(root, source)
        elif command == "pause":
            _atomic_write(root / "paused", b"paused\n")
        elif command == "resume":
            key = public_key(root / "public-key.pem")
            if (root / "current.json").exists():
                _, release = verified_release(root / "current.json", key)
                for name, package in release.packages():
                    _verify(root / "artifacts" / name, package)
            (root / "paused").unlink(missing_ok=True)
            _sync_directory(root)
        else:
            raise ValueError("Unknown operation")
        return _status(root)


def main():
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--root", type=Path, default=argparse.SUPPRESS, help="Private server update directory")
    parser = argparse.ArgumentParser(description=__doc__, parents=[common], formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", parents=[common]).add_argument("source", type=Path, metavar="PUBLIC-KEY.PEM")
    commands.add_parser("publish", parents=[common]).add_argument("source", type=Path, metavar="DIRECTORY")
    for name in ("pause", "resume", "status"):
        commands.add_parser(name, parents=[common])
    args = parser.parse_args()
    try:
        status = run(args.command, getattr(args, "root", update_root()), getattr(args, "source", None))
    except OSError as exc:
        parser.error(exc.strerror or "Unable to access release files")
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps(status))


if __name__ == "__main__":
    main()
