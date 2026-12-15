import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppSettingsView, CutoffDay, DayKind, ShiftSettings } from '@time-sheet/shared';
import Layout from '../components/Layout';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import Select from '../components/ui/Select';
import ReauthDialog from '../components/ReauthDialog';
import { useAuth } from '../hooks/useAuth';
import { isCancelled, useReauth } from '../hooks/useReauth';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { fmtDate, tr, useLang } from '../lib/i18n';

const PRESETS: { id: string; days: DayKind[]; vi: string; en: string }[] = [
  { id: 'mon_fri', days: ['full', 'full', 'full', 'full', 'full', 'off', 'off'], vi: 'Thứ 2 – Thứ 6 (40 giờ)', en: 'Mon – Fri (40h)' },
  { id: 'mon_sat', days: ['full', 'full', 'full', 'full', 'full', 'full', 'off'], vi: 'Thứ 2 – Thứ 7 (48 giờ)', en: 'Mon – Sat (48h)' },
  { id: 'tue_sun', days: ['off', 'full', 'full', 'full', 'full', 'full', 'full'], vi: 'Nghỉ thứ 2', en: 'Monday off' },
  { id: 'sat_morning', days: ['full', 'full', 'full', 'full', 'full', 'half', 'off'], vi: 'Sáng thứ 7 (44 giờ)', en: 'Saturday mornings (44h)' },
  { id: 'sat_alternate', days: ['full', 'full', 'full', 'full', 'full', 'alt', 'off'], vi: 'Thứ 7 cách tuần (44 giờ)', en: 'Every other Saturday (44h)' },
];

const DAY_NAMES: [string, string][] = [
  ['Thứ 2', 'Mon'], ['Thứ 3', 'Tue'], ['Thứ 4', 'Wed'], ['Thứ 5', 'Thu'], ['Thứ 6', 'Fri'], ['Thứ 7', 'Sat'], ['Chủ nhật', 'Sun'],
];

const kindLabel = (k: DayKind): string =>
  ({ full: tr('Cả ngày', 'Full day'), half: tr('Buổi sáng', 'Morning'), off: tr('Nghỉ', 'Off'), alt: tr('Cách tuần', 'Every other week') })[k];

