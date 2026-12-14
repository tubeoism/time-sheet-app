import type { PropsWithChildren } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useInbox } from '../hooks/useRequests';
import { useLang } from '../lib/i18n';
import { cn } from '../lib/cn';
import LangToggle from './LangToggle';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn('text-sm font-medium', isActive ? 'text-blue-700' : 'text-gray-600 hover:text-gray-800');

export default function Layout({ children }: PropsWithChildren) {
  const { tr } = useLang();
  const { user, logout } = useAuth();
  const { data: inbox = [] } = useInbox();
  const role = user?.role;
  const canSeeStaff = role === 'admin' || role === 'hr' || role === 'director';
  const canSeeStats = canSeeStaff || role === 'manager';
  const canSeeSettings = canSeeStaff;

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap justify-between items-center gap-3 py-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <h1 className="text-xl font-bold text-gray-800">Time Sheet</h1>
              <NavLink to="/" end className={linkClass}>{tr('Trang chính', 'Home')}</NavLink>
              <NavLink to="/approvals" className={linkClass}>
                {tr('Duyệt đơn', 'Approvals')}
                {inbox.length > 0 && <span className="ml-1 rounded-full bg-red-600 px-2 text-xs text-white">{inbox.length}</span>}
              </NavLink>
              {canSeeStats && <NavLink to="/stats" className={linkClass}>{tr('Thống kê', 'Statistics')}</NavLink>}
              {canSeeStaff && <NavLink to="/admin/staff" className={linkClass}>{tr('Nhân sự', 'Staff')}</NavLink>}
              {canSeeSettings && <NavLink to="/admin/settings" className={linkClass}>{tr('Cài đặt', 'Settings')}</NavLink>}
            </div>
            <div className="flex items-center gap-4">
              <span className="text-gray-700 text-sm">{tr('Xin chào', 'Hello')}, {user?.full_name}</span>
              <NavLink to="/settings/security" className={linkClass}>{tr('Bảo mật', 'Security')}</NavLink>
              <LangToggle />
              <button onClick={() => logout()} className="text-sm text-red-600 hover:text-red-800 font-medium">
                {tr('Đăng xuất', 'Sign out')}
              </button>
            </div>
          </div>
        </div>
      </nav>
      <main className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
