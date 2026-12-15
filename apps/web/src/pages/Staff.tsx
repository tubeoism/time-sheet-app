import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BalanceSummary, Department, Holiday, LeavePolicyView, Role, StaffUser } from '@time-sheet/shared';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useAuth } from '../hooks/useAuth';
import { isCancelled, useReauth } from '../hooks/useReauth';
import Layout from '../components/Layout';
import ReauthDialog from '../components/ReauthDialog';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import Select from '../components/ui/Select';
import Badge from '../components/ui/Badge';
import ImportCard from '../components/ImportCard';
import CatalogCard from '../components/CatalogCard';
import { fmtDate, roleLabel, tr, useLang } from '../lib/i18n';

const ROLES: Role[] = ['employee', 'manager', 'hr', 'director', 'admin'];

interface UserForm {
  email: string;
  full_name: string;
  role: Role;
  status: string;
  dept_id: string;
  manager_id: string;
  employee_code: string;
  phone: string;
  hire_date: string;
}

const blank: UserForm = { email: '', full_name: '', role: 'employee', status: 'active', dept_id: '', manager_id: '', employee_code: '', phone: '', hire_date: '' };
const toForm = (u: StaffUser): UserForm => ({
  email: u.email, full_name: u.full_name, role: u.role, status: u.status, dept_id: u.dept_id ? String(u.dept_id) : '',
  manager_id: u.manager_id ? String(u.manager_id) : '', employee_code: u.employee_code ?? '', phone: u.phone ?? '', hire_date: u.hire_date ?? '',
});

function useAdmin<T>(key: string, path: string) {
  return useQuery({ queryKey: ['admin', key], queryFn: async () => (await api.get<T>(path)).data });
}

