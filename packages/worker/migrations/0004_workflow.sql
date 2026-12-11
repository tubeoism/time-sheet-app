-- P1 workflow: staff details, leave policy, holidays, one requests table for
-- every kind of request, an append-only balance ledger, email OTP challenges
-- and a notification log for reminders. Additive only.

ALTER TABLE users ADD COLUMN hire_date TEXT; -- YYYY-MM-DD, drives seniority days

CREATE TABLE holidays (
    date TEXT PRIMARY KEY,          -- YYYY-MM-DD, local calendar date
    name TEXT NOT NULL,
    created_by INTEGER,
    created_at TEXT NOT NULL
);

-- Versioned: the policy in force for a year is the latest one whose
-- effective_from is on or before 1 January of that year. Never edited in place.
CREATE TABLE leave_policies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_from TEXT NOT NULL,   -- YYYY-MM-DD
    annual_days REAL NOT NULL,      -- base days per full year
    seniority_step_years INTEGER NOT NULL, -- +bonus per this many full years
    seniority_bonus_days REAL NOT NULL,
    carry_over_months INTEGER NOT NULL,    -- unused days stay usable this many months into the next year
    created_by INTEGER,
    created_at TEXT NOT NULL
);
INSERT INTO leave_policies (effective_from, annual_days, seniority_step_years, seniority_bonus_days, carry_over_months, created_at)
VALUES ('2026-01-01', 12, 5, 1, 12, '2026-12-11T00:00:00Z');

CREATE TABLE requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,             -- 'leave' | 'late_arrival' | 'early_leave' | 'makeup'
    leave_type TEXT,                -- 'annual' | 'sick' | 'unpaid' | 'comp' when kind = 'leave'
    start_date TEXT NOT NULL,       -- YYYY-MM-DD (the work date for late/early/makeup)
    end_date TEXT NOT NULL,
    half_day TEXT,                  -- 'am' | 'pm' for a half-day leave, else NULL
    days REAL,                      -- working days a leave covers (0.5 steps)
    minutes INTEGER,                -- late/early/makeup minutes
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | cancelled
    needs_hr INTEGER NOT NULL DEFAULT 0,     -- 1 when only HR may decide (late/early older than the window)
    decided_by INTEGER,
    decided_at TEXT,
    decision_note TEXT,
    cancelled_by INTEGER,
    cancelled_at TEXT,
    ip TEXT,
    device_info TEXT,
    channel TEXT NOT NULL DEFAULT 'web',
    created_at TEXT NOT NULL
);
CREATE INDEX idx_requests_user ON requests(user_id, start_date);
CREATE INDEX idx_requests_status ON requests(status, created_at);

-- Carry over any rows from the P0 leave_requests table (kept, not dropped).
INSERT INTO requests (user_id, kind, leave_type, start_date, end_date, reason, status, created_at)
SELECT user_id, 'leave',
       CASE type WHEN 'comp_off' THEN 'comp' ELSE type END,
       substr(start_datetime, 1, 10), substr(end_datetime, 1, 10), reason,
       COALESCE(status, 'pending'),
       COALESCE(created_at, '2026-12-11T00:00:00Z')
FROM leave_requests;

-- Append-only. A balance is the sum of its entries; corrections are new
-- reversing entries, never edits.
CREATE TABLE balance_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    account TEXT NOT NULL,          -- 'annual_leave' (days) | 'makeup_minutes'
    bucket TEXT NOT NULL,           -- grant year 'YYYY' for leave, period 'YYYY-MM' for makeup
    amount REAL NOT NULL,           -- positive credits, negative debits
    kind TEXT NOT NULL,             -- 'opening' | 'adjustment' | 'request' | 'reversal'
    request_id INTEGER REFERENCES requests(id),
    note TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_ledger_user_account ON balance_ledger(user_id, account, bucket);
CREATE TRIGGER balance_ledger_no_update BEFORE UPDATE ON balance_ledger
BEGIN SELECT RAISE(ABORT, 'balance_ledger is append-only'); END;
CREATE TRIGGER balance_ledger_no_delete BEFORE DELETE ON balance_ledger
BEGIN SELECT RAISE(ABORT, 'balance_ledger is append-only'); END;

CREATE TABLE otp_challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,            -- as typed (trimmed, lower-cased); kept even when no user matches
    user_id INTEGER,                -- NULL when the email matched no active user (no mail is sent)
    purpose TEXT NOT NULL,          -- 'login' | 'reauth'
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    ip TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_otp_email_created ON otp_challenges(email, purpose, created_at);

CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,             -- 'approval_digest' | 'approval_escalation'
    ref TEXT,                       -- e.g. the local date of a digest
    status TEXT NOT NULL,           -- 'sent' | 'skipped' | 'failed'
    detail TEXT,
    created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_notifications_once ON notifications(user_id, kind, ref);
