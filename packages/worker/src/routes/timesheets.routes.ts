import type { Router } from '../router';
import { jsonResponse, jsonError } from '../middleware/json';
import { requireSession } from '../middleware/auth';
import * as timesheetsRepo from '../db/timesheets.repo';
import * as attendanceRepo from '../db/attendance.repo';
import type { CreateTimesheetRequest } from '@time-sheet/shared';

export function registerTimesheetsRoutes(router: Router): void {
  router.get('/api/timesheets', async ({ request, env, corsHeaders, url }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const date = url.searchParams.get('date');
    if (!date) return jsonError('Date required', 400, corsHeaders);

    const results = await timesheetsRepo.listByUserDate(env, session.sub, date);
    return jsonResponse(results, 200, corsHeaders);
  });

  router.post('/api/timesheets', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const body = (await request.json().catch(() => null)) as CreateTimesheetRequest | null;
    if (!body?.project_id || !body?.date || !body?.hours) {
      return jsonError('Missing fields', 400, corsHeaders);
    }

    const record = await attendanceRepo.getAttendanceDay(env, session.sub, body.date);
    if (!record) {
      return jsonError('No attendance record found for this date. Please check in/out first.', 400, corsHeaders);
    }

    const workedHours = (record.total_work_minutes || 0) / 60;
    const loggedTotal = await timesheetsRepo.sumHoursByUserDate(env, session.sub, body.date);

    if (loggedTotal + body.hours > workedHours) {
      return jsonError(
        `Cannot log ${body.hours}h. You only worked ${workedHours.toFixed(2)}h and already logged ${loggedTotal}h.`,
        400,
        corsHeaders
      );
    }

    await timesheetsRepo.insert(env, session.sub, body.project_id, body.date, body.hours, body.notes || '');
    return jsonResponse({ success: true }, 200, corsHeaders);
  });
}
