/**
 * Clerk-backed AuthContext.
 *
 * Consumes the authoritative GET /api/me endpoint which returns:
 *   - identity (id, email, firstName, lastName, profileImageUrl)
 *   - platformAdmin: boolean
 *   - tenantState: 'active' | 'unattached' | 'pending' | 'deactivated' | 'org_suspended'
 *   - tenant: { organizationId, organizationName, orgStatus, membershipStatus, role, … } | null
 *
 * Key behaviours:
 *   1. No legacy role fallback — role/btLevel come exclusively from the tenant
 *      membership returned by /api/me.
 *   2. When tenantState === 'unattached', attempts POST /invitations/accept once,
 *      then refetches /api/me.  The attempt is guarded so it only fires once per
 *      sign-in session.
 *   3. React Query cache is cleared when the authenticated user identity changes
 *      (different userId) to prevent tenant-scoped data leaking across sessions.
 *   4. Exports tenantState so consumers can render blocking screens without
 *      duplicating state-derivation logic.
 *   5. platformAdminOnly: true when the user is a platform admin with no tenant
 *      — these users should see a blocking screen, not clinical tabs.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useAuth as useClerkAuth, useUser } from '@clerk/expo';
import { useQueryClient } from '@tanstack/react-query';
import { api, type MeResponse, type TenantState } from '@/lib/api';
import { clearOfflineNoteQueue } from '@/lib/offlineQueue';
import { clearOfflineTrialQueue } from '@/lib/offlineTrialQueue';

const DOMAIN = process.env.EXPO_PUBLIC_DOMAIN ?? '';

// ─── Exported types ───────────────────────────────────────────────────────────

export interface AuthUser {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  /**
   * Role from the authoritative org membership.
   * 'org_admin' | 'bcba' | 'rbt' | 'platform_admin'
   * Never falls back to a legacy value.
   */
  role: string;
  /** btLevel from the membership row; only set for role === 'rbt'. */
  btLevel: string | null;
  /** Whether this user is a platform administrator. */
  platformAdmin: boolean;
}

export interface AuthContextType {
  token: string | null;
  user: AuthUser | null;
  /** True while the initial /api/me fetch is in flight. */
  isLoading: boolean;
  /**
   * The access state derived from the server's /api/me response.
   * Use this to decide whether to show clinical tabs or a blocking screen.
   *
   * 'active'           — fully provisioned, show clinical tabs
   * 'unattached'       — no org membership (invitation not yet accepted)
   * 'pending'          — membership pending admin approval
   * 'deactivated'      — membership was deactivated
   * 'org_suspended'    — the organization is suspended
   * null               — not yet resolved (loading) or not signed in
   */
  tenantState: TenantState | null;
  /**
   * True when the user is a platform admin but has no tenant membership.
   * These users should see a blocking screen, not clinical content.
   */
  platformAdminOnly: boolean;
  setToken: (token: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Manually re-fetch /api/me (e.g. after an invitation is accepted). */
  refetchMe: () => Promise<void>;
}

// ─── Context ─────────────────────────────────────────────────────────────────

const AuthContext = createContext<AuthContextType | null>(null);

// ─── Provider ────────────────────────────────────────────────────────────────

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { isSignedIn, isLoaded, getToken, signOut } = useClerkAuth();
  const { user: clerkUser } = useUser();
  const queryClient = useQueryClient();

  const [meData, setMeData] = useState<MeResponse | null>(null);
  const [meLoading, setMeLoading] = useState(false);

  // Track the last userId we fetched for so we can clear RQ cache on switch.
  const lastFetchedUserId = useRef<string | null>(null);

  // Guard: only attempt invitation acceptance once per sign-in session to
  // avoid infinite retry loops.
  const inviteAttemptedRef = useRef(false);

