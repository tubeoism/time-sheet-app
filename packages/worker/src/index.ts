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
import { requestsRoutes } from './routes/requests.routes';
import { staffRoutes } from './routes/staff.routes';
import { adminRoutes } from './routes/admin.routes';
import { catalogRoutes } from './routes/catalog.routes';
import { importRoutes } from './routes/import.routes';
import { healthRoutes } from './routes/health.routes';
import { settingsRoutes } from './routes/settings.routes';
import { statsRoutes } from './routes/stats.routes';
import { zaloAdminRoutes, zaloRoutes } from './routes/zalo.routes';
import { telegramAdminRoutes, telegramRoutes } from './routes/telegram.routes';
import { providersHandler } from './routes/providers';
import { closePreviousDay } from './jobs/close-day';
import { sendApprovalReminders } from './jobs/reminders';

/** 08:30 Asia/Ho_Chi_Minh. Keep in sync with wrangler.toml. */
export const REMINDER_CRON = '30 1 * * *';

export type { Env };

export const app = new Hono<AppEnv>();
app.use('*', requestId);
app.use('*', corsMiddleware);
app.onError(onError);
app.notFound(onNotFound);

app.route('/api/health', healthRoutes);
app.get('/api/auth/providers', providersHandler);
app.route('/api/auth/zalo', zaloRoutes);
app.route('/api/auth/telegram', telegramRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/attendance', attendanceRoutes);
app.route('/api/projects', projectsRoutes);
app.route('/api/timesheets', timesheetsRoutes);
app.route('/api/requests', requestsRoutes);
app.route('/api/admin', adminAuthRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api/admin', staffRoutes);
app.route('/api/admin', catalogRoutes);
app.route('/api/admin', importRoutes);
app.route('/api/admin', settingsRoutes);
app.route('/api/admin', zaloAdminRoutes);
app.route('/api/admin', telegramAdminRoutes);
app.route('/api/stats', statsRoutes);

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (controller.cron === REMINDER_CRON) {
      ctx.waitUntil(
        sendApprovalReminders(env, controller.scheduledTime).then((r) => console.log(JSON.stringify({ level: 'info', job: 'reminders', ...r })))
      );
      return;
    }
    ctx.waitUntil(
      closePreviousDay(env, controller.scheduledTime).then((r) => console.log(JSON.stringify({ level: 'info', job: 'close-day', ...r })))
    );
  },
};
