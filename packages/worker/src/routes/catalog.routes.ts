import { Hono } from 'hono';
import type { Context } from 'hono';
import { clientSchema, projectSchema, updateClientSchema, updateProjectSchema } from '@time-sheet/shared';
import type { Client, ProjectAdmin } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import { clientMeta } from '../lib/request-meta';
import { nowIso } from '../lib/time';
import * as auditRepo from '../db/audit.repo';

// Clients and the projects under them. Admin and HR manage them; Directors read.
export const catalogRoutes = new Hono<AppEnv>();
catalogRoutes.use('*', requireAuth);

const VIEW = ['admin', 'hr', 'director'];
const EDIT = ['admin', 'hr'];

const audit = (c: Context<AppEnv>, action: string, entity: string, entityId: number, before?: unknown, after?: unknown) => {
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

const duplicate = (what: string) => (err: unknown) => {
  if (String(err).includes('UNIQUE')) throw new ApiError(409, 'duplicate', `This ${what} code is already used`);
  throw err;
};

const findClient = (c: Context<AppEnv>, id: number) =>
  c.env.DB.prepare('SELECT id, code, name, is_active FROM clients WHERE id = ?').bind(id).first<Client>();

const PROJECT_SELECT = `SELECT p.id, p.code, p.name, p.description, CAST(COALESCE(p.is_active, 1) AS INTEGER) AS is_active, p.client_id,
  c.code AS client_code, c.name AS client_name FROM projects p LEFT JOIN clients c ON c.id = p.client_id`;

const findProject = (c: Context<AppEnv>, id: number) => c.env.DB.prepare(`${PROJECT_SELECT} WHERE p.id = ?`).bind(id).first<ProjectAdmin>();

async function checkClient(c: Context<AppEnv>, clientId: number | null | undefined): Promise<void> {
  if (clientId === undefined || clientId === null) return;
  if (!(await findClient(c, clientId))) throw new ApiError(400, 'validation_error', 'client_id: no client with this id');
}

catalogRoutes.get('/clients', requireRole(...VIEW), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, code, name, is_active FROM clients ORDER BY code').all<Client>();
  return c.json(results);
});

catalogRoutes.post('/clients', requireRole(...EDIT), async (c) => {
  const body = await parseJsonBody(c, clientSchema);
  const res = await c.env.DB.prepare('INSERT INTO clients (code, name, is_active, created_at) VALUES (?, ?, 1, ?)')
    .bind(body.code, body.name, nowIso()).run().catch(duplicate('client'));
  const id = Number(res.meta.last_row_id);
  await audit(c, 'client_created', 'client', id, undefined, body).run();
  return c.json(await findClient(c, id), 201);
});

catalogRoutes.patch('/clients/:id', requireRole(...EDIT), async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await parseJsonBody(c, updateClientSchema);
  const before = await findClient(c, id);
  if (!before) throw new ApiError(404, 'not_found', 'Client not found');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE clients SET name = COALESCE(?, name), is_active = COALESCE(?, is_active) WHERE id = ?')
      .bind(body.name ?? null, body.is_active === undefined ? null : body.is_active ? 1 : 0, id),
    audit(c, 'client_updated', 'client', id, before, body),
  ]);
  return c.json(await findClient(c, id));
});

catalogRoutes.get('/projects', requireRole(...VIEW), async (c) => {
  const { results } = await c.env.DB.prepare(`${PROJECT_SELECT} ORDER BY c.code, p.code`).all<ProjectAdmin>();
  return c.json(results);
});

catalogRoutes.post('/projects', requireRole(...EDIT), async (c) => {
  const body = await parseJsonBody(c, projectSchema);
  await checkClient(c, body.client_id);
  const res = await c.env.DB.prepare('INSERT INTO projects (code, name, description, is_active, client_id) VALUES (?, ?, ?, 1, ?)')
    .bind(body.code, body.name, body.description || null, body.client_id ?? null).run().catch(duplicate('project'));
  const id = Number(res.meta.last_row_id);
  await audit(c, 'project_created', 'project', id, undefined, body).run();
  return c.json(await findProject(c, id), 201);
});

catalogRoutes.patch('/projects/:id', requireRole(...EDIT), async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await parseJsonBody(c, updateProjectSchema);
  const before = await findProject(c, id);
  if (!before) throw new ApiError(404, 'not_found', 'Project not found');
  await checkClient(c, body.client_id);
  const sets: string[] = [];
  const values: unknown[] = [];
  if (body.name !== undefined) { sets.push('name = ?'); values.push(body.name); }
  if (body.description !== undefined) { sets.push('description = ?'); values.push(body.description || null); }
  if (body.client_id !== undefined) { sets.push('client_id = ?'); values.push(body.client_id); }
  if (body.is_active !== undefined) { sets.push('is_active = ?'); values.push(body.is_active ? 1 : 0); }
  if (!sets.length) return c.json(before);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).bind(...values, id),
    audit(c, 'project_updated', 'project', id, before, body),
  ]);
  return c.json(await findProject(c, id));
});
