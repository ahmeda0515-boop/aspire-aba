import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { MeResponse } from "./api";
import { evictTenantQueries, tenantCacheScope } from "./tenantQueryCache";

function me(organizationId: number): MeResponse {
  return {
    id: "local-user",
    email: "member@example.com",
    firstName: "Test",
    lastName: "Member",
    profileImageUrl: null,
    platformAdmin: false,
    licensingWorkspace: null,
    tenantState: "active",
    tenant: {
      organizationId,
      organizationName: `Clinic ${organizationId}`,
      orgStatus: "active",
      membershipStatus: "active",
      role: "bcba",
      seatLimit: 25,
      activeSeats: 1,
      accessFingerprint: "2026-08-31T12:00:00.000Z:organization-wide",
    },
  };
}

describe("tenant query cache isolation", () => {
  it("changes scope when the resolved organization changes for one Clerk user", () => {
    expect(tenantCacheScope("clerk-user", me(1)))
      .not.toBe(tenantCacheScope("clerk-user", me(2)));
  });

  it("changes scope after a same-organization role or learner-access change", () => {
    const admin = me(1);
    const rbt = {
      ...me(1),
      tenant: {
        ...me(1).tenant!,
        role: "rbt",
        accessFingerprint: "2026-08-31T12:01:00.000Z:rbt:10,11",
      },
    };
    const reassigned = {
      ...rbt,
      tenant: {
        ...rbt.tenant!,
        accessFingerprint: "2026-08-31T12:02:00.000Z:rbt:11",
      },
    };

    expect(tenantCacheScope("clerk-user", admin))
      .not.toBe(tenantCacheScope("clerk-user", rbt));
    expect(tenantCacheScope("clerk-user", rbt))
      .not.toBe(tenantCacheScope("clerk-user", reassigned));
  });

  it("preserves the new /me context while removing cached clinical data", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["me", "clerk-user"], me(2));
    queryClient.setQueryData(["team"], { members: [{ id: "org-a-member" }] });
    queryClient.setQueryData(["learners"], [{ id: 10, name: "Org A learner" }]);
    queryClient.setQueryData(["program-templates"], [{ id: 20, name: "Org A program" }]);

    evictTenantQueries(queryClient);

    expect(queryClient.getQueryData(["me", "clerk-user"])).toEqual(me(2));
    expect(queryClient.getQueryData(["team"])).toBeUndefined();
    expect(queryClient.getQueryData(["learners"])).toBeUndefined();
    expect(queryClient.getQueryData(["program-templates"])).toBeUndefined();
  });
});