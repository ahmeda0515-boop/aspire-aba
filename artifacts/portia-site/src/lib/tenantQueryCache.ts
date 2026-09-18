import type { QueryClient } from "@tanstack/react-query";
import type { MeResponse } from "./api";

export function tenantCacheScope(
  clerkUserId: string,
  me: MeResponse,
): string {
  return [
    clerkUserId,
    me.tenantState,
    me.tenant?.organizationId ?? "no-organization",
    me.tenant?.membershipStatus ?? "no-membership",
    me.tenant?.role ?? "no-role",
    me.tenant?.accessFingerprint ?? "no-access",
    me.platformAdmin ? "platform-admin" : "standard-user",
  ].join(":");
}

/**
 * The current /me result establishes the next tenant context, so preserve it
 * while evicting every query that may contain tenant-scoped clinical data.
 */
export function evictTenantQueries(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== "me",
  });
}