import type { Router } from '../router';
import { jsonResponse, jsonError } from '../middleware/json';
import { requireSession } from '../middleware/auth';
import * as leaveRepo from '../db/leave.repo';
import type { CreateLeaveRequestBody } from '@time-sheet/shared';

const VALID_TYPES = new Set(['annual', 'sick', 'unpaid', 'comp_off']);

export function registerLeaveRoutes(router: Router): void {
  router.get('/api/leave-requests', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const results = await leaveRepo.listByUser(env, session.sub);
    return jsonResponse(results, 200, corsHeaders);
  });

  router.post('/api/leave-requests', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const body = (await request.json().catch(() => null)) as CreateLeaveRequestBody | null;
    if (!body?.type || !VALID_TYPES.has(body.type) || !body?.start_datetime || !body?.end_datetime) {
      return jsonError('Missing or invalid fields', 400, corsHeaders);
    }

    await leaveRepo.insert(env, session.sub, body.type, body.start_datetime, body.end_datetime, body.reason ?? null);
    return jsonResponse({ success: true }, 200, corsHeaders);
  });
}
