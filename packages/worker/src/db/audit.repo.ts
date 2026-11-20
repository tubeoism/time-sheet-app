import type { Env } from '../env';
import type { AuditLogEntry, AuditLogQuery } from '@time-sheet/shared';
import { addDays, nowIso, startOfLocalDay } from '../lib/time';

export interface AuditInput {
  actorId: number | null;
  action: string;
  entity: string;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
  channel?: string | null;
  ip?: string | null;
  requestId?: string | null;
  at?: string;
}

const INSERT_SQL = `INSERT INTO audit_log (at, actor_id, action, entity, entity_id, before_json, after_json, channel, ip, request_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function json(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}

/** Prepared statement, so callers can commit it atomically with the change it describes via DB.batch(). */
export function insertStatement(env: Env, e: AuditInput): D1PreparedStatement {
  return env.DB.prepare(INSERT_SQL).bind(
    e.at ?? nowIso(),
    e.actorId,
    e.action,
    e.entity,
    e.entityId === undefined || e.entityId === null ? null : String(e.entityId),
    json(e.before),
    json(e.after),
    e.channel ?? null,
    e.ip ?? null,
    e.requestId ?? null
  );
}

export async function write(env: Env, e: AuditInput): Promise<void> {
  await insertStatement(env, e).run();
}

export async function list(env: Env, q: AuditLogQuery): Promise<{ items: AuditLogEntry[]; nextBeforeId: number | null }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.entity) { where.push('entity = ?'); params.push(q.entity); }
  if (q.actor) { where.push('actor_id = ?'); params.push(q.actor); }
  if (q.from) { where.push('at >= ?'); params.push(startOfLocalDay(q.from)); }
  if (q.to) { where.push('at < ?'); params.push(startOfLocalDay(addDays(q.to, 1))); }
  if (q.before_id) { where.push('id < ?'); params.push(q.before_id); }
  const sql = `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  const { results } = await env.DB.prepare(sql).bind(...params, q.limit + 1).all<AuditLogEntry>();
  const hasMore = results.length > q.limit;
  const items = hasMore ? results.slice(0, q.limit) : results;
  return { items, nextBeforeId: hasMore ? items[items.length - 1].id : null };
}
