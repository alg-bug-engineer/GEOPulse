"""Additive personal-workspace migration. Caller owns the transaction."""
import secrets


def ensure_workspace(conn, user_id: int, now: int) -> str:
    row = conn.execute("SELECT id FROM workspaces WHERE owner_id=?", (user_id,)).fetchone()
    if row:
        return row["id"]
    conn.execute("INSERT INTO workspaces(id,owner_id,created_at) VALUES(?,?,?) ON CONFLICT(owner_id) DO NOTHING",
                 (secrets.token_hex(16), user_id, now))
    return conn.execute("SELECT id FROM workspaces WHERE owner_id=?", (user_id,)).fetchone()["id"]


def init_workspace_schema(conn):
    # A personal workspace has one role. Existing Chrome rows keep their owner
    # foreign keys and cannot address the desktop tables by snapshot id.
    conn.execute("""CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
    )""")
    conn.execute("""INSERT INTO workspaces(id,owner_id,created_at)
        SELECT lower(hex(randomblob(16))), id, created_at FROM users
        WHERE NOT EXISTS (SELECT 1 FROM workspaces WHERE owner_id=users.id)""")
    conn.execute("""CREATE TABLE IF NOT EXISTS device_bindings (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, secret_hash TEXT NOT NULL,
        confirmation_code TEXT NOT NULL, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL, used_at INTEGER
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS desktop_devices (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS desktop_brands (
        id INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL, created_at INTEGER NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_desktop_brands ON desktop_brands(workspace_id,created_at)")
    conn.execute("""CREATE TABLE IF NOT EXISTS project_bindings (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        local_id TEXT NOT NULL, brand_id INTEGER NOT NULL, version INTEGER NOT NULL,
        profile_json TEXT NOT NULL, include_search INTEGER NOT NULL, include_publications INTEGER NOT NULL,
        created_at INTEGER NOT NULL, revoked_at INTEGER,
        UNIQUE(workspace_id, local_id, version)
    )""")
    conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS active_desktop_binding
        ON project_bindings(workspace_id,local_id) WHERE revoked_at IS NULL""")
    conn.execute("""CREATE TABLE IF NOT EXISTS run_chunks (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL, revision INTEGER NOT NULL, idx INTEGER NOT NULL,
        binding_id TEXT NOT NULL, base_version INTEGER NOT NULL, chunk_count INTEGER NOT NULL,
        digest TEXT NOT NULL, records_json TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY(workspace_id,run_id,revision,idx)
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS desktop_runs (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, run_id TEXT NOT NULL,
        binding_id TEXT NOT NULL, brand_id INTEGER NOT NULL, revision INTEGER NOT NULL, version INTEGER NOT NULL,
        started_at INTEGER NOT NULL, completed_at INTEGER NOT NULL, digest TEXT NOT NULL,
        brand TEXT NOT NULL, metrics_json TEXT NOT NULL, profile_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL, records_json TEXT NOT NULL,
        PRIMARY KEY(workspace_id,run_id)
    )""")
    conn.execute("""CREATE INDEX IF NOT EXISTS idx_desktop_history ON desktop_runs
        (workspace_id, started_at DESC, run_id DESC)""")
    _init_delivery_history(conn)
    conn.execute("""CREATE TABLE IF NOT EXISTS run_receipts (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, run_id TEXT NOT NULL,
        revision INTEGER NOT NULL, manifest_json TEXT NOT NULL, receipt_json TEXT NOT NULL,
        PRIMARY KEY(workspace_id,run_id,revision)
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS run_tombstones (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(workspace_id,run_id)
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS report_previews (
        digest TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
    )""")
    conn.execute("""CREATE TABLE IF NOT EXISTS report_versions (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL, compare_run_id TEXT, run_version INTEGER NOT NULL,
        request_id TEXT NOT NULL, request_hash TEXT NOT NULL, digest TEXT NOT NULL,
        content_json TEXT NOT NULL, created_at INTEGER NOT NULL,
        UNIQUE(workspace_id,request_id)
    )""")
    conn.execute("""CREATE INDEX IF NOT EXISTS idx_report_versions ON report_versions
        (workspace_id,run_id,created_at DESC)""")
    conn.execute("""CREATE TABLE IF NOT EXISTS report_links (
        token TEXT PRIMARY KEY, report_id TEXT NOT NULL UNIQUE REFERENCES report_versions(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL, revoked_at INTEGER
    )""")


def _init_delivery_history(conn):
    # Keep just the earliest two completion times and cumulative count per
    # brand. No run identifiers, record bodies, report text or share tokens.
    conn.execute("""CREATE TABLE IF NOT EXISTS pilot_run_totals (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        brand_id INTEGER NOT NULL, runs INTEGER NOT NULL,
        first_run_at INTEGER NOT NULL, first_retest_at INTEGER,
        PRIMARY KEY(workspace_id,brand_id)
    )""")
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='pilot_count_run'").fetchone():
        return
    # Migration and trigger installation run in the same transaction. There
    # are no trustworthy completion times for previously deleted batches.
    conn.execute("""WITH ordered AS (
        SELECT workspace_id, brand_id, completed_at,
               row_number() OVER (PARTITION BY workspace_id,brand_id ORDER BY completed_at,run_id) n
        FROM desktop_runs)
        INSERT OR IGNORE INTO pilot_run_totals
        SELECT workspace_id, brand_id, count(*), min(completed_at),
               min(CASE WHEN n=2 THEN completed_at END)
        FROM ordered GROUP BY workspace_id,brand_id""")
    # ON CONFLICT DO UPDATE of a run is a revision, not a new delivery.
    # Authorized historical uploads may arrive out of chronological order.
    conn.execute("""CREATE TRIGGER pilot_count_run AFTER INSERT ON desktop_runs BEGIN
        INSERT INTO pilot_run_totals VALUES (NEW.workspace_id, NEW.brand_id, 1, NEW.completed_at, NULL)
        ON CONFLICT(workspace_id,brand_id) DO UPDATE SET
            runs=runs+1,
            first_retest_at=CASE WHEN NEW.completed_at < first_run_at THEN first_run_at
                ELSE min(coalesce(first_retest_at, NEW.completed_at), NEW.completed_at) END,
            first_run_at=min(first_run_at, NEW.completed_at);
    END""")
