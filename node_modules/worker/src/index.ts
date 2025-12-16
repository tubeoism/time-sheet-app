import { createSession, getSession, setCookie, clearCookie } from './auth';
import { calculateLateMinutes, calculateEarlyMinutes, calculateWorkMinutes } from './lib/attendance';

export interface Env {
	DB: D1Database;
	CONFIG_KV: KVNamespace;
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;
        const method = request.method;

		// CORS Headers
        const corsHeaders = {
            'Access-Control-Allow-Origin': 'http://localhost:5173', // Vite default port
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Cookie',
            'Access-Control-Allow-Credentials': 'true',
        };

        if (method === 'OPTIONS') {
            return new Response(null, { headers: corsHeaders });
        }

        // --- AUTHENTICATION ---
        if (path === '/api/auth/login' && method === 'POST') {
            try {
                const body = await request.json() as { email?: string; password?: string }; // Password ignored for mock
                if (!body.email) return new Response('Email required', { status: 400, headers: corsHeaders });

                // Simple DB lookup for user
                const user = await env.DB.prepare('SELECT * FROM users WHERE email = ? AND status = ?')
                    .bind(body.email, 'active')
                    .first();

                if (!user) {
                    return new Response('User not found or inactive', { status: 401, headers: corsHeaders });
                }

                // In real app: Compare password hash here.
                // For MVP: Log them in if user exists.

                const token = await createSession(user.id as number, user.email as string, user.role as string);
                
                return new Response(JSON.stringify({ user }), {
                    status: 200,
                    headers: {
                        ...corsHeaders,
                        'Content-Type': 'application/json',
                        'Set-Cookie': setCookie(token)
                    }
                });
            } catch (e: any) {
                return new Response(e.message, { status: 500, headers: corsHeaders });
            }
        }

