// Who may do what, by role. Pure; no DB.
export const ROLES = ['employee', 'manager', 'hr', 'admin', 'director'] as const;
export type Role = (typeof ROLES)[number];

/** Admin, HR and Director: short sessions, authenticator app required. */
export function isPrivileged(role: string): boolean {
  return role === 'admin' || role === 'hr' || role === 'director';
}

export function requiresAuthenticator(role: string): boolean {
  return isPrivileged(role);
}

/** Directors see the staff list, balances, holidays and policy but change nothing there. */
export function canViewStaff(role: string): boolean {
  return role === 'admin' || role === 'hr' || role === 'director';
}

export function canEditStaff(role: string): boolean {
  return role === 'admin' || role === 'hr';
}
