import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireAuth } from '../middleware/auth';
import * as projectsRepo from '../db/projects.repo';

export const projectsRoutes = new Hono<AppEnv>();
projectsRoutes.use('*', requireAuth);

projectsRoutes.get('/', async (c) => c.json(await projectsRepo.listActive(c.env)));
