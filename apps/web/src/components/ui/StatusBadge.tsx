import Badge, { type BadgeColor } from './Badge';
import { useLang } from '../../lib/i18n';

const ATTENDANCE_LABELS: Record<string, { label: [string, string]; color: BadgeColor }> = {
  present: { label: ['Đúng giờ', 'On time'], color: 'green' },
  late: { label: ['Đi muộn', 'Late'], color: 'red' },
  absent: { label: ['Vắng', 'Absent'], color: 'red' },
  leave: { label: ['Nghỉ phép', 'On leave'], color: 'blue' },
  holiday: { label: ['Ngày lễ', 'Holiday'], color: 'blue' },
  missing: { label: ['Chưa vào ca', 'Not started'], color: 'gray' },
};

const LEAVE_LABELS: Record<string, { label: [string, string]; color: BadgeColor }> = {
  pending: { label: ['Chờ duyệt', 'Pending'], color: 'yellow' },
  approved: { label: ['Đã duyệt', 'Approved'], color: 'green' },
  rejected: { label: ['Từ chối', 'Rejected'], color: 'red' },
  cancelled: { label: ['Đã huỷ', 'Cancelled'], color: 'gray' },
};

interface StatusBadgeProps {
  kind: 'attendance' | 'leave';
  status: string;
}

export default function StatusBadge({ kind, status }: StatusBadgeProps) {
  const { tr } = useLang();
  const table = kind === 'attendance' ? ATTENDANCE_LABELS : LEAVE_LABELS;
  const entry = table[status];
  return <Badge color={entry?.color ?? 'gray'}>{entry ? tr(...entry.label) : status}</Badge>;
}
