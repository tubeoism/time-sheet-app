import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { useAttendanceToday, useCheckIn, useCheckOut } from '../hooks/useAttendanceToday';
import Card from './ui/Card';
import Button from './ui/Button';
import StatusBadge from './ui/StatusBadge';
import { fmtTime, useLang } from '../lib/i18n';

export default function AttendanceCard() {
  const { tr, lang } = useLang();
  const { data, isLoading } = useAttendanceToday();
  const checkIn = useCheckIn();
  const checkOut = useCheckOut();
  const [time, setTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const record = data?.record ?? null;
  const shift = data?.shift ?? null;
  const hasCheckedIn = !!record?.first_in;
  const busy = checkIn.isPending || checkOut.isPending;

  // Backend always writes status='present' on check-in, even when late (the
  // late/early minutes are tracked separately) -- derive the badge users
  // actually care about from late_minutes rather than the raw status field.
  const displayStatus = record ? (record.late_minutes > 0 ? 'late' : record.status) : 'missing';

  return (
    <Card className="max-w-sm">
      <div className="text-center">
        <div className="flex justify-center items-center space-x-2 text-gray-500 mb-4">
          <Clock className="w-5 h-5" />
          <span className="text-sm font-medium">
            {time.toLocaleDateString(lang === 'en' ? 'en-GB' : 'vi-VN')} {time.toLocaleTimeString(lang === 'en' ? 'en-GB' : 'vi-VN')}
          </span>
        </div>

        <div className="mb-6">
          <h3 className="text-lg leading-6 font-medium text-gray-900">{tr('Chấm công hôm nay', 'Today’s attendance')}</h3>
          <p className="mt-1 text-sm text-gray-500">
            {tr('Ca làm', 'Shift')}: {shift?.start_time} – {shift?.end_time}
          </p>
          <div className="mt-2 flex justify-center items-center gap-2">
            <StatusBadge kind="attendance" status={displayStatus} />
            {!!record?.late_minutes && <span className="text-xs text-red-600">{record.late_minutes} {tr('phút', 'min')}</span>}
          </div>
        </div>

        <div className="space-y-3">
          {!hasCheckedIn ? (
            <Button
              variant="primary"
              className="w-full bg-green-600 hover:bg-green-700 focus-visible:ring-green-500"
              onClick={() => checkIn.mutate()}
              disabled={busy || isLoading}
              isLoading={checkIn.isPending}
            >
              {tr('Vào ca', 'Check in')}
            </Button>
          ) : (
            <Button
              variant="primary"
              className="w-full bg-orange-600 hover:bg-orange-700 focus-visible:ring-orange-500"
              onClick={() => checkOut.mutate()}
              disabled={busy || !!record?.last_out}
              isLoading={checkOut.isPending}
            >
              {tr('Ra ca', 'Check out')}
            </Button>
          )}
        </div>

        {record && (
          <div className="mt-4 text-xs text-gray-500 flex justify-between">
            <div>
              <span className="block font-medium">{tr('Vào', 'In')}</span>
              {record.first_in ? fmtTime(record.first_in) : '--'}
            </div>
            {record.last_out && (
              <div>
                <span className="block font-medium">{tr('Ra', 'Out')}</span>
                {fmtTime(record.last_out)}
              </div>
            )}
            {record.total_work_minutes > 0 && (
              <div>
                <span className="block font-medium">{tr('Đã làm', 'Worked')}</span>
                {(record.total_work_minutes / 60).toFixed(1)} {tr('giờ', 'h')}
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
