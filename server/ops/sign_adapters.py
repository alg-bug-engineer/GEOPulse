"""Run offline. Pass a PEM Ed25519 private key outside the workspace, never a literal key."""
import argparse
from base64 import b64encode
import json
from pathlib import Path

from cryptography.hazmat.primitives.serialization import load_pem_private_key
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("rules", type=Path)
    cli.add_argument("private_key", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    key = load_pem_private_key(args.private_key.read_bytes(), password=None)
    if not isinstance(key, Ed25519PrivateKey):
        cli.error("Ed25519 key required")
    body = args.rules.read_bytes()
    if len(body) > 131072 or set(json.loads(body)) != {"version", "platforms"}:
        cli.error("Expected a versioned rule pack up to 128 KiB")
    with args.output.open("x") as f:
        json.dump({"payload": b64encode(body).decode(), "signature": b64encode(key.sign(body)).decode()}, f)


if __name__ == "__main__":
    main()

