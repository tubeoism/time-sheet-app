import type { Env } from '../env';

export type LedgerAccount = 'annual_leave' | 'makeup_minutes';

export interface LedgerRow {
  id: number;
  user_id: number;
  account: LedgerAccount;
  bucket: string;
  amount: number;
  kind: string;
  request_id: number | null;
  note: string | null;
  created_by: number | null;
  created_at: string;
}

export async function listForUser(env: Env, userId: number, account: LedgerAccount): Promise<LedgerRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM balance_ledger WHERE user_id = ? AND account = ? ORDER BY id')
    .bind(userId, account)
    .all<LedgerRow>();
  return results;
}

export async function listAllForAccount(env: Env, account: LedgerAccount): Promise<LedgerRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM balance_ledger WHERE account = ? ORDER BY id').bind(account).all<LedgerRow>();
  return results;
}

export async function listForRequest(env: Env, requestId: number): Promise<LedgerRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM balance_ledger WHERE request_id = ? ORDER BY id').bind(requestId).all<LedgerRow>();
  return results;
}

export interface LedgerInsert {
  userId: number;
  account: LedgerAccount;
  bucket: string;
  amount: number;
  kind: 'opening' | 'adjustment' | 'request' | 'reversal';
  requestId?: number | null;
  note?: string | null;
  createdBy: number | null;
  at: string;
}

const INSERT_COLUMNS = '(user_id, account, bucket, amount, kind, request_id, note, created_by, created_at)';

export function insertStatement(env: Env, e: LedgerInsert): D1PreparedStatement {
  return env.DB.prepare(`INSERT INTO balance_ledger ${INSERT_COLUMNS} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    e.userId, e.account, e.bucket, e.amount, e.kind, e.requestId ?? null, e.note ?? null, e.createdBy, e.at
  );
}

/**
 * Inserts only if the request is (still) in `status` with this exact decision
 * stamp, so a lost race on the status update writes no ledger rows in the
 * same batch.
 */
export function insertIfRequestStatement(
  env: Env,
  e: LedgerInsert & { requestId: number },
  guard: { status: string; stampColumn: 'decided_at' | 'cancelled_at'; stamp: string }
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO balance_ledger ${INSERT_COLUMNS}
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM requests WHERE id = ? AND status = ? AND ${guard.stampColumn} = ?)`
  ).bind(
    e.userId, e.account, e.bucket, e.amount, e.kind, e.requestId, e.note ?? null, e.createdBy, e.at,
    e.requestId, guard.status, guard.stamp
  );
}
