import { useState, type FormEvent } from 'react';
import type { CreateRequestBody, RequestKind, RequestLeaveType } from '@time-sheet/shared';
import { useBalance, useCreateRequest, useMyRequests, useRequestAction } from '../hooks/useRequests';
import { ackLabel, describeRequest, kindLabels, leaveTypeLabels } from '../lib/requests';
import { useLang } from '../lib/i18n';
import { getErrorMessage } from '../lib/errors';
import Card from './ui/Card';
import Button from './ui/Button';
import Select from './ui/Select';
import FormField from './ui/FormField';
import StatusBadge from './ui/StatusBadge';
import Spinner from './ui/Spinner';

const emptyForm = { kind: 'leave' as RequestKind, leaveType: 'annual' as RequestLeaveType, start: '', end: '', halfDay: '', minutes: '', reason: '' };

export default function RequestsWidget() {
  const { tr } = useLang();
  const { data: requests = [], isLoading } = useMyRequests();
  const { data: balance } = useBalance();
  const create = useCreateRequest();
  const action = useRequestAction();
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');

  const isLeave = form.kind === 'leave';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const body: CreateRequestBody = isLeave
      ? {
          kind: 'leave',
          leave_type: form.leaveType,
          start_date: form.start,
          end_date: form.halfDay ? form.start : form.end || form.start,
          half_day: form.halfDay ? (form.halfDay as 'am' | 'pm') : null,
          reason: form.reason || undefined,
        }
      : { kind: form.kind, start_date: form.start, minutes: Number(form.minutes), reason: form.reason || undefined };
    try {
      await create.mutateAsync(body);
      setForm(emptyForm);
    } catch (err) {
      setError(getErrorMessage(err, tr('Không gửi được đơn.', 'Could not send the request.')));
    }
  }

  async function cancel(id: number) {
    setError('');
    try {
      await action.mutateAsync({ id, action: 'cancel' });
    } catch (err) {
      setError(getErrorMessage(err, tr('Không huỷ được đơn.', 'Could not cancel the request.')));
    }
  }

  if (isLoading) return <Spinner className="h-64 w-full text-gray-300" />;

  return (
    <Card>
      <h3 className="text-lg leading-6 font-medium text-gray-900 mb-2">{tr('Đơn của tôi', 'My requests')}</h3>
      {balance && (
        <p className="text-sm text-gray-600 mb-4">
          {tr('Phép năm còn', 'Annual leave available')}: <strong>{balance.annual.available}</strong> {tr('ngày', 'day(s)')}
          {balance.annual.pending > 0 && <> · {balance.annual.pending} {tr('ngày chờ duyệt', 'waiting for approval')}</>}
          {balance.makeup_minutes_this_month > 0 && <> · {tr('làm bù tháng này', 'make-up this month')}: {balance.makeup_minutes_this_month} {tr('phút', 'min')}</>}
        </p>
      )}

      {error && <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">{error}</div>}

      <div className="bg-gray-50 rounded-md mb-4 max-h-48 overflow-y-auto">
        {requests.length === 0 ? (
          <div className="p-4 text-center text-sm text-gray-400">{tr('Chưa có đơn nào', 'No requests yet')}</div>
        ) : (
          <ul className="divide-y divide-gray-200">
            {requests.map((r) => (
              <li key={r.id} className="px-4 py-3 flex justify-between items-center gap-2 text-sm">
                <div>
                  <span className="text-gray-900">{describeRequest(r)}</span>
                  {r.status === 'pending' && r.manager_ack && <p className="text-xs text-gray-500">{ackLabel(r.manager_ack)}; {tr('chờ Giám đốc duyệt', 'waiting for a Director')}</p>}
                  {r.decision_note && <p className="text-xs text-gray-500">“{r.decision_note}”</p>}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge kind="leave" status={r.status} />
                  {r.status === 'pending' && (
                    <Button size="sm" variant="ghost" onClick={() => cancel(r.id)}>{tr('Huỷ', 'Cancel')}</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={submit} className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Select label={tr('Loại đơn', 'Request')} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as RequestKind })}>
            {Object.entries(kindLabels()).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          {isLeave ? (
            <Select label={tr('Loại nghỉ', 'Type')} value={form.leaveType} onChange={(e) => setForm({ ...form, leaveType: e.target.value as RequestLeaveType })}>
              {Object.entries(leaveTypeLabels()).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          ) : (
            <FormField label={tr('Số phút', 'Minutes')} type="number" min={1} max={form.kind === 'makeup' ? 480 : 240} required value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} />
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <FormField label={isLeave ? tr('Từ ngày', 'From') : tr('Ngày', 'Date')} type="date" required value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
          {isLeave && !form.halfDay && (
            <FormField label={tr('Đến ngày', 'To')} type="date" value={form.end} min={form.start} onChange={(e) => setForm({ ...form, end: e.target.value })} />
          )}
          {isLeave && form.halfDay && <div />}
        </div>
        {isLeave && (
          <Select label={tr('Thời gian', 'Length')} value={form.halfDay} onChange={(e) => setForm({ ...form, halfDay: e.target.value })}>
            <option value="">{tr('Cả ngày', 'Full day(s)')}</option>
            <option value="am">{tr('Chỉ buổi sáng', 'Morning only')}</option>
            <option value="pm">{tr('Chỉ buổi chiều', 'Afternoon only')}</option>
          </Select>
        )}
        <FormField label={tr('Lý do', 'Reason')} type="text" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        <Button type="submit" className="w-full" isLoading={create.isPending}>{tr('Gửi đơn', 'Send request')}</Button>
      </form>
    </Card>
  );
}
