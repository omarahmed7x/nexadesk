-- The portal ticket list needs to know whether the customer has seen the team's latest reply.
-- A nullable marker on the ticket is enough: one customer owns a ticket, so there is nobody else
-- to track. Null means the customer has not opened the ticket since it was created.
ALTER TABLE tickets ADD COLUMN customer_last_read_at timestamptz(6);
