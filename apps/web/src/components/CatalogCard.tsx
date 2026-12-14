import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Client, ProjectAdmin } from '@time-sheet/shared';
import { api } from '../lib/api';
import Card from './ui/Card';
import Button from './ui/Button';
import FormField from './ui/FormField';
import Select from './ui/Select';
import Badge from './ui/Badge';
import { tr, useLang } from '../lib/i18n';

type Run = (task: () => Promise<unknown>, key: string, fallback: string) => Promise<boolean>;

/** Clients and the projects under them. */
export default function CatalogCard({ canEdit, run }: { canEdit: boolean; run: Run }) {
  useLang();
  const { data: clients = [] } = useQuery({ queryKey: ['admin', 'clients'], queryFn: async () => (await api.get<Client[]>('/admin/clients')).data });
  const { data: projects = [] } = useQuery({ queryKey: ['admin', 'projects'], queryFn: async () => (await api.get<ProjectAdmin[]>('/admin/projects')).data });
  const [client, setClient] = useState({ code: '', name: '' });
  const [project, setProject] = useState({ code: '', name: '', client_id: '' });

  return (
    <Card className="p-6 mb-6">
      <h3 className="font-medium mb-3">{tr('Khách hàng và dự án', 'Clients and projects')}</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <ul className="text-sm mb-3 max-h-56 overflow-y-auto divide-y divide-gray-100">
            {clients.map((c) => (
              <li key={c.id} className="py-1 flex justify-between gap-2">
                <span><strong>{c.code}</strong> · {c.name} {!c.is_active && <Badge>{tr('ngừng', 'inactive')}</Badge>}</span>
                {canEdit && (
                  <button className="text-xs text-gray-500" onClick={() => run(() => api.patch(`/admin/clients/${c.id}`, { is_active: !c.is_active }), 'clients', tr('Không lưu được.', 'Could not save.'))}>
                    {c.is_active ? tr('Ngừng', 'Deactivate') : tr('Dùng lại', 'Activate')}
                  </button>
                )}
              </li>
            ))}
            {!clients.length && <li className="text-gray-400">{tr('Chưa có khách hàng', 'No clients yet')}</li>}
          </ul>
          {canEdit && (
            <form
              className="grid grid-cols-3 gap-2 items-end"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => api.post('/admin/clients', client), 'clients', tr('Không thêm được khách hàng.', 'Could not add the client.'))) setClient({ code: '', name: '' });
              }}
            >
              <FormField label={tr('Mã khách hàng', 'Client code')} required value={client.code} onChange={(e) => setClient({ ...client, code: e.target.value })} />
              <FormField label={tr('Tên', 'Name')} required value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} />
              <Button type="submit" size="sm">{tr('Thêm khách hàng', 'Add client')}</Button>
            </form>
          )}
        </div>
        <div>
          <ul className="text-sm mb-3 max-h-56 overflow-y-auto divide-y divide-gray-100">
            {projects.map((p) => (
              <li key={p.id} className="py-1 flex justify-between gap-2">
                <span>
                  <strong>{p.code}</strong> · {p.name} <span className="text-gray-500">{p.client_code ? `(${p.client_code})` : tr('(không có khách hàng)', '(no client)')}</span>{' '}
                  {!p.is_active && <Badge>{tr('ngừng', 'inactive')}</Badge>}
                </span>
                {canEdit && (
                  <button className="text-xs text-gray-500" onClick={() => run(() => api.patch(`/admin/projects/${p.id}`, { is_active: !p.is_active }), 'projects', tr('Không lưu được.', 'Could not save.'))}>
                    {p.is_active ? tr('Ngừng', 'Deactivate') : tr('Dùng lại', 'Activate')}
                  </button>
                )}
              </li>
            ))}
            {!projects.length && <li className="text-gray-400">{tr('Chưa có dự án', 'No projects yet')}</li>}
          </ul>
          {canEdit && (
            <form
              className="grid grid-cols-2 gap-2 items-end"
              onSubmit={async (e) => {
                e.preventDefault();
                const body = { code: project.code, name: project.name, client_id: project.client_id ? Number(project.client_id) : null };
                if (await run(() => api.post('/admin/projects', body), 'projects', tr('Không thêm được dự án.', 'Could not add the project.'))) setProject({ code: '', name: '', client_id: '' });
              }}
            >
              <FormField label={tr('Mã dự án', 'Project code')} required value={project.code} onChange={(e) => setProject({ ...project, code: e.target.value })} />
              <FormField label={tr('Tên', 'Name')} required value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} />
              <Select label={tr('Khách hàng', 'Client')} value={project.client_id} onChange={(e) => setProject({ ...project, client_id: e.target.value })}>
                <option value="">{tr('Không có', 'None')}</option>
                {clients.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </Select>
              <Button type="submit" size="sm">{tr('Thêm dự án', 'Add project')}</Button>
            </form>
          )}
        </div>
      </div>
    </Card>
  );
}
