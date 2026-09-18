import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const originalDatabaseUrl = process.env.DATABASE_URL;
const originalApiKey = process.env.RESEND_API_KEY;
const originalFrom = process.env.AUTHORIZATION_EMAIL_FROM;
const schemaName = `authorization_email_delivery_${randomUUID().replaceAll("-", "")}`;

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
let deliveryModule:
  | typeof import("./authorizationNotificationEmailDelivery")
  | undefined;

if (originalDatabaseUrl) {
  process.env.DATABASE_URL = databaseUrlWithSearchPath(originalDatabaseUrl, schemaName);
  process.env.RESEND_API_KEY = "integration-test-key";
  process.env.AUTHORIZATION_EMAIL_FROM = "notifications@example.com";
  databaseModule = await import("@workspace/db");
  deliveryModule = await import("./authorizationNotificationEmailDelivery");
}

const payload = {
  subject: "Authorization alert",
  heading: "Authorization alert",
  summary: "One authorization needs attention.",
  notifications: [{
    learnerName: "Test Learner",
    serviceCode: "97153",
    severity: "warning" as const,
    reasons: ["units"],
    remainingUnits: 10,
    daysUntilExpiration: 30,
  }],
};

if (!originalDatabaseUrl) {
  describe.skip("database authorization email delivery", () => {
    it("requires DATABASE_URL", () => undefined);
  });
} else {
  describe("database authorization email delivery", () => {
    const { pool } = databaseModule!;
    const { deliverDueAuthorizationNotificationEmails } = deliveryModule!;

    async function insertOutbox(overrides: {
      deduplicationKey?: string;
      claimedAt?: Date | null;
      claimToken?: string | null;
      firstAttemptAt?: Date | null;
    } = {}): Promise<number> {
      const result = await pool.query<{ id: number }>(`
        insert into authorization_notification_email_outbox (
          organization_id, recipient_user_id, delivery_type,
          deduplication_key, payload, next_attempt_at, claimed_at,
          claim_token, first_attempt_at
        ) values (1, 'recipient', 'immediate', $1, $2, now() - interval '1 minute', $3, $4, $5)
        returning id
      `, [
        overrides.deduplicationKey ?? randomUUID(),
        payload,
        overrides.claimedAt ?? null,
        overrides.claimToken ?? null,
        overrides.firstAttemptAt ?? null,
      ]);
      return result.rows[0].id;
    }

    async function row(id: number) {
      const result = await pool.query<{
        attempt_count: number;
        claim_token: string | null;
        sent_at: Date | null;
        failed_at: Date | null;
        provider_message_id: string | null;
        last_error: string | null;
        reconciliation_required: boolean;
      }>("select * from authorization_notification_email_outbox where id = $1", [id]);
      return result.rows[0];
    }

    const recipient = async () => "recipient@example.com";

    beforeAll(async () => {
      await pool.query(`create schema "${schemaName}"`);
      await pool.query(`
        create table organizations (id integer primary key, status text not null);
        create table users (id varchar primary key, status text not null);
        insert into organizations values (1, 'active');
        insert into users values ('recipient', 'active');
      `);
      const migrations = await Promise.all([
        readFile(
          new URL("../../../../lib/db/drizzle/0014_authorization_notification_email_outbox.sql", import.meta.url),
          "utf8",
        ),
        readFile(
          new URL("../../../../lib/db/drizzle/0015_authorization_email_reconciliation.sql", import.meta.url),
          "utf8",
        ),
      ]);
      await pool.query(`
        create table authorization_notification_preferences (
          organization_id integer not null,
          recipient_user_id varchar not null,
          enabled boolean not null default true
        );
        create table authorization_notification_events (
          email_delivery_version integer not null default 1
        );
      `);
      for (const migration of migrations) {
        for (const statement of migration.split("--> statement-breakpoint")) {
          if (statement.trim()) await pool.query(statement);
        }
      }
    });

    beforeEach(async () => {
      await pool.query("truncate authorization_notification_email_outbox restart identity");
    });

    afterAll(async () => {
      await pool.query(`drop schema if exists "${schemaName}" cascade`);
      await pool.end();
      process.env.DATABASE_URL = originalDatabaseUrl;
      process.env.RESEND_API_KEY = originalApiKey;
      process.env.AUTHORIZATION_EMAIL_FROM = originalFrom;
    });

    it("allows only one of two workers to complete the same claim", async () => {
      const id = await insertOutbox();
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => { release = resolve; });
      let sends = 0;
      const send = async () => {
        sends += 1;
        await blocked;
        return "provider-first";
      };

      const first = deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        send,
        createClaimToken: () => "worker-one",
      });
      while (sends === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      const second = deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        send,
        createClaimToken: () => "worker-two",
      });
      release();
      await Promise.all([first, second]);

      expect(sends).toBe(1);
      expect(await row(id)).toMatchObject({
        claim_token: null,
        provider_message_id: "provider-first",
      });
    });

    it("prevents a stale worker from sending after a newer worker reclaims the row", async () => {
      const id = await insertOutbox();
      let releaseFirst!: () => void;
      const firstBlocked = new Promise<void>((resolve) => { releaseFirst = resolve; });
      let firstResolving = false;
      let staleSends = 0;
      const first = deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: async () => {
          firstResolving = true;
          await firstBlocked;
          return "recipient@example.com";
        },
        createClaimToken: () => "stale-worker",
        send: async () => {
          staleSends += 1;
          return "provider-stale";
        },
      });
      while (!firstResolving) await new Promise((resolve) => setTimeout(resolve, 5));
      await pool.query(
        "update authorization_notification_email_outbox set claimed_at = now() - interval '6 minutes' where id = $1",
        [id],
      );
      await deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        createClaimToken: () => "new-worker",
        send: async () => "provider-new",
      });
      releaseFirst();
      await first;

      expect(staleSends).toBe(0);
      expect(await row(id)).toMatchObject({
        claim_token: null,
        provider_message_id: "provider-new",
      });
    });

    it("prevents a stale worker from sending after the row enters reconciliation", async () => {
      const id = await insertOutbox({
        firstAttemptAt: new Date(Date.now() - 24 * 60 * 60_000),
      });
      let releaseFirst!: () => void;
      const firstBlocked = new Promise<void>((resolve) => { releaseFirst = resolve; });
      let firstResolving = false;
      let staleSends = 0;
      const first = deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: async () => {
          firstResolving = true;
          await firstBlocked;
          return "recipient@example.com";
        },
        createClaimToken: () => "stale-worker",
        send: async () => {
          staleSends += 1;
          return "must-not-send";
        },
      });
      while (!firstResolving) await new Promise((resolve) => setTimeout(resolve, 5));
      await pool.query(
        "update authorization_notification_email_outbox set claimed_at = now() - interval '6 minutes' where id = $1",
        [id],
      );
      await deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        createClaimToken: () => "reconciliation-worker",
        send: async () => "must-not-send",
      });
      releaseFirst();
      await first;

      expect(staleSends).toBe(0);
      expect(await row(id)).toMatchObject({
        sent_at: null,
        reconciliation_required: true,
      });
    });

    it("retries an ambiguous provider acceptance inside the idempotency window", async () => {
      const id = await insertOutbox({ deduplicationKey: "stable-provider-key" });
      const keys: string[] = [];
      await deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        send: async (_email, _payload, key) => {
          keys.push(key);
          throw new Error("simulated crash after provider acceptance");
        },
      });
      await pool.query(
        "update authorization_notification_email_outbox set next_attempt_at = now() - interval '1 minute' where id = $1",
        [id],
      );
      await deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        send: async (_email, _payload, key) => {
          keys.push(key);
          return "provider-recovered";
        },
      });

      expect(keys).toEqual(["stable-provider-key", "stable-provider-key"]);
      expect(await row(id)).toMatchObject({
        attempt_count: 1,
        provider_message_id: "provider-recovered",
        failed_at: null,
      });
    });

    it("retains an ambiguous row outside the idempotency window without sending again", async () => {
      const id = await insertOutbox({
        firstAttemptAt: new Date(Date.now() - 24 * 60 * 60_000),
        claimedAt: new Date(Date.now() - 10 * 60_000),
        claimToken: "crashed-worker",
      });
      let sends = 0;
      await deliverDueAuthorizationNotificationEmails({
        resolveRecipientEmail: recipient,
        send: async () => {
          sends += 1;
          return "must-not-send";
        },
      });

      const recovered = await row(id);
      expect(sends).toBe(0);
      expect(recovered.sent_at).toBeNull();
      expect(recovered.failed_at).toBeInstanceOf(Date);
      expect(recovered.reconciliation_required).toBe(true);
      expect(recovered.last_error).toContain("idempotency window expired");
    });
  });
}