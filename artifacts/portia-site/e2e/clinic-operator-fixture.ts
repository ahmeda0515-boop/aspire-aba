import { randomUUID } from "node:crypto";
import { createClerkClient } from "@clerk/backend";
import { clerk } from "@clerk/testing/playwright";
import { type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import {
  clerkUserIdentityLinksTable,
  db,
  organizationMembershipsTable,
  organizationsTable,
  usersTable,
} from "@workspace/db";

export type ClinicOperatorRole = "org_admin" | "bcba" | "rbt";
export type ClinicOperatorStatus = "active" | "deactivated";

export interface ClinicOperator {
  clerkUserId: string;
  email: string;
  localUserId: string;
  role: ClinicOperatorRole;
}

function requireDevelopmentClerkKeys() {
  const publishableKey = process.env.CLERK_PUBLISHABLE_KEY?.trim();
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!publishableKey || !secretKey) {
    throw new Error("The selected Clerk test tenant is not configured");
  }
  if (!publishableKey.startsWith("pk_test_") || !secretKey.startsWith("sk_test_")) {
    throw new Error(
      "Clinic operator fixtures are development-only and refuse live Clerk keys",
    );
  }
  return { publishableKey, secretKey };
}

/**
 * Creates an isolated app-owned organization and Clerk-linked operators.
 *
 * This fixture intentionally creates no learners or other clinical records.
 * Call cleanup() from test.afterAll even when setup or assertions fail. Cleanup
 * removes the organization and local identities before deleting Clerk users.
 */
export function createClinicOperatorFixture(label: string) {
  const { publishableKey, secretKey } = requireDevelopmentClerkKeys();
  const clerkClient = createClerkClient({ publishableKey, secretKey });
  const fixtureTag = randomUUID();
  const clerkUserIds: string[] = [];
  const localUserIds: string[] = [];
  let organizationId: number | undefined;
  let phoneSequence = 0;
  const phoneSeed =
    Number.parseInt(fixtureTag.replaceAll("-", "").slice(0, 6), 16) % 9_000;

  return {
    get organizationId() {
      if (!organizationId) {
        throw new Error("Clinic operator fixture has not been set up");
      }
      return organizationId;
    },

    async setupOrganization() {
      if (organizationId) return organizationId;
      const [organization] = await db
        .insert(organizationsTable)
        .values({
          name: `${label} E2E ${fixtureTag}`,
          status: "active",
          seatLimit: 20,
        })
        .returning({ id: organizationsTable.id });
      organizationId = organization.id;
      return organizationId;
    },

    async createOperator(args: {
      firstName: string;
      lastName: string;
      role: ClinicOperatorRole;
      status?: ClinicOperatorStatus;
      emailPrefix?: string;
    }): Promise<ClinicOperator> {
      const currentOrganizationId = await this.setupOrganization();
      const email =
        `${args.emailPrefix ?? args.role}-${fixtureTag}@example.com`.toLowerCase();
      const clerkUser = await clerkClient.users.createUser({
        emailAddress: [email],
        phoneNumber: [
          `+1202555${String(
            1_000 + ((phoneSeed + phoneSequence++) % 9_000),
          ).padStart(4, "0")}`,
        ],
        firstName: args.firstName,
        lastName: args.lastName,
        skipPasswordRequirement: true,
      });
      clerkUserIds.push(clerkUser.id);

      const localUserId = `e2e-clinic-operator-${randomUUID()}`;
      localUserIds.push(localUserId);
      await db.insert(usersTable).values({
        id: localUserId,
        email,
        firstName: args.firstName,
        lastName: args.lastName,
        role: args.role === "org_admin" ? "admin" : args.role,
        status: args.status ?? "active",
        clerkIdentitySyncedAt: new Date(),
      });
      await db.insert(clerkUserIdentityLinksTable).values({
        clerkUserId: clerkUser.id,
        userId: localUserId,
        linkMethod: "migration",
      });
      await db.insert(organizationMembershipsTable).values({
        organizationId: currentOrganizationId,
        userId: localUserId,
        role: args.role,
        status: args.status ?? "active",
        btLevel: args.role === "rbt" ? "1" : null,
      });

      return { clerkUserId: clerkUser.id, email, localUserId, role: args.role };
    },

    async signIn(page: Page, operator: Pick<ClinicOperator, "email">) {
      await page.goto("/about");
      await clerk.loaded({ page });
      await clerk.signIn({ page, emailAddress: operator.email });
    },

    async cleanup() {
      try {
        if (organizationId) {
          await db
            .delete(organizationsTable)
            .where(eq(organizationsTable.id, organizationId));
        }
        if (localUserIds.length > 0) {
          await db.delete(usersTable).where(inArray(usersTable.id, localUserIds));
        }
      } finally {
        await Promise.allSettled(
          clerkUserIds.map((userId) => clerkClient.users.deleteUser(userId)),
        );
      }
    },
  };
}