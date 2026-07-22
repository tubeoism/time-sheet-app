import type { Env } from './env';
import { Router } from './router';
import { buildCorsHeaders } from './middleware/cors';
import { registerAuthRoutes } from './routes/auth.routes';
import { registerAttendanceRoutes } from './routes/attendance.routes';
import { registerProjectsRoutes } from './routes/projects.routes';
import { registerTimesheetsRoutes } from './routes/timesheets.routes';
import { registerLeaveRoutes } from './routes/leave.routes';

export type { Env };

const router = new Router();
registerAuthRoutes(router);
registerAttendanceRoutes(router);
registerProjectsRoutes(router);
registerTimesheetsRoutes(router);
registerLeaveRoutes(router);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const match = router.match(request.method, url.pathname);
    if (!match) {
      return new Response('Not Found', { status: 404, headers: corsHeaders });
    }

    try {
      return await match.handler({ request, env, ctx, corsHeaders, params: match.params, url });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal Server Error';
      return new Response(JSON.stringify({ error: message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  },
};
