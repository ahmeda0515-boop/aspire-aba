import { sql } from "drizzle-orm";

type Tx = Parameters<
  Parameters<typeof import("@workspace/db").db.transaction>[0]
>[0];

// Stable application-level advisory-lock namespace for changes to the
// platform_admins authority set. Every grant and every operation whose security
// depends on the complete set must acquire this transaction-scoped lock.
const PLATFORM_ADMIN_SET_LOCK_NAMESPACE = 1_095_782_400;
const PLATFORM_ADMIN_SET_LOCK_KEY = 1;

export async function lockPlatformAdminSet(tx: Tx): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(${PLATFORM_ADMIN_SET_LOCK_NAMESPACE}, ${PLATFORM_ADMIN_SET_LOCK_KEY})`,
  );
}