/** What the cutoff means for the period ending this month, e.g. 26/11 – 25/12. */
function periodExample(cutoff: CutoffDay): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (cutoff === 'eom') {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `01/${String(m).padStart(2, '0')} – ${last}/${String(m).padStart(2, '0')}`;
  }
  const prev = m === 1 ? 12 : m - 1;
  return `${String(cutoff + 1).padStart(2, '0')}/${String(prev).padStart(2, '0')} – ${String(cutoff).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await api.get<AppSettingsView>('/admin/settings')).data,
  });
}

export default function AdminSettings() {
  const { tr } = useLang();
  const { user } = useAuth();
  const { data, isLoading, error } = useSettings();
  const canEdit = user?.role === 'admin';

  return (
    <Layout>
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">{tr('Cài đặt công ty', 'Company settings')}</h1>
          {!canEdit && <p className="text-sm text-gray-500 mt-1">{tr('Chỉ Quản trị thay đổi được các cài đặt này.', 'Only admin can change these settings.')}</p>}
          {canEdit && !user?.totp_enabled && (
            <p className="text-sm text-amber-800 bg-amber-50 p-3 rounded mt-2">
              {tr('Để lưu thay đổi, anh/chị cần cài app xác thực ở trang Bảo mật.', 'To save changes, set up the authenticator app on the Security page.')}
            </p>
          )}
        </div>
        {isLoading && <p className="text-sm text-gray-500">{tr('Đang tải…', 'Loading…')}</p>}
        {error && <p className="text-sm text-red-700">{getErrorMessage(error)}</p>}
        {data && (
          <>
            <CutoffCard key={String(data.cutoff_day)} settings={data} canEdit={canEdit} />
            <ScheduleCard settings={data} canEdit={canEdit} />
            {data.shift && <ShiftCard key={JSON.stringify(data.shift)} shift={data.shift} canEdit={canEdit} />}
            <SignInAppSwitchCard settings={data} canEdit={canEdit} provider="zalo" name="Zalo" />
            <SignInAppSwitchCard settings={data} canEdit={canEdit} provider="telegram" name="Telegram" />
          </>
        )}
      </div>
    </Layout>
  );
}

/** Saves through the authenticator check, then refreshes the settings. */
function useSave() {
  const qc = useQueryClient();
  const { withReauth, dialogProps } = useReauth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function save(run: () => Promise<{ data: AppSettingsView }>, done: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await withReauth(run);
      qc.setQueryData(['settings'], res.data);
      qc.invalidateQueries({ queryKey: ['stats'] });
      setMessage(done);
    } catch (err) {
      if (!isCancelled(err)) setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const notes = (
    <>
      {message && <div className="bg-green-50 text-green-700 p-2 rounded text-sm">{message}</div>}
      {error && <div className="bg-red-50 text-red-700 p-2 rounded text-sm">{error}</div>}
      <ReauthDialog {...dialogProps} />
    </>
  );
  return { save, busy, notes };
}

function CutoffCard({ settings, canEdit }: { settings: AppSettingsView; canEdit: boolean }) {
  const { tr } = useLang();
  const [value, setValue] = useState<string>(String(settings.cutoff_day));
  const { save, busy, notes } = useSave();
  const cutoff: CutoffDay = value === 'eom' ? 'eom' : Number(value);

  function submit(e: FormEvent) {
    e.preventDefault();
    void save(() => api.put<AppSettingsView>('/admin/settings/cutoff', { cutoff_day: cutoff }), tr('Đã lưu ngày chốt công.', 'Cutoff day saved.'));
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="text-lg font-medium text-gray-900">{tr('Ngày chốt công', 'Attendance cutoff day')}</h2>
        <p className="text-sm text-gray-500">
          {tr(
            'Kỳ chấm công mang tên tháng của ngày chốt. Đổi ngày chốt sẽ tính lại cả các kỳ cũ trong Thống kê.',
            'Each period is named after the month it ends in. Changing the day also recalculates past periods in Statistics.'
          )}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Select label={tr('Chốt vào', 'Cutoff on')} name="cutoff" value={value} onChange={(e) => setValue(e.target.value)} disabled={!canEdit}>
              <option value="eom">{tr('Cuối tháng', 'End of month')}</option>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>{tr(`Ngày ${d}`, `Day ${d}`)}</option>
              ))}
            </Select>
          </div>
          {canEdit && <Button type="submit" isLoading={busy} disabled={String(settings.cutoff_day) === value}>{tr('Lưu', 'Save')}</Button>}
        </div>
        <p className="text-sm text-gray-700">{tr('Kỳ tháng này: ', 'This month’s period: ')}{periodExample(cutoff)}</p>
        {notes}
      </form>
    </Card>
  );
}

function ScheduleCard({ settings, canEdit }: { settings: AppSettingsView; canEdit: boolean }) {
  const { tr } = useLang();
  const fallback: DayKind[] = [1, 2, 3, 4, 5, 6, 7].map((d) => (settings.fallback_work_days.includes(d) ? 'full' : 'off'));
  const latest = settings.schedules[settings.schedules.length - 1];
  const [days, setDays] = useState<DayKind[]>(latest?.days ?? fallback);
  const [from, setFrom] = useState(settings.earliest_schedule_date);
  const [anchor, setAnchor] = useState(latest?.alt_anchor ?? '');
  const [halfEnd, setHalfEnd] = useState(latest?.half_day_end ?? '12:00');
  const { save, busy, notes } = useSave();
  const hasAlt = days.includes('alt');

  function submit(e: FormEvent) {
    e.preventDefault();
    void save(
      () => api.post<AppSettingsView>('/admin/settings/work-schedules', { effective_from: from, days, half_day_end: halfEnd, alt_anchor: hasAlt ? anchor : null }),
      tr('Đã lưu lịch làm việc.', 'Work week saved.')
    );
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <h2 className="text-lg font-medium text-gray-900">{tr('Lịch làm việc trong tuần', 'Work week')}</h2>
        <p className="text-sm text-gray-500">
          {tr(
            'Áp dụng cho cả công ty từ ngày bắt đầu. Những ngày đã chốt giữ nguyên lịch cũ. Buổi sáng tính 0,5 công.',
            'Applies to the whole company from the start date. Days already closed keep the old week. A morning counts as half a day.'
          )}
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <Button key={p.id} type="button" size="sm" variant={p.days.join() === days.join() ? 'primary' : 'secondary'} onClick={() => setDays(p.days)}>
                {tr(p.vi, p.en)}
              </Button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
          {DAY_NAMES.map(([vi, en], i) => (
            <Select key={en} label={tr(vi, en)} name={`day-${i}`} value={days[i]} disabled={!canEdit}
              onChange={(e) => setDays(days.map((d, j) => (j === i ? (e.target.value as DayKind) : d)))}>
              {(['full', 'half', 'off', 'alt'] as DayKind[]).map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
            </Select>
          ))}
        </div>
        {canEdit && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label={tr('Áp dụng từ ngày', 'Starts on')} name="from" type="date" min={settings.earliest_schedule_date} value={from} onChange={(e) => setFrom(e.target.value)} required />
            {days.includes('half') && (
              <FormField label={tr('Buổi sáng kết thúc lúc', 'Morning ends at')} name="half-end" type="time" value={halfEnd} onChange={(e) => setHalfEnd(e.target.value)} required />
            )}
            {hasAlt && (
              <FormField label={tr('Một ngày có đi làm (cách tuần)', 'A date that is worked (every other week)')} name="anchor" type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} required />
            )}
          </div>
        )}
        {canEdit && <Button type="submit" isLoading={busy}>{tr('Lưu lịch làm việc', 'Save work week')}</Button>}
        {notes}

        <div className="border-t pt-3">
          <h3 className="text-sm font-medium text-gray-700 mb-2">{tr('Các lịch đã đặt', 'History')}</h3>
          {settings.schedules.length === 0 ? (
            <p className="text-sm text-gray-500">
              {tr('Chưa đặt lịch. Đang dùng: ', 'None yet. In use: ')}
              {fallback.map((k, i) => `${tr(DAY_NAMES[i][0], DAY_NAMES[i][1])}: ${kindLabel(k)}`).join(', ')}
            </p>
          ) : (
            <ul className="text-sm text-gray-700 space-y-1">
              {[...settings.schedules].reverse().map((s) => (
                <li key={s.id}>
                  <span className="font-medium">{tr('Từ ', 'From ')}{fmtDate(s.effective_from)}:</span>{' '}
                  {s.days.map((k, i) => (k === 'full' ? null : `${tr(DAY_NAMES[i][0], DAY_NAMES[i][1])} ${kindLabel(k).toLowerCase()}`)).filter(Boolean).join(', ') || tr('cả 7 ngày', 'all 7 days')}
                </li>
              ))}
            </ul>
          )}
        </div>
      </form>
    </Card>
  );
}

function ShiftCard({ shift, canEdit }: { shift: ShiftSettings; canEdit: boolean }) {
  const { tr } = useLang();
  const [form, setForm] = useState(shift);
  const { save, busy, notes } = useSave();
  const set = <K extends keyof ShiftSettings>(k: K, v: ShiftSettings[K]) => setForm({ ...form, [k]: v });

  function submit(e: FormEvent) {
    e.preventDefault();
    void save(() => api.put<AppSettingsView>('/admin/settings/shift', form), tr('Đã lưu giờ làm.', 'Work hours saved.'));
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <h2 className="text-lg font-medium text-gray-900">{tr('Giờ làm', 'Work hours')}</h2>
        <p className="text-sm text-gray-500">{tr('Áp dụng cho các lần chấm công từ lúc lưu. Ngày đã ghi giữ nguyên.', 'Applies to check-ins from now on. Days already recorded stay as they are.')}</p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <FormField label={tr('Vào ca', 'Start')} name="start" type="time" value={form.start_time} onChange={(e) => set('start_time', e.target.value)} disabled={!canEdit} required />
          <FormField label={tr('Tan ca', 'End')} name="end" type="time" value={form.end_time} onChange={(e) => set('end_time', e.target.value)} disabled={!canEdit} required />
          <FormField label={tr('Nghỉ trưa từ', 'Break from')} name="break-start" type="time" value={form.break_start} onChange={(e) => set('break_start', e.target.value)} disabled={!canEdit} required />
          <FormField label={tr('Nghỉ trưa (phút)', 'Break (min)')} name="break" type="number" min={0} max={240} value={form.break_minutes} onChange={(e) => set('break_minutes', Number(e.target.value))} disabled={!canEdit} required />
          <FormField label={tr('Cho phép muộn (phút)', 'Grace (min)')} name="grace" type="number" min={0} max={120} value={form.grace_minutes} onChange={(e) => set('grace_minutes', Number(e.target.value))} disabled={!canEdit} required />
        </div>
        {canEdit && <Button type="submit" isLoading={busy}>{tr('Lưu giờ làm', 'Save work hours')}</Button>}
        {notes}
      </form>
    </Card>
  );
}

// One on/off switch per sign-in app. Turning off hides the button and stops new
// links; existing links are kept.
function SignInAppSwitchCard({ settings, canEdit, provider, name }: { settings: AppSettingsView; canEdit: boolean; provider: 'zalo' | 'telegram'; name: string }) {
  const { tr } = useLang();
  const { save, busy, notes } = useSave();
  const { enabled, configured } = settings[`${provider}_sign_in`];

  function toggle() {
    const next = !enabled;
    void save(
      () => api.put<AppSettingsView>(`/admin/settings/${provider}`, { enabled: next }),
      next ? tr(`Đã bật đăng nhập bằng ${name}.`, `${name} sign-in turned on.`) : tr(`Đã tắt đăng nhập bằng ${name}.`, `${name} sign-in turned off.`)
    );
  }

  return (
    <Card>
      <div className="space-y-3">
        <h2 className="text-lg font-medium text-gray-900">{tr(`Đăng nhập bằng ${name}`, `Sign in with ${name}`)}</h2>
        <p className="text-sm text-gray-500">
          {tr(
            `Khi tắt, nút ${name} biến khỏi trang đăng nhập và không ai liên kết thêm được. Các liên kết cũ vẫn được giữ.`,
            `When off, the ${name} button disappears from the sign-in page and nobody can link ${name}. Existing links are kept.`
          )}
        </p>
        {!configured && (
          <p className="text-sm text-amber-800 bg-amber-50 p-3 rounded">
            {tr(`Máy chủ chưa có khóa ứng dụng ${name}, nên dù bật, ${name} vẫn chưa dùng được.`, `The server has no ${name} app keys yet, so ${name} will not work even when on.`)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-gray-700">{enabled ? tr('Đang bật', 'On') : tr('Đang tắt', 'Off')}</span>
          {canEdit && (
            <Button type="button" variant="secondary" onClick={toggle} isLoading={busy}>
              {enabled ? tr('Tắt', 'Turn off') : tr('Bật', 'Turn on')}
            </Button>
          )}
        </div>
        {notes}
      </div>
    </Card>
  );
}
