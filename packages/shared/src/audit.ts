export interface AuditLogEntry {
  id: number;
  at: string;
  actor_id: number | null;
  action: string;
  entity: string;
  entity_id: string | null;
  before_json: string | null;
  after_json: string | null;
  channel: string | null;
  ip: string | null;
  request_id: string | null;
}

export interface AuditLogResponse {
  items: AuditLogEntry[];
  /** Pass as before_id to fetch the next (older) page; null on the last page. */
  next_before_id: number | null;
}
