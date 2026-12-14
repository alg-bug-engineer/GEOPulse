"""Read the current signed desktop release. No private keys, user sessions or database access."""
import base64
from datetime import datetime
from functools import lru_cache
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import stat
from typing import Literal

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat, load_pem_public_key
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.datastructures import MutableHeaders

PREFIX = "/api/v1/desktop-updates/team/darwin/arm64"
router = APIRouter(prefix=PREFIX)
DEFAULT_ROOT = Path(__file__).resolve().parent / "data" / "desktop-updates"
HEADERS = {"Cache-Control": "private, no-store", "Vary": "Authorization",
           "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow"}
VERSION = r"^(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}$"
MAX_MANIFEST = 32 * 1024


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Artifact(StrictModel):
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    size: int = Field(ge=1, le=1073741824)


class Packages(StrictModel):
    dmg: Artifact
    zip: Artifact


class Release(StrictModel):
    schema_version: int = Field(alias="schema", ge=1, le=1)
    appId: Literal["com.brandcitelab.geopulse.desktop"]
    channel: Literal["team"]
    platform: Literal["darwin"]
    arch: Literal["arm64"]
    version: str = Field(pattern=VERSION)
    publishedAt: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$")
    notes: str = Field(max_length=1000)
    signed: bool
    files: Packages

    def packages(self):
        for extension in ("dmg", "zip"):
            item = getattr(self.files, extension)
            yield f"{item.sha256}.{extension}", item


def update_root():
    return Path(os.getenv("BCL_DESKTOP_UPDATE_DIR", "").strip() or DEFAULT_ROOT)


def paused(root):
    return os.getenv("BCL_DESKTOP_UPDATES_PAUSED", "").strip() == "1" or (root / "paused").exists()


def read_small_file(path, limit):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
        raise ValueError("Invalid update file")
    with path.open("rb") as source:
        raw = source.read(limit + 1)
    if len(raw) != info.st_size:
        raise ValueError("Update file changed during verification")
    return raw


def public_key(path):
    pem = read_small_file(path, 4096).replace(b"\r\n", b"\n").strip()
    if not pem.startswith(b"-----BEGIN PUBLIC KEY-----") or not pem.rstrip().endswith(b"-----END PUBLIC KEY-----"):
        raise ValueError("An Ed25519 public key in PEM format is required")
    try:
        key = load_pem_public_key(pem)
    except (ValueError, UnsupportedAlgorithm):
        raise ValueError("Invalid public key") from None
    if not isinstance(key, Ed25519PublicKey) or key.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo).strip() != pem:
        raise ValueError("Expected a single Ed25519 public key")
    return key


def key_id(key):
    return hashlib.sha256(key.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)).hexdigest()


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate manifest field")
    return obj


def _decode(value):
    decoded = base64.b64decode(value, validate=True)
    if base64.b64encode(decoded).decode("ascii") != value:
        raise ValueError("Noncanonical Base64")
    return decoded


def verified_release(path, key):
    raw = read_small_file(path, MAX_MANIFEST)
    try:
        envelope = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
        if not isinstance(envelope, dict) or set(envelope) != {"payload", "signature"}:
            raise ValueError()
        payload = _decode(envelope["payload"])
        key.verify(_decode(envelope["signature"]), payload)
        body = Release.model_validate(json.loads(payload.decode("utf-8"), object_pairs_hook=_unique))
        datetime.strptime(body.publishedAt, "%Y-%m-%dT%H:%M:%S.%fZ")
        return raw, body
    except (ValueError, TypeError, RecursionError, InvalidSignature):
        raise ValueError("Invalid desktop manifest or signature") from None


def artifact_stat(root, filename, package):
    directory = root / "artifacts"
    if not stat.S_ISDIR(directory.lstat().st_mode):
        raise ValueError("Invalid artifact directory")
    path = directory / filename
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size != package.size:
        raise ValueError("Invalid package or length")
    return path, info


@lru_cache(maxsize=2)
def _installer_digest(path, identity):
    # Invalidate the cached digest whenever the artifact changes on disk.
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
        return digest.hexdigest()


def public_installer():
    """Only expose the active Mac DMG. Keep the update feed and ZIP private."""
    root = update_root()
    try:
        if paused(root):
            return None
        _, release = verified_release(root / "current.json", public_key(root / "public-key.pem"))
        dmg = release.files.dmg
        path, info = artifact_stat(root, dmg.sha256 + ".dmg", dmg)
        identity = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        if _installer_digest(path, identity) != dmg.sha256:
            return None
        return release, path, info
    except (OSError, ValueError):
        return None


def _current(request):
    # The public-key fingerprint identifies an installation channel, not a user.
    # It is never included in URLs, error details or application logs.
    auth = request.headers.getlist("authorization")
    denied = HTTPException(401, "Invalid update channel", headers={**HEADERS, "WWW-Authenticate": "Bearer"})
    if len(auth) != 1 or not re.fullmatch(r"Bearer [0-9a-f]{64}", auth[0]):
        raise denied
    root = update_root()
    try:
        try:
            key = public_key(root / "public-key.pem")
        except FileNotFoundError:
            if (root / "current.json").exists():
                raise ValueError()
            return None
        if not hmac.compare_digest(auth[0][7:], key_id(key)):
            raise denied
        if paused(root):
            return None
        try:
            raw, release = verified_release(root / "current.json", key)
        except FileNotFoundError:
            return None
        return root, raw, release
    except (OSError, ValueError):
        raise HTTPException(503, "Desktop release unavailable", headers=HEADERS) from None


@router.get("/latest")
def latest(request: Request):
    current = _current(request)
    if not current:
        return Response(status_code=204, headers=HEADERS)
    root, raw, release = current
    try:
        for filename, package in release.packages():
            artifact_stat(root, filename, package)
    except (OSError, ValueError):
        raise HTTPException(503, "Desktop release unavailable", headers=HEADERS) from None
    return Response(raw, media_type="application/json", headers=HEADERS)


class _PrivateDownload(FileResponse):
    async def __call__(self, scope, receive, send):
        # Starlette constructs its own response on an invalid Range.
        async def send_private(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(HEADERS)
            await send(message)

        await super().__call__(scope, receive, send_private)


@router.api_route("/artifacts/{filename}", methods=["GET", "HEAD"])
def download(filename: str, request: Request):
    current = _current(request)
    missing = HTTPException(404, "Package unavailable", headers=HEADERS)
    if not current:
        raise missing
    root, _, release = current
    # Use only the filenames derived from the signed manifest for filesystem access.
    for expected, package in release.packages():
        if filename == expected:
            try:
                path, info = artifact_stat(root, expected, package)
            except (OSError, ValueError):
                raise missing from None
            etag = f'"{package.sha256}"'
            tags = [s.strip().removeprefix("W/") for s in request.headers.get("if-none-match", "").split(",")]
            if etag in tags or "*" in tags:
                return Response(status_code=304, headers={**HEADERS, "ETag": etag})
            return _PrivateDownload(path, filename=expected, stat_result=info, headers={"ETag": etag, "Content-Encoding": "identity"},
                                    media_type="application/zip" if expected.endswith(".zip") else "application/x-apple-diskimage")
    raise missing
