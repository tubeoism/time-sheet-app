import { Hono } from 'hono';
import { acknowledgeSchema, batchApproveSchema, createRequestSchema, decisionSchema } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth, requireReauth } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import { clientMeta } from '../lib/request-meta';
import * as requestsRepo from '../db/requests.repo';
import * as service from '../services/requests';
import { balanceSummary } from '../services/balance';

export const requestsRoutes = new Hono<AppEnv>();
requestsRoutes.use('*', requireAuth);

const actorOf = (c: { get: (k: 'session') => { sub: number; role: string } }) => ({ id: c.get('session').sub, role: c.get('session').role });

function idParam(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'validation_error', 'Invalid request id');
  return id;
}

requestsRoutes.get('/', async (c) => c.json(await requestsRepo.listByUser(c.env, c.get('session').sub)));

requestsRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c, createRequestSchema);
  return c.json(await service.createRequest(c.env, actorOf(c), body, clientMeta(c)), 201);
});

/** "Waiting for me": what this person may decide right now. */
requestsRoutes.get('/inbox', async (c) => c.json(await requestsRepo.listInbox(c.env, actorOf(c))));

/** Directors: recently approved requests, to revoke one if plans change. */
requestsRoutes.get('/approved', async (c) => {
  if (c.get('session').role !== 'director') throw new ApiError(403, 'forbidden', 'Forbidden');
  return c.json(await requestsRepo.listRecentlyApproved(c.env));
});

requestsRoutes.get('/balance', async (c) => c.json(await balanceSummary(c.env, c.get('session').sub)));

requestsRoutes.post('/batch-approve', async (c) => {
  const body = await parseJsonBody(c, batchApproveSchema);
  if (c.get('session').role !== 'director') {
    return c.json({ approved: [], skipped: body.ids.map((id) => ({ id, reason: 'forbidden' })) });
  }
  return c.json(await service.batchApprove(c.env, actorOf(c), body.ids, clientMeta(c)));
});

requestsRoutes.post('/:id/approve', async (c) => {
  const body = await parseJsonBody(c, decisionSchema).catch(() => ({ note: undefined }));
  return c.json(await service.decide(c.env, actorOf(c), idParam(c.req.param('id')), 'approve', body.note || null, clientMeta(c)));
});

requestsRoutes.post('/:id/reject', async (c) => {
  const body = await parseJsonBody(c, decisionSchema);
  return c.json(await service.decide(c.env, actorOf(c), idParam(c.req.param('id')), 'reject', body.note || null, clientMeta(c)));
});

// The direct manager acknowledges, or disagrees with a reason.
requestsRoutes.post('/:id/acknowledge', async (c) => {
  const body = await parseJsonBody(c, acknowledgeSchema);
  return c.json(await service.acknowledge(c.env, actorOf(c), idParam(c.req.param('id')), body.ack, body.note || null, clientMeta(c)));
});

// The requester withdraws a pending request.
requestsRoutes.post('/:id/cancel', async (c) => {
  const id = idParam(c.req.param('id'));
  const req = await requestsRepo.findById(c.env, id);
  if (!req || req.user_id !== c.get('session').sub) throw new ApiError(404, 'not_found', 'Request not found');
  const body = await parseJsonBody(c, decisionSchema).catch(() => ({ note: undefined }));
  return c.json(await service.cancel(c.env, actorOf(c), id, body.note || null, clientMeta(c)));
});

// A Director cancels an approved request: the balance entries are reversed,
// so it needs a fresh confirmation.
requestsRoutes.post('/:id/revoke', async (c, next) => {
  if (c.get('session').role !== 'director') throw new ApiError(403, 'forbidden', 'Forbidden');
  await next();
}, requireReauth, async (c) => {
  const body = await parseJsonBody(c, decisionSchema);
  if (!body.note) throw new ApiError(400, 'validation_error', 'note: a reason is required');
  return c.json(await service.cancel(c.env, actorOf(c), idParam(c.req.param('id')), body.note, clientMeta(c)));
});
