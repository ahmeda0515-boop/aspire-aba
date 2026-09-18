import { useUser, useClerk } from '@clerk/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { api, SessionInvalidError, type MeResponse } from './api';
import { appUrl } from './appOrigin';
import { evictTenantQueries, tenantCacheScope } from './tenantQueryCache';

export type AuthState = {
  user: {
    id: string;
    email: string | null;
    firstName: string | null;
    lastName: string | null;
    profileImageUrl: string | null;
    role: string; // derived from tenant for backward compat
    btLevel: string | null; // derived from tenant for backward compat
  } | null;
  tenant: MeResponse['tenant'];
  tenantState: MeResponse['tenantState'] | null;
  platformAdmin: boolean;
  licensingWorkspace: MeResponse['licensingWorkspace'];
  isLoading: boolean;
  isAuthenticated: boolean;
  login: () => void;
  logout: () => void;
  refetchMe: () => Promise<any>;
};

export function useAuth(): AuthState {
  const { user: clerkUser, isLoaded, isSignedIn } = useUser();
  const { signOut } = useClerk();
  const queryClient = useQueryClient();
  const previousUserId = useRef<string | null | undefined>(undefined);
  const previousTenantScope = useRef<string | undefined>(undefined);
  const currentUserId = isSignedIn ? clerkUser?.id ?? null : null;

  useEffect(() => {
    if (!isLoaded) return;
    if (
      previousUserId.current !== undefined &&
      previousUserId.current !== currentUserId
    ) {
      queryClient.clear();
      previousTenantScope.current = undefined;
    }
    previousUserId.current = currentUserId;
  }, [currentUserId, isLoaded, queryClient]);

  // Fetch app-level identity and tenant state from our DB only when Clerk says signed-in.
  const { data: meData, isLoading: meLoading, refetch } = useQuery({
    queryKey: ['me', currentUserId],
    queryFn: () => api.auth.me(),
    enabled: isLoaded && !!isSignedIn,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: (failureCount, error) =>
      !(error instanceof SessionInvalidError) && failureCount < 3,
  });

  const currentTenantScope =
    currentUserId && meData
      ? tenantCacheScope(currentUserId, meData)
      : null;

  // A tenant change must evict clinical data before the browser paints the new
  // organization context. Keep /me because it is the authoritative new scope.
  useLayoutEffect(() => {
    if (!currentTenantScope) return;
    if (
      previousTenantScope.current !== undefined &&
      previousTenantScope.current !== currentTenantScope
    ) {
      evictTenantQueries(queryClient);
    }
    previousTenantScope.current = currentTenantScope;
  }, [currentTenantScope, queryClient]);

  const isLoading = !isLoaded || (!!isSignedIn && meLoading && !meData);

  const user =
    isLoaded && isSignedIn && clerkUser
      ? {
          id: meData?.id ?? clerkUser.id,
          email: meData?.email ?? clerkUser.primaryEmailAddress?.emailAddress ?? null,
          firstName: meData?.firstName ?? clerkUser.firstName ?? null,
          lastName: meData?.lastName ?? clerkUser.lastName ?? null,
          profileImageUrl: meData?.profileImageUrl ?? clerkUser.imageUrl ?? null,
          role: meData?.tenant?.role ?? '',
          btLevel: null,
        }
      : null;

  const login = useCallback(() => {
    window.location.href = appUrl('/sign-in');
  }, []);

  const logout = useCallback(() => {
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    signOut({ redirectUrl: base || '/' });
  }, [signOut]);

  return {
    user,
    tenant: meData?.tenant ?? null,
    tenantState: meData?.tenantState ?? null,
    platformAdmin: meData?.platformAdmin ?? false,
    licensingWorkspace: meData?.licensingWorkspace ?? null,
    isLoading,
    isAuthenticated: !!user,
    login,
    logout,
    refetchMe: refetch,
  };
}
