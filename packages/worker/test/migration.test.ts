import { describe, expect, it } from 'vitest';
import { testEnv } from './helpers';

const TABLES_CHILD_FIRST = [
  'user_identities', 'notifications', 'otp_challenges', 'balance_ledger', 'requests', 'leave_policies', 'holidays',
  'audit_log', 'app_settings', 'timesheets', 'leave_requests', 'attendance_days', 'attendance_raw_logs',
  'report_periods', 'work_schedules', 'projects', 'clients', 'shifts', 'departments', 'users',
];

async function run(queries: string[]): Promise<void> {
  for (const q of queries) await testEnv.DB.prepare(q).run();
}

describe('migration 0003', () => {
  it('upgrades a database that already holds 0001+0002 data without losing rows', async () => {
    const byName = Object.fromEntries(testEnv.TEST_MIGRATIONS.map((m) => [m.name, m.queries]));
    expect(Object.keys(byName).sort()).toEqual(['0001_baseline.sql', '0002_departments_and_auth.sql', '0003_foundation.sql', '0004_workflow.sql', '0005_directors_clients.sql', '0006_work_schedules.sql', '0007_user_identities.sql']);

    for (const t of TABLES_CHILD_FIRST) await testEnv.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run();
    await run(byName['0001_baseline.sql']);
    await run(byName['0002_departments_and_auth.sql']);

    await testEnv.DB.prepare("INSERT INTO users (email, full_name, role) VALUES ('a@example.com', 'A', 'employee')").run();
    await testEnv.DB.prepare("INSERT INTO shifts (name, start_time, end_time) VALUES ('Std', '08:30', '17:30')").run();
    await testEnv.DB.prepare("INSERT INTO attendance_raw_logs (user_id, type, timestamp) VALUES (1, 'IN', '2026-11-20T01:40:00Z')").run();
    await testEnv.DB.prepare("INSERT INTO attendance_days (user_id, date, first_in) VALUES (1, '2026-11-20', '2026-11-20T01:40:00Z')").run();

    await run(byName['0003_foundation.sql']);

    expect(await testEnv.DB.prepare('SELECT email, manager_id, employee_code FROM users').first()).toEqual({ email: 'a@example.com', manager_id: null, employee_code: null });
    expect(await testEnv.DB.prepare('SELECT work_days, break_start FROM shifts').first()).toEqual({ work_days: '1,2,3,4,5', break_start: '12:00' });
    expect(await testEnv.DB.prepare('SELECT channel, work_date, timestamp FROM attendance_raw_logs').first()).toEqual({ channel: 'web', work_date: null, timestamp: '2026-11-20T01:40:00Z' });
    expect(await testEnv.DB.prepare('SELECT first_in, finalized_at FROM attendance_days').first()).toEqual({ first_in: '2026-11-20T01:40:00Z', finalized_at: null });
    expect(await testEnv.DB.prepare("SELECT value FROM app_settings WHERE key = 'timezone'").first()).toEqual({ value: 'Asia/Ho_Chi_Minh' });
  });

  it('employee_code must be unique when set, but may be NULL for many users', async () => {
    await testEnv.DB.prepare("INSERT INTO users (email, full_name, employee_code) VALUES ('a@example.com', 'A', 'E001')").run();
    await testEnv.DB.prepare("INSERT INTO users (email, full_name) VALUES ('b@example.com', 'B')").run();
    await testEnv.DB.prepare("INSERT INTO users (email, full_name) VALUES ('c@example.com', 'C')").run();
    await expect(testEnv.DB.prepare("INSERT INTO users (email, full_name, employee_code) VALUES ('d@example.com', 'D', 'E001')").run()).rejects.toThrow();
  });

  it('audit_log is append-only at the database level', async () => {
    await testEnv.DB.prepare("INSERT INTO audit_log (at, action, entity) VALUES ('2026-11-20T00:00:00Z', 'x', 'y')").run();
    await expect(testEnv.DB.prepare("UPDATE audit_log SET action = 'z'").run()).rejects.toThrow(/append-only/);
    await expect(testEnv.DB.prepare('DELETE FROM audit_log').run()).rejects.toThrow(/append-only/);
    expect(await testEnv.DB.prepare('SELECT action FROM audit_log').first()).toEqual({ action: 'x' });
  });
});

describe('migration 0004', () => {
  it('upgrades a 0003 database: keeps users and moves old leave requests into requests', async () => {
    const byName = Object.fromEntries(testEnv.TEST_MIGRATIONS.map((m) => [m.name, m.queries]));
    for (const t of TABLES_CHILD_FIRST) await testEnv.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run();
    for (const n of ['0001_baseline.sql', '0002_departments_and_auth.sql', '0003_foundation.sql']) await run(byName[n]);
    await testEnv.DB.prepare("INSERT INTO users (email, full_name, role, password_hash) VALUES ('admin@example.com', 'Admin', 'admin', 'h')").run();
    await testEnv.DB.prepare(
      "INSERT INTO leave_requests (user_id, type, start_datetime, end_datetime, status, created_at) VALUES (1, 'comp_off', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', 'pending', '2026-11-30 08:00:00')"
    ).run();

    await run(byName['0004_workflow.sql']);

    expect(await testEnv.DB.prepare('SELECT email, role, password_hash, hire_date FROM users').first()).toEqual({ email: 'admin@example.com', role: 'admin', password_hash: 'h', hire_date: null });
    expect(await testEnv.DB.prepare('SELECT user_id, kind, leave_type, start_date, end_date, status FROM requests').first()).toEqual({
      user_id: 1, kind: 'leave', leave_type: 'comp', start_date: '2026-12-01', end_date: '2026-12-02', status: 'pending',
    });
    expect(await testEnv.DB.prepare('SELECT annual_days, seniority_step_years, seniority_bonus_days, carry_over_months FROM leave_policies').first())
      .toEqual({ annual_days: 12, seniority_step_years: 5, seniority_bonus_days: 1, carry_over_months: 12 });
  });

  it('allows one reminder of each kind per person per day', async () => {
    const insert = () => testEnv.DB.prepare("INSERT INTO notifications (user_id, kind, ref, status, created_at) VALUES (1, 'approval_digest', '2026-12-16', 'sent', 'x')").run();
    await insert();
    await expect(insert()).rejects.toThrow();
  });
});

