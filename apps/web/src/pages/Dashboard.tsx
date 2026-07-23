

import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import AttendanceCard from '../components/AttendanceCard';
import TimesheetWidget from '../components/TimesheetWidget';
import LeaveRequestWidget from '../components/LeaveRequestWidget';

export default function Dashboard() {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center">
              <h1 className="text-xl font-bold text-gray-800">TimeSheet App</h1>
            </div>
            <div className="flex items-center space-x-4">
              <span className="text-gray-700">Hello, {user?.full_name}</span>
              <Link to="/settings/security" className="text-sm text-gray-600 hover:text-gray-800 font-medium">
                Security
              </Link>
              <button
                onClick={() => logout()}
                className="text-sm text-red-600 hover:text-red-800 font-medium"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
        <div className="px-4 py-6 sm:px-0">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <AttendanceCard />
            <TimesheetWidget />
            <LeaveRequestWidget />
          </div>
        </div>
      </main>
    </div>
  );
}
