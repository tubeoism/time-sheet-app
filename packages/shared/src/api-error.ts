export interface ApiErrorResponse {
  /** Human-readable message. Kept a string so existing clients keep working. */
  error: string;
  /** Stable machine-readable code, e.g. "validation_error". */
  code?: string;
  /** Correlates with server logs and audit_log.request_id. */
  requestId?: string;
  /** Row-level problems, e.g. for a CSV import (line 1 is the header). */
  errors?: { line: number; message: string }[];
}
