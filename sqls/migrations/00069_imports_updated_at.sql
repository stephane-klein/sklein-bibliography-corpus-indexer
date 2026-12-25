-- Adds updated_at to imports so the live import page can cheaply detect changes
-- to the import row itself. Changes in child tables are included separately in
-- get_import_page_signature.

ALTER TABLE imports
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

COMMENT ON COLUMN imports.updated_at IS
    'When the import row last changed.';

-- trigger_imports_before_update_set_updated_at() is defined in
-- sqls/functions.sql, which replaces this bootstrap copy on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_imports_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER imports_set_updated_at
    BEFORE UPDATE ON imports
    FOR EACH ROW
    EXECUTE FUNCTION trigger_imports_before_update_set_updated_at();

COMMENT ON TRIGGER imports_set_updated_at ON imports IS
    'Sets imports.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';
