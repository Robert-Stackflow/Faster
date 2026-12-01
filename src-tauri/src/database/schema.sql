-- Download history persistence: stores completed/errored task records
-- independently from the aria2 session file (which only keeps active tasks).
CREATE TABLE IF NOT EXISTS download_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  gid           TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  uri           TEXT,
  dir           TEXT,
  total_length  INTEGER DEFAULT 0,
  status        TEXT    NOT NULL,
  task_type     TEXT    DEFAULT 'uri',
  added_at      DATETIME,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at  DATETIME,
  meta          TEXT
);

CREATE INDEX IF NOT EXISTS idx_dh_status    ON download_history(status);
CREATE INDEX IF NOT EXISTS idx_dh_completed ON download_history(completed_at);

-- Default database browsing reads in index order without a temporary sort.
CREATE INDEX IF NOT EXISTS idx_dh_order
  ON download_history(COALESCE(added_at, completed_at) DESC, id DESC);
CREATE TABLE IF NOT EXISTS task_birth (gid TEXT PRIMARY KEY, added_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS bt_selection (
    gid TEXT PRIMARY KEY,
    policy TEXT NOT NULL,
    deferred INTEGER NOT NULL DEFAULT 0 CHECK(deferred IN (0, 1))
);
-- HTTP Basic Auth credentials scoped by normalized URL origin.
CREATE TABLE IF NOT EXISTS http_auth_credentials (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  origin        TEXT     NOT NULL,
  username      TEXT     NOT NULL,
  password      TEXT     NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at  DATETIME,
  UNIQUE(origin, username)
);

CREATE INDEX IF NOT EXISTS idx_http_auth_credentials_origin
  ON http_auth_credentials(origin);

-- Version 6 kept browser handoff receipts; handoffs no longer persist.
DROP TABLE IF EXISTS download_submissions;

CREATE TABLE IF NOT EXISTS file_renames (
    gid TEXT PRIMARY KEY REFERENCES download_history(gid) ON DELETE CASCADE,
    old_path TEXT NOT NULL,
    new_path TEXT NOT NULL,
    name TEXT NOT NULL
);

-- Independent of history retention: removing a task never subtracts transferred bytes.
CREATE TABLE IF NOT EXISTS transfer_counters (
 gid TEXT PRIMARY KEY, downloaded INTEGER NOT NULL, uploaded INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transfer_summary (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), downloaded INTEGER NOT NULL, uploaded INTEGER NOT NULL
);
INSERT OR IGNORE INTO transfer_summary SELECT 1,coalesce(sum(downloaded),0),coalesce(sum(uploaded),0) FROM transfer_counters;
CREATE TRIGGER IF NOT EXISTS transfer_insert AFTER INSERT ON transfer_counters BEGIN
 UPDATE transfer_summary SET downloaded=downloaded+new.downloaded,uploaded=uploaded+new.uploaded WHERE singleton=1;
END;
CREATE TRIGGER IF NOT EXISTS transfer_update AFTER UPDATE ON transfer_counters BEGIN
 UPDATE transfer_summary SET downloaded=downloaded+new.downloaded-old.downloaded,uploaded=uploaded+new.uploaded-old.uploaded WHERE singleton=1;
END;
-- Older history retains the completed payload size, but not lifetime upload traffic.
INSERT OR IGNORE INTO transfer_counters(gid,downloaded,uploaded)
 SELECT gid,total_length,0 FROM download_history WHERE status='complete' AND total_length>0;

-- Request and transfer observations are owned by the task's original GID.
CREATE TABLE IF NOT EXISTS transfer_details (
  gid TEXT PRIMARY KEY REFERENCES task_birth(gid) ON DELETE CASCADE,
  request TEXT, started_ms INTEGER, finished_ms INTEGER, state TEXT,
  resumed INTEGER NOT NULL DEFAULT 0, resume_offset INTEGER
);
CREATE TRIGGER IF NOT EXISTS drop_transfer_details AFTER DELETE ON download_history
BEGIN DELETE FROM transfer_details WHERE gid=OLD.gid; END;

CREATE TABLE IF NOT EXISTS transfer_events (
  id INTEGER PRIMARY KEY, gid TEXT NOT NULL REFERENCES transfer_details(gid) ON DELETE CASCADE,
  time_ms INTEGER NOT NULL, state TEXT NOT NULL, completed_bytes INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS transfer_events_gid ON transfer_events(gid,id);

CREATE TABLE IF NOT EXISTS task_queues (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    start_minute INTEGER,
    stop_minute INTEGER,
    weekdays INTEGER,
    CHECK (
        (start_minute IS NULL AND stop_minute IS NULL AND weekdays IS NULL)
        OR (start_minute IS NOT NULL AND stop_minute IS NOT NULL AND weekdays IS NOT NULL
            AND start_minute BETWEEN 0 AND 1439 AND stop_minute BETWEEN 0 AND 1439
            AND start_minute <> stop_minute AND weekdays BETWEEN 1 AND 127)
    )
);

CREATE TABLE IF NOT EXISTS task_queue_assignments (
    gid TEXT PRIMARY KEY,
    queue_id TEXT REFERENCES task_queues(id),
    paused_by_schedule INTEGER NOT NULL DEFAULT 0 CHECK(paused_by_schedule IN (0, 1))
);
