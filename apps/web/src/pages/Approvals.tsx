import { useState } from 'react';
import type { RequestItem } from '@time-sheet/shared';
import { useAcknowledge, useBatchApprove, useInbox, useRecentlyApproved, useRequestAction, useRevoke } from '../hooks/useRequests';
import { useAuth } from '../hooks/useAuth';
import { isCancelled, useReauth } from '../hooks/useReauth';
import { ackLabel, describeRequest, isBatchable } from '../lib/requests';
import { fmtDate, fmtTime, tr, useLang } from '../lib/i18n';
import { getErrorMessage } from '../lib/errors';
import Layout from '../components/Layout';
import ReauthDialog from '../components/ReauthDialog';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import Spinner from '../components/ui/Spinner';

/** Asks for a reason; returns null when cancelled, re-asks when blank and required. */
function askReason(question: string, required: boolean): string | null | undefined {
  for (;;) {
    const answer = window.prompt(question);
    if (answer === null) return null;
    if (answer.trim()) return answer.trim();
    if (!required) return undefined;
    window.alert(tr('Vui lòng ghi lý do.', 'A reason is required.'));
  }
}

function RequestLine({ r }: { r: RequestItem }) {
  useLang();
  return (
    <div className="text-sm">
      <p className="font-medium text-gray-900 flex flex-wrap items-center gap-2">
        {r.requester_name}
        {r.needs_hr ? <Badge color="yellow">{tr('Báo muộn quá 3 ngày làm việc', 'Reported over 3 working days late')}</Badge> : null}
        {r.manager_ack ? <Badge color={r.manager_ack === 'disagreed' ? 'red' : 'green'}>{ackLabel(r.manager_ack)}</Badge> : null}
      </p>
      <p className="text-gray-700">{describeRequest(r)}</p>
      {r.reason && <p className="text-gray-500">“{r.reason}”</p>}
      {r.manager_ack_note && <p className="text-gray-500">{tr('Quản lý', 'Manager')}: “{r.manager_ack_note}”</p>}
      <p className="text-xs text-gray-400">{tr('Gửi lúc', 'Sent')} {fmtTime(r.created_at)} {fmtDate(r.created_at)}</p>
    </div>
  );
}

