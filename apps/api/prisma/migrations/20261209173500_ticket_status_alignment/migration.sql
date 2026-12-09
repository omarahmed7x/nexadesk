-- The ticket status set follows docs/06-business-rules.md §1.1 exactly: open, in_progress,
-- pending, resolved, closed, reopened. The first draft of the tickets migration carried
-- `new` and `on_hold`, which are not states in the approved lifecycle, so they are removed
-- here before any ticket row exists. `new` folds into `open` and `on_hold` into `pending`,
-- the two states that mean the same thing.
CREATE TYPE "TicketStatus_new" AS ENUM ('open', 'in_progress', 'pending', 'resolved', 'closed', 'reopened');

ALTER TABLE "tickets"
  ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "tickets"
  ALTER COLUMN "status" TYPE "TicketStatus_new"
  USING (
    CASE "status"::text
      WHEN 'new' THEN 'open'
      WHEN 'on_hold' THEN 'pending'
      ELSE "status"::text
    END
  )::"TicketStatus_new";

DROP TYPE "TicketStatus";
ALTER TYPE "TicketStatus_new" RENAME TO "TicketStatus";

ALTER TABLE "tickets"
  ALTER COLUMN "status" SET DEFAULT 'open';
