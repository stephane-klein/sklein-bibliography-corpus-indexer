-- pg_stat_statements must be listed in shared_preload_libraries before the
-- extension can be created. The CNPG chart preloads it; the local ParadeDB
-- image does not, so the local migration is a no-op.
DO $$
BEGIN
    IF current_setting('shared_preload_libraries') LIKE '%pg_stat_statements%' THEN
        CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
    END IF;
END
$$;
