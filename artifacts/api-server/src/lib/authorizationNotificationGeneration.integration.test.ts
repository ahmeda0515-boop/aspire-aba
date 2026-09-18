import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const originalDatabaseUrl = process.env.DATABASE_URL;
const schemaName = `authorization_notifications_${randomUUID().replaceAll("-", "")}`;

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
let generationModule: typeof import("./authorizationNotificationGeneration") | undefined;
if (originalDatabaseUrl) {
  process.env.DATABASE_URL = databaseUrlWithSearchPath(originalDatabaseUrl, schemaName);
  databaseModule = await import("@workspace/db");
  generationModule = await import("./authorizationNotificationGeneration");
}

if (!originalDatabaseUrl) {
  describe.skip("authorization notification generation clean start", () => {
    it("requires DATABASE_URL", () => undefined);
  });
} else {
  describe("authorization notification generation clean start", () => {
    const { pool } = databaseModule!;
    const { generateDueAuthorizationNotifications } = generationModule!;

    beforeAll(async () => {
      await pool.query(`create schema "${schemaName}"`);
      await pool.query(`
        create table "${schemaName}".organizations (
          id integer primary key,
          status text not null
        );
        create table "${schemaName}".users (
          id varchar primary key,
          status text not null default 'active'
        );
        create table "${schemaName}".clients (
          id integer primary key
        );
        create table "${schemaName}".service_authorizations (
          id integer primary key
        );
        create table "${schemaName}".organization_memberships (
          organization_id integer not null,
          user_id varchar not null,
          role text not null,
          status text not null
        );
      `);

      for (const migrationName of [
        "0013_authorization_notifications.sql",
        "0014_authorization_notification_email_outbox.sql",
        "0015_authorization_email_reconciliation.sql",
      ]) {
        const migration = await readFile(
          new URL(`../../../../lib/db/drizzle/${migrationName}`, import.meta.url),
          "utf8",
        );
        for (const statement of migration.split("--> statement-breakpoint")) {
          if (statement.trim()) await pool.query(statement);
        }
      }
    });

    afterAll(async () => {
      await pool.query(`drop schema if exists "${schemaName}" cascade`);
      await pool.end();
      process.env.DATABASE_URL = originalDatabaseUrl;
    });

    it("applies the additive tables and completes the initial generation pass", async () => {
      const tables = await pool.query<{ table_name: string }>(
        `select table_name
         from information_schema.tables
         where table_schema = $1
           and table_name in (
             'authorization_notification_preferences',
             'authorization_notification_events'
           )
         order by table_name`,
        [schemaName],
      );

      expect(tables.rows.map((row) => row.table_name)).toEqual([
        "authorization_notification_events",
        "authorization_notification_preferences",
      ]);
      await expect(generateDueAuthorizationNotifications()).resolves.toBeUndefined();
    });
  });
}