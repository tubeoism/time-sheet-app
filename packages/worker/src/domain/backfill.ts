// Pure planner for repairing attendance data written before the Vietnam-time
// fix. attendance_raw_logs is the source of truth; attendance_days is derived.
// Nothing here touches a database: the script feeds rows in and gets a plan
// (plus a review list) out, so a dry run can be inspected before anything is applied.
import { computeDayStatus, earlyMinutes, lateMinutes, workMinutes, type ShiftRules } from './attendance';
import { normalizeTimestamp, workDateOf } from '../lib/time';

export interface RawLogRow {
  id: number;
  user_id: number;
  type: 'IN' | 'OUT';
  timestamp: string;
}

export interface DayRow {
  id: number;
  user_id: number;
  date: string;
  shift_id: number | null;
  first_in: string | null;
  last_out: string | null;
  total_work_minutes: number;
  late_minutes: number;
  early_minutes: number;
  status: string;
  is_locked: number;
}

export interface BackfillInput {
  rawLogs: RawLogRow[];
  days: DayRow[];
  shifts: Record<number, ShiftRules>;
  defaultShift: ShiftRules | null;
  /** Local date "today"; days on or after it are still open (not `missing`). */
  todayLocal: string;
}

export interface DayValues {
  date: string;
  first_in: string | null;
  last_out: string | null;
  total_work_minutes: number;
  late_minutes: number;
  early_minutes: number;
  status: string;
}

export interface DayAction {
  kind: 'update' | 'move';
  dayId: number;
  userId: number;
  before: DayValues;
  after: DayValues;
}

export type ReviewKind = 'orphan_no_logs' | 'split_across_local_days' | 'conflict_same_local_day' | 'locked' | 'no_check_in_log';

export interface ReviewItem {
  kind: ReviewKind;
  dayId: number;
  userId: number;
  date: string;
  detail: string;
}

export interface BackfillPlan {
  rawLogUpdates: { id: number; timestamp: string; work_date: string }[];
  dayActions: DayAction[];
  review: ReviewItem[];
  summary: {
    rawLogs: number;
    rawLogsChanged: number;
    days: number;
    unchanged: number;
    updated: number;
    moved: number;
    needsReview: number;
  };
}

const utcDate = (ts: string): string => normalizeTimestamp(ts).slice(0, 10);

function valuesOf(d: DayRow): DayValues {
  return {
    date: d.date, first_in: d.first_in, last_out: d.last_out, total_work_minutes: d.total_work_minutes,
    late_minutes: d.late_minutes, early_minutes: d.early_minutes, status: d.status,
  };
}

const same = (a: DayValues, b: DayValues): boolean => JSON.stringify(a) === JSON.stringify(b);

