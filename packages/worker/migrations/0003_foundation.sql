-- P0 foundation: management line, local-day bucketing for attendance, channel
-- tracking, app settings and an append-only audit log.
-- Additive only (D1/SQLite: ADD COLUMN, defaults on NOT NULL). Safe to apply
-- on a database that already holds data.

ALTER TABLE users ADD COLUMN manager_id INTEGER;
ALTER TABLE users ADD COLUMN employee_code TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
CREATE UNIQUE INDEX idx_users_employee_code ON users(employee_code) WHERE employee_code IS NOT NULL;
CREATE INDEX idx_users_manager ON users(manager_id);

ALTER TABLE shifts ADD COLUMN work_days TEXT NOT NULL DEFAULT '1,2,3,4,5'; -- ISO weekdays, 1 = Monday
ALTER TABLE shifts ADD COLUMN break_start TEXT NOT NULL DEFAULT '12:00';

ALTER TABLE attendance_raw_logs ADD COLUMN work_date TEXT; -- local calendar date (Asia/Ho_Chi_Minh)
ALTER TABLE attendance_raw_logs ADD COLUMN channel TEXT NOT NULL DEFAULT 'web';
CREATE INDEX idx_raw_logs_user_workdate ON attendance_raw_logs(user_id, work_date);

ALTER TABLE attendance_days ADD COLUMN finalized_at TEXT;

CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by INTEGER
);
INSERT INTO app_settings (key, value, updated_at) VALUES ('timezone', 'Asia/Ho_Chi_Minh', '2026-11-20T00:00:00Z');

CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor_id INTEGER,
    action TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT,
    before_json TEXT,
    after_json TEXT,
    channel TEXT,
    ip TEXT,
    request_id TEXT
);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX idx_audit_actor_at ON audit_log(actor_id, at);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