        if (path === '/api/auth/me' && method === 'GET') {
            const session = await getSession(request);
            if (!session) {
                return new Response(JSON.stringify({ authenticated: false }), { status: 401, headers: corsHeaders });
            }
            return new Response(JSON.stringify({ authenticated: true, user: session }), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        if (path === '/api/auth/logout' && method === 'POST') {
             return new Response('Logged out', {
                status: 200,
                headers: {
                    ...corsHeaders,
                    'Set-Cookie': clearCookie()
                }
            });
        }

        // --- ATTENDANCE ---

        // GET /api/attendance/today
        if (path === '/api/attendance/today' && method === 'GET') {
            const session = await getSession(request);
            if (!session) return new Response('Unauthorized', { status: 401, headers: corsHeaders });

            const today = new Date().toISOString().split('T')[0];
            
            // Get today's record
            const record = await env.DB.prepare('SELECT * FROM attendance_days WHERE user_id = ? AND date = ?')
                .bind(session.sub, today) // session.sub is user_id
                .first();

            // Get default shift
            const shift = await env.DB.prepare('SELECT * FROM shifts WHERE is_active = 1 LIMIT 1').first();

            return new Response(JSON.stringify({ record, shift }), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        // POST /api/attendance/check-in
        if (path === '/api/attendance/check-in' && method === 'POST') {
            const session = await getSession(request);
            if (!session) return new Response('Unauthorized', { status: 401, headers: corsHeaders });

            const now = new Date();
            const today = now.toISOString().split('T')[0];
            const timestamp = now.toISOString();

            // 1. Log Raw
            await env.DB.prepare('INSERT INTO attendance_raw_logs (user_id, type, timestamp) VALUES (?, ?, ?)')
                .bind(session.sub, 'IN', timestamp)
                .run();

            // 2. Get Shift
            const shift: any = await env.DB.prepare('SELECT * FROM shifts WHERE is_active = 1 LIMIT 1').first();
            
            // 3. Calc Late
            const lateMinutes = shift ? calculateLateMinutes(now, shift) : 0;

            // 4. Upsert Attendance Day
            // If exists, don't overwrite first_in!
            const existing = await env.DB.prepare('SELECT id, first_in FROM attendance_days WHERE user_id = ? AND date = ?')
                .bind(session.sub, today).first();

            if (!existing) {
                await env.DB.prepare(`
                    INSERT INTO attendance_days (user_id, date, shift_id, first_in, late_minutes, status)
                    VALUES (?, ?, ?, ?, ?, ?)
                `).bind(session.sub, today, shift?.id, timestamp, lateMinutes, 'present').run();
            } else {
                 // Already checked in before? Maybe ignore first_in update, just ensure status
                 // Logic: First In is immutable for the day usually.
            }

             return new Response(JSON.stringify({ success: true, timestamp }), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        // POST /api/attendance/check-out
        if (path === '/api/attendance/check-out' && method === 'POST') {
            const session = await getSession(request);
            if (!session) return new Response('Unauthorized', { status: 401, headers: corsHeaders });

            const now = new Date();
            const today = now.toISOString().split('T')[0];
            const timestamp = now.toISOString();

            // 1. Log Raw
            await env.DB.prepare('INSERT INTO attendance_raw_logs (user_id, type, timestamp) VALUES (?, ?, ?)')
                .bind(session.sub, 'OUT', timestamp)
                .run();

            // 2. Get Existing Day Record
            const record: any = await env.DB.prepare('SELECT * FROM attendance_days WHERE user_id = ? AND date = ?')
                .bind(session.sub, today).first();

            if (!record) {
                return new Response('Cannot check out without check in', { status: 400, headers: corsHeaders });
            }

            // 3. Get Shift
            const shift: any = await env.DB.prepare('SELECT * FROM shifts WHERE id = ?').bind(record.shift_id).first();
            
            // 4. Calc Metrics
            const firstIn = new Date(record.first_in as string);
            const totalWork = shift ? calculateWorkMinutes(firstIn, now, shift) : 0;
            const earlyMinutes = shift ? calculateEarlyMinutes(now, shift) : 0;

            // 5. Update Record
             await env.DB.prepare(`
                    UPDATE attendance_days 
                    SET last_out = ?, total_work_minutes = ?, early_minutes = ?
                    WHERE id = ?
                `).bind(timestamp, totalWork, earlyMinutes, record.id).run();

             return new Response(JSON.stringify({ success: true, timestamp, totalWork }), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        // --- PROJECTS ---

        // GET /api/projects
        if (path === '/api/projects' && method === 'GET') {
            const session = await getSession(request);
            if (!session) return new Response('Unauthorized', { status: 401, headers: corsHeaders });

            const { results } = await env.DB.prepare('SELECT * FROM projects WHERE is_active = 1').all();
            return new Response(JSON.stringify(results), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        // --- TIMESHEETS ---

        // GET /api/timesheets?date=YYYY-MM-DD
        if (path === '/api/timesheets' && method === 'GET') {
            const session = await getSession(request);
            if (!session) return new Response('Unauthorized', { status: 401, headers: corsHeaders });

            const date = url.searchParams.get('date');
            if (!date) return new Response('Date required', { status: 400, headers: corsHeaders });

            const { results } = await env.DB.prepare(`
                SELECT t.*, p.name as project_name 
                FROM timesheets t
                JOIN projects p ON t.project_id = p.id
                WHERE t.user_id = ? AND t.date = ?
            `).bind(session.sub, date).all();

            return new Response(JSON.stringify(results), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        // POST /api/timesheets
        if (path === '/api/timesheets' && method === 'POST') {
            const session = await getSession(request);
            if (!session) return new Response('Unauthorized', { status: 401, headers: corsHeaders });

            try {
                const body = await request.json() as { project_id: number; date: string; hours: number; notes?: string };
                if (!body.project_id || !body.date || !body.hours) {
                    return new Response('Missing fields', { status: 400, headers: corsHeaders });
                }

                // VALIDATION: Check against attendance
                // 1. Get Attendance Work Hours
                const attendance: any = await env.DB.prepare('SELECT total_work_minutes FROM attendance_days WHERE user_id = ? AND date = ?')
                    .bind(session.sub, body.date).first();
                
                if (!attendance) {
                     return new Response('No attendance record found for this date. Please Check-in/Check-out first.', { status: 400, headers: corsHeaders });
                }

                const workedHours = (attendance.total_work_minutes || 0) / 60;

                // 2. Get existing logged hours
                const existingLogs: any = await env.DB.prepare('SELECT SUM(hours) as total FROM timesheets WHERE user_id = ? AND date = ?')
                     .bind(session.sub, body.date).first();
                
                const loggedTotal = (existingLogs?.total || 0);

                // 3. Compare
                if (loggedTotal + body.hours > workedHours) {
                    return new Response(`Cannot log ${body.hours}h. You only worked ${workedHours.toFixed(2)}h and already logged ${loggedTotal}h.`, { status: 400, headers: corsHeaders });
                }

                // 4. Insert
                await env.DB.prepare('INSERT INTO timesheets (user_id, project_id, date, hours, notes) VALUES (?, ?, ?, ?, ?)')
                    .bind(session.sub, body.project_id, body.date, body.hours, body.notes || '')
                    .run();

                return new Response(JSON.stringify({ success: true }), {
                    status: 200,
                    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });

            } catch (e: any) {
                return new Response(e.message, { status: 500, headers: corsHeaders });
            }
        }


		return new Response('Not Found', { status: 404, headers: corsHeaders });
	},
};
