/**
 * One-time migration: populate masteryPct and masterySessions from the legacy
 * free-text masteryCriteria column for programs that have not yet been migrated.
 *
 * Safe to run multiple times — it only touches rows where BOTH masteryPct AND
 * masterySessions are NULL (i.e. completely unstructured). Rows where a BCBA has
 * already filled in one of the two structured fields are left untouched to avoid
 * overwriting manually entered data.
 *
 * Programs whose free-text cannot be parsed are left with NULL structured fields
 * (no data loss).
 *
 * Usage:
 *   pnpm --filter @workspace/scripts migrate:mastery-criteria
 */

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { isNull, isNotNull, and, eq } from "drizzle-orm";
import { programsTable } from "@workspace/db/schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set.");
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema: { programsTable } });

/** Replicates the same regex logic used in the API route's parseLegacyMasteryCriteria */
function parseLegacyMasteryCriteria(
  criteria: string,
): { pct: number; sessions: number } | null {
  // "80% correct over 3 sessions", "80% for 3 sessions in a row"
  const byPctFirst = criteria.match(
    /(\d+)\s*%.*?(\d+)\s*(?:consecutive\s*)?sessions?/i,
  );
  if (byPctFirst)
    return {
      pct: parseInt(byPctFirst[1], 10),
      sessions: parseInt(byPctFirst[2], 10),
    };

  // "3/4 sessions above 80%", "3 sessions at 80%"
  const bySessionsFirst = criteria.match(
    /(\d+)\s*(?:\/\d+)?\s*sessions?\s+(?:above|at|>=?)\s*(\d+)\s*%/i,
  );
  if (bySessionsFirst)
    return {
      pct: parseInt(bySessionsFirst[2], 10),
      sessions: parseInt(bySessionsFirst[1], 10),
    };

  return null;
}

async function main() {
  console.log("Fetching programs with unparsed mastery criteria…");

  // Only target rows where BOTH structured fields are absent — rows where a BCBA
  // has already entered one of the two values are left completely untouched.
  const programs = await db
    .select({
      id: programsTable.id,
      masteryCriteria: programsTable.masteryCriteria,
      masteryPct: programsTable.masteryPct,
      masterySessions: programsTable.masterySessions,
    })
    .from(programsTable)
    .where(
      and(
        isNull(programsTable.masteryPct),
        isNull(programsTable.masterySessions),
        isNotNull(programsTable.masteryCriteria),
      ),
    )
    .then((rows) => rows.filter((r) => r.masteryCriteria !== ""));

  console.log(`Found ${programs.length} program(s) to examine.`);

  let updated = 0;
  let skipped = 0;

  for (const program of programs) {
    const parsed = parseLegacyMasteryCriteria(program.masteryCriteria!);
    if (!parsed) {
      // Do NOT log the criteria text — it may contain sensitive clinical data
      console.log(`  [skip] id=${program.id} — criteria text could not be parsed`);
      skipped++;
      continue;
    }

    // Guard the UPDATE with the same null precondition to prevent overwriting a
    // concurrent BCBA edit that arrived between our SELECT and this UPDATE.
    await db
      .update(programsTable)
      .set({ masteryPct: parsed.pct, masterySessions: parsed.sessions })
      .where(
        and(
          eq(programsTable.id, program.id),
          isNull(programsTable.masteryPct),
          isNull(programsTable.masterySessions),
        ),
      );

    // Log IDs and parsed values only — no clinical free-text
    console.log(
      `  [ok]   id=${program.id} — masteryPct=${parsed.pct}, masterySessions=${parsed.sessions}`,
    );
    updated++;
  }

  console.log(
    `\nDone. Updated: ${updated}, Skipped (unparseable): ${skipped}.`,
  );
  await pool.end();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  pool.end().finally(() => process.exit(1));
});
