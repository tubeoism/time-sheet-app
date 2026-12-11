import type { RequestItem } from '@time-sheet/shared';

export const KIND_LABELS: Record<string, string> = {
  leave: 'Leave',
  late_arrival: 'Late arrival',
  early_leave: 'Early leave',
  makeup: 'Make-up time',
};

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  annual: 'Annual leave',
  sick: 'Sick leave',
  unpaid: 'Unpaid leave',
  comp: 'Time off in lieu',
};

export function describeRequest(r: RequestItem): string {
  const what = r.kind === 'leave' ? LEAVE_TYPE_LABELS[r.leave_type ?? ''] ?? 'Leave' : KIND_LABELS[r.kind] ?? r.kind;
  const when = r.end_date !== r.start_date ? `${r.start_date} → ${r.end_date}` : r.start_date;
  const half = r.half_day ? ` (${r.half_day.toUpperCase()})` : '';
  const size = r.days ? `${r.days} day${r.days === 1 ? '' : 's'}` : r.minutes ? `${r.minutes} min` : '';
  return `${what} · ${when}${half}${size ? ` · ${size}` : ''}`;
}

/** Same rule as the server: only late/early requests of 60 minutes or less. */
export const isBatchable = (r: RequestItem): boolean =>
  (r.kind === 'late_arrival' || r.kind === 'early_leave') && r.minutes !== null && r.minutes <= 60;

export const ACK_LABELS: Record<string, string> = {
  acknowledged: 'Manager acknowledged',
  disagreed: 'Manager disagreed',
};