export default function Approvals() {
  useLang();
  const { user } = useAuth();
  const isDirector = user?.role === 'director';
  const { data: inbox = [], isLoading } = useInbox();
  const action = useRequestAction();
  const acknowledge = useAcknowledge();
  const batch = useBatchApprove();
  const revoke = useRevoke();
  const { data: approved = [] } = useRecentlyApproved(isDirector);
  const { withReauth, dialogProps } = useReauth();
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const toDecide = inbox.filter((r) => r.can_decide);
  const toAcknowledge = inbox.filter((r) => r.can_acknowledge && !r.can_decide);
  const batchable = toDecide.filter(isBatchable);

  const reset = () => { setError(''); setMessage(''); };

  async function decide(id: number, kind: 'approve' | 'reject') {
    reset();
    let note: string | undefined;
    if (kind === 'reject') {
      const answer = askReason(tr('Lý do từ chối (bắt buộc; người gửi đơn sẽ thấy và được lưu lại):', 'Reason for rejecting (required; the requester sees it and it is kept for later):'), true);
      if (answer === null) return;
      note = answer;
    }
    try {
      await action.mutateAsync({ id, action: kind, note });
      setSelected((s) => s.filter((x) => x !== id));
    } catch (err) {
      setError(getErrorMessage(err, tr('Không lưu được quyết định.', 'Could not save the decision.')));
    }
  }

  async function ack(id: number, kind: 'acknowledged' | 'disagreed') {
    reset();
    let note: string | undefined;
    if (kind === 'disagreed') {
      const answer = askReason(tr('Vì sao anh/chị không đồng ý? (bắt buộc; Giám đốc sẽ thấy)', 'Why do you disagree? (required; the Director sees it)'), true);
      if (answer === null) return;
      note = answer;
    }
    try {
      await acknowledge.mutateAsync({ id, ack: kind, note });
    } catch (err) {
      setError(getErrorMessage(err, tr('Không lưu được.', 'Could not save.')));
    }
  }

  async function revokeOne(id: number) {
    reset();
    const note = askReason(tr('Lý do huỷ duyệt đơn này (bắt buộc; số ngày phép sẽ được hoàn lại):', 'Reason for revoking this approved request (required; the balance is given back):'), true);
    if (!note) return;
    try {
      await withReauth(() => revoke.mutateAsync({ id, note }));
      setMessage(tr('Đã huỷ duyệt. Số ngày phép đã được hoàn lại.', 'Revoked. The balance was given back.'));
    } catch (err) {
      if (!isCancelled(err)) setError(getErrorMessage(err, tr('Không huỷ duyệt được.', 'Could not revoke.')));
    }
  }

  async function approveSelected() {
    reset();
    try {
      const res = await batch.mutateAsync(selected);
      setSelected([]);
      setMessage(tr(
        `Đã duyệt ${res.approved.length} đơn${res.skipped.length ? `, bỏ qua ${res.skipped.length}` : ''}.`,
        `Approved ${res.approved.length}${res.skipped.length ? `, skipped ${res.skipped.length}` : ''}.`
      ));
    } catch (err) {
      setError(getErrorMessage(err, tr('Không duyệt được.', 'Could not approve.')));
    }
  }

  return (
    <Layout>
      <ReauthDialog {...dialogProps} />
      {error && <div className="mb-4 bg-red-50 text-red-700 px-4 py-3 rounded text-sm">{error}</div>}
      {message && <div className="mb-4 bg-green-50 text-green-800 px-4 py-3 rounded text-sm">{message}</div>}

      {isLoading ? (
        <Spinner className="h-32 w-full text-gray-300" />
      ) : (
        <div className="space-y-6">
          {(isDirector || toDecide.length > 0) && (
            <Card className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-lg font-medium text-gray-900">{tr('Chờ anh/chị duyệt', 'Waiting for your decision')}</h2>
                {batchable.length > 0 && (
                  <div className="flex items-center gap-3 text-sm">
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={selected.length === batchable.length}
                        onChange={(e) => setSelected(e.target.checked ? batchable.map((r) => r.id) : [])}
                      />
                      {tr('Chọn tất cả đơn muộn/sớm ≤ 60 phút', 'Select all late/early ≤ 60 min')}
                    </label>
                    <Button size="sm" disabled={!selected.length} isLoading={batch.isPending} onClick={approveSelected}>
                      {tr('Duyệt các đơn đã chọn', 'Approve selected')} ({selected.length})
                    </Button>
                  </div>
                )}
              </div>
              {toDecide.length === 0 ? (
                <p className="text-sm text-gray-500">{tr('Không có đơn nào chờ duyệt.', 'Nothing is waiting for your decision.')}</p>
              ) : (
                <ul className="divide-y divide-gray-200">
                  {toDecide.map((r) => (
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
                        <RequestLine r={r} />
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => decide(r.id, 'approve')}>{tr('Duyệt', 'Approve')}</Button>
                        <Button size="sm" variant="secondary" onClick={() => decide(r.id, 'reject')}>{tr('Từ chối', 'Reject')}</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {(!isDirector || toAcknowledge.length > 0) && (
            <Card className="p-6">
              <h2 className="text-lg font-medium text-gray-900 mb-1">{tr('Nhóm của anh/chị: cần xác nhận', 'Your team: to acknowledge')}</h2>
              <p className="text-sm text-gray-500 mb-4">{tr('Giám đốc duyệt cuối. Xác nhận của anh/chị, hoặc lý do không đồng ý, sẽ hiện cho Giám đốc.', 'A Director makes the final decision. Your acknowledgement, or your reason for disagreeing, is shown to them.')}</p>
              {toAcknowledge.length === 0 ? (
                <p className="text-sm text-gray-500">{tr('Không có đơn nào chờ anh/chị.', 'Nothing is waiting for you.')}</p>
              ) : (
                <ul className="divide-y divide-gray-200">
                  {toAcknowledge.map((r) => (
                    <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <RequestLine r={r} />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => ack(r.id, 'acknowledged')}>{tr('Xác nhận', 'Acknowledge')}</Button>
                        <Button size="sm" variant="secondary" onClick={() => ack(r.id, 'disagreed')}>{tr('Không đồng ý', 'Disagree')}</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {isDirector && (
            <Card className="p-6">
              <h2 className="text-lg font-medium text-gray-900 mb-1">{tr('Đã duyệt gần đây', 'Recently approved')}</h2>
              <p className="text-sm text-gray-500 mb-4">{tr('Huỷ duyệt sẽ hoàn lại ngày phép và cần xác nhận bằng mã mới.', 'Revoking gives the leave balance back and asks you to confirm with a new code.')}</p>
              {approved.length === 0 ? (
                <p className="text-sm text-gray-500">{tr('Chưa có đơn nào được duyệt.', 'No approved requests yet.')}</p>
              ) : (
                <ul className="divide-y divide-gray-200">
                  {approved.map((r) => (
                    <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <RequestLine r={r} />
                      <Button size="sm" variant="ghost" onClick={() => revokeOne(r.id)} disabled={r.user_id === user?.id}>{tr('Huỷ duyệt', 'Revoke')}</Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      )}
    </Layout>
  );
}
