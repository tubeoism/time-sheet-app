import type { ZodType } from 'zod';
import type { Context } from 'hono';

export class ApiError extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429,
    public readonly code: string,
    message: string,
    /** Row-level problems, e.g. for a CSV import. */
    public readonly errors?: { line: number; message: string }[]
  ) {
    super(message);
  }
}

export function formatZodIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .map((i) => (i.path.length ? `${i.path.map(String).join('.')}: ${i.message}` : i.message))
    .join('; ');
}

export function parseWith<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'validation_error', formatZodIssues(result.error));
  return result.data;
}

export async function parseJsonBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => null);
  if (raw === null || typeof raw !== 'object') throw new ApiError(400, 'invalid_json', 'Request body must be a JSON object');
  return parseWith(schema, raw);
}
