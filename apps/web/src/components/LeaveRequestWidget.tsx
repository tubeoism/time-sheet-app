import { useState, type FormEvent } from 'react';
import { useCreateLeaveRequest, useLeaveRequests } from '../hooks/useLeaveRequests';
import Card from './ui/Card';
import Button from './ui/Button';
import Select from './ui/Select';
import FormField from './ui/FormField';
import StatusBadge from './ui/StatusBadge';
import Spinner from './ui/Spinner';
import type { LeaveType } from '@time-sheet/shared';
import { getErrorMessage } from '../lib/errors';

const LEAVE_TYPES: { value: LeaveType; label: string }[] = [
  { value: 'annual', label: 'Annual' },
  { value: 'sick', label: 'Sick' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'comp_off', label: 'Comp Off' },
];

export default function LeaveRequestWidget() {
  const { data: requests = [], isLoading } = useLeaveRequests();
  const createLeaveRequest = useCreateLeaveRequest();

  const [formData, setFormData] = useState({ type: 'annual' as LeaveType, start: '', end: '', reason: '' });
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await createLeaveRequest.mutateAsync({
        type: formData.type,
        start_datetime: new Date(formData.start).toISOString(),
        end_datetime: new Date(formData.end).toISOString(),
        reason: formData.reason,
      });
      setFormData({ type: 'annual', start: '', end: '', reason: '' });
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to submit leave request'));
    }
  };

  if (isLoading) return <Spinner className="h-64 w-full text-gray-300" />;

  return (
    <Card>
      <h3 className="text-lg leading-6 font-medium text-gray-900 mb-4">Leave Requests</h3>

      {error && (
        <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">{error}</div>
      )}

      <div className="bg-gray-50 rounded-md mb-4 max-h-40 overflow-y-auto">
        {requests.length === 0 ? (
          <div className="p-4 text-center text-sm text-gray-400">No leave requests yet</div>
        ) : (
          <ul className="divide-y divide-gray-200">
            {requests.map((r) => (
              <li key={r.id} className="px-4 py-3 flex justify-between items-center text-sm">
                <div>
                  <span className="font-medium text-gray-900 capitalize">{r.type.replace('_', ' ')}</span>
                  <p className="text-gray-500">
                    {new Date(r.start_datetime).toLocaleDateString()} - {new Date(r.end_datetime).toLocaleDateString()}
                  </p>
                </div>
                <StatusBadge kind="leave" status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-2">
        <Select
          label="Type"
          value={formData.type}
          onChange={(e) => setFormData({ ...formData, type: e.target.value as LeaveType })}
        >
          {LEAVE_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
        <div className="grid grid-cols-2 gap-2">
          <FormField
            label="From"
            type="date"
            required
            value={formData.start}
            onChange={(e) => setFormData({ ...formData, start: e.target.value })}
          />
          <FormField
            label="To"
            type="date"
            required
            value={formData.end}
            onChange={(e) => setFormData({ ...formData, end: e.target.value })}
          />
        </div>
        <FormField
          label="Reason"
          type="text"
          value={formData.reason}
          onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
        />
        <Button type="submit" className="w-full" isLoading={createLeaveRequest.isPending}>
          Submit Request
        </Button>
      </form>
    </Card>
  );
}
