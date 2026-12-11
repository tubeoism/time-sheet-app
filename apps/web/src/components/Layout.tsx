import type { PropsWithChildren } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useInbox } from '../hooks/useRequests';
import { cn } from '../lib/cn';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn('text-sm font-medium', isActive ? 'text-blue-700' : 'text-gray-600 hover:text-gray-800');

export default function Layout({ children }: PropsWithChildren) {
  const { user, logout } = useAuth();
  const { data: inbox = [] } = useInbox();
  const canSeeStaff = user?.role === 'admin' || user?.role === 'hr' || user?.role === 'director';

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap justify-between items-center gap-3 py-4">
            <div className="flex items-center gap-6">
              <h1 className="text-xl font-bold text-gray-800">TimeSheet App</h1>
              <NavLink to="/" end className={linkClass}>Dashboard</NavLink>
              <NavLink to="/approvals" className={linkClass}>
                Approvals{inbox.length > 0 && <span className="ml-1 rounded-full bg-red-600 px-2 text-xs text-white">{inbox.length}</span>}
              </NavLink>
              {canSeeStaff && <NavLink to="/admin/staff" className={linkClass}>Staff</NavLink>}
            </div>
            <div className="flex items-center gap-4">
              <span className="text-gray-700 text-sm">Hello, {user?.full_name}</span>
              <NavLink to="/settings/security" className={linkClass}>Security</NavLink>
              <button onClick={() => logout()} className="text-sm text-red-600 hover:text-red-800 font-medium">
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>
      <main className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
