ALTER TABLE "organization_invitations"
  DROP CONSTRAINT IF EXISTS "organization_invitations_status_chk";

ALTER TABLE "organization_invitations"
  ADD CONSTRAINT "organization_invitations_status_chk"
  CHECK (
    "status" IN (
      'provisioning',
      'pending',
      'revoking',
      'accepted',
      'expired',
      'revoked',
      'failed'
    )
  );