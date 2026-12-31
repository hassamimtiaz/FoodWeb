-- Storefront addresses chosen and changed by the platform owner (ADR-024).
-- Changing a business's address switches the old row off (status 'disabled', not primary) and
-- the new one on, so the control-plane login needs to update those two columns. Rows are never
-- deleted: the history of addresses stays, and a hostname stays tied to the business that had it.
-- No existing rows change.

grant update (status, is_primary) on platform.tenant_domains to platform_runtime;
