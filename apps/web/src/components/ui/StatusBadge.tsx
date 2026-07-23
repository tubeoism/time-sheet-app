import Badge, { type BadgeColor } from './Badge';

const ATTENDANCE_LABELS: Record<string, { label: string; color: BadgeColor }> = {
  present: { label: 'On Time', color: 'green' },
  late: { label: 'Late', color: 'red' },
  absent: { label: 'Absent', color: 'red' },
  leave: { label: 'On Leave', color: 'blue' },
  holiday: { label: 'Holiday', color: 'blue' },
  missing: { label: 'Not Started', color: 'gray' },
};

const LEAVE_LABELS: Record<string, { label: string; color: BadgeColor }> = {
  pending: { label: 'Pending', color: 'yellow' },
  approved: { label: 'Approved', color: 'green' },
  rejected: { label: 'Rejected', color: 'red' },
  cancelled: { label: 'Cancelled', color: 'gray' },
};

interface StatusBadgeProps {
  kind: 'attendance' | 'leave';
  status: string;
}

export default function StatusBadge({ kind, status }: StatusBadgeProps) {
  const table = kind === 'attendance' ? ATTENDANCE_LABELS : LEAVE_LABELS;
  const entry = table[status] ?? { label: status, color: 'gray' as BadgeColor };
  return <Badge color={entry.color}>{entry.label}</Badge>;
}
