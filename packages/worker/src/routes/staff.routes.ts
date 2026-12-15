import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  balanceEntrySchema,
  createDepartmentSchema,
  createUserSchema,
  holidaySchema,
  leavePolicySchema,
  updateUserSchema,
} from '@time-sheet/shared';
import type { Department } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { assertTotpReauth, requireAuth, requireReauth, requireRole, requireTotpReauth } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import { clientMeta } from '../lib/request-meta';
import { getReauth } from '../lib/session';
import { nowIso } from '../lib/time';
import * as usersRepo from '../db/users.repo';
import * as auditRepo from '../db/audit.repo';
import * as identitiesRepo from '../db/identities.repo';
import * as policyRepo from '../db/policy.repo';
import * as ledgerRepo from '../db/ledger.repo';
import { wouldCreateManagerCycle } from '../domain/requests';
import { balanceSummary, leaveOverview } from '../services/balance';
import { isPrivileged } from '../domain/roles';

// Separation of duties: admin and HR manage the staff list; Directors may read
// it but not change it; only admin changes roles and leave policy; only HR
// enters or adjusts leave balances. Role and balance changes need a fresh
// email code (requireReauth); giving or removing admin, HR or Director, and
// leave policy, are admin settings and need the authenticator app.
export const staffRoutes = new Hono<AppEnv>();
staffRoutes.use('*', requireAuth);

const audit = (c: Context<AppEnv>, action: string, entity: string, entityId: string | number, before?: unknown, after?: unknown) => {
  const meta = clientMeta(c);
  return auditRepo.insertStatement(c.env, {
    actorId: c.get('session').sub, action, entity, entityId, before, after, channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
  });
};

function idParam(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'validation_error', 'Invalid id');
  return id;
}

async function assertReauth(c: Context<AppEnv>): Promise<void> {
  const r = await getReauth(c.req.raw, c.env.JWT_SECRET);
  if (!r || r.sub !== c.get('session').sub) throw new ApiError(403, 'reauth_required', 'Please confirm with a new code to continue');
}

async function checkManager(c: Context<AppEnv>, userId: number | null, managerId: number | null | undefined): Promise<void> {
  if (managerId === undefined || managerId === null) return;
  const manager = await usersRepo.findById(c.env, managerId);
  if (!manager || manager.status !== 'active') throw new ApiError(400, 'validation_error', 'manager_id: no active user with this id');
  if (userId !== null) {
    const map = await usersRepo.managerMap(c.env);
    if (wouldCreateManagerCycle(userId, managerId, (id) => map.get(id) ?? null)) {
      throw new ApiError(400, 'validation_error', 'manager_id: this would make a loop in the management line');
    }
  }
}

async function checkDepartment(c: Context<AppEnv>, deptId: number | null | undefined): Promise<void> {
  if (deptId === undefined || deptId === null) return;
  const d = await c.env.DB.prepare('SELECT id FROM departments WHERE id = ?').bind(deptId).first();
  if (!d) throw new ApiError(400, 'validation_error', 'dept_id: no department with this id');
}

const VIEW = ['admin', 'hr', 'director'];

staffRoutes.get('/users', requireRole(...VIEW), async (c) => {
  const users = await usersRepo.listAll(c.env);
  const [leave, zalo, telegram] = await Promise.all([
    leaveOverview(c.env, users),
    identitiesRepo.listByProvider(c.env, 'zalo'),
    identitiesRepo.listByProvider(c.env, 'telegram'),
  ]);
  return c.json(users.map((u) => {
    const z = zalo.get(u.id);
    const t = telegram.get(u.id);
    return {
      ...usersRepo.toStaffUser(u),
      zalo: z ? { display_name: z.display_name, linked_at: z.linked_at } : null,
      telegram: t ? { display_name: t.display_name, linked_at: t.linked_at } : null,
      leave: leave.get(u.id),
    };
  }));
});

