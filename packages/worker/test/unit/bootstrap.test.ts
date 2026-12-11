import { testEnv as env } from '../helpers';
import { describe, expect, it } from 'vitest';
import { buildBootstrapSql, validatePassword } from '../../src/domain/bootstrap';
import { hashPassword, verifyPassword } from '../../src/lib/password';

async function run(sql: string): Promise<void> {
  const statements = sql
    .split('\n')
    .filter((l) => !l.startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const s of statements) await env.DB.prepare(s).run();
}

describe('bootstrap', () => {
  it('creates the standard shift and an admin whose password verifies', async () => {
    const hash = await hashPassword('a long enough password');
    await run(buildBootstrapSql({ email: ' Owner@Example.com ', fullName: 'Owner', passwordHash: hash }));

    const shift = await env.DB.prepare('SELECT * FROM shifts').all<Record<string, unknown>>();
    expect(shift.results).toHaveLength(1);
    expect(shift.results[0]).toMatchObject({ start_time: '08:30', end_time: '17:30', break_start: '12:00', grace_period_minutes: 15, work_days: '1,2,3,4,5', is_active: 1 });

    const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind('Owner@Example.com').first<Record<string, unknown>>();
    expect(user).toMatchObject({ role: 'admin', status: 'active', totp_enabled: 0 });
    expect(await verifyPassword('a long enough password', String(user?.password_hash))).toBe(true);
  });

  it('is safe to run twice: no second shift, no duplicate admin', async () => {
    const sql = buildBootstrapSql({ email: 'a@b.co', fullName: 'A', passwordHash: await hashPassword('another long password') });
    await run(sql);
    await run(sql);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM shifts').first<{ n: number }>())?.n).toBe(1);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>())?.n).toBe(1);
  });

  it('keeps quotes in names from breaking the SQL', async () => {
    await run(buildBootstrapSql({ email: 'o@b.co', fullName: "O'Brien", passwordHash: await hashPassword('yet another password') }));
    expect((await env.DB.prepare('SELECT full_name FROM users').first<{ full_name: string }>())?.full_name).toBe("O'Brien");
  });

  it('refuses a plain password in place of a hash and a bad email', () => {
    expect(() => buildBootstrapSql({ email: 'x@y.co', fullName: 'X', passwordHash: 'ChangeMe123!' })).toThrow(/hash/);
    expect(() => buildBootstrapSql({ email: "x'@y", fullName: 'X', passwordHash: 'pbkdf2-sha256$1$a$b' })).toThrow(/email/);
  });

  it('rejects short passwords and padded ones', () => {
    expect(validatePassword('short')).not.toHaveLength(0);
    expect(validatePassword(' padded password ')).not.toHaveLength(0);
    expect(validatePassword('twelve chars')).toHaveLength(0);
  });
});
