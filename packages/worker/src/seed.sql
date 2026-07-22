-- Seed Data
-- Dev-only. All seeded accounts use the placeholder password 'ChangeMe123!'
-- (hashed below with the same PBKDF2-SHA256 scheme lib/password.ts verifies
-- against). No account has TOTP enrolled yet — logging in with the correct
-- password will trigger the mandatory first-time TOTP setup flow.

-- 1. Default Shift (08:30 - 17:30)
INSERT INTO shifts (name, start_time, end_time, break_duration_minutes)
VALUES ('Standard Shift', '08:30', '17:30', 60);

-- 2. Departments (placeholder names -- replace with real org data before real use)
INSERT INTO departments (name, code) VALUES ('Engineering', 'ENG');
INSERT INTO departments (name, code) VALUES ('Operations', 'OPS');

-- 3. Admin User (password: ChangeMe123!)
INSERT INTO users (email, full_name, role, status, password_hash)
VALUES (
    'admin@company.com',
    'System Admin',
    'admin',
    'active',
    'pbkdf2-sha256$210000$0jFc889SdcWJZn0eDaujVg==$AZaujYH6hH7SI4v8YRl29eedmXfewUyDdVNut9evXWA='
);

-- 4. Sample Employee (password: ChangeMe123!)
INSERT INTO users (email, full_name, role, dept_id, status, password_hash)
VALUES (
    'employee@company.com',
    'Nguyen Van A',
    'employee',
    1,
    'active',
    'pbkdf2-sha256$210000$aN6qF8fbuH+nVy+mAzQtZA==$haGWpm+pxJ7wbzFn+dDa7rAmz5XO+urX9YZa8OopdjE='
);

-- 5. Sample Project
INSERT INTO projects (code, name, description)
VALUES ('PRJ-001', 'Internal Training', 'Onboarding and training activities');
