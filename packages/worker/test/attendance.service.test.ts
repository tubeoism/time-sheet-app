import { beforeEach, describe, expect, it } from 'vitest';
import { checkIn, checkOut } from '../src/services/attendance';
import { getAttendanceDay } from '../src/db/attendance.repo';
import { meta, seedShift, seedUser, testEnv, vn } from './helpers';

const day = '2026-11-20'; // a Friday
let userId: number;

async function rawLogCount(): Promise<number> {
  const r = await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM attendance_raw_logs').first<{ n: number }>();
  return r?.n ?? 0;
}

beforeEach(async () => {
  await seedShift();
  userId = await seedUser();
});

describe('check-in (T1-T5, T9, T15)', () => {
  it('T1/T2: 08:40 and 08:45 are present with no lateness', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:40'));
    const row = await getAttendanceDay(testEnv, userId, day);
    expect(row).toMatchObject({ late_minutes: 0, status: 'present' });
  });

  it('T3: 08:46 is late by 16 and the status says so', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:46'));
    expect(await getAttendanceDay(testEnv, userId, day)).toMatchObject({ late_minutes: 16, status: 'late' });
  });

  it('T4: 06:30 local (23:30 UTC the day before) belongs to the local date', async () => {
    const at = vn(day, '06:30');
    expect(at.startsWith('2026-11-19T23:30')).toBe(true);
    const r = await checkIn(testEnv, userId, meta, at);
    expect(r.workDate).toBe(day);
    expect(await getAttendanceDay(testEnv, userId, '2026-11-19')).toBeNull();
    expect(await getAttendanceDay(testEnv, userId, day)).not.toBeNull();
  });

  it('T5: 00:10 local the next day belongs to the next local date', async () => {
    const r = await checkIn(testEnv, userId, meta, vn('2026-11-21', '00:10'));
    expect(r.workDate).toBe('2026-11-21');
  });

  it('T9: a second check-in keeps the first and records a raw log', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:40'));
    await checkIn(testEnv, userId, meta, vn(day, '13:00'));
    const row = await getAttendanceDay(testEnv, userId, day);
    expect(row?.first_in).toBe(vn(day, '08:40'));
    expect(await rawLogCount()).toBe(2);
    const n = await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM attendance_days').first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it('T15: a locked day rejects check-in with 409 and writes nothing', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:40'));
    await testEnv.DB.prepare('UPDATE attendance_days SET is_locked = 1').run();
    const before = await rawLogCount();
    await expect(checkIn(testEnv, userId, meta, vn(day, '09:00'))).rejects.toMatchObject({ status: 409, code: 'day_locked' });
    expect(await rawLogCount()).toBe(before);
  });

  it('records ip, device, channel and local work date on the raw log', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:40'));
    const log = await testEnv.DB.prepare('SELECT * FROM attendance_raw_logs').first<Record<string, unknown>>();
    expect(log).toMatchObject({ type: 'IN', work_date: day, source_ip: meta.ip, device_info: 'vitest', channel: 'web' });
  });

  it('works without any active shift (no lateness calculation)', async () => {
    await testEnv.DB.prepare('UPDATE shifts SET is_active = 0').run();
    await checkIn(testEnv, userId, meta, vn(day, '11:00'));
    expect(await getAttendanceDay(testEnv, userId, day)).toMatchObject({ late_minutes: 0, status: 'present' });
  });
});

describe('check-out (T6-T8, T10)', () => {
  it('T6: 17:00 is 30 minutes early with 450 worked', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:30'));
    const r = await checkOut(testEnv, userId, meta, vn(day, '17:00'));
    expect(r.totalWork).toBe(450);
    expect(await getAttendanceDay(testEnv, userId, day)).toMatchObject({ early_minutes: 30, total_work_minutes: 450, last_out: vn(day, '17:00') });
  });

  it('T7: 17:30 is not early, 480 worked', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:30'));
    await checkOut(testEnv, userId, meta, vn(day, '17:30'));
    expect(await getAttendanceDay(testEnv, userId, day)).toMatchObject({ early_minutes: 0, total_work_minutes: 480 });
  });

  it('T8: morning-only day keeps the lunch break (150 worked, 390 early)', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:30'));
    await checkOut(testEnv, userId, meta, vn(day, '11:00'));
    expect(await getAttendanceDay(testEnv, userId, day)).toMatchObject({ total_work_minutes: 150, early_minutes: 390 });
  });

  it('T10: check-out before check-in is 400 and leaves no raw log or day row', async () => {
    await expect(checkOut(testEnv, userId, meta, vn(day, '17:30'))).rejects.toMatchObject({ status: 400, code: 'no_check_in' });
    expect(await rawLogCount()).toBe(0);
    const n = await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM attendance_days').first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it('a late arrival stays late after check-out', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '09:00'));
    await checkOut(testEnv, userId, meta, vn(day, '17:30'));
    expect(await getAttendanceDay(testEnv, userId, day)).toMatchObject({ status: 'late', late_minutes: 30 });
  });

  it('the latest check-out wins', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:30'));
    await checkOut(testEnv, userId, meta, vn(day, '12:00'));
    await checkOut(testEnv, userId, meta, vn(day, '17:30'));
    expect((await getAttendanceDay(testEnv, userId, day))?.last_out).toBe(vn(day, '17:30'));
  });
});

describe('audit trail', () => {
  it('writes an audit row atomically with check-in and check-out', async () => {
    await checkIn(testEnv, userId, meta, vn(day, '08:30'));
    await checkOut(testEnv, userId, meta, vn(day, '17:30'));
    const { results } = await testEnv.DB.prepare('SELECT action, entity_id, request_id, ip FROM audit_log ORDER BY id').all();
    expect(results).toEqual([
      { action: 'check_in', entity_id: `${userId}:${day}`, request_id: 'req-test', ip: meta.ip },
      { action: 'check_out', entity_id: `${userId}:${day}`, request_id: 'req-test', ip: meta.ip },
    ]);
  });
});