export function planBackfill(input: BackfillInput): BackfillPlan {
  const rawLogUpdates: BackfillPlan['rawLogUpdates'] = [];
  const logsByUser = new Map<number, RawLogRow[]>();
  for (const l of input.rawLogs) {
    const ts = normalizeTimestamp(l.timestamp);
    const wd = workDateOf(ts);
    rawLogUpdates.push({ id: l.id, timestamp: ts, work_date: wd });
    (logsByUser.get(l.user_id) ?? logsByUser.set(l.user_id, []).get(l.user_id)!).push({ ...l, timestamp: ts });
  }

  const review: ReviewItem[] = [];
  const candidates: DayAction[] = [];
  let unchanged = 0;

  const daysByUser = new Map<number, DayRow[]>();
  for (const d of input.days) (daysByUser.get(d.user_id) ?? daysByUser.set(d.user_id, []).get(d.user_id)!).push(d);

  for (const [userId, userDays] of daysByUser) {
    const logs = logsByUser.get(userId) ?? [];
    const occupied = new Set(userDays.map((d) => d.date));

    for (const day of userDays) {
      const item = (kind: ReviewKind, detail: string): void => {
        review.push({ kind, dayId: day.id, userId, date: day.date, detail });
      };
      if (day.is_locked) { item('locked', 'Locked day left untouched'); continue; }

      // Which logs built this row? Rows written by the old code were bucketed by UTC date.
      // Rows this script already moved are keyed by local date instead; recognise them by
      // their first_in matching the earliest check-in of that bucket, so a re-run is a no-op.
      const earliestIn = (ls: RawLogRow[]): string | undefined =>
        ls.filter((l) => l.type === 'IN').map((l) => l.timestamp).sort()[0];
      const rowFirstIn = day.first_in ? normalizeTimestamp(day.first_in) : null;
      const utcLogs = logs.filter((l) => utcDate(l.timestamp) === day.date);
      const localLogs = logs.filter((l) => workDateOf(l.timestamp) === day.date);
      const dayLogs =
        rowFirstIn !== null && earliestIn(utcLogs) !== rowFirstIn && earliestIn(localLogs) === rowFirstIn ? localLogs : utcLogs;
      if (dayLogs.length === 0) { item('orphan_no_logs', 'No raw logs for this row; left untouched'); continue; }

      const localDates = [...new Set(dayLogs.map((l) => workDateOf(l.timestamp)))];
      if (localDates.length > 1) {
        item('split_across_local_days', `Logs fall on ${localDates.join(' and ')} in local time; needs a manual decision`);
        continue;
      }

      const ins = dayLogs.filter((l) => l.type === 'IN').map((l) => l.timestamp).sort();
      if (ins.length === 0) { item('no_check_in_log', 'Only check-out logs found; left untouched'); continue; }
      const outs = dayLogs.filter((l) => l.type === 'OUT').map((l) => l.timestamp).sort();

      const target = localDates[0];
      const shift = (day.shift_id !== null ? input.shifts[day.shift_id] : undefined) ?? input.defaultShift;
      const firstIn = ins[0];
      const lastOut = outs.length ? outs[outs.length - 1] : null;
      const late = shift ? lateMinutes(firstIn, shift) : 0;
      const status =
        computeDayStatus({
          hasCheckIn: true, hasCheckOut: lastOut !== null, lateMinutes: late, isWorkday: true,
          dayClosed: target < input.todayLocal,
        }) ?? 'present';
      const after: DayValues = {
        date: target, first_in: firstIn, last_out: lastOut,
        total_work_minutes: shift && lastOut ? workMinutes(firstIn, lastOut, shift) : 0,
        late_minutes: late,
        early_minutes: shift && lastOut ? earlyMinutes(lastOut, shift) : 0,
        status,
      };
      const before = valuesOf(day);
      if (same(before, after)) { unchanged++; continue; }
      candidates.push({ kind: target === day.date ? 'update' : 'move', dayId: day.id, userId, before, after });
    }

    // A move may not land on an occupied local date, nor may two rows land on the same one.
    const claimed = new Map<string, DayAction[]>();
    for (const a of candidates.filter((c) => c.userId === userId && c.kind === 'move')) {
      (claimed.get(a.after.date) ?? claimed.set(a.after.date, []).get(a.after.date)!).push(a);
    }
    for (const [date, actions] of claimed) {
      if (occupied.has(date) || actions.length > 1) {
        for (const a of actions) {
          candidates.splice(candidates.indexOf(a), 1);
          review.push({
            kind: 'conflict_same_local_day', dayId: a.dayId, userId, date: a.before.date,
            detail: `Would move to ${date}, which already has a record or another row moving there`,
          });
        }
      }
    }
  }

  const rawLogsChanged = rawLogUpdates.filter((u) => {
    const orig = input.rawLogs.find((l) => l.id === u.id)!;
    return orig.timestamp !== u.timestamp;
  }).length;

  return {
    rawLogUpdates,
    dayActions: candidates,
    review,
    summary: {
      rawLogs: input.rawLogs.length,
      rawLogsChanged,
      days: input.days.length,
      unchanged,
      updated: candidates.filter((c) => c.kind === 'update').length,
      moved: candidates.filter((c) => c.kind === 'move').length,
      needsReview: review.length,
    },
  };
}
