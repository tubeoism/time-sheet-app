-- Seed Data

-- 1. Default Shift (08:30 - 17:30)
INSERT INTO shifts (name, start_time, end_time, break_duration_minutes) 
VALUES ('Standard Shift', '08:30', '17:30', 60);

-- 2. Admin User
INSERT INTO users (email, full_name, role, status) 
VALUES ('admin@company.com', 'System Admin', 'admin', 'active');

-- 3. Sample Employee
INSERT INTO users (email, full_name, role, dept_id, status) 
VALUES ('employee@company.com', 'Nguyen Van A', 'employee', 1, 'active');

-- 4. Sample Project
INSERT INTO projects (code, name, description) 
VALUES ('PRJ-001', 'Internal Training', 'Onboarding and training activities');
