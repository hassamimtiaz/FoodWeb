-- M4 slice 3 (ORD-003, spec 11.3 and 11.5): staff move orders through their statuses.
--
-- Status changes go through one core service that locks the order, checks the person's
-- permission and branch, the allowed transition and the version the screen last saw, then
-- appends history and an outbox event in the same transaction. The runtime login may change
-- only these three columns; prices, customer details and snapshots stay as placed.
--
-- Adds a grant only. No table, column or row changes.

grant update (status, version, updated_at) on app.orders to app_runtime;
