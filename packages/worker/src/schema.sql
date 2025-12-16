-- Database Schema for Time & Attendance System

-- 1. Users table
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee', -- 'employee', 'manager', 'hr', 'admin'
    dept_id INTEGER,
    status TEXT DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Shifts configuration
CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    start_time TEXT NOT NULL, -- Format 'HH:MM' e.g. '08:00'
    end_time TEXT NOT NULL,   -- Format 'HH:MM' e.g. '17:00'
    break_duration_minutes INTEGER DEFAULT 60,
    grace_period_minutes INTEGER DEFAULT 15,
    is_active BOOLEAN DEFAULT 1
);

-- 3. Attendance Raw Logs (The immutable swipes)
CREATE TABLE IF NOT EXISTS attendance_raw_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    type TEXT NOT NULL, -- 'IN' or 'OUT'
    source_ip TEXT,
    device_info TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 4. Attendance Daily Records (Processed data)
CREATE TABLE IF NOT EXISTS attendance_days (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    date TEXT NOT NULL, -- 'YYYY-MM-DD'
    shift_id INTEGER,
    first_in TIMESTAMP,
    last_out TIMESTAMP,
    total_work_minutes INTEGER DEFAULT 0,
    late_minutes INTEGER DEFAULT 0,
    early_minutes INTEGER DEFAULT 0,
    status TEXT DEFAULT 'missing', -- 'present', 'late', 'absent', 'leave', 'holiday', 'missing'
    is_locked BOOLEAN DEFAULT 0,
    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (shift_id) REFERENCES shifts(id),
    UNIQUE(user_id, date)
);

-- 5. Leave Requests
CREATE TABLE IF NOT EXISTS leave_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL, -- 'annual', 'sick', 'unpaid', 'comp_off'
    start_datetime TIMESTAMP NOT NULL,
    end_datetime TIMESTAMP NOT NULL,
    reason TEXT,
    approver_id INTEGER,
    status TEXT DEFAULT 'pending', -- 'pending', 'approved', 'rejected', 'cancelled'
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 6. Projects
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN DEFAULT 1
);

-- 7. Timesheets (Project hours)
CREATE TABLE IF NOT EXISTS timesheets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    date TEXT NOT NULL, -- 'YYYY-MM-DD'
    project_id INTEGER NOT NULL,
    hours REAL NOT NULL, -- e.g. 1.5
    notes TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);

-- 8. Report Periods (Locks)
CREATE TABLE IF NOT EXISTS report_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, -- 'January 2025'
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    is_closed BOOLEAN DEFAULT 0,
    closed_at TIMESTAMP
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_attendance_days_user_date ON attendance_days(user_id, date);
CREATE INDEX IF NOT EXISTS idx_timesheets_user_date ON timesheets(user_id, date);
CREATE INDEX IF NOT EXISTS idx_raw_logs_user_date ON attendance_raw_logs(user_id, timestamp);
