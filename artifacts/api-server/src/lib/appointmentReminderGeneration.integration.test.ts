import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const originalDatabaseUrl = process.env.DATABASE_URL;
const schemaName = `appointment_reminder_generation_${randomUUID().replaceAll("-", "")}`;

function withSearchPath(databaseUrl: string, schema: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("options", `-c search_path=${schema}`);
  return url.toString();
}

let databaseModule: typeof import("@workspace/db") | undefined;
let reminderModule: typeof import("./appointmentReminderDelivery") | undefined;
if (originalDatabaseUrl) {
  process.env.DATABASE_URL = withSearchPath(originalDatabaseUrl, schemaName);
  databaseModule = await import("@workspace/db");
  reminderModule = await import("./appointmentReminderDelivery");
}

if (!originalDatabaseUrl) {
  describe.skip("appointment reminder generation database tests", () => {
    it("requires DATABASE_URL", () => undefined);
  });
} else {
  describe("appointment reminder generation database tests", () => {
    const { pool } = databaseModule!;
    const { generateDueAppointmentReminderEmails } = reminderModule!;
    const now = new Date("2030-01-01T12:00:00.000Z");

    beforeAll(async () => {
      await pool.query(`create schema "${schemaName}"`);
      await pool.query(`
        create table organizations (id integer primary key, status text not null);
        create table users (id varchar primary key, status text not null, first_name text, last_name text, email text);
        create table clients (id integer primary key, name text not null);
        create table organization_memberships (
          organization_id integer not null, user_id varchar not null, status text not null
        );
        insert into organizations values (1, 'active');
        insert into users values ('participant', 'active', 'Pat', 'Participant', 'pat@example.com');
        insert into clients values (1, 'Learner');
        insert into organization_memberships values (1, 'participant', 'active');
      `);
      for (const path of [
        "../../../../lib/db/drizzle/0016_appointments.sql",
        "../../../../lib/db/drizzle/0017_appointment_email_reminders.sql",
      ]) {
        const migration = await readFile(new URL(path, import.meta.url), "utf8");
        for (const statement of migration.split("--> statement-breakpoint")) {
          if (statement.trim()) await pool.query(statement);
        }
      }
    });

    beforeEach(async () => {
      await pool.query("truncate appointment_reminder_email_outbox, appointment_reminder_preferences, appointment_participants, appointments restart identity");
      await pool.query(`
        insert into appointment_reminder_preferences (organization_id, enabled, lead_minutes)
        values (1, true, 60)
      `);
    });

    afterAll(async () => {
      await pool.query(`drop schema "${schemaName}" cascade`);
      await pool.end();
      process.env.DATABASE_URL = originalDatabaseUrl;
    });

    it("uses the default revision and drains more than one batch without timestamp equality", async () => {
      const values = Array.from({ length: 51 }, (_, index) =>
        `(1, 1, 'Visit ${index}', $1::timestamptz + interval '30 minutes', $1::timestamptz + interval '1 hour', 'UTC', 'scheduled', 'participant')`,
      ).join(",");
      await pool.query(`
        insert into appointments (
          organization_id, learner_id, title, starts_at, ends_at, timezone, status, created_by_user_id
        ) values ${values}
      `, [now]);
      await pool.query(`
        insert into appointment_participants (appointment_id, user_id)
        select id, 'participant' from appointments
      `);

      expect(await generateDueAppointmentReminderEmails(now)).toBe(50);
      expect(await generateDueAppointmentReminderEmails(now)).toBe(1);
      const result = await pool.query<{
        count: string;
        min_revision: number;
        max_revision: number;
      }>(`
        select count(*)::text, min(appointment_revision) as min_revision,
          max(appointment_revision) as max_revision
        from appointment_reminder_email_outbox
      `);
      expect(result.rows[0]).toEqual({
        count: "51",
        min_revision: 1,
        max_revision: 1,
      });
    });
  });
}