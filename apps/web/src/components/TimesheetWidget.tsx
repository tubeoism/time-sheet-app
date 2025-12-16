
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Plus } from 'lucide-react';

interface Project {
    id: number;
    code: string;
    name: string;
}

interface TimesheetEntry {
    id: number;
    project_id: number;
    project_name: string;
    hours: number;
    notes: string;
}

export default function TimesheetWidget() {
    const [projects, setProjects] = useState<Project[]>([]);
    const [logs, setLogs] = useState<TimesheetEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [formData, setFormData] = useState({ project_id: '', hours: '', notes: '' });
    const [error, setError] = useState('');

    const today = new Date().toISOString().split('T')[0];

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            const [projRes, logsRes] = await Promise.all([
                api.get('/projects'),
                api.get(`/timesheets?date=${today}`)
            ]);
            setProjects(projRes.data);
            setLogs(logsRes.data);
        } catch (e) {
            console.error('Failed to load timesheet data');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        try {
            await api.post('/timesheets', {
                project_id: Number(formData.project_id),
                date: today,
                hours: Number(formData.hours),
                notes: formData.notes
            });
            setFormData({ project_id: '', hours: '', notes: '' });
            await loadData(); // Refresh list
        } catch (err: any) {
            setError(err.response?.data || 'Failed to add log'); // Backend returns message directly as string sometimes or JSON
        }
    };

    const totalLogged = logs.reduce((acc, curr) => acc + curr.hours, 0);

    if (loading) return <div className="animate-pulse h-64 bg-gray-100 rounded-lg"></div>;

    return (
        <div className="bg-white overflow-hidden shadow rounded-lg col-span-1 md:col-span-2">
            <div className="px-4 py-5 sm:p-6">
                 <div className="flex justify-between items-center mb-4">
                    <h3 className="text-lg leading-6 font-medium text-gray-900">
                        Timesheet ({today})
                    </h3>
                    <span className="text-sm text-gray-500">
                        Total: {totalLogged}h
                    </span>
                </div>

                {error && (
                    <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded relative text-sm">
                        {error}
                    </div>
                )}

                {/* List */}
                <div className="bg-gray-50 rounded-md mb-4 max-h-40 overflow-y-auto">
                    {logs.length === 0 ? (
                         <div className="p-4 text-center text-sm text-gray-400">No logs for today</div>
                    ) : (
                        <ul className="divide-y divide-gray-200">
                            {logs.map(log => (
                                <li key={log.id} className="px-4 py-3 flex justify-between text-sm">
                                    <div>
                                        <span className="font-medium text-gray-900">{log.project_name}</span>
                                        <p className="text-gray-500">{log.notes}</p>
                                    </div>
                                    <div className="flex items-center text-gray-700 font-medium">
                                        {log.hours}h
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                {/* Form */}
                <form onSubmit={handleSubmit} className="flex gap-2 items-end">
                    <div className="flex-1">
                        <label className="block text-xs font-medium text-gray-500 mb-1">Project</label>
                        <select 
                            required
                            className="block w-full text-sm border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                            value={formData.project_id}
                            onChange={e => setFormData({...formData, project_id: e.target.value})}
                        >
                            <option value="">Select...</option>
                            {projects.map(p => (
                                <option key={p.id} value={p.id}>{p.code} - {p.name}</option>
                            ))}
                        </select>
                    </div>
                    <div className="w-20">
                         <label className="block text-xs font-medium text-gray-500 mb-1">Hours</label>
                         <input 
                            type="number" 
                            step="0.5" 
                            min="0.5" 
                            max="24"
                            required
                            className="block w-full text-sm border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                            value={formData.hours}
                            onChange={e => setFormData({...formData, hours: e.target.value})}
                         />
                    </div>
                    <div className="flex-1">
                         <label className="block text-xs font-medium text-gray-500 mb-1">Notes</label>
                         <input 
                            type="text" 
                            className="block w-full text-sm border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                            placeholder="Working on..."
                            value={formData.notes}
                            onChange={e => setFormData({...formData, notes: e.target.value})}
                         />
                    </div>
                    <button 
                        type="submit"
                        className="inline-flex items-center p-2 border border-transparent rounded-md shadow-sm text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
                    >
                        <Plus className="h-5 w-5" />
                    </button>
                </form>
            </div>
        </div>
    );
}
