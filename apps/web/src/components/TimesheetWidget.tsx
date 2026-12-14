import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useProjects } from '../hooks/useProjects';
import { useCreateTimesheet, useTimesheets } from '../hooks/useTimesheets';
import Card from './ui/Card';
import Button from './ui/Button';
import Select from './ui/Select';
import FormField from './ui/FormField';
import Spinner from './ui/Spinner';
import { getErrorMessage } from '../lib/errors';
import { fmtDate, useLang } from '../lib/i18n';

function todayDate(): string {
  // Today in Vietnam, not in UTC (which is still yesterday before 7:00).
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export default function TimesheetWidget() {
  const { tr } = useLang();
  const today = todayDate();
  const { data: projects = [], isLoading: projectsLoading } = useProjects();
  const { data: logs = [], isLoading: logsLoading } = useTimesheets(today);
  const createTimesheet = useCreateTimesheet(today);

  const [formData, setFormData] = useState({ project_id: '', hours: '', notes: '' });
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await createTimesheet.mutateAsync({
        project_id: Number(formData.project_id),
        date: today,
        hours: Number(formData.hours),
        notes: formData.notes,
      });
      setFormData({ project_id: '', hours: '', notes: '' });
    } catch (err) {
      setError(getErrorMessage(err, tr('Không thêm được.', 'Failed to add log.')));
    }
  };

  const totalLogged = logs.reduce((acc, curr) => acc + curr.hours, 0);

  if (projectsLoading || logsLoading) return <Spinner className="h-64 w-full text-gray-300" />;

  return (
    <Card className="col-span-1 md:col-span-2">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg leading-6 font-medium text-gray-900">{tr('Giờ làm theo dự án', 'Timesheet')} ({fmtDate(today)})</h3>
        <span className="text-sm text-gray-500">{tr('Tổng', 'Total')}: {totalLogged} {tr('giờ', 'h')}</span>
      </div>

      {error && (
        <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded relative text-sm">
          {error}
        </div>
      )}

      <div className="bg-gray-50 rounded-md mb-4 max-h-40 overflow-y-auto">
        {logs.length === 0 ? (
          <div className="p-4 text-center text-sm text-gray-400">{tr('Hôm nay chưa ghi giờ nào', 'No logs for today')}</div>
        ) : (
          <ul className="divide-y divide-gray-200">
            {logs.map((log) => (
              <li key={log.id} className="px-4 py-3 flex justify-between text-sm">
                <div>
                  <span className="font-medium text-gray-900">{log.project_name}</span>
                  <p className="text-gray-500">{log.notes}</p>
                </div>
                <div className="flex items-center text-gray-700 font-medium">{log.hours}h</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 items-end">
        <div className="flex-1">
          <Select
            label={tr('Dự án', 'Project')}
            required
            value={formData.project_id}
            onChange={(e) => setFormData({ ...formData, project_id: e.target.value })}
          >
            <option value="">{tr('Chọn…', 'Select…')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} - {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-20">
          <FormField
            label={tr('Số giờ', 'Hours')}
            type="number"
            step="0.5"
            min="0.5"
            max="24"
            required
            className="text-sm"
            value={formData.hours}
            onChange={(e) => setFormData({ ...formData, hours: e.target.value })}
          />
        </div>
        <div className="flex-1">
          <FormField
            label={tr('Ghi chú', 'Notes')}
            type="text"
            placeholder={tr('Đang làm…', 'Working on…')}
            className="text-sm"
            value={formData.notes}
            onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
          />
        </div>
        <Button type="submit" isLoading={createTimesheet.isPending} className="px-2">
          <Plus className="h-5 w-5" />
        </Button>
      </form>
    </Card>
  );
}
