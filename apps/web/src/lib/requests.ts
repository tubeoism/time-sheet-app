import type { RequestItem } from '@time-sheet/shared';
import { fmtDate, tr } from './i18n';

const KINDS: Record<string, [string, string]> = {
  leave: ['Nghỉ', 'Leave'],
  late_arrival: ['Đi muộn', 'Late arrival'],
  early_leave: ['Về sớm', 'Early leave'],
  makeup: ['Làm bù', 'Make-up time'],
};

const LEAVE_TYPES: Record<string, [string, string]> = {
  annual: ['Nghỉ phép năm', 'Annual leave'],
  sick: ['Nghỉ ốm', 'Sick leave'],
  unpaid: ['Nghỉ không lương', 'Unpaid leave'],
  comp: ['Nghỉ bù', 'Time off in lieu'],
};

const ACKS: Record<string, [string, string]> = {
  acknowledged: ['Quản lý đã xác nhận', 'Manager acknowledged'],
  disagreed: ['Quản lý không đồng ý', 'Manager disagreed'],
};

const pick = (table: Record<string, [string, string]>) =>
  Object.fromEntries(Object.entries(table).map(([k, [vi, en]]) => [k, tr(vi, en)]));

/** Labels in the current language; call during render. */
export const kindLabels = (): Record<string, string> => pick(KINDS);
export const leaveTypeLabels = (): Record<string, string> => pick(LEAVE_TYPES);
export const ackLabel = (ack: string): string => (ACKS[ack] ? tr(...ACKS[ack]) : ack);

export function describeRequest(r: RequestItem): string {
  const what = r.kind === 'leave' ? leaveTypeLabels()[r.leave_type ?? ''] ?? tr('Nghỉ', 'Leave') : kindLabels()[r.kind] ?? r.kind;
  const when = r.end_date !== r.start_date ? `${fmtDate(r.start_date)} → ${fmtDate(r.end_date)}` : fmtDate(r.start_date);
  const half = r.half_day ? ` (${r.half_day === 'am' ? tr('sáng', 'AM') : tr('chiều', 'PM')})` : '';
  const size = r.days
    ? tr(`${r.days} ngày`, `${r.days} day${r.days === 1 ? '' : 's'}`)
    : r.minutes
      ? tr(`${r.minutes} phút`, `${r.minutes} min`)
      : '';
  return `${what} · ${when}${half}${size ? ` · ${size}` : ''}`;
}

/** Same rule as the server: only late/early requests of 60 minutes or less. */
export const isBatchable = (r: RequestItem): boolean =>
  (r.kind === 'late_arrival' || r.kind === 'early_leave') && r.minutes !== null && r.minutes <= 60;
