-- Receipts from the provider (docs/13-email-delivery.md §9).
--
-- "sent" means Resend accepted the message. Whether it reached the inbox is a webhook event:
-- delivered, bounced or complained. Those get their own states and their own timestamps so the
-- difference between "we handed it over" and "it arrived" is visible in the data, not implied.

ALTER TYPE "EmailDeliveryStatus" ADD VALUE IF NOT EXISTS 'delivered';
ALTER TYPE "EmailDeliveryStatus" ADD VALUE IF NOT EXISTS 'bounced';
ALTER TYPE "EmailDeliveryStatus" ADD VALUE IF NOT EXISTS 'complained';

ALTER TABLE "email_deliveries" ADD COLUMN "delivered_at" TIMESTAMPTZ(6);
ALTER TABLE "email_deliveries" ADD COLUMN "bounced_at" TIMESTAMPTZ(6);
