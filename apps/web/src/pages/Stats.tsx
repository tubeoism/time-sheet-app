import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { StatsDepartment, StatsResponse, StatsRow } from '@time-sheet/shared';
import Layout from '../components/Layout';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { fmtDate, fmtNumber, useLang } from '../lib/i18n';

type Col = Exclude<keyof StatsRow, 'user_id' | 'employee_code' | 'full_name'>;

const COLS: { key: Col; vi: string; en: string }[] = [
  { key: 'standard_days', vi: 'Công chuẩn', en: 'Standard days' },
  { key: 'worked_days', vi: 'Công thực tế', en: 'Days worked' },
  { key: 'late_count', vi: 'Đi muộn (lần)', en: 'Late (times)' },
  { key: 'late_minutes', vi: 'Đi muộn (phút)', en: 'Late (min)' },
  { key: 'early_count', vi: 'Về sớm (lần)', en: 'Left early (times)' },
  { key: 'early_minutes', vi: 'Về sớm (phút)', en: 'Left early (min)' },
  { key: 'missing_checkout', vi: 'Thiếu chấm ra', en: 'No check-out' },
  { key: 'absent_days', vi: 'Vắng', en: 'Absent' },
  { key: 'leave_annual', vi: 'Phép năm', en: 'Annual leave' },
  { key: 'leave_sick', vi: 'Nghỉ ốm', en: 'Sick' },
  { key: 'leave_unpaid', vi: 'Không lương', en: 'Unpaid' },
  { key: 'leave_comp', vi: 'Nghỉ bù', en: 'Comp.' },
  { key: 'excused_minutes', vi: 'Muộn/sớm đã duyệt (phút)', en: 'Approved late/early (min)' },
];

function currentMonth(): string {
  const now = new Date(Date.now() + 7 * 3600 * 1000); // Vietnam time
  return now.toISOString().slice(0, 7);
}

export default function Stats() {
  const { tr, lang } = useLang();
  const [month, setMonth] = useState(currentMonth());
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['stats', month],
    queryFn: async () => (await api.get<StatsResponse>('/stats/attendance', { params: { month } })).data,
  });

  async function download() {
    setDownloading(true);
    setDownloadError('');
    try {
      const res = await api.get<Blob>('/stats/attendance.csv', { params: { month, lang }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance-${month}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(getErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Layout>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-gray-900">{tr('Thống kê chấm công', 'Attendance statistics')}</h1>
            {data && (
              <p className="text-sm text-gray-600 mt-1">
                {tr('Kỳ', 'Period')} {fmtDate(data.start)} – {fmtDate(data.end)}.{' '}
                {data.through
                  ? data.through < data.end
                    ? tr(`Đã tính đến hết ${fmtDate(data.through)} (ngày đã chốt gần nhất).`, `Counted up to ${fmtDate(data.through)}, the last closed day.`)
                    : tr('Đã tính đủ kỳ.', 'Whole period counted.')
                  : tr('Chưa có ngày nào được chốt trong kỳ này.', 'No day of this period has been closed yet.')}
                {data.scope === 'department' && tr(' Anh/chị xem phòng ban của mình và người mình quản lý.', ' You see your department and your direct reports.')}
              </p>
            )}
          </div>
          <div className="flex items-end gap-3">
            <FormField label={tr('Tháng', 'Month')} name="month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            <Button variant="secondary" onClick={download} isLoading={downloading} disabled={!data}>{tr('Tải CSV', 'Download CSV')}</Button>
          </div>
        </div>
        {downloadError && <div className="bg-red-50 text-red-700 p-2 rounded text-sm">{downloadError}</div>}
        {isLoading && <p className="text-sm text-gray-500">{tr('Đang tải…', 'Loading…')}</p>}
        {error && <p className="text-sm text-red-700">{getErrorMessage(error)}</p>}
        {data && data.departments.length === 0 && <p className="text-sm text-gray-500">{tr('Chưa có ai trong danh sách.', 'Nobody to show.')}</p>}
        {data?.departments.map((d) => <DepartmentTable key={d.id ?? 'none'} dept={d} />)}
      </div>
    </Layout>
  );
}

function DepartmentTable({ dept }: { dept: StatsDepartment }) {
  const { tr } = useLang();
  const cell = (n: number) => (n === 0 ? <span className="text-gray-300">0</span> : fmtNumber(n));
  return (
    <Card>
      <h2 className="text-base font-medium text-gray-900 mb-3">
        {dept.name ?? tr('Chưa có phòng ban', 'No department')}
        <span className="ml-2 text-sm font-normal text-gray-500">{tr(`${dept.rows.length} người`, `${dept.rows.length} people`)}</span>
      </h2>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 border-b">
              <th className="py-2 pr-3 font-medium">{tr('Mã NV', 'Code')}</th>
              <th className="py-2 pr-3 font-medium">{tr('Họ tên', 'Name')}</th>
              {COLS.map((c) => <th key={c.key} className="py-2 px-2 font-medium text-right whitespace-nowrap">{tr(c.vi, c.en)}</th>)}
            </tr>
          </thead>
          <tbody>
            {dept.rows.map((r) => (
              <tr key={r.user_id} className="border-b last:border-0">
                <td className="py-2 pr-3 text-gray-500">{r.employee_code ?? ''}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{r.full_name}</td>
                {COLS.map((c) => <td key={c.key} className="py-2 px-2 text-right tabular-nums">{cell(r[c.key])}</td>)}
              </tr>
            ))}
            <tr className="font-medium bg-gray-50">
              <td className="py-2 pr-3" colSpan={2}>{tr('Tổng', 'Total')}</td>
              {COLS.map((c) => <td key={c.key} className="py-2 px-2 text-right tabular-nums">{cell(dept.totals[c.key])}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
