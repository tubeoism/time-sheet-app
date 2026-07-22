import type { Router } from '../router';
import { jsonResponse, jsonError } from '../middleware/json';
import { requireSession } from '../middleware/auth';
import * as projectsRepo from '../db/projects.repo';

export function registerProjectsRoutes(router: Router): void {
  router.get('/api/projects', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const projects = await projectsRepo.listActive(env);
    return jsonResponse(projects, 200, corsHeaders);
  });
}
