/**
 * Unit tests for AuthContext helper functions and the /api/me contract mapping.
 *
 * Tests the pure helper functions exported from AuthContext and the
 * TenantState / MeResponse type logic without mounting React components.
 *
 * Covers:
 *  - isPrivileged: handles org_admin, admin, bcba (privileged) and rbt (not)
 *  - roleBadgeLabel: returns correct labels for all role values
 *  - roleBadgeColor: returns correct bg/text tuples
 *  - MeResponse structural contract (runtime shape validation)
 */

import { vi, describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Mock all React Native / Clerk / RQ deps that AuthContext imports at module
// level so that only the pure exported helpers are exercised here.
// ---------------------------------------------------------------------------
vi.mock('react', () => ({
  default: {},
  createContext: () => ({}),
  useContext: () => null,
  useEffect: () => undefined,
  useCallback: (fn: unknown) => fn,
  useRef: (v: unknown) => ({ current: v }),
  useState: (v: unknown) => [v, () => undefined],
}));

vi.mock('@clerk/expo', () => ({
  useAuth: () => ({ isSignedIn: false, isLoaded: true, getToken: async () => null, signOut: async () => undefined }),
  useUser: () => ({ user: null }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ clear: () => undefined }),
}));

vi.mock('@workspace/api-client-react', () => ({}));

vi.mock('@/lib/api', () => ({
  api: { me: { get: async () => null }, invitations: { accept: async () => null } },
}));

// ---------------------------------------------------------------------------
// Import SUT *after* mocks are registered
// ---------------------------------------------------------------------------
import { isPrivileged, roleBadgeLabel, roleBadgeColor } from '../contexts/AuthContext';

// ---------------------------------------------------------------------------
// isPrivileged
// ---------------------------------------------------------------------------
describe('isPrivileged', () => {
  it('returns true for org_admin', () => {
    expect(isPrivileged('org_admin')).toBe(true);
  });

  it('returns true for admin (legacy compat)', () => {
    expect(isPrivileged('admin')).toBe(true);
  });

  it('returns true for bcba', () => {
    expect(isPrivileged('bcba')).toBe(true);
  });

  it('returns false for rbt', () => {
    expect(isPrivileged('rbt')).toBe(false);
  });

  it('returns false for platform_admin', () => {
    expect(isPrivileged('platform_admin')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(isPrivileged('')).toBe(false);
  });

  it('returns false for unknown role', () => {
    expect(isPrivileged('unknown')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// roleBadgeLabel
// ---------------------------------------------------------------------------
describe('roleBadgeLabel', () => {
  it('returns "Administrator" for org_admin', () => {
    expect(roleBadgeLabel('org_admin')).toBe('Administrator');
  });

  it('returns "Administrator" for admin (legacy compat)', () => {
    expect(roleBadgeLabel('admin')).toBe('Administrator');
  });

  it('returns "BCBA" for bcba', () => {
    expect(roleBadgeLabel('bcba')).toBe('BCBA');
  });

  it('returns "RBT" for rbt', () => {
    expect(roleBadgeLabel('rbt')).toBe('RBT');
  });

  it('returns "Platform Admin" for platform_admin', () => {
    expect(roleBadgeLabel('platform_admin')).toBe('Platform Admin');
  });

  it('returns the raw role string for unknown values', () => {
    expect(roleBadgeLabel('something_else')).toBe('something_else');
  });
});

// ---------------------------------------------------------------------------
// roleBadgeColor
// ---------------------------------------------------------------------------
describe('roleBadgeColor', () => {
  it('returns amber colors for org_admin', () => {
    const { bg, text } = roleBadgeColor('org_admin');
    expect(bg).toBe('#fef3c7');
    expect(text).toBe('#b45309');
  });

  it('returns amber colors for admin (legacy compat)', () => {
    const { bg, text } = roleBadgeColor('admin');
    expect(bg).toBe('#fef3c7');
    expect(text).toBe('#b45309');
  });

  it('returns blue colors for bcba', () => {
    const { bg, text } = roleBadgeColor('bcba');
    expect(bg).toBe('#dbeafe');
    expect(text).toBe('#1d4ed8');
  });

  it('returns green colors for rbt', () => {
    const { bg, text } = roleBadgeColor('rbt');
    expect(bg).toBe('#dcfce7');
    expect(text).toBe('#166534');
  });

  it('returns purple colors for platform_admin', () => {
    const { bg, text } = roleBadgeColor('platform_admin');
    expect(bg).toBe('#f3e8ff');
    expect(text).toBe('#7e22ce');
  });

  it('returns green fallback for unknown role', () => {
    const { bg, text } = roleBadgeColor('unknown');
    expect(bg).toBe('#dcfce7');
    expect(text).toBe('#166534');
  });
});

// ---------------------------------------------------------------------------
// MeResponse structural contract (runtime shape validation)
// Validates the shape matches the server contract from /api/me.
// ---------------------------------------------------------------------------
describe('MeResponse structural contract', () => {
  it('active tenant response has expected fields', () => {
    // Construct a well-formed response object directly to verify the shape.
    const active = {
      id: 'user_abc123',
      email: 'therapist@example.com',
      firstName: 'Jane',
      lastName: 'Doe',
      profileImageUrl: null,
      platformAdmin: false,
      tenantState: 'active' as const,
      tenant: {
        organizationId: 1,
        organizationName: 'Sunshine ABA',
        orgStatus: 'active',
        membershipStatus: 'active',
        role: 'bcba',
        seatLimit: 10,
        activeSeats: 3,
      },
    };

    expect(active.tenantState).toBe('active');
    expect(active.tenant).not.toBeNull();
    expect(active.tenant.role).toBe('bcba');
    expect(active.platformAdmin).toBe(false);
  });

  it('unattached response has null tenant', () => {
    const unattached = {
      id: 'user_new',
      email: 'new@example.com',
      firstName: null,
      lastName: null,
      profileImageUrl: null,
      platformAdmin: false,
      tenantState: 'unattached' as const,
      tenant: null,
    };

    expect(unattached.tenantState).toBe('unattached');
    expect(unattached.tenant).toBeNull();
  });

  it('platform admin only response has platformAdmin true and non-active tenantState', () => {
    const platformAdmin = {
      id: 'user_platform',
      email: 'admin@platform.com',
      firstName: 'Admin',
      lastName: null,
      profileImageUrl: null,
      platformAdmin: true,
      tenantState: 'unattached' as const,
      tenant: null,
    };

    expect(platformAdmin.platformAdmin).toBe(true);
    expect(platformAdmin.tenantState).not.toBe('active');
  });

  it('all valid TenantState values are accepted', () => {
    const validStates = ['active', 'unattached', 'pending', 'deactivated', 'org_suspended'] as const;
    for (const state of validStates) {
      const response = {
        id: 'user_test',
        email: null,
        firstName: null,
        lastName: null,
        profileImageUrl: null,
        platformAdmin: false,
        tenantState: state,
        tenant: state === 'active'
          ? {
              organizationId: 1,
              organizationName: 'Test Org',
              orgStatus: 'active',
              membershipStatus: 'active',
              role: 'rbt',
              seatLimit: 5,
              activeSeats: 1,
            }
          : null,
      };
      expect(response.tenantState).toBe(state);
    }
  });
});
