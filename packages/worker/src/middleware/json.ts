import type { ApiErrorResponse } from '@time-sheet/shared';

export function jsonResponse(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function jsonError(message: string, status = 400, headers: HeadersInit = {}): Response {
  const body: ApiErrorResponse = { error: message };
  return jsonResponse(body, status, headers);
}
