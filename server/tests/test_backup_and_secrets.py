"""Exercise only synthetic secrets and isolated destinations."""
import gzip
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

import pytest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import db
import llm
import provider_secrets
from ops import pilot_sqlite


def test_private_reference_migration_backup_and_restore(tmp_path,monkeypatch):
    secret = "synthetic-placeholder-do-not-copy"
    path = tmp_path/"brandcitelab.db"
    directory = tmp_path/"private"
    monkeypatch.setenv("BCL_SECRET_DIR",str(directory))
    monkeypatch.setenv("BCL_DB_PATH",str(path))
    monkeypatch.setenv("DEEPSEEK_API_KEY","different-test-key")
    db.init_db()
    db.set_system_setting("llm_deepseek_api_key", secret)
    archive = tmp_path/"backup.db.gz"
    with pytest.raises(ValueError):
        pilot_sqlite.copy_checked("backup",path,archive)
    assert not archive.exists()
    with monkeypatch.context() as local:
        def failed(*args):
            raise OSError("simulated disk failure")
        local.setattr(provider_secrets,"store",failed)
        with pytest.raises(OSError):
            db.init_db()
    assert db.get_system_setting("llm_deepseek_api_key")==secret
    db.init_db()
    ref = db.get_system_setting("llm_deepseek_key_ref")
    assert not db.get_system_setting("llm_deepseek_api_key")
    assert ref and (directory/ref).stat().st_mode & 0o777 == 0o600
    assert llm._resolve_provider_entry("deepseek")[1:]==(secret,"file")
    db.init_db()
    assert db.get_system_setting("llm_deepseek_key_ref")==ref
    assert pilot_sqlite.copy_checked("backup",path,archive)["ledgerDifferences"]==0
    assert secret.encode() not in gzip.decompress(archive.read_bytes())
    restored = tmp_path/"check"/"db.sqlite"
    pilot_sqlite.copy_checked("restore",archive,restored)
    assert restored.stat().st_mode & 0o777 == 0o600
    with pytest.raises(FileExistsError):
        pilot_sqlite.copy_checked("restore",archive,path)
    with sqlite3.connect(restored) as conn:
        assert conn.execute("SELECT value FROM system_settings WHERE key='llm_deepseek_key_ref'").fetchone()[0]==ref
    (directory/ref).unlink()
    assert llm._resolve_provider_entry("deepseek")[1:]==("","file")
    for command in ("audit","post-due"):
        subprocess.run([sys.executable,pilot_sqlite.__file__,command,str(restored)],check=True,
                       env={**os.environ,"BCL_DB_PATH":str(restored)})
