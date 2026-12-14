// Who may do what, by role. Pure; no DB.
export const ROLES = ['employee', 'manager', 'hr', 'admin', 'director'] as const;
export type Role = (typeof ROLES)[number];

/** Admin, HR and Director: short (12-hour) sessions. */
export function isPrivileged(role: string): boolean {
  return role === 'admin' || role === 'hr' || role === 'director';
}

/** Sign-in is by email code for everyone; only admin needs the authenticator app, to change settings. */
export function requiresAuthenticator(role: string): boolean {
  return role === 'admin';
}

/** Monthly attendance statistics: managers see their department, the rest see everyone. */
export type StatsScope = 'all' | 'department' | 'none';

export function statsScope(role: string): StatsScope {
  if (role === 'admin' || role === 'hr' || role === 'director') return 'all';
  if (role === 'manager') return 'department';
  return 'none';
}

/** Directors see the staff list, balances, holidays and policy but change nothing there. */
export function canViewStaff(role: string): boolean {
  return role === 'admin' || role === 'hr' || role === 'director';
}

export function canEditStaff(role: string): boolean {
  return role === 'admin' || role === 'hr';
}
