import { useEffect, useState } from 'react';
import { api } from '../lib/api';
// AuthContext user unused in this component?
// Actually we need useAuth if we want to confirm user? But if endpoint is generic /today, maybe not needed here.
// But check-in might need it? No, backend uses session.
// So removing unused useAuth if not used.
// import { useAuth } from '../context/AuthContext';
import { Clock } from 'lucide-react';

interface AttendanceState {
    record: {
        first_in: string | null;
        last_out: string | null;
        status: string;
        late_minutes: number;
        total_work_minutes: number;
    } | null;
    shift: {
        start_time: string;
        end_time: string;
        name: string;
    } | null;
}

export default function AttendanceCard() {
    // const { user } = useAuth(); // Removed unused
    const [status, setStatus] = useState<AttendanceState>({ record: null, shift: null });

    const [loading, setLoading] = useState(true);
    const [time, setTime] = useState(new Date());

    // Update clock every second
    useEffect(() => {
        const timer = setInterval(() => setTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    const fetchStatus = async () => {
        try {
            const res = await api.get('/attendance/today');
            setStatus(res.data);
        } catch (e) {
            console.error('Failed to fetch attendance', e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchStatus();
    }, []);

    const handleCheckIn = async () => {
        setLoading(true);
        try {
            await api.post('/attendance/check-in');
            await fetchStatus();
        } catch {
            alert('Check-in failed');
        } finally {
            setLoading(false);
        }
    };

    const handleCheckOut = async () => {
        setLoading(true);
        try {
            await api.post('/attendance/check-out');
            await fetchStatus();
        } catch {
            alert('Check-out failed');
        } finally {
            setLoading(false);
        }
    };

    // Logic:
    // If !record -> Show Check In
    // If record -> Show Check Out (Primary)
    
    const hasCheckedIn = !!status.record?.first_in;

    return (
        <div className="bg-white overflow-hidden shadow rounded-lg max-w-sm">
            <div className="px-4 py-5 sm:p-6 text-center">
                <div className="flex justify-center items-center space-x-2 text-gray-500 mb-4">
                    <Clock className="w-5 h-5" />
                    <span className="text-sm font-medium">
                        {time.toLocaleDateString()} {time.toLocaleTimeString()}
                    </span>
                </div>

                <div className="mb-6">
                    <h3 className="text-lg leading-6 font-medium text-gray-900">
                        Today's Attendance
                    </h3>
                    <p className="mt-1 text-sm text-gray-500">
                        Shift: {status.shift?.start_time} - {status.shift?.end_time}
                    </p>
                    {status.record?.late_minutes ? (
                         <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 mt-2">
                            Late {status.record.late_minutes}m
                        </span>
                    ) : status.record ? (
                         <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 mt-2">
                            On Time
                        </span>
                    ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800 mt-2">
                            Not Started
                        </span>
                    )}
                </div>

                <div className="space-y-3">
                    {!hasCheckedIn ? (
                        <button
                            onClick={handleCheckIn}
                            disabled={loading}
                            className="w-full inline-flex justify-center items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500"
                        >
                            Check In
                        </button>
                    ) : (
                        <button
                            onClick={handleCheckOut}
                            disabled={loading}
                            className="w-full inline-flex justify-center items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-orange-600 hover:bg-orange-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-orange-500"
                        >
                            Check Out
                        </button>
                    )}
                </div>

                {status.record && (
                    <div className="mt-4 text-xs text-gray-500 flex justify-between">
                        <div>
                            <span className="block font-medium">In</span>
                            {new Date(status.record.first_in as string).toLocaleTimeString()}
                        </div>
                        {status.record.last_out && (
                            <div>
                                <span className="block font-medium">Out</span>
                                {new Date(status.record.last_out as string).toLocaleTimeString()}
                            </div>
                        )}
                         {status.record.total_work_minutes > 0 && (
                            <div>
                                <span className="block font-medium">Work</span>
                                {(status.record.total_work_minutes / 60).toFixed(1)}h
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
