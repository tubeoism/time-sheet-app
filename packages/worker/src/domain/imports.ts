// Bulk import from CSV: checks every row and plans create/update, without
// touching the database. Nothing is ever deleted. Pure; no DB.
import type { CsvTable } from '../lib/csv';
import { wouldCreateManagerCycle } from './requests';

export const IMPORT_ENTITIES = ['departments', 'clients', 'projects', 'users'] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];
export const MAX_IMPORT_ROWS = 1000;

/** Columns per entity; the first required column is the matching key. */
export const IMPORT_COLUMNS: Record<ImportEntity, { required: string[]; optional: string[] }> = {
  departments: { required: ['code', 'name'], optional: [] },
  clients: { required: ['code', 'name'], optional: [] },
  projects: { required: ['code', 'name', 'client_code'], optional: ['description', 'active'] },
  users: {
    required: ['email', 'full_name'],
    optional: ['employee_code', 'phone', 'hire_date', 'department_code', 'manager_email', 'role'],
  },
};

export interface ImportContext {
  /** Existing keys: upper-cased codes, lower-cased emails. */
  departments: Map<string, number>;
  clients: Map<string, number>;
  projects: Map<string, number>;
  users: Map<string, { id: number; role: string; manager_id: number | null }>;
}

export interface PlannedRow {
  line: number;
  action: 'create' | 'update';
  key: string;
  /** Cleaned values; references are left as keys (client_code, department_code, manager_email). */
  values: Record<string, string | number | null | undefined>;
}

export interface ImportPlan {
  entity: ImportEntity;
  rows: PlannedRow[];
  errors: { line: number; message: string }[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function planImport(entity: ImportEntity, table: CsvTable, ctx: ImportContext): ImportPlan {
  const plan: ImportPlan = { entity, rows: [], errors: [] };
  const cols = IMPORT_COLUMNS[entity];
  const missing = cols.required.filter((c) => !table.header.includes(c));
  if (missing.length) {
    plan.errors.push({ line: 1, message: `Missing column(s): ${missing.join(', ')}` });
    return plan;
  }
  if (table.rows.length > MAX_IMPORT_ROWS) {
    plan.errors.push({ line: 1, message: `A file can hold at most ${MAX_IMPORT_ROWS} rows; this one has ${table.rows.length}` });
    return plan;
  }

  const seen = new Set<string>();
  const err = (line: number, message: string) => plan.errors.push({ line, message });
  const keyCol = cols.required[0];

  for (const { line, cells } of table.rows) {
    const rawKey = (cells[keyCol] ?? '').trim();
    const key = entity === 'users' ? rawKey.toLowerCase() : rawKey.toUpperCase();
    if (!key) { err(line, `${keyCol} is empty`); continue; }
    if (seen.has(key)) { err(line, `${keyCol} ${key} appears more than once`); continue; }
    seen.add(key);

    if (entity === 'users') {
      const name = opt(cells.full_name);
      if (!EMAIL.test(key)) { err(line, `email ${rawKey} is not a valid address`); continue; }
      if (!name) { err(line, 'full_name is empty'); continue; }
      const hire = opt(cells.hire_date);
      if (hire && !validDate(hire)) { err(line, `hire_date ${hire} is not a date (YYYY-MM-DD)`); continue; }
      const existing = ctx.users.get(key);
      const roleIn = opt(cells.role)?.toLowerCase() ?? null;
      let role: string | undefined;
      if (!existing) {
        role = roleIn ?? 'employee';
        if (role !== 'employee' && role !== 'manager') {
          err(line, `role ${roleIn} cannot be set by import; use employee or manager, and set other roles on the Staff screen`);
          continue;
        }
      }
      plan.rows.push({
        line, action: existing ? 'update' : 'create', key,
        values: {
          full_name: name, employee_code: opt(cells.employee_code), phone: opt(cells.phone), hire_date: hire,
          department_code: opt(cells.department_code)?.toUpperCase() ?? null,
          manager_email: opt(cells.manager_email)?.toLowerCase() ?? null,
          role,
        },
      });
      continue;
    }

    const name = opt(cells.name);
    if (!name) { err(line, 'name is empty'); continue; }
    const existingMap = entity === 'departments' ? ctx.departments : entity === 'clients' ? ctx.clients : ctx.projects;
    const values: PlannedRow['values'] = { name };
    if (entity === 'projects') {
      const clientCode = opt(cells.client_code)?.toUpperCase() ?? null;
      if (!clientCode) { err(line, 'client_code is empty'); continue; }
      values.client_code = clientCode;
      values.description = opt(cells.description);
      const active = opt(cells.active)?.toLowerCase() ?? null;
      if (active && !['1', '0', 'yes', 'no', 'true', 'false'].includes(active)) { err(line, `active ${active} must be yes or no`); continue; }
      values.active = active === null ? undefined : ['1', 'yes', 'true'].includes(active) ? 1 : 0;
    }
    plan.rows.push({ line, action: existingMap.has(key) ? 'update' : 'create', key, values });
  }

  // References, now that every key in the file is known.
  if (entity === 'projects') {
    for (const r of plan.rows) {
      const c = r.values.client_code as string;
      if (!ctx.clients.has(c)) err(r.line, `client_code ${c} does not exist`);
    }
  }
  if (entity === 'users') {
    const inFile = new Map(plan.rows.map((r) => [r.key, r]));
    const known = (email: string) => inFile.has(email) || ctx.users.has(email);
    for (const r of plan.rows) {
      const d = r.values.department_code as string | null;
      if (d && !ctx.departments.has(d)) err(r.line, `department_code ${d} does not exist`);
      const m = r.values.manager_email as string | null;
      if (m && !known(m)) err(r.line, `manager_email ${m} is not a staff member or a row in this file`);
      if (m && m === r.key) err(r.line, 'a person cannot be their own manager');
    }
    // Loop check over the management line as it would be after the import.
    const managerOf = (email: string): string | null => {
      const row = inFile.get(email);
      if (row) return (row.values.manager_email as string | null) ?? null;
      const u = ctx.users.get(email);
      if (!u || u.manager_id === null) return null;
      for (const [e, v] of ctx.users) if (v.id === u.manager_id) return e;
      return null;
    };
    const ids = new Map<string, number>();
    const idOf = (e: string) => { if (!ids.has(e)) ids.set(e, ids.size + 1); return ids.get(e)!; };
    const byId = (id: number) => [...ids].find(([, v]) => v === id)?.[0] ?? null;
    for (const r of plan.rows) {
      const m = r.values.manager_email as string | null;
      if (!m || m === r.key || !known(m)) continue;
      const loops = wouldCreateManagerCycle(idOf(r.key), idOf(m), (id) => {
        const e = byId(id);
        const next = e ? managerOf(e) : null;
        return next ? idOf(next) : null;
      });
      if (loops) err(r.line, `manager_email ${m} would make the management line loop`);
    }
  }
  plan.errors.sort((a, b) => a.line - b.line);
  return plan;
}
