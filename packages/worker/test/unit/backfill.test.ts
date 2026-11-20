import { describe, expect, it } from 'vitest';
import { planBackfill, type BackfillInput, type DayRow, type RawLogRow } from '../../src/domain/backfill';
import type { ShiftRules } from '../../src/domain/attendance';

const shift: ShiftRules = { startTime: '08:30', endTime: '17:30', breakStart: '12:00', breakMinutes: 60, graceMinutes: 15, workDays: [1, 2, 3, 4, 5] };

const day = (o: Partial<DayRow> & Pick<DayRow, 'id' | 'date'>): DayRow => ({
  user_id: 1, shift_id: 1, first_in: null, last_out: null, total_work_minutes: 0, late_minutes: 0, early_minutes: 0, status: 'present', is_locked: 0, ...o,
});
const log = (id: number, type: 'IN' | 'OUT', timestamp: string, user_id = 1): RawLogRow => ({ id, user_id, type, timestamp });

const plan = (over: Partial<BackfillInput>) =>
  planBackfill({ rawLogs: [], days: [], shifts: { 1: shift }, defaultShift: shift, todayLocal: '2026-12-01', ...over });

describe('planBackfill', () => {
  it('recomputes lateness that the UTC bug missed (08:46 local was treated as 01:46)', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-20T01:46:00Z'), log(2, 'OUT', '2026-11-20T10:30:00Z')],
      days: [day({ id: 10, date: '2026-11-20', first_in: '2026-11-20T01:46:00Z', last_out: '2026-11-20T10:30:00Z', late_minutes: 0, early_minutes: 0, total_work_minutes: 0, status: 'present' })],
    });
    expect(p.dayActions).toHaveLength(1);
    expect(p.dayActions[0]).toMatchObject({ kind: 'update', after: { late_minutes: 16, early_minutes: 0, total_work_minutes: 464, status: 'late' } });
    expect(p.summary).toMatchObject({ updated: 1, moved: 0, needsReview: 0 });
  });

  it('moves a row to the local date when a pre-07:00 check-in landed on the previous UTC day', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-19T23:30:00Z'), log(2, 'OUT', '2026-11-19T23:50:00Z')],
      days: [day({ id: 10, date: '2026-11-19', first_in: '2026-11-19T23:30:00Z' })],
    });
    expect(p.dayActions[0]).toMatchObject({ kind: 'move', before: { date: '2026-11-19' }, after: { date: '2026-11-20' } });
  });

  it('reports a conflict instead of merging when the target local day already has a row', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-19T23:30:00Z'), log(2, 'IN', '2026-11-20T01:30:00Z')],
      days: [day({ id: 10, date: '2026-11-19' }), day({ id: 11, date: '2026-11-20' })],
    });
    expect(p.dayActions.filter((a) => a.kind === 'move')).toHaveLength(0);
    expect(p.review).toMatchObject([{ kind: 'conflict_same_local_day', dayId: 10 }]);
  });

  it('flags rows whose logs straddle local midnight', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-20T01:30:00Z'), log(2, 'OUT', '2026-11-20T17:30:00Z')],
      days: [day({ id: 10, date: '2026-11-20' })],
    });
    expect(p.review[0]).toMatchObject({ kind: 'split_across_local_days' });
    expect(p.dayActions).toHaveLength(0);
  });

  it('lists rows without raw logs, locked rows and out-only rows, and never changes them', () => {
    const p = plan({
      rawLogs: [log(1, 'OUT', '2026-11-18T10:00:00Z')],
      days: [
        day({ id: 1, date: '2026-11-17' }),
        day({ id: 2, date: '2026-11-18' }),
        day({ id: 3, date: '2026-11-16', is_locked: 1 }),
      ],
    });
    expect(p.review.map((r) => r.kind).sort()).toEqual(['locked', 'no_check_in_log', 'orphan_no_logs']);
    expect(p.dayActions).toHaveLength(0);
  });

  it('leaves already-correct rows alone and counts them', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-20T01:30:00Z'), log(2, 'OUT', '2026-11-20T10:30:00Z')],
      days: [day({ id: 10, date: '2026-11-20', first_in: '2026-11-20T01:30:00Z', last_out: '2026-11-20T10:30:00Z', total_work_minutes: 480, status: 'present' })],
    });
    expect(p.summary).toMatchObject({ unchanged: 1, updated: 0, moved: 0, needsReview: 0 });
  });

  it('normalises legacy SQLite timestamps and fills work_date for every raw log', () => {
    const p = plan({ rawLogs: [log(1, 'IN', '2026-11-19 23:30:00'), log(2, 'IN', '2026-11-20T01:30:00Z')] });
    expect(p.rawLogUpdates).toEqual([
      { id: 1, timestamp: '2026-11-19T23:30:00Z', work_date: '2026-11-20' },
      { id: 2, timestamp: '2026-11-20T01:30:00Z', work_date: '2026-11-20' },
    ]);
    expect(p.summary.rawLogsChanged).toBe(1);
  });

  it('marks a past day with a check-in and no check-out as missing, today as still open', () => {
    const past = plan({
      rawLogs: [log(1, 'IN', '2026-11-20T01:30:00Z')],
      days: [day({ id: 10, date: '2026-11-20', first_in: '2026-11-20T01:30:00Z' })],
    });
    expect(past.dayActions[0].after.status).toBe('missing');
    const open = plan({
      todayLocal: '2026-11-20',
      rawLogs: [log(1, 'IN', '2026-11-20T01:30:00Z')],
      days: [day({ id: 10, date: '2026-11-20', first_in: '2026-11-20T01:30:00Z' })],
    });
    expect(open.dayActions).toHaveLength(0);
    expect(open.summary.unchanged).toBe(1);
  });

  it('is idempotent: a row already moved to its local date plans no further change', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-20T23:30:00Z'), log(2, 'OUT', '2026-11-21T10:30:00Z')],
      days: [day({ id: 10, date: '2026-11-21', first_in: '2026-11-20T23:30:00Z', last_out: '2026-11-21T10:30:00Z', late_minutes: 0, early_minutes: 0, total_work_minutes: 600, status: 'present' })],
    });
    expect(p.review).toEqual([]);
    expect(p.dayActions).toEqual([]);
    expect(p.summary.unchanged).toBe(1);
  });

  it('keeps users independent of each other', () => {
    const p = plan({
      rawLogs: [log(1, 'IN', '2026-11-19T23:30:00Z', 1), log(2, 'IN', '2026-11-20T01:30:00Z', 2)],
      days: [day({ id: 10, user_id: 1, date: '2026-11-19' }), day({ id: 11, user_id: 2, date: '2026-11-20', first_in: '2026-11-20T01:30:00Z', status: 'missing' })],
    });
    expect(p.dayActions).toHaveLength(1);
    expect(p.dayActions[0]).toMatchObject({ userId: 1, kind: 'move' });
  });
});
