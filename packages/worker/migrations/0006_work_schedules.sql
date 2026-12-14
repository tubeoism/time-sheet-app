-- P1.2: company work week. Each row is one version of the weekly schedule,
-- valid from `effective_from` until the next row's date, so past periods keep
-- the schedule they were worked under. With no row the active shift's
-- work_days apply (behaviour before this migration). Additive only.

CREATE TABLE work_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_from TEXT NOT NULL UNIQUE,  -- YYYY-MM-DD, local date
    days TEXT NOT NULL,                   -- JSON array of 7 kinds for ISO weekdays 1..7: 'full' | 'half' | 'off' | 'alt'
    half_day_end TEXT NOT NULL DEFAULT '12:00', -- end of a 'half' (morning) day
    alt_anchor TEXT,                      -- YYYY-MM-DD: 'alt' days are worked in the week holding this date, then every other week
    created_by INTEGER,
    created_at TEXT NOT NULL
);
