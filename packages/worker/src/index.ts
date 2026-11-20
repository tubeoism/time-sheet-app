import { Hono } from 'hono';
import type { AppEnv } from './types';
import type { Env } from './env';
import { requestId } from './middleware/request-id';
import { corsMiddleware } from './middleware/cors';
import { onError, onNotFound } from './middleware/error-handler';
import { authRoutes, adminAuthRoutes } from './routes/auth.routes';
import { attendanceRoutes } from './routes/attendance.routes';
import { projectsRoutes } from './routes/projects.routes';
import { timesheetsRoutes } from './routes/timesheets.routes';
import { leaveRoutes } from './routes/leave.routes';
import { adminRoutes } from './routes/admin.routes';
import { healthRoutes } from './routes/health.routes';
import { closePreviousDay } from './jobs/close-day';

export type { Env };

export const app = new Hono<AppEnv>();
app.use('*', requestId);
app.use('*', corsMiddleware);
app.onError(onError);
app.notFound(onNotFound);

app.route('/api/health', healthRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/attendance', attendanceRoutes);
app.route('/api/projects', projectsRoutes);
app.route('/api/timesheets', timesheetsRoutes);
app.route('/api/leave-requests', leaveRoutes);
app.route('/api/admin', adminAuthRoutes);
app.route('/api/admin', adminRoutes);

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      closePreviousDay(env, controller.scheduledTime).then((r) => console.log(JSON.stringify({ level: 'info', job: 'close-day', ...r })))
    );
  },
};
