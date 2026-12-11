import { useState } from 'react';
import { useBatchApprove, useInbox, useRequestAction } from '../hooks/useRequests';
import { describeRequest, isBatchable } from '../lib/requests';
import { getErrorMessage } from '../lib/errors';
import Layout from '../components/Layout';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import Spinner from '../components/ui/Spinner';

export default function Approvals() {
  const { data: inbox = [], isLoading } = useInbox();
  const action = useRequestAction();
  const batch = useBatchApprove();
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const batchable = inbox.filter(isBatchable);

  async function decide(id: number, kind: 'approve' | 'reject') {
    setError('');
    setMessage('');
    let note: string | undefined;
    if (kind === 'reject') {
      const answer = window.prompt('Reason for rejecting (the requester sees this):');
      if (answer === null) return;
      note = answer.trim() || undefined;
    }
    try {
      await action.mutateAsync({ id, action: kind, note });
      setSelected((s) => s.filter((x) => x !== id));
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save the decision'));
    }
  }

  async function approveSelected() {
    setError('');
    try {
      const res = await batch.mutateAsync(selected);
      setSelected([]);
      setMessage(`Approved ${res.approved.length}${res.skipped.length ? `, skipped ${res.skipped.length}` : ''}.`);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not approve'));
    }
  }

  return (
    <Layout>
      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-medium text-gray-900">Waiting for me</h2>
          {batchable.length > 0 && (
            <div className="flex items-center gap-3 text-sm">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={selected.length === batchable.length}
                  onChange={(e) => setSelected(e.target.checked ? batchable.map((r) => r.id) : [])}
                />
                Select all late/early ≤ 60 min
              </label>
              <Button size="sm" disabled={!selected.length} isLoading={batch.isPending} onClick={approveSelected}>
                Approve selected ({selected.length})
              </Button>
            </div>
          )}
        </div>
        {error && <div className="mb-4 bg-red-50 text-red-700 px-4 py-3 rounded text-sm">{error}</div>}
        {message && <div className="mb-4 bg-green-50 text-green-800 px-4 py-3 rounded text-sm">{message}</div>}
        {isLoading ? (
          <Spinner className="h-32 w-full text-gray-300" />
        ) : inbox.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing is waiting for your decision.</p>
        ) : (
          <ul className="divide-y divide-gray-200">
            {inbox.map((r) => (
              <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  {isBatchable(r) && (
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={selected.includes(r.id)}
                      onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))}
                    />
                  )}
                  <div className="text-sm">
                    <p className="font-medium text-gray-900">
                      {r.requester_name} {r.needs_hr ? <Badge color="yellow">HR decides: past 3 working days</Badge> : null}
                    </p>
                    <p className="text-gray-700">{describeRequest(r)}</p>
                    {r.reason && <p className="text-gray-500">“{r.reason}”</p>}
                    <p className="text-xs text-gray-400">Sent {new Date(r.created_at).toLocaleString()}</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => decide(r.id, 'approve')}>Approve</Button>
                  <Button size="sm" variant="secondary" onClick={() => decide(r.id, 'reject')}>Reject</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Layout>
  );
}
