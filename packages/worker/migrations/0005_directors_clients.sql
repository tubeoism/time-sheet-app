-- P1.1: two-step approval (the manager acknowledges, a Director decides) and
-- clients above projects. Additive only: existing requests keep their status,
-- decision and audit rows; they simply have no manager acknowledgement.

ALTER TABLE requests ADD COLUMN manager_ack TEXT;          -- NULL | 'acknowledged' | 'disagreed'
ALTER TABLE requests ADD COLUMN manager_ack_by INTEGER;
ALTER TABLE requests ADD COLUMN manager_ack_at TEXT;
ALTER TABLE requests ADD COLUMN manager_ack_note TEXT;     -- required when 'disagreed'

CREATE TABLE clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

ALTER TABLE projects ADD COLUMN client_id INTEGER REFERENCES clients(id);
CREATE INDEX idx_projects_client ON projects(client_id);
