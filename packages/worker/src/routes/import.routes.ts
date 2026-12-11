import { Hono } from 'hono';
import type { Context } from 'hono';
import { importBodySchema } from '@time-sheet/shared';
import type { ImportResult } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import { clientMeta } from '../lib/request-meta';
import { nowIso } from '../lib/time';
import { parseCsv, toCsv } from '../lib/csv';
import { IMPORT_COLUMNS, IMPORT_ENTITIES, planImport, type ImportContext, type ImportEntity, type ImportPlan } from '../domain/imports';
import * as auditRepo from '../db/audit.repo';
import * as usersRepo from '../db/users.repo';

// Bulk import from CSV for admin and HR. ?dry_run=1 checks and previews
// without writing. A real run writes every row or none (one D1 batch), adds
// new rows and updates rows matched by code or email, and never deletes.
// Rows travel as one JSON parameter (json_each), so a file of any size is a
// handful of statements.
export const importRoutes = new Hono<AppEnv>();
importRoutes.use('*', requireAuth);

const TEMPLATE_EXAMPLES: Record<ImportEntity, string[][]> = {
  departments: [['IT', 'Information Technology'], ['HR', 'Human Resources']],
  clients: [['ACME', 'Acme Corporation']],
  projects: [['ACME-WEB', 'Acme website', 'ACME', 'Website rebuild', 'yes']],
  users: [['lan.nguyen@example.com', 'Nguyễn Thị Lan', 'E001', '0901234567', '2024-05-02', 'IT', 'minh.tran@example.com', 'employee']],
};

function entityParam(raw: string): ImportEntity {
  if (!(IMPORT_ENTITIES as readonly string[]).includes(raw)) throw new ApiError(404, 'not_found', 'Unknown import type');
  return raw as ImportEntity;
}

importRoutes.get('/import/:entity/template', requireRole('admin', 'hr', 'director'), (c) => {
  const entity = entityParam(c.req.param('entity'));
  const cols = [...IMPORT_COLUMNS[entity].required, ...IMPORT_COLUMNS[entity].optional];
  // BOM so Excel opens Vietnamese names correctly.
  const body = '﻿' + toCsv(cols, TEMPLATE_EXAMPLES[entity]);
  return c.body(body, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${entity}-template.csv"`,
  });
});

async function loadContext(c: Context<AppEnv>): Promise<ImportContext> {
  const db = c.env.DB;
  const [depts, clients, projects, users] = await Promise.all([
    db.prepare('SELECT id, upper(code) AS code FROM departments WHERE code IS NOT NULL').all<{ id: number; code: string }>(),
    db.prepare('SELECT id, upper(code) AS code FROM clients').all<{ id: number; code: string }>(),
    db.prepare('SELECT id, upper(code) AS code FROM projects').all<{ id: number; code: string }>(),
    db.prepare('SELECT id, lower(email) AS email, role, manager_id FROM users').all<{ id: number; email: string; role: string; manager_id: number | null }>(),
  ]);
  return {
    departments: new Map(depts.results.map((r) => [r.code, r.id])),
    clients: new Map(clients.results.map((r) => [r.code, r.id])),
    projects: new Map(projects.results.map((r) => [r.code, r.id])),
    users: new Map(users.results.map((r) => [r.email, { id: r.id, role: r.role, manager_id: r.manager_id }])),
  };
}

/** Employee codes are unique: check against the file and the database before writing. */
async function checkEmployeeCodes(c: Context<AppEnv>, plan: ImportPlan): Promise<void> {
  const { results } = await c.env.DB.prepare('SELECT lower(email) AS email, employee_code FROM users WHERE employee_code IS NOT NULL')
    .all<{ email: string; employee_code: string }>();
  const owner = new Map(results.map((r) => [r.employee_code, r.email]));
  const inFile = new Map<string, number>();
  for (const r of plan.rows) {
    const code = r.values.employee_code as string | null;
    if (!code) continue;
    if (inFile.has(code)) plan.errors.push({ line: r.line, message: `employee_code ${code} appears more than once` });
    inFile.set(code, r.line);
    const o = owner.get(code);
    if (o && o !== r.key) plan.errors.push({ line: r.line, message: `employee_code ${code} already belongs to ${o}` });
  }
  plan.errors.sort((a, b) => a.line - b.line);
}

const j = (field: string) => `json_extract(value, '$.${field}')`;