staffRoutes.post('/users', requireRole('admin', 'hr'), async (c) => {
  const body = await parseJsonBody(c, createUserSchema);
  if (body.role !== 'employee') {
    if (c.get('session').role !== 'admin') throw new ApiError(403, 'forbidden', 'Only admin can give a role other than employee');
    if (isPrivileged(body.role)) await assertTotpReauth(c.req.raw, c.env.JWT_SECRET, c.get('session').sub);
    else await assertReauth(c);
  }
  if (await usersRepo.emailTaken(c.env, body.email)) throw new ApiError(409, 'email_taken', 'This email is already used');
  await checkManager(c, null, body.manager_id);
  await checkDepartment(c, body.dept_id);
  const res = await c.env.DB.prepare(
    `INSERT INTO users (email, full_name, role, dept_id, manager_id, employee_code, phone, hire_date, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
  )
    .bind(body.email, body.full_name, body.role, body.dept_id ?? null, body.manager_id ?? null, body.employee_code || null, body.phone || null, body.hire_date ?? null, nowIso())
    .run()
    .catch((err: unknown) => {
      if (String(err).includes('UNIQUE')) throw new ApiError(409, 'duplicate', 'Employee code already used');
      throw err;
    });
  const id = Number(res.meta.last_row_id);
  const row = (await usersRepo.findById(c.env, id))!;
  await audit(c, 'user_created', 'user', id, undefined, usersRepo.toStaffUser(row)).run();
  return c.json(usersRepo.toStaffUser(row), 201);
});

staffRoutes.patch('/users/:id', requireRole('admin', 'hr'), async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await parseJsonBody(c, updateUserSchema);
  const before = await usersRepo.findById(c.env, id);
  if (!before) throw new ApiError(404, 'not_found', 'User not found');
  const session = c.get('session');
  if (body.role !== undefined && body.role !== before.role) {
    if (session.role !== 'admin') throw new ApiError(403, 'forbidden', 'Only admin can change roles');
    if (id === session.sub) throw new ApiError(403, 'forbidden', 'You cannot change your own role');
    if (isPrivileged(body.role) || isPrivileged(before.role)) await assertTotpReauth(c.req.raw, c.env.JWT_SECRET, session.sub);
    else await assertReauth(c);
  }
  if (body.status === 'inactive' && id === session.sub) throw new ApiError(403, 'forbidden', 'You cannot deactivate yourself');
  await checkManager(c, id, body.manager_id);
  await checkDepartment(c, body.dept_id);

  const fields = ['full_name', 'role', 'status', 'dept_id', 'manager_id', 'employee_code', 'phone', 'hire_date'] as const;
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const f of fields) {
    if (body[f] === undefined) continue;
    sets.push(`${f} = ?`);
    values.push(body[f] === '' ? null : body[f]);
  }
  if (!sets.length) return c.json(usersRepo.toStaffUser(before));
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...values, id),
    audit(c, body.role !== undefined && body.role !== before.role ? 'user_role_changed' : 'user_updated', 'user', id, usersRepo.toStaffUser(before), body),
  ]).catch((err: unknown) => {
    if (String(err).includes('UNIQUE')) throw new ApiError(409, 'duplicate', 'Employee code already used');
    throw err;
  });
  return c.json(usersRepo.toStaffUser((await usersRepo.findById(c.env, id))!));
});

staffRoutes.get('/departments', requireRole(...VIEW), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, name, code FROM departments ORDER BY name').all<Department>();
  return c.json(results);
});

staffRoutes.post('/departments', requireRole('admin', 'hr'), async (c) => {
  const body = await parseJsonBody(c, createDepartmentSchema);
  const res = await c.env.DB.prepare('INSERT INTO departments (name, code) VALUES (?, ?)').bind(body.name, body.code || null).run();
  const id = Number(res.meta.last_row_id);
  await audit(c, 'department_created', 'department', id, undefined, body).run();
  return c.json({ id, name: body.name, code: body.code || null }, 201);
});

staffRoutes.get('/holidays', requireRole(...VIEW), async (c) => c.json(await policyRepo.listHolidays(c.env)));

staffRoutes.post('/holidays', requireRole('admin', 'hr'), async (c) => {
  const body = await parseJsonBody(c, holidaySchema);
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO holidays (date, name, created_by, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET name = excluded.name`).bind(body.date, body.name, c.get('session').sub, nowIso()),
    audit(c, 'holiday_set', 'holiday', body.date, undefined, body),
  ]);
  return c.json(body, 201);
});

staffRoutes.delete('/holidays/:date', requireRole('admin', 'hr'), async (c) => {
  const date = c.req.param('date');
  const res = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM holidays WHERE date = ?').bind(date),
    audit(c, 'holiday_removed', 'holiday', date),
  ]);
  if (!res[0].meta.changes) throw new ApiError(404, 'not_found', 'Holiday not found');
  return c.json({ success: true });
});

staffRoutes.get('/leave-policies', requireRole(...VIEW), async (c) => c.json(await policyRepo.listPolicies(c.env)));

// A new version, never an edit of the old one; applies from the first
// 1 January on or after effective_from.
staffRoutes.post('/leave-policies', requireRole('admin'), requireTotpReauth, async (c) => {
  const body = await parseJsonBody(c, leavePolicySchema);
  const at = nowIso();
  await c.env.DB.batch([
    policyRepo.insertPolicyStatement(c.env, body, c.get('session').sub, at),
    audit(c, 'leave_policy_created', 'leave_policy', body.effective_from, undefined, body),
  ]);
  return c.json(await policyRepo.listPolicies(c.env), 201);
});

staffRoutes.get('/users/:id/balance', requireRole(...VIEW), async (c) => {
  const id = idParam(c.req.param('id'));
  const [summary, entries] = await Promise.all([balanceSummary(c.env, id), ledgerRepo.listForUser(c.env, id, 'annual_leave')]);
  return c.json({ ...summary, entries });
});

// Opening balance (once per person, when they move onto the system) or a
// correction. Appended to the ledger, never edited.
staffRoutes.post('/users/:id/balance-entries', requireRole('hr'), requireReauth, async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await parseJsonBody(c, balanceEntrySchema);
  if (id === c.get('session').sub) throw new ApiError(403, 'forbidden', 'You cannot adjust your own balance');
  const user = await usersRepo.findById(c.env, id);
  if (!user) throw new ApiError(404, 'not_found', 'User not found');
  const at = nowIso();
  const entry = { userId: id, account: 'annual_leave' as const, bucket: String(body.year), amount: body.amount, kind: body.kind, note: body.note, createdBy: c.get('session').sub, at };
  await c.env.DB.batch([ledgerRepo.insertStatement(c.env, entry), audit(c, `balance_${body.kind}`, 'balance', id, undefined, body)]);
  return c.json(await balanceSummary(c.env, id), 201);
});