describe('migration 0005', () => {
  it('keeps existing requests as they were and adds clients above projects', async () => {
    const byName = Object.fromEntries(testEnv.TEST_MIGRATIONS.map((m) => [m.name, m.queries]));
    for (const t of TABLES_CHILD_FIRST) await testEnv.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run();
    for (const n of ['0001_baseline.sql', '0002_departments_and_auth.sql', '0003_foundation.sql', '0004_workflow.sql']) await run(byName[n]);
    await testEnv.DB.prepare("INSERT INTO users (email, full_name, role) VALUES ('a@example.com', 'A', 'employee')").run();
    await testEnv.DB.prepare(
      "INSERT INTO requests (user_id, kind, leave_type, start_date, end_date, status, decided_by, decided_at, decision_note, created_at) VALUES (1, 'leave', 'annual', '2026-12-01', '2026-12-01', 'approved', 1, 'x', 'ok', 'y')"
    ).run();
    await testEnv.DB.prepare("INSERT INTO projects (code, name) VALUES ('P1', 'Project 1')").run();

    await run(byName['0005_directors_clients.sql']);

    expect(await testEnv.DB.prepare('SELECT status, decided_by, decision_note, manager_ack, manager_ack_by FROM requests').first())
      .toEqual({ status: 'approved', decided_by: 1, decision_note: 'ok', manager_ack: null, manager_ack_by: null });
    expect(await testEnv.DB.prepare('SELECT code, client_id FROM projects').first()).toEqual({ code: 'P1', client_id: null });
    await testEnv.DB.prepare("INSERT INTO clients (code, name, created_at) VALUES ('C1', 'Client 1', 'x')").run();
    await expect(testEnv.DB.prepare("INSERT INTO clients (code, name, created_at) VALUES ('C1', 'Dup', 'x')").run()).rejects.toThrow();
  });
});

describe('migration 0006', () => {
  it('adds the work-week history without touching existing rows', async () => {
    const byName = Object.fromEntries(testEnv.TEST_MIGRATIONS.map((m) => [m.name, m.queries]));
    for (const t of TABLES_CHILD_FIRST) await testEnv.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run();
    for (const n of ['0001_baseline.sql', '0002_departments_and_auth.sql', '0003_foundation.sql', '0004_workflow.sql', '0005_directors_clients.sql']) await run(byName[n]);
    await testEnv.DB.prepare("INSERT INTO shifts (name, start_time, end_time) VALUES ('Std', '08:30', '17:30')").run();

    await run(byName['0006_work_schedules.sql']);

    expect(await testEnv.DB.prepare('SELECT work_days FROM shifts').first()).toEqual({ work_days: '1,2,3,4,5' });
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM work_schedules').first()).toEqual({ n: 0 });
    await testEnv.DB.prepare(`INSERT INTO work_schedules (effective_from, days, created_at) VALUES ('2027-01-01', '[]', 'x')`).run();
    await expect(testEnv.DB.prepare(`INSERT INTO work_schedules (effective_from, days, created_at) VALUES ('2027-01-01', '[]', 'y')`).run()).rejects.toThrow();
  });
});

describe('migration 0007', () => {
  it('adds linked sign-in accounts without touching users', async () => {
    const byName = Object.fromEntries(testEnv.TEST_MIGRATIONS.map((m) => [m.name, m.queries]));
    for (const t of TABLES_CHILD_FIRST) await testEnv.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run();
    for (const n of ['0001_baseline.sql', '0002_departments_and_auth.sql', '0003_foundation.sql', '0004_workflow.sql', '0005_directors_clients.sql', '0006_work_schedules.sql']) await run(byName[n]);
    await testEnv.DB.prepare("INSERT INTO users (email, full_name, role) VALUES ('a@example.com', 'A', 'employee')").run();
    await testEnv.DB.prepare("INSERT INTO users (email, full_name, role) VALUES ('b@example.com', 'B', 'employee')").run();

    await run(byName['0007_user_identities.sql']);

    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).toEqual({ n: 2 });
    const add = (userId: number, zaloId: string) =>
      testEnv.DB.prepare("INSERT INTO user_identities (user_id, provider, provider_user_id, linked_at) VALUES (?, 'zalo', ?, 'x')").bind(userId, zaloId).run();
    await add(1, 'z1');
    await expect(add(2, 'z1')).rejects.toThrow(); // one Zalo account, one user
    await expect(add(1, 'z2')).rejects.toThrow(); // one Zalo account per user
  });
});
