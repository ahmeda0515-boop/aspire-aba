import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const originalDatabaseUrl = process.env.DATABASE_URL;
if (!originalDatabaseUrl) {
  throw new Error("DATABASE_URL is required for the ITP import concurrency integration test");
}
const schemaName = `itp_concurrency_${randomUUID().replaceAll("-", "")}`;
const actorId = `itp-test-${randomUUID()}`;

function databaseUrlWithSearchPath(databaseUrl: string, schema: string): string {
  const url = new URL(databaseUrl);
  const existingOptions = url.searchParams.get("options");
  url.searchParams.set(
    "options",
    [existingOptions, `-c search_path=${schema}`].filter(Boolean).join(" "),
  );
  return url.toString();
}

process.env.DATABASE_URL = databaseUrlWithSearchPath(originalDatabaseUrl, schemaName);
const { pool } = await import("@workspace/db");
await pool.query(`create schema "${schemaName}"`);
await pool.query(`
    create table "${schemaName}".users (
      id varchar primary key,
      email varchar unique,
      first_name varchar,
      last_name varchar,
      profile_image_url varchar,
      role varchar not null default 'bcba',
      bt_level varchar,
      credential_number varchar,
      credential_expires_on date,
      status varchar not null default 'active',
      clerk_identity_synced_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table "${schemaName}".organizations (
      id serial primary key,
      name text not null,
      status varchar not null default 'active',
      seat_limit integer not null default 1,
      is_sample boolean not null default false,
      deletion_started_at timestamptz,
      archive_started_at timestamptz,
      archived_at timestamptz,
      archived_by_user_id varchar,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table "${schemaName}".organization_memberships (
      id serial primary key,
      organization_id integer not null,
      user_id varchar not null,
      role varchar not null default 'rbt',
      status varchar not null default 'pending',
      bt_level varchar,
      credential_number varchar,
      credential_expires_on varchar,
      approved_at timestamptz default now(),
      approved_by_user_id varchar,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table "${schemaName}".clients (
      id serial primary key,
      organization_id integer not null,
      therapist_id varchar not null,
      name text not null,
      date_of_birth date,
      diagnosis text,
      notes text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table "${schemaName}".programs (
      id serial primary key,
      organization_id integer not null,
      learner_id integer not null,
      therapist_id varchar not null,
      name text not null,
      domain text,
      target_description text,
      prompt_level text,
      mastery_criteria text,
      mastery_pct integer,
      mastery_sessions integer,
      phase text,
      status text not null default 'active',
      notes text,
      start_date date,
      mastered_date date,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table "${schemaName}".itp_import_batches (
      id serial primary key,
      organization_id integer not null,
      actor_user_id varchar not null,
      idempotency_key varchar(128) not null,
      learner_id integer,
      result_metadata jsonb not null,
      created_at timestamptz not null default now()
    );
    create unique index itp_import_batches_org_idempotency_unique
      on "${schemaName}".itp_import_batches (organization_id, idempotency_key);
    create table "${schemaName}".organization_audit (
      id serial primary key,
      organization_id integer,
      organization_name text,
      actor_user_id varchar,
      actor_name text not null,
      event_type text not null,
      before_state jsonb,
      after_state jsonb,
      created_at timestamptz not null default now()
    );
  `);
await pool.query(
  `insert into "${schemaName}".users (id, email, first_name, last_name)
     values ($1, 'concurrency@example.test', 'Concurrent', 'Tester')`,
  [actorId],
);
await pool.query(
  `insert into "${schemaName}".organizations (id, name, seat_limit)
     values (1, 'Concurrency Test Org', 2)`,
);
await pool.query(
  `insert into "${schemaName}".organization_memberships
     (organization_id, user_id, role, status)
     values (1, $1, 'bcba', 'active')`,
  [actorId],
);

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: unknown, next: () => void) => {
    req.dbUser = {
      id: actorId,
      role: "bcba",
      firstName: "Concurrent",
      lastName: "Tester",
      email: "concurrency@example.test",
    };
    next();
  },
  requireTenant: (req: any, _res: unknown, next: () => void) => {
    req.tenant = {
      organization: { id: 1, name: "Concurrency Test Org", status: "active" },
      membership: { role: "bcba", status: "active" },
    };
    next();
  },
}));

vi.mock("../../lib/rbac", () => ({
  requireTenantBcbaOrAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const { default: router } = await import("../itpImports");
const app = express();
app.use(express.json());
app.use(router);

function draft() {
  return {
    learner: {
      mode: "new",
      name: "Concurrent Learner",
      dateOfBirth: "2018-02-03",
      diagnosis: "Confirmed diagnosis",
      assignedBcbaUserId: actorId,
      confirmations: {
        identity: true,
        dateOfBirth: true,
        diagnosis: true,
        assignedBcba: true,
      },
    },
    programs: [{
      sourceObjective: "source objective",
      baseline: "source baseline",
      currentProgress: "source progress",
      phase: "source phase",
      masteryCriteria: "source criteria",
      confidenceWarnings: [],
      proposed: {
        name: "Requesting help",
        masteryCriteria: "80% for 3 sessions",
        masteryPct: 80,
        masterySessions: 3,
        phase: "acquisition",
        status: "active",
      },
      decision: "approve",
    }],
    idempotencyKey: `concurrent-${randomUUID()}`,
  };
}

describe("structured ITP import PostgreSQL concurrency", () => {
  beforeAll(() => {
    expect(originalDatabaseUrl).toBeTruthy();
  });

  afterAll(async () => {
    await pool.query(`drop schema if exists "${schemaName}" cascade`);
    await pool.end();
    process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it("deduplicates two simultaneous commits with the same key", async () => {
    const body = draft();
    const [first, second] = await Promise.all([
      request(app).post("/itp-imports/commit").send(body),
      request(app).post("/itp-imports/commit").send(body),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect([first.body.duplicate, second.body.duplicate].sort()).toEqual([false, true]);
    expect(second.body.learnerId).toBe(first.body.learnerId);
    expect(second.body.programIds).toEqual(first.body.programIds);

    const counts = await pool.query<{
      batches: string;
      learners: string;
      programs: string;
      audits: string;
    }>(`
      select
        (select count(*) from "${schemaName}".itp_import_batches) as batches,
        (select count(*) from "${schemaName}".clients) as learners,
        (select count(*) from "${schemaName}".programs) as programs,
        (select count(*) from "${schemaName}".organization_audit
          where event_type = 'itp_import_committed') as audits
    `);
    expect(counts.rows[0]).toEqual({
      batches: "1",
      learners: "1",
      programs: "1",
      audits: "1",
    });
  });
});