function statements(c: Context<AppEnv>, plan: ImportPlan, at: string): D1PreparedStatement[] {
  const db = c.env.DB;
  const pick = (action: 'create' | 'update') =>
    JSON.stringify(plan.rows.filter((r) => r.action === action).map((r) => ({ key: r.key, ...r.values })));
  const creates = pick('create');
  const updates = pick('update');
  const out: D1PreparedStatement[] = [];
  switch (plan.entity) {
    case 'departments':
      out.push(db.prepare(`INSERT INTO departments (code, name) SELECT ${j('key')}, ${j('name')} FROM json_each(?)`).bind(creates));
      out.push(db.prepare(
        `UPDATE departments SET name = (SELECT ${j('name')} FROM json_each(?1) WHERE ${j('key')} = upper(departments.code))
         WHERE upper(code) IN (SELECT ${j('key')} FROM json_each(?1))`
      ).bind(updates));
      break;
    case 'clients':
      out.push(db.prepare(`INSERT INTO clients (code, name, is_active, created_at) SELECT ${j('key')}, ${j('name')}, 1, ? FROM json_each(?)`).bind(at, creates));
      out.push(db.prepare(
        `UPDATE clients SET name = (SELECT ${j('name')} FROM json_each(?1) WHERE ${j('key')} = upper(clients.code))
         WHERE upper(code) IN (SELECT ${j('key')} FROM json_each(?1))`
      ).bind(updates));
      break;
    case 'projects':
      out.push(db.prepare(
        `INSERT INTO projects (code, name, description, is_active, client_id)
         SELECT ${j('key')}, ${j('name')}, ${j('description')}, COALESCE(${j('active')}, 1),
                (SELECT id FROM clients WHERE upper(clients.code) = ${j('client_code')})
         FROM json_each(?)`
      ).bind(creates));
      for (const [col, expr] of [
        ['name', j('name')],
        ['client_id', `(SELECT id FROM clients WHERE upper(clients.code) = ${j('client_code')})`],
        ['description', `COALESCE(${j('description')}, projects.description)`],
        ['is_active', `COALESCE(${j('active')}, projects.is_active)`],
      ] as const) {
        out.push(db.prepare(
          `UPDATE projects SET ${col} = (SELECT ${expr} FROM json_each(?1) WHERE ${j('key')} = upper(projects.code))
           WHERE upper(code) IN (SELECT ${j('key')} FROM json_each(?1))`
        ).bind(updates));
      }
      break;
    case 'users': {
      const dept = `(SELECT id FROM departments WHERE upper(departments.code) = ${j('department_code')} LIMIT 1)`;
      out.push(db.prepare(
        `INSERT INTO users (email, full_name, role, employee_code, phone, hire_date, dept_id, status, created_at)
         SELECT ${j('key')}, ${j('full_name')}, ${j('role')}, ${j('employee_code')}, ${j('phone')}, ${j('hire_date')}, ${dept}, 'active', ?
         FROM json_each(?)`
      ).bind(at, creates));
      // Blank cells keep what is there; the role of an existing person never changes here.
      for (const [col, expr] of [
        ['full_name', j('full_name')],
        ['employee_code', `COALESCE(${j('employee_code')}, users.employee_code)`],
        ['phone', `COALESCE(${j('phone')}, users.phone)`],
        ['hire_date', `COALESCE(${j('hire_date')}, users.hire_date)`],
        ['dept_id', `COALESCE(${dept}, users.dept_id)`],
      ] as const) {
        out.push(db.prepare(
          `UPDATE users SET ${col} = (SELECT ${expr} FROM json_each(?1) WHERE ${j('key')} = lower(users.email))
           WHERE lower(email) IN (SELECT ${j('key')} FROM json_each(?1))`
        ).bind(updates));
      }
      // Managers last, so a manager added in the same file already exists.
      const withManager = JSON.stringify(plan.rows.filter((r) => r.values.manager_email).map((r) => ({ key: r.key, manager_email: r.values.manager_email })));
      out.push(db.prepare(
        `UPDATE users SET manager_id = (
           SELECT m.id FROM json_each(?1) JOIN users m ON lower(m.email) = ${j('manager_email')} WHERE ${j('key')} = lower(users.email))
         WHERE lower(email) IN (SELECT ${j('key')} FROM json_each(?1))`
      ).bind(withManager));
      break;
    }
  }
  return out;
}

importRoutes.post('/import/:entity', requireRole('admin', 'hr'), async (c) => {
  const entity = entityParam(c.req.param('entity'));
  const dryRun = ['1', 'true', 'yes'].includes(c.req.query('dry_run') ?? '');
  const body = await parseJsonBody(c, importBodySchema);

  let table;
  try {
    table = parseCsv(body.csv);
  } catch (err) {
    throw new ApiError(400, 'import_invalid', 'The file could not be read as CSV', [{ line: 1, message: err instanceof Error ? err.message : String(err) }]);
  }
  if (!table.rows.length) throw new ApiError(400, 'import_invalid', 'The file has no rows', [{ line: 1, message: 'No data rows under the header' }]);

  const plan = planImport(entity, table, await loadContext(c));
  if (entity === 'users') await checkEmployeeCodes(c, plan);
  if (plan.errors.length) {
    throw new ApiError(400, 'import_invalid', `${plan.errors.length} problem(s) in the file; nothing was imported`, plan.errors.slice(0, 200));
  }

  const result: ImportResult = {
    entity,
    dry_run: dryRun,
    created: plan.rows.filter((r) => r.action === 'create').length,
    updated: plan.rows.filter((r) => r.action === 'update').length,
    rows: plan.rows.map((r) => ({ line: r.line, action: r.action, key: r.key })),
  };
  if (dryRun) return c.json(result);

  const at = nowIso();
  const updatedKeys = plan.rows.filter((r) => r.action === 'update').map((r) => r.key);
  let before: unknown;
  if (entity === 'users' && updatedKeys.length) {
    const all = await usersRepo.listAll(c.env);
    const keys = new Set(updatedKeys);
    before = all.filter((u) => keys.has(u.email.toLowerCase())).map(usersRepo.toStaffUser);
  }
  const meta = clientMeta(c);
  await c.env.DB.batch([
    ...statements(c, plan, at),
    auditRepo.insertStatement(c.env, {
      actorId: c.get('session').sub, action: `import_${entity}`, entity: 'import', entityId: entity, before,
      after: { created: result.created, updated: result.updated, rows: plan.rows.map((r) => ({ line: r.line, action: r.action, key: r.key, ...r.values })) },
      at, channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    }),
  ]).catch((err: unknown) => {
    if (String(err).includes('UNIQUE')) throw new ApiError(409, 'duplicate', 'Another change used the same code or email at the same time; nothing was imported');
    throw err;
  });
  return c.json(result);
});
