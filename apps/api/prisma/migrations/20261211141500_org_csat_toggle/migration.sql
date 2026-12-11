-- The organization's CSAT switch (Omar's decision of 11 Dec 2026): the feature stays, and an
-- organization can turn the rating request off. Off means no request row, no email, and the
-- portal refuses to take a rating — not just a hidden button.
--
-- Additive only: one column with a default, so every existing organization keeps asking exactly
-- as it does today.

ALTER TABLE "organizations" ADD COLUMN "csat_enabled" BOOLEAN NOT NULL DEFAULT TRUE;
