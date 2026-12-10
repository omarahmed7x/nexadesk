-- Invoice numbers must be unique platform-wide, and counting rows to build one races with a
-- concurrent subscribe (and sees nothing through row-level security). A sequence gives every
-- number once.
CREATE SEQUENCE IF NOT EXISTS "invoice_number_seq" AS bigint START WITH 1;
SELECT setval('invoice_number_seq', GREATEST((SELECT count(*) FROM "invoices"), 1), (SELECT count(*) FROM "invoices") > 0);
GRANT USAGE, SELECT ON SEQUENCE "invoice_number_seq" TO nexadesk_app;
