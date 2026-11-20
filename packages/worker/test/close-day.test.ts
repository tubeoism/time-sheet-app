import { beforeEach, describe, expect, it } from 'vitest';
import { closeDay, closePreviousDay } from '../src/jobs/close-day';
import { checkIn, checkOut } from '../src/services/attendance';
import { meta, seedShift, seedUser, testEnv, vn } from './helpers';

const friday = '2026-11-20';
const sunday = '2026-11-22';
const monday = '2026-11-23';

async function days(date: string) {
  const { results } = await testEnv.DB.prepare('SELECT user_id, status, first_in, last_out, finalized_at FROM attendance_days WHERE date = ? ORDER BY user_id').bind(date).all();
  return results as { user_id: number; status: string; first_in: string | null; last_out: string | null; finalized_at: string | null }[];
}

beforeEach(async () => {
  await seedShift();
});

describe('close-day job (T11-T14)', () => {
  it('T11: check-in without check-out closes as missing', async () => {
    const u = await seedUser();
    await checkIn(testEnv, u, meta, vn(friday, '08:30'));
    await closeDay(testEnv, friday);
    expect((await days(friday))[0].status).toBe('missing');
  });

  it('T12: a working day with no logs closes as absent', async () => {
    const u = await seedUser();
    const r = await closeDay(testEnv, monday);
    expect(r.absentCreated).toBe(1);
    expect(await days(monday)).toMatchObject([{ user_id: u, status: 'absent' }]);
  });

  it('T13: a non-working day creates no records', async () => {
    await seedUser();
    const r = await closeDay(testEnv, sunday);
    expect(r.absentCreated).toBe(0);
    expect(await days(sunday)).toHaveLength(0);
  });

  it('T14: running twice gives the same result and no duplicates', async () => {
    const present = await seedUser();
    await seedUser();
    await checkIn(testEnv, present, meta, vn(friday, '08:30'));
    await checkOut(testEnv, present, meta, vn(friday, '17:30'));
    await closeDay(testEnv, friday, '2026-11-20T17:30:00Z');
    const first = await days(friday);
    const second = await closeDay(testEnv, friday, '2026-11-20T18:00:00Z');
    expect(await days(friday)).toEqual(first);
    expect(second.absentCreated).toBe(0);
    expect(first).toHaveLength(2);
    expect(first.find((d) => d.user_id === present)).toMatchObject({ status: 'present', finalized_at: '2026-11-20T17:30:00Z' });
  });

  it('keeps late status for a completed late day', async () => {
    const u = await seedUser();
    await checkIn(testEnv, u, meta, vn(friday, '09:00'));
    await checkOut(testEnv, u, meta, vn(friday, '17:30'));
    await closeDay(testEnv, friday);
    expect((await days(friday))[0].status).toBe('late');
  });

  it('skips locked days', async () => {
    const u = await seedUser();
    await checkIn(testEnv, u, meta, vn(friday, '08:30'));
    await testEnv.DB.prepare('UPDATE attendance_days SET is_locked = 1').run();
    const r = await closeDay(testEnv, friday);
    expect(r.skippedLocked).toBe(1);
    expect((await days(friday))[0].status).toBe('present');
  });

  it('ignores inactive users and users created after the day', async () => {
    await seedUser({ status: 'inactive' });
    await seedUser({ createdAt: '2026-12-01 00:00:00' });
    const r = await closeDay(testEnv, friday);
    expect(r.absentCreated).toBe(0);
  });

  it('records the last closed day and an audit entry', async () => {
    await closeDay(testEnv, friday);
    const s = await testEnv.DB.prepare("SELECT value FROM app_settings WHERE key = 'last_day_closed'").first<{ value: string }>();
    expect(s?.value).toBe(friday);
    const a = await testEnv.DB.prepare("SELECT action, channel FROM audit_log WHERE action = 'close_day'").first();
    expect(a).toMatchObject({ action: 'close_day', channel: 'system' });
  });

  it('cron at 00:30 local closes the previous local day', async () => {
    await seedUser();
    // 2026-11-23 00:30 Vietnam time = 2026-11-22 17:30 UTC; the day to close is Sunday 22nd... which is not a work day
    const sundayRun = Date.parse('2026-11-22T17:30:00Z');
    expect((await closePreviousDay(testEnv, sundayRun)).workDate).toBe(sunday);
    // 2026-11-21 00:30 local run closes Friday
    const fridayRun = Date.parse('2026-11-20T17:30:00Z');
    expect((await closePreviousDay(testEnv, fridayRun)).workDate).toBe('2026-11-20');
  });
});
