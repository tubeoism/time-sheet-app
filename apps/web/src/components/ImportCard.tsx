import { useState } from 'react';
import axios from 'axios';
import type { ApiErrorResponse, ImportEntity, ImportResult } from '@time-sheet/shared';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import Card from './ui/Card';
import Button from './ui/Button';
import Select from './ui/Select';

const ENTITIES: { value: ImportEntity; label: string; hint: string }[] = [
  { value: 'departments', label: 'Departments', hint: 'Matched by code.' },
  { value: 'clients', label: 'Clients', hint: 'Matched by code. Import clients before their projects.' },
  { value: 'projects', label: 'Projects', hint: 'Matched by code; client_code must be an existing client. active: yes or no.' },
  {
    value: 'users',
    label: 'Staff',
    hint: 'Matched by email. Dates as YYYY-MM-DD. manager_email may be someone in the same file. role: employee or manager (set admin, HR and Director here on the Staff list). Blank cells keep what is there.',
  },
];

/** CSV import: download the template, preview, then import. Nothing is deleted. */
export default function ImportCard({ onImported }: { onImported: (entity: ImportEntity) => void }) {
  const [entity, setEntity] = useState<ImportEntity>('users');
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [problems, setProblems] = useState<{ line: number; message: string }[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const info = ENTITIES.find((e) => e.value === entity)!;

  function reset() {
    setPreview(null);
    setProblems([]);
    setMessage('');
    setError('');
  }

  async function downloadTemplate() {
    try {
      const res = await api.get<Blob>(`/admin/import/${entity}/template`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${entity}-template.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not download the template'));
    }
  }

  async function send(dryRun: boolean) {
    if (csv === null) return;
    reset();
    setBusy(true);
    try {
      const res = await api.post<ImportResult>(`/admin/import/${entity}${dryRun ? '?dry_run=1' : ''}`, { csv });
      if (dryRun) setPreview(res.data);
      else {
        setMessage(`Imported: ${res.data.created} added, ${res.data.updated} updated.`);
        setCsv(null);
        setFileName('');
        onImported(entity);
      }
    } catch (err) {
      if (axios.isAxiosError<ApiErrorResponse>(err) && err.response?.data?.errors) setProblems(err.response.data.errors);
      setError(getErrorMessage(err, 'Could not import'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6 mb-6">
      <h3 className="font-medium mb-3">Import from a CSV file</h3>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
        <Select label="What to import" value={entity} onChange={(e) => { setEntity(e.target.value as ImportEntity); setCsv(null); setFileName(''); reset(); }}>
          {ENTITIES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
        </Select>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">CSV file (UTF-8)</label>
          <input
            type="file"
            accept=".csv,text/csv"
            className="block w-full text-sm"
            onChange={async (e) => {
              reset();
              const f = e.target.files?.[0];
              setFileName(f?.name ?? '');
              setCsv(f ? await f.text() : null);
            }}
          />
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={downloadTemplate}>Download template</Button>
          <Button type="button" size="sm" variant="secondary" disabled={csv === null} isLoading={busy && !preview} onClick={() => send(true)}>Preview</Button>
        </div>
      </div>
      <p className="text-xs text-gray-500 mt-2">{info.hint} New rows are added and matching rows updated; nothing is deleted. If any row has a problem, nothing is imported.</p>

      {error && <div className="mt-3 bg-red-50 text-red-700 px-4 py-3 rounded text-sm">{error}</div>}
      {problems.length > 0 && (
        <ul className="mt-2 text-sm text-red-700 max-h-48 overflow-y-auto list-disc pl-5">
          {problems.map((p, i) => <li key={i}>Line {p.line}: {p.message}</li>)}
        </ul>
      )}
      {message && <div className="mt-3 bg-green-50 text-green-800 px-4 py-3 rounded text-sm">{message}</div>}

      {preview && (
        <div className="mt-3 rounded border border-gray-200 p-3">
          <p className="text-sm mb-2">
            {fileName}: <strong>{preview.created}</strong> to add, <strong>{preview.updated}</strong> to update. Nothing has been written yet.
          </p>
          <ul className="text-xs text-gray-600 max-h-40 overflow-y-auto mb-3">
            {preview.rows.map((r) => <li key={r.line}>Line {r.line}: {r.action === 'create' ? 'add' : 'update'} {r.key}</li>)}
          </ul>
          <div className="flex gap-2">
            <Button size="sm" isLoading={busy} onClick={() => send(false)}>Import {preview.created + preview.updated} row(s)</Button>
            <Button size="sm" variant="ghost" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
