import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { programTemplatesTable } from "@workspace/db/schema";
import { builtInProgramTemplates } from "../data/builtInProgramTemplates";

const SEED_LOCK_NAMESPACE = 73_041;
const SEED_LOCK_KEY = 1;

function templateKey(curriculum: string | null | undefined, name: string) {
  return `${curriculum ?? ""}\u0000${name}`;
}

export async function ensureBuiltInProgramTemplates(): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(${SEED_LOCK_NAMESPACE}, ${SEED_LOCK_KEY})`,
    );

    const existing = await tx
      .select({
        curriculum: programTemplatesTable.curriculum,
        name: programTemplatesTable.name,
      })
      .from(programTemplatesTable)
      .where(
        and(
          isNull(programTemplatesTable.organizationId),
          eq(programTemplatesTable.isBuiltIn, true),
        ),
      );

    const existingKeys = new Set(
      existing.map((template) =>
        templateKey(template.curriculum, template.name),
      ),
    );
    const missing = builtInProgramTemplates.filter(
      (template) =>
        !existingKeys.has(templateKey(template.curriculum, template.name)),
    );

    if (missing.length > 0) {
      await tx.insert(programTemplatesTable).values(missing);
    }

    return missing.length;
  });
}