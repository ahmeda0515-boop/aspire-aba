import { bigint, check, index, integer, pgTable } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { serviceAuthorizationsTable } from "./serviceAuthorizations";

export const serviceAuthorizationUsageTable = pgTable(
  "service_authorization_usage",
  {
    authorizationId: integer("authorization_id")
      .primaryKey()
      .references(() => serviceAuthorizationsTable.id, { onDelete: "cascade" }),
    organizationId: integer("organization_id").notNull(),
    learnerId: integer("learner_id").notNull(),
    usedMinutes: bigint("used_minutes", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    index("service_authorization_usage_org_learner_idx").on(t.organizationId, t.learnerId),
    check("service_authorization_usage_minutes_check", sql`${t.usedMinutes} >= 0`),
  ],
);