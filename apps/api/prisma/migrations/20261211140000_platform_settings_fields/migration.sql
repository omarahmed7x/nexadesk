-- The settings fields docs/03 specifies and the table did not have (ADM-06).
--
--   security_policy  the platform-wide floor: password length, failed-login lock, idle session
--   mail_settings    the sender identity every outgoing message uses
--   updated_by       who changed the row last, so the trail has a name
--
-- Additive only: nothing existing is altered or renamed; the row that exists keeps working with
-- the defaults below.

ALTER TABLE "platform_settings"
  ADD COLUMN "security_policy" JSONB NOT NULL DEFAULT '{"passwordMinLength": 12, "maxFailedLogins": 5, "lockMinutes": 15, "sessionIdleMinutes": 0}'::jsonb,
  ADD COLUMN "mail_settings" JSONB NOT NULL DEFAULT '{"fromName": "NexaDesk", "fromEmail": "onboarding@resend.dev", "replyTo": null}'::jsonb,
  ADD COLUMN "updated_by" UUID;

ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_updated_by_fkey"
  FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