export default function Staff() {
  useLang();
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const { withReauth, dialogProps } = useReauth();
  const { data: users = [] } = useAdmin<StaffUser[]>('users', '/admin/users');
  const { data: departments = [] } = useAdmin<Department[]>('departments', '/admin/departments');
  const { data: holidays = [] } = useAdmin<Holiday[]>('holidays', '/admin/holidays');
  const { data: policies = [] } = useAdmin<LeavePolicyView[]>('policies', '/admin/leave-policies');

  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [form, setForm] = useState<UserForm>(blank);
  const [balanceFor, setBalanceFor] = useState<StaffUser | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isAdmin = me?.role === 'admin';
  const isHr = me?.role === 'hr';
  // Directors see everything here but change nothing.
  const canEdit = isAdmin || isHr;
  const [showPending, setShowPending] = useState(false);
  const nameOf = (id: number | null) => users.find((u) => u.id === id)?.full_name ?? '';
  const refresh = (key: string) => qc.invalidateQueries({ queryKey: ['admin', key] });

  function unlinkApp(u: StaffUser, provider: 'zalo' | 'telegram', name: string) {
    const ok = window.confirm(tr(
      `Gỡ liên kết ${name} của ${u.full_name}? Người này vẫn đăng nhập được bằng mã email.`,
      `Unlink ${u.full_name}'s ${name}? They can still sign in with an email code.`
    ));
    if (ok) void run(() => api.post(`/admin/users/${u.id}/${provider}/unlink`), 'users', tr(`Không gỡ được liên kết ${name}.`, `Could not unlink ${name}.`));
  }

  async function run(task: () => Promise<unknown>, key: string, fallback: string): Promise<boolean> {
    setError('');
    setBusy(true);
    try {
      await withReauth(task);
      await refresh(key);
      return true;
    } catch (err) {
      if (!isCancelled(err)) setError(getErrorMessage(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveUser(e: FormEvent) {
    e.preventDefault();
    const body = {
      full_name: form.full_name,
      role: form.role,
      dept_id: form.dept_id ? Number(form.dept_id) : null,
      manager_id: form.manager_id ? Number(form.manager_id) : null,
      employee_code: form.employee_code || null,
      phone: form.phone || null,
      hire_date: form.hire_date || null,
    };
    const ok = await run(
      () => (editing === 'new' ? api.post('/admin/users', { ...body, email: form.email }) : api.patch(`/admin/users/${editing}`, { ...body, status: form.status })),
      'users',
      tr('Không lưu được.', 'Could not save.')
    );
    if (ok) setEditing(null);
  }

  return (
    <Layout>
      <ReauthDialog {...dialogProps} />
      {error && <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">{error}</div>}

      <Card className="p-6 mb-6">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-medium text-gray-900">{tr('Nhân sự', 'Staff')}</h2>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setShowPending((v) => !v)}>{showPending ? tr('Ẩn phép chờ duyệt', 'Hide pending leave') : tr('Hiện phép chờ duyệt', 'Show pending leave')}</Button>
            {canEdit && <Button size="sm" onClick={() => { setForm(blank); setEditing('new'); }}>{tr('Thêm người', 'Add person')}</Button>}
          </div>
        </div>

        {canEdit && editing !== null && (
          <form onSubmit={saveUser} className="mb-6 grid grid-cols-1 md:grid-cols-3 gap-3 rounded-md border border-gray-200 p-4">
            <FormField label={tr('Email', 'Email')} type="email" required disabled={editing !== 'new'} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <FormField label={tr('Họ tên', 'Full name')} required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
            <FormField label={tr('Mã nhân viên', 'Employee code')} value={form.employee_code} onChange={(e) => setForm({ ...form, employee_code: e.target.value })} />
            <Select label={tr('Quản lý trực tiếp (xác nhận đơn của người này)', 'Direct manager (acknowledges their requests)')} value={form.manager_id} onChange={(e) => setForm({ ...form, manager_id: e.target.value })}>
              <option value="">{tr('Không có (đơn gửi thẳng Giám đốc)', 'None (goes straight to a Director)')}</option>
              {users.filter((u) => u.status === 'active' && u.id !== editing).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </Select>
            <Select label={tr('Phòng ban', 'Department')} value={form.dept_id} onChange={(e) => setForm({ ...form, dept_id: e.target.value })}>
              <option value="">{tr('Không có', 'None')}</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
            <FormField label={tr('Ngày vào làm (tính thâm niên)', 'Hire date (for seniority days)')} type="date" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} />
            <FormField label={tr('Điện thoại', 'Phone')} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Select label={isAdmin ? tr('Vai trò', 'Role') : tr('Vai trò (chỉ Quản trị đổi được)', 'Role (only admin can change)')} disabled={!isAdmin} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </Select>
            {editing !== 'new' && (
              <Select label={tr('Trạng thái', 'Status')} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="active">{tr('Đang làm', 'Active')}</option>
                <option value="inactive">{tr('Đã nghỉ (không đăng nhập được)', 'Inactive (cannot sign in)')}</option>
              </Select>
            )}
            <div className="md:col-span-3 flex gap-2">
              <Button type="submit" isLoading={busy}>{tr('Lưu', 'Save')}</Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{tr('Huỷ', 'Cancel')}</Button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-gray-500">
              <tr><th className="py-2 pr-4">{tr('Họ tên', 'Name')}</th><th className="pr-4">Email</th><th className="pr-4">{tr('Vai trò', 'Role')}</th><th className="pr-4">{tr('Quản lý', 'Manager')}</th><th className="pr-4">{tr('Ngày vào làm', 'Hire date')}</th><th className="pr-4">Zalo, Telegram</th><th className="pr-4 text-right" title={tr('Phép năm đã duyệt dùng được hôm nay', 'Approved annual leave usable today')}>{tr('Phép còn', 'Leave left')}</th>{showPending && <th className="pr-4 text-right" title={tr('Ngày phép năm trong các đơn chưa duyệt', 'Annual leave days in requests not yet approved')}>{tr('Chờ duyệt', 'Pending')}</th>}<th /></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {users.map((u) => (
                <tr key={u.id} className={u.status !== 'active' ? 'text-gray-400' : ''}>
                  <td className="py-2 pr-4">{u.full_name} {u.status !== 'active' && <Badge>{tr('đã nghỉ', 'inactive')}</Badge>}</td>
                  <td className="pr-4">{u.email}</td>
                  <td className="pr-4">{roleLabel(u.role)}</td>
                  <td className="pr-4">{nameOf(u.manager_id)}</td>
                  <td className="pr-4">{fmtDate(u.hire_date)}</td>
                  <td className="pr-4 whitespace-nowrap">
                    {([['zalo', 'Zalo', u.zalo], ['telegram', 'Telegram', u.telegram]] as const).map(([provider, name, linked]) =>
                      linked ? (
                        <span key={provider} className="mr-2">
                          <span title={linked.display_name ?? undefined}><Badge>{name}</Badge></span>
                          {canEdit && (
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => unlinkApp(u, provider, name)}>{tr('Gỡ', 'Unlink')}</Button>
                          )}
                        </span>
                      ) : null
                    )}
                  </td>
                  <td className="pr-4 text-right">{u.leave?.available ?? ''}</td>
                  {showPending && <td className="pr-4 text-right">{u.leave?.pending ? u.leave.pending : ''}</td>}
                  <td className="text-right whitespace-nowrap">
                    {canEdit && <Button size="sm" variant="ghost" onClick={() => { setForm(toForm(u)); setEditing(u.id); }}>{tr('Sửa', 'Edit')}</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setBalanceFor(u)}>{tr('Ngày phép', 'Leave balance')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {balanceFor && <BalancePanel user={balanceFor} canAdjust={isHr && balanceFor.id !== me?.id} onClose={() => setBalanceFor(null)} withReauth={withReauth} />}

      <CatalogCard canEdit={canEdit} run={run} />
      {canEdit && <ImportCard onImported={(entity) => refresh(entity === 'users' ? 'users' : entity)} />}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <HolidaysCard canEdit={canEdit} holidays={holidays} onAdd={(h) => run(() => api.post('/admin/holidays', h), 'holidays', tr('Không lưu được ngày lễ.', 'Could not save the holiday.'))} onRemove={(d) => run(() => api.delete(`/admin/holidays/${d}`), 'holidays', tr('Không xoá được ngày lễ.', 'Could not remove the holiday.'))} />
        <DepartmentsCard canEdit={canEdit} departments={departments} onAdd={(d) => run(() => api.post('/admin/departments', d), 'departments', tr('Không thêm được phòng ban.', 'Could not add the department.'))} />
        <PolicyCard policies={policies} canAdd={isAdmin} onAdd={(p) => run(() => api.post('/admin/leave-policies', p), 'policies', tr('Không lưu được chính sách.', 'Could not save the policy.'))} />
      </div>
    </Layout>
  );
}

function HolidaysCard({ canEdit, holidays, onAdd, onRemove }: { canEdit: boolean; holidays: Holiday[]; onAdd: (h: Holiday) => Promise<boolean>; onRemove: (date: string) => Promise<boolean> }) {
  const [h, setH] = useState<Holiday>({ date: '', name: '' });
  return (
    <Card className="p-6">
      <h3 className="font-medium mb-3">{tr('Ngày lễ', 'Holidays')}</h3>
      <ul className="text-sm mb-3 max-h-48 overflow-y-auto divide-y divide-gray-100">
        {holidays.map((x) => (
          <li key={x.date} className="py-1 flex justify-between"><span>{fmtDate(x.date)} · {x.name}</span>{canEdit && <button className="text-red-600 text-xs" onClick={() => onRemove(x.date)}>{tr('Xoá', 'Remove')}</button>}</li>
        ))}
        {!holidays.length && <li className="text-gray-400">{tr('Chưa có', 'None yet')}</li>}
      </ul>
      {canEdit && (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await onAdd(h)) setH({ date: '', name: '' }); }}>
          <FormField label={tr('Ngày', 'Date')} type="date" required value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} />
          <FormField label={tr('Tên', 'Name')} required value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} />
          <Button type="submit" size="sm">{tr('Thêm ngày lễ', 'Add holiday')}</Button>
        </form>
      )}
    </Card>
  );
}

function DepartmentsCard({ canEdit, departments, onAdd }: { canEdit: boolean; departments: Department[]; onAdd: (d: { name: string; code: string | null }) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  return (
    <Card className="p-6">
      <h3 className="font-medium mb-3">{tr('Phòng ban', 'Departments')}</h3>
      <ul className="text-sm mb-3 divide-y divide-gray-100">
        {departments.map((d) => <li key={d.id} className="py-1">{d.code ? <strong>{d.code} · </strong> : null}{d.name}</li>)}
        {!departments.length && <li className="text-gray-400">{tr('Chưa có', 'None yet')}</li>}
      </ul>
      {canEdit && (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await onAdd({ name, code: code.trim() ? code.trim().toUpperCase() : null })) { setName(''); setCode(''); } }}>
          <FormField label={tr('Mã (dùng khi nhập CSV)', 'Code (used by CSV import)')} value={code} onChange={(e) => setCode(e.target.value)} />
          <FormField label={tr('Tên', 'Name')} required value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm">{tr('Thêm phòng ban', 'Add department')}</Button>
        </form>
      )}
    </Card>
  );
}

function PolicyCard({ policies, canAdd, onAdd }: { policies: LeavePolicyView[]; canAdd: boolean; onAdd: (p: Omit<LeavePolicyView, 'id' | 'created_at'>) => Promise<boolean> }) {
  const latest = policies[policies.length - 1];
  const [p, setP] = useState({ effective_from: '', annual_days: '12', seniority_step_years: '5', seniority_bonus_days: '1', carry_over_months: '12' });
  return (
    <Card className="p-6">
      <h3 className="font-medium mb-3">{tr('Chính sách phép năm', 'Leave policy')}</h3>
      {latest && (
        <p className="text-sm text-gray-700 mb-3">
          {tr(
            `Từ ${fmtDate(latest.effective_from)}: ${latest.annual_days} ngày/năm, cộng ${latest.seniority_bonus_days} ngày mỗi ${latest.seniority_step_years} năm làm việc; ngày chưa dùng được giữ ${latest.carry_over_months} tháng sang năm sau.`,
            `From ${latest.effective_from}: ${latest.annual_days} days a year, +${latest.seniority_bonus_days} every ${latest.seniority_step_years} full years; unused days stay usable ${latest.carry_over_months} months into the next year.`
          )}
        </p>
      )}
      {canAdd ? (
        <form
          className="grid grid-cols-2 gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await onAdd({ effective_from: p.effective_from, annual_days: Number(p.annual_days), seniority_step_years: Number(p.seniority_step_years), seniority_bonus_days: Number(p.seniority_bonus_days), carry_over_months: Number(p.carry_over_months) });
          }}
        >
          <FormField label={tr('Áp dụng từ', 'Applies from')} type="date" required value={p.effective_from} onChange={(e) => setP({ ...p, effective_from: e.target.value })} />
          <FormField label={tr('Số ngày/năm', 'Days a year')} type="number" step="0.5" required value={p.annual_days} onChange={(e) => setP({ ...p, annual_days: e.target.value })} />
          <FormField label={tr('Cộng thêm (ngày)', '+ days')} type="number" step="0.5" required value={p.seniority_bonus_days} onChange={(e) => setP({ ...p, seniority_bonus_days: e.target.value })} />
          <FormField label={tr('Mỗi N năm', 'every N years')} type="number" required value={p.seniority_step_years} onChange={(e) => setP({ ...p, seniority_step_years: e.target.value })} />
          <FormField label={tr('Giữ sang năm sau (tháng)', 'Carry-over months')} type="number" required value={p.carry_over_months} onChange={(e) => setP({ ...p, carry_over_months: e.target.value })} />
          <div className="col-span-2"><Button type="submit" size="sm">{tr('Thêm phiên bản mới', 'Add new version')}</Button></div>
        </form>
      ) : (
        <p className="text-xs text-gray-500">{tr('Chỉ Quản trị đổi được chính sách.', 'Only admin can change the policy.')}</p>
      )}
    </Card>
  );
}

function BalancePanel({ user, canAdjust, onClose, withReauth }: { user: StaffUser; canAdjust: boolean; onClose: () => void; withReauth: <T>(run: () => Promise<T>) => Promise<T> }) {
  const qc = useQueryClient();
  const key = ['admin', 'balance', user.id];
  const { data } = useQuery({ queryKey: key, queryFn: async () => (await api.get<BalanceSummary & { entries: { id: number; bucket: string; amount: number; kind: string; note: string | null; created_at: string }[] }>(`/admin/users/${user.id}/balance`)).data });
  const [entry, setEntry] = useState({ year: String(new Date().getFullYear()), kind: 'opening', amount: '', note: '' });
  const [error, setError] = useState('');

  async function add(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await withReauth(() => api.post(`/admin/users/${user.id}/balance-entries`, { account: 'annual_leave', year: Number(entry.year), kind: entry.kind, amount: Number(entry.amount), note: entry.note }));
      setEntry({ ...entry, amount: '', note: '' });
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      if (!isCancelled(err)) setError(getErrorMessage(err, tr('Không lưu được.', 'Could not save.')));
    }
  }

  return (
    <Card className="p-6 mb-6">
      <div className="flex justify-between items-center mb-3">
        <h3 className="font-medium">{tr('Phép năm', 'Annual leave')}: {user.full_name}</h3>
        <Button size="sm" variant="ghost" onClick={onClose}>{tr('Đóng', 'Close')}</Button>
      </div>
      {data && (
        <>
          <p className="text-sm mb-2">{tr('Dùng được hôm nay', 'Available today')}: <strong>{data.annual.available}</strong> · {tr('chờ duyệt', 'waiting for approval')}: {data.annual.pending}</p>
          <ul className="text-sm text-gray-600 mb-3">
            {data.annual.buckets.map((b) => <li key={b.year}>{b.year}: {b.balance} {tr('ngày, dùng đến', 'day(s), usable until')} {fmtDate(b.expires)}</li>)}
          </ul>
          {data.entries.length > 0 && (
            <ul className="text-xs text-gray-500 mb-3">
              {data.entries.map((e) => <li key={e.id}>{fmtDate(e.created_at)} · {e.kind} · {e.bucket} · {e.amount > 0 ? '+' : ''}{e.amount}{e.note ? ` · ${e.note}` : ''}</li>)}
            </ul>
          )}
        </>
      )}
      {error && <div className="mb-3 bg-red-50 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}
      {canAdjust ? (
        <form onSubmit={add} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
          <Select label={tr('Loại', 'Entry')} value={entry.kind} onChange={(e) => setEntry({ ...entry, kind: e.target.value })}>
            <option value="opening">{tr('Số dư đầu kỳ', 'Opening balance')}</option>
            <option value="adjustment">{tr('Điều chỉnh', 'Correction')}</option>
          </Select>
          <FormField label={tr('Năm', 'For year')} type="number" required value={entry.year} onChange={(e) => setEntry({ ...entry, year: e.target.value })} />
          <FormField label={tr('Số ngày (± nửa ngày)', 'Days (± half days)')} type="number" step="0.5" required value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} />
          <FormField label={tr('Ghi chú', 'Note')} required value={entry.note} onChange={(e) => setEntry({ ...entry, note: e.target.value })} />
          <Button type="submit" size="sm">{tr('Thêm', 'Add entry')}</Button>
        </form>
      ) : (
        <p className="text-xs text-gray-500">{tr('Chỉ Nhân sự nhập hoặc sửa số ngày phép, và không sửa của chính mình.', 'Only HR enters or corrects balances, and not their own.')}</p>
      )}
    </Card>
  );
}