  // ─── fetchMe ──────────────────────────────────────────────────────────────
  const fetchMe = useCallback(async () => {
    const token = await getToken();
    if (!token) return;

    const response = await fetch(`https://${DOMAIN}/api/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return;
    const data: MeResponse = await response.json();
    return data;
  }, [getToken]);

  // ─── refetchMe (public) ───────────────────────────────────────────────────
  const refetchMe = useCallback(async () => {
    setMeLoading(true);
    try {
      const data = await fetchMe();
      if (data) setMeData(data);
    } catch {
      // Swallow — offline or transient error; keep previous state.
    } finally {
      setMeLoading(false);
    }
  }, [fetchMe]);

  // ─── Main effect: fetch /api/me when auth state changes ───────────────────
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !clerkUser) {
      // Signed-out transition: wipe all tenant-scoped in-memory and offline
      // state immediately so it cannot be read by a subsequent sign-in of a
      // different account.  Do NOT reset lastFetchedUserId to null here —
      // preserving the previous value lets the sign-in branch detect a user
      // switch (lastFetchedUserId !== newUserId) and clear again if needed.
      setMeData(null);
      inviteAttemptedRef.current = false;
      queryClient.clear();
      // Fire-and-forget — we can't await inside useEffect's synchronous body.
      clearOfflineNoteQueue().catch(() => undefined);
      clearOfflineTrialQueue().catch(() => undefined);
      return;
    }

    const currentUserId = clerkUser.id;

    // If the user identity changed (including the first sign-in after a
    // sign-out, where lastFetchedUserId still holds the previous user's id),
    // clear the RQ cache and offline queues so tenant-scoped data doesn't
    // leak across accounts.  The null-guard is intentionally absent: a
    // transition from null → real-id is also a user change.
    if (lastFetchedUserId.current !== currentUserId) {
      queryClient.clear();
      clearOfflineNoteQueue().catch(() => undefined);
      clearOfflineTrialQueue().catch(() => undefined);
      inviteAttemptedRef.current = false;
    }
    lastFetchedUserId.current = currentUserId;

    let cancelled = false;
    setMeLoading(true);

    (async () => {
      try {
        const data = await fetchMe();
        if (cancelled || !data) return;

        // Attempt invitation acceptance if the user is unattached and we
        // haven't tried yet this session.
        if (data.tenantState === 'unattached' && !inviteAttemptedRef.current) {
          inviteAttemptedRef.current = true;
          try {
            await api.invitations.accept();
            // Refetch /api/me to reflect the newly accepted membership.
            const updated = await fetchMe();
            if (!cancelled && updated) {
              setMeData(updated);
            }
            return;
          } catch {
            // No pending invitation or server error — fall through and surface
            // the unattached state as-is.
          }
        }

        if (!cancelled) setMeData(data);
      } catch {
        // Network or parse error — leave meData as null (loading state).
      } finally {
        if (!cancelled) setMeLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, clerkUser?.id, fetchMe, queryClient]);

  // ─── Derived user object ─────────────────────────────────────────────────
  const user: AuthUser | null =
    isLoaded && isSignedIn && clerkUser && meData
      ? {
          id: clerkUser.id,
          email: clerkUser.primaryEmailAddress?.emailAddress ?? meData.email,
          firstName: clerkUser.firstName ?? meData.firstName,
          lastName: clerkUser.lastName ?? meData.lastName,
          profileImageUrl: clerkUser.imageUrl ?? meData.profileImageUrl,
          role: meData.tenant?.role ?? (meData.platformAdmin ? 'platform_admin' : ''),
          btLevel: meData.tenant?.membershipStatus === 'active'
            ? (meData.tenant.role === 'rbt' ? (meData.tenant as any).btLevel ?? null : null)
            : null,
          platformAdmin: meData.platformAdmin,
        }
      : null;

  // tenantState is null while loading or signed-out.
  const tenantState: TenantState | null =
    isLoaded && isSignedIn && meData ? meData.tenantState : null;

  // Platform admins with no tenant membership get a special blocking state.
  const platformAdminOnly =
    !!meData?.platformAdmin && meData.tenantState !== 'active';

  const isLoading = !isLoaded || (!!isSignedIn && meLoading && !meData);

  const setToken = async (_token: string) => {
    // No-op: token management is handled by Clerk.
  };

  const logout = async () => {
    // Eagerly wipe all tenant-scoped state before Clerk's signOut resolves.
    // The effect will also fire once isSignedIn flips, providing a second
    // safety net, but clearing here prevents a brief window where stale data
    // is still readable.
    queryClient.clear();
    inviteAttemptedRef.current = false;
    await Promise.all([
      clearOfflineNoteQueue().catch(() => undefined),
      clearOfflineTrialQueue().catch(() => undefined),
    ]);
    await signOut();
  };

  // Snapshot token for legacy code that reads it synchronously.
  const [snapshotToken, setSnapshotToken] = useState<string | null>(null);
  useEffect(() => {
    if (!isSignedIn) { setSnapshotToken(null); return; }
    getToken().then(t => setSnapshotToken(t)).catch(() => undefined);
  }, [isSignedIn, isLoaded]);

  return (
    <AuthContext.Provider
      value={{
        token: snapshotToken,
        user,
        isLoading,
        tenantState,
        platformAdminOnly,
        setToken,
        logout,
        refetchMe,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function isPrivileged(role: string): boolean {
  return role === 'org_admin' || role === 'admin' || role === 'bcba';
}

export function roleBadgeLabel(role: string): string {
  if (role === 'org_admin' || role === 'admin') return 'Administrator';
  if (role === 'bcba') return 'BCBA';
  if (role === 'rbt') return 'RBT';
  if (role === 'platform_admin') return 'Platform Admin';
  return role;
}

export function roleBadgeColor(role: string): { bg: string; text: string } {
  if (role === 'org_admin' || role === 'admin') return { bg: '#fef3c7', text: '#b45309' };
  if (role === 'bcba') return { bg: '#dbeafe', text: '#1d4ed8' };
  if (role === 'platform_admin') return { bg: '#f3e8ff', text: '#7e22ce' };
  return { bg: '#dcfce7', text: '#166534' };
}
