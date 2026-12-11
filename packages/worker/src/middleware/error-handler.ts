import type { ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ApiErrorResponse } from '@time-sheet/shared';
import { ApiError } from '../lib/errors';
import type { AppEnv } from '../types';

export const onError: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId');
  if (err instanceof ApiError) {
    const body: ApiErrorResponse = { error: err.message, code: err.code, requestId, ...(err.errors ? { errors: err.errors } : {}) };
    return c.json(body, err.status);
  }
  if (err instanceof HTTPException) {
    const body: ApiErrorResponse = { error: err.message || 'Request failed', code: 'http_error', requestId };
    return c.json(body, err.status);
  }
  // Never echo internal error text to the client; the request id correlates with this log line.
  console.error(JSON.stringify({ level: 'error', requestId, message: err instanceof Error ? err.message : String(err) }));
  const body: ApiErrorResponse = { error: 'Internal Server Error', code: 'internal_error', requestId };
  return c.json(body, 500);
};

export const onNotFound: NotFoundHandler<AppEnv> = (c) => {
  const body: ApiErrorResponse = { error: 'Not Found', code: 'not_found', requestId: c.get('requestId') };
  return c.json(body, 404);
};
