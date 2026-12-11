import { describe, expect, it } from 'vitest';
import { planImport, type ImportContext } from '../../src/domain/imports';
import { parseCsv } from '../../src/lib/csv';

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  departments: new Map([['FIN', 1]]),
  clients: new Map([['ACME', 5]]),
  projects: new Map([['P-OLD', 9]]),
  users: new Map([['old@fc.io.vn', { id: 3, role: 'employee', manager_id: null }]]),
  ...over,
});

describe('import plan: departments, clients, projects', () => {
  it('creates new codes and updates existing ones, never deletes', () => {
    const p = planImport('departments', parseCsv('code,name\nFIN,Finance & Accounting\nHR,People\n'), ctx());
    expect(p.errors).toEqual([]);
    expect(p.rows.map((r) => [r.action, r.key])).toEqual([['update', 'FIN'], ['create', 'HR']]);
  });

  it('a project must name an existing client, or one in the same file', () => {
    const p = planImport('projects', parseCsv('code,name,client_code\nP1,Audit,ACME\nP2,Tax,NOPE\n'), ctx());
    expect(p.errors).toEqual([{ line: 3, message: 'client_code NOPE does not exist' }]);
  });

  it('refuses missing columns, duplicate keys and empty names', () => {
    expect(planImport('clients', parseCsv('name\nAcme\n'), ctx()).errors[0].message).toMatch(/code/);
    const dup = planImport('clients', parseCsv('code,name\nX,One\nx,Two\n'), ctx());
    expect(dup.errors).toEqual([{ line: 3, message: 'code X appears more than once' }]);
    expect(planImport('clients', parseCsv('code,name\nX,\n'), ctx()).errors[0].message).toMatch(/name/);
  });
});

describe('import plan: users', () => {
  const header = 'email,full_name,employee_code,phone,hire_date,department_code,manager_email,role\n';

  it('creates and updates people, linking managers by email, also within the same file', () => {
    const csv = header +
      'boss@fc.io.vn,Boss,E01,0900000001,2018-03-01,FIN,,manager\n' +
      'new@fc.io.vn,New Person,E02,,2026-12-01,FIN,boss@fc.io.vn,\n' +
      'OLD@fc.io.vn,Old Person,E03,,2020-01-15,,new@fc.io.vn,\n';
    const p = planImport('users', parseCsv(csv), ctx());
    expect(p.errors).toEqual([]);
    expect(p.rows.map((r) => [r.action, r.key])).toEqual([
      ['create', 'boss@fc.io.vn'], ['create', 'new@fc.io.vn'], ['update', 'old@fc.io.vn'],
    ]);
    expect(p.rows[1].values.role).toBe('employee');
  });

  it('only gives employee or manager to new people, and never changes an existing role', () => {
    const p = planImport('users', parseCsv(header + 'x@fc.io.vn,X,,,,,,director\n'), ctx());
    expect(p.errors[0].message).toMatch(/role/);
    const q = planImport('users', parseCsv(header + 'old@fc.io.vn,Old,,,,,,manager\n'), ctx());
    expect(q.errors).toEqual([]);
    expect(q.rows[0].values.role).toBeUndefined();
  });

  it('checks dates, emails, departments, managers and loops', () => {
    const bad = planImport('users', parseCsv(header +
      'a@fc.io.vn,A,,,2026-13-01,,,\n' +
      'not-an-email,B,,,,,,\n' +
      'c@fc.io.vn,C,,,,NOPE,,\n' +
      'd@fc.io.vn,D,,,,,ghost@fc.io.vn,\n' +
      'e@fc.io.vn,E,,,,,f@fc.io.vn,\n' +
      'f@fc.io.vn,F,,,,,e@fc.io.vn,\n'), ctx());
    expect(bad.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(bad.errors[4].message).toMatch(/loop/);
    expect(bad.errors[5].message).toMatch(/loop/);
  });

  it('limits a file to 1000 rows', () => {
    const rows = Array.from({ length: 1001 }, (_, i) => `u${i}@fc.io.vn,U${i},,,,,,`).join('\n');
    expect(planImport('users', parseCsv(header + rows), ctx()).errors[0].message).toMatch(/1000/);
  });
});
