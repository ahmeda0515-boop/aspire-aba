import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

const originalDatabaseUrl = process.env.DATABASE_URL;
const schemaName = `authorization_usage_${randomUUID().replaceAll("-", "")}`;

function databaseUrlWithSearchPath(databaseUrl: string, schema: string): string {
  const url = new URL(databaseUrl);
  const existingOptions = url.searchParams.get("options");
  url.searchParams.set(
    "options",
    [existingOptions, `-c search_path=${schema}`].filter(Boolean).join(" "),
  );
  return url.toString();
}

let databaseModule: typeof import("@workspace/db") | undefined;
let repositoryModule: typeof import("./authorizationUtilizationRepository") | undefined;
let maintenanceModule: typeof import("./authorizationUsageMaintenance") | undefined;
if (originalDatabaseUrl) {
  process.env.DATABASE_URL = databaseUrlWithSearchPath(originalDatabaseUrl, schemaName);
  databaseModule = await import("@workspace/db");
  repositoryModule = await import("./authorizationUtilizationRepository");
  maintenanceModule = await import("./authorizationUsageMaintenance");
}

if (!originalDatabaseUrl) {
  describe.skip("database authorization utilization", () => {
    it("requires DATABASE_URL", () => undefined);
  });
} else {
describe("database authorization utilization", () => {
  const { db, pool } = databaseModule!;
  const {
    auditAuthorizationUsage,
    authorizationUsageAuditQuery,
    authorizationUsageQuery,
    loadAuthorizationUsageMinutes,
  } = repositoryModule!;
  const { maintainAuthorizationUsage } = maintenanceModule!;
  let migrationElapsedMs = 0;

  beforeAll(async () => {
    await pool.query(`create schema "${schemaName}"`);
    await pool.query(`
      create table "${schemaName}".service_authorizations (
        id integer primary key,
        organization_id integer not null,
        learner_id integer not null,
        start_date date not null,
        end_date date not null,
        service_code text not null,
        approved_units integer not null,
        unit_minutes integer not null,
        payer_reference text,
        remaining_unit_warning_threshold integer not null,
        expiration_days_warning_threshold integer not null,
        status text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table "${schemaName}".session_notes (
        id bigserial primary key,
        organization_id integer not null,
        client_id integer not null,
        session_date date not null,
        duration_minutes integer,
        billing_codes text
      );
      create index session_notes_org_client_date_idx
        on "${schemaName}".session_notes (organization_id);
    `);

    await pool.query(`
      insert into "${schemaName}".service_authorizations
        (id, organization_id, learner_id, start_date, end_date, service_code,
         approved_units, unit_minutes, remaining_unit_warning_threshold,
         expiration_days_warning_threshold, status)
      values
        (1, 1, 10, '2020-01-01', '2030-12-31', '97153', 1000000, 15, 0, 0, 'active'),
        (2, 1, 10, '2024-01-01', '2025-12-31', '97153', 1000000, 15, 0, 0, 'archived'),
        (3, 1, 10, '2024-01-01', '2025-12-31', '97153', 1000000, 15, 0, 0, 'active'),
        (4, 1, 10, '2025-01-01', '2025-12-31', '97155', 1000000, 15, 0, 0, 'archived'),
        (5, 2, 10, '2020-01-01', '2030-12-31', '97153', 1000000, 15, 0, 0, 'active'),
        (6, 1, 20, '2020-01-01', '2030-12-31', '97153', 1000000, 15, 0, 0, 'active'),
        (7, 1, 30, '2020-01-01', '2030-12-31', '97153', 1000000, 15, 0, 0, 'active');

      insert into "${schemaName}".session_notes
        (organization_id, client_id, session_date, duration_minutes, billing_codes)
      values
        (1, 10, '2024-01-01', 15, '["97153"]'),
        (1, 10, '2025-12-31', 15, '["97153"]'),
        (1, 10, '2025-06-02', 45, '["97155"]'),
        (1, 10, '2025-06-03', 60, '["9715"]'),
        (1, 10, '2025-06-04', 75, '{"code":"97153"}'),
        (1, 10, '2025-06-05', 90, '{malformed'),
        (1, 10, '2025-06-06', null, '["97153"]'),
        (2, 10, '2025-06-01', 105, '["97153"]');

      insert into "${schemaName}".service_authorizations
        (id, organization_id, learner_id, start_date, end_date, service_code,
         approved_units, unit_minutes, remaining_unit_warning_threshold,
         expiration_days_warning_threshold, status)
      select
        sequence + 100,
        1,
        sequence + 100,
        '2020-01-01',
        '2030-12-31',
        '97153',
        1000000,
        15,
        0,
        0,
        'active'
      from generate_series(1, 500) sequence;

      insert into "${schemaName}".session_notes
        (organization_id, client_id, session_date, duration_minutes, billing_codes)
      select 1, 20, date '2020-01-01' + (sequence % 3650), 15, '["97153"]'
      from generate_series(1, 100000) sequence;

      insert into "${schemaName}".session_notes
        (organization_id, client_id, session_date, duration_minutes, billing_codes)
      select
        1,
        100 + (sequence % 500),
        date '2020-01-01' + (sequence % 3650),
        15,
        '["97153"]'
      from generate_series(1, 50000) sequence;
    `);

    const migration = await readFile(
      new URL("../../../../lib/db/drizzle/0013_authorization_utilization_totals.sql", import.meta.url),
      "utf8",
    );
    const migrationStartedAt = performance.now();
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await pool.query(statement);
    }
    migrationElapsedMs = performance.now() - migrationStartedAt;
    await pool.query(`
      analyze "${schemaName}".session_notes;
      analyze "${schemaName}".service_authorization_usage;
    `);
  }, 60000);

  afterAll(async () => {
    await pool.query(`drop schema if exists "${schemaName}" cascade`);
    await pool.end();
    process.env.DATABASE_URL = originalDatabaseUrl;
  }, 30000);

  it("preserves exact codes, inclusive boundaries, overlap precedence, archived usage, and tenant scope", async () => {
    const usage = await loadAuthorizationUsageMinutes(1, [10]);
    expect(Object.fromEntries(usage)).toEqual({ 1: 0, 2: 0, 3: 30, 4: 45 });
    expect(usage.has(5)).toBe(false);
  });

  it("keeps reads and multi-learner backfills on their tenant-scoped indexes", async () => {
    const readStartedAt = performance.now();
    const planResult = await db.execute<{ "QUERY PLAN": string }>(
      sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${authorizationUsageQuery(1, [10])}`,
    );
    const readElapsedMs = performance.now() - readStartedAt;
    const readPlan = planResult.rows.map((row) => row["QUERY PLAN"]).join("\n");
    const historyPlan = await pool.query(`
      explain (analyze, buffers, format text)
      select session_date, duration_minutes, billing_codes
      from "${schemaName}".session_notes
      where organization_id = 1 and client_id = 20 and duration_minutes > 0
    `);

    expect(readPlan).toContain("service_authorization_usage_org_learner_idx");
    expect(readPlan).not.toContain("session_notes");
    expect(historyPlan.rows.map((row) => row["QUERY PLAN"]).join("\n"))
      .toContain("session_notes_org_client_date_idx");
    expect(await loadAuthorizationUsageMinutes(1, [20])).toEqual(new Map([[6, 1500000]]));
    expect(readElapsedMs).toBeLessThan(250);
    expect(migrationElapsedMs).toBeLessThan(15000);
  }, 15000);

  it("audits tenant-scoped drift read-only at realistic history volume", async () => {
    try {
      await pool.query(`
        update "${schemaName}".service_authorization_usage
        set used_minutes = used_minutes + 15
        where authorization_id = 6
      `);
      await pool.query(`
        delete from "${schemaName}".service_authorization_usage
        where authorization_id in (3, 7)
      `);
      await pool.query(`
        update "${schemaName}".service_authorization_usage
        set used_minutes = used_minutes + 30
        where authorization_id = 5
      `);

      const auditStartedAt = performance.now();
      const drift = await auditAuthorizationUsage(1);
      const auditElapsedMs = performance.now() - auditStartedAt;

      expect(drift).toEqual([
        {
          learnerId: 10,
          authorizationId: 3,
          maintainedRecordPresent: false,
          maintainedMinutes: 0,
          expectedMinutes: 30,
        },
        {
          learnerId: 20,
          authorizationId: 6,
          maintainedRecordPresent: true,
          maintainedMinutes: 1500015,
          expectedMinutes: 1500000,
        },
        {
          learnerId: 30,
          authorizationId: 7,
          maintainedRecordPresent: false,
          maintainedMinutes: 0,
          expectedMinutes: 0,
        },
      ]);
      expect(auditElapsedMs).toBeLessThan(5000);

      await db.execute(sql`EXPLAIN (FORMAT TEXT) ${authorizationUsageAuditQuery(1)}`);

      expect((await loadAuthorizationUsageMinutes(1, [20])).get(6)).toBe(1500015);
      expect((await loadAuthorizationUsageMinutes(2, [10])).get(5)).toBe(135);
    } finally {
      await pool.query(`select refresh_authorization_usage_for_learner(1, 10)`);
      await pool.query(`select refresh_authorization_usage_for_learner(1, 20)`);
      await pool.query(`select refresh_authorization_usage_for_learner(2, 10)`);
    }
  }, 15000);

  it("maintains totals for note edits and authorization precedence changes without changing history", async () => {
    const inserted = await pool.query(`
      insert into "${schemaName}".session_notes
        (organization_id, client_id, session_date, duration_minutes, billing_codes)
      values (1, 10, '2025-01-01', 15, '["97153"]')
      returning id
    `);
    expect((await loadAuthorizationUsageMinutes(1, [10])).get(3)).toBe(45);

    await pool.query(`
      update "${schemaName}".service_authorizations
      set status = case id when 2 then 'active' else 'archived' end
      where id in (2, 3)
    `);
    const reassigned = await loadAuthorizationUsageMinutes(1, [10]);
    expect(reassigned.get(2)).toBe(45);
    expect(reassigned.get(3)).toBe(0);

    await pool.query(
      `update "${schemaName}".session_notes set duration_minutes = 30 where id = $1`,
      [inserted.rows[0].id],
    );
    expect((await loadAuthorizationUsageMinutes(1, [10])).get(2)).toBe(60);

    const auditCount = await pool.query(
      `select count(*)::integer AS count
       from "${schemaName}".session_notes
       where organization_id = 1 and client_id = 10`,
    );
    expect(auditCount.rows[0].count).toBe(8);

    await pool.query(
      `delete from "${schemaName}".session_notes where id = $1`,
      [inserted.rows[0].id],
    );
    expect((await loadAuthorizationUsageMinutes(1, [10])).get(2)).toBe(30);
  });

  it("serializes a note write with an authorization rebuild for the same learner", async () => {
    const noteClient = await pool.connect();
    const authorizationClient = await pool.connect();
    try {
      await noteClient.query("begin");
      await noteClient.query(`
        insert into "${schemaName}".session_notes
          (organization_id, client_id, session_date, duration_minutes, billing_codes)
        values (1, 30, '2025-06-01', 15, '["97153"]')
      `);

      await authorizationClient.query("begin");
      let authorizationUpdateFinished = false;
      const authorizationUpdate = authorizationClient.query(`
        update "${schemaName}".service_authorizations
        set updated_at = now(), service_code = '97153'
        where id = 7
      `).then(() => {
        authorizationUpdateFinished = true;
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(authorizationUpdateFinished).toBe(false);
      await noteClient.query("commit");
      await authorizationUpdate;
      await authorizationClient.query("commit");

      expect(await loadAuthorizationUsageMinutes(1, [30])).toEqual(new Map([[7, 15]]));
    } finally {
      await noteClient.query("rollback").catch(() => undefined);
      await authorizationClient.query("rollback").catch(() => undefined);
      noteClient.release();
      authorizationClient.release();
    }
  });

  it("maintains complete totals in application transactions without database functions or triggers", async () => {
    await pool.query(`
      drop trigger if exists service_authorizations_usage_trigger on service_authorizations;
      drop trigger if exists session_notes_authorization_usage_trigger on session_notes;
      drop function if exists maintain_authorization_usage_from_authorization();
      drop function if exists maintain_authorization_usage_from_note();
      drop function if exists adjust_authorization_usage_for_note(integer, integer, date, integer, text, integer);
      drop function if exists refresh_authorization_usage_for_learner(integer, integer);
      drop function if exists authorization_usage_lock_key(integer, integer);
      drop function if exists try_parse_jsonb(text);
    `);

    const target = { organizationId: 1, learnerId: 40 };
    await db.transaction((tx) => maintainAuthorizationUsage(tx, [target], () => tx.execute(sql`
      insert into service_authorizations
        (id, organization_id, learner_id, start_date, end_date, service_code,
         approved_units, unit_minutes, remaining_unit_warning_threshold,
         expiration_days_warning_threshold, status)
      values (40, 1, 40, '2025-01-01', '2025-12-31', '97153', 1, 15, 0, 0, 'active')
    `)));
    expect(await loadAuthorizationUsageMinutes(1, [40])).toEqual(new Map([[40, 0]]));

    const noteId = await db.transaction((tx) => maintainAuthorizationUsage(tx, [target], async () => {
      const result = await tx.execute<{ id: number }>(sql`
        insert into session_notes (organization_id, client_id, session_date, duration_minutes, billing_codes)
        values (1, 40, '2025-06-01', 15, '["97153"]') returning id
      `);
      return result.rows[0].id;
    }));
    expect(await loadAuthorizationUsageMinutes(1, [40])).toEqual(new Map([[40, 15]]));

    await db.transaction((tx) => maintainAuthorizationUsage(tx, [target], () => tx.execute(sql`
      update session_notes set duration_minutes = 30 where id = ${noteId}
    `)));
    expect(await loadAuthorizationUsageMinutes(1, [40])).toEqual(new Map([[40, 30]]));

    await db.transaction((tx) => maintainAuthorizationUsage(tx, [target], () => tx.execute(sql`
      update service_authorizations set service_code = '97155' where id = 40
    `)));
    expect(await loadAuthorizationUsageMinutes(1, [40])).toEqual(new Map([[40, 0]]));

    await db.transaction((tx) => maintainAuthorizationUsage(tx, [target], () => tx.execute(sql`
      delete from session_notes where id = ${noteId}
    `)));
    expect(await loadAuthorizationUsageMinutes(1, [40])).toEqual(new Map([[40, 0]]));

    const largeHistoryStartedAt = performance.now();
    await db.transaction((tx) => maintainAuthorizationUsage(
      tx,
      [{ organizationId: 1, learnerId: 20 }],
      async () => undefined,
    ));
    expect((await loadAuthorizationUsageMinutes(1, [20])).get(6)).toBe(1500000);
    expect(performance.now() - largeHistoryStartedAt).toBeLessThan(5000);
  });
});
}