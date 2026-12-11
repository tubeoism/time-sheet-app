import { describe, expect, it } from 'vitest';
import { canEditStaff, canViewStaff, isPrivileged, requiresAuthenticator } from '../../src/domain/roles';

describe('roles', () => {
  it('Directors read the staff list; only admin and HR change it', () => {
    expect(canViewStaff('director')).toBe(true);
    expect(canEditStaff('director')).toBe(false);
    for (const r of ['admin', 'hr']) {
      expect(canViewStaff(r)).toBe(true);
      expect(canEditStaff(r)).toBe(true);
    }
    for (const r of ['manager', 'employee']) {
      expect(canViewStaff(r)).toBe(false);
      expect(canEditStaff(r)).toBe(false);
    }
  });

  it('admin, HR and Director get short sessions and must use an authenticator app', () => {
    for (const r of ['admin', 'hr', 'director']) {
      expect(isPrivileged(r)).toBe(true);
      expect(requiresAuthenticator(r)).toBe(true);
    }
    for (const r of ['manager', 'employee']) {
      expect(isPrivileged(r)).toBe(false);
      expect(requiresAuthenticator(r)).toBe(false);
    }
  });
});

describe('session length', () => {
  it('is 12 hours for admin, HR and Director, 7 days for others', async () => {
    const { sessionTtlSeconds } = await import('../../src/lib/session');
    for (const r of ['admin', 'hr', 'director']) expect(sessionTtlSeconds(r)).toBe(43200);
    for (const r of ['manager', 'employee']) expect(sessionTtlSeconds(r)).toBe(604800);
  });
});
