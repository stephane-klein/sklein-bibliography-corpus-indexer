#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import shift from "postgres-shift";
import { logger } from "./lib/server/logger.js";
import { ensureMcpReaderRole } from "./lib/server/mcp/mcp-reader-role.js";
import { POSTGRES_SCHEMA, sql, waitForDb } from "./lib/server/pg.js";

const MIGRATIONS_PATH = fileURLToPath(new URL("../sqls/migrations", import.meta.url));
const FUNCTIONS_PATH = fileURLToPath(new URL("../sqls/functions.sql", import.meta.url));
const MIGRATION_LOCK_KEY = "sklein-bibliography-corpus-indexer:migrate";

const SCHEMA_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

await waitForDb();

if (!SCHEMA_REGEX.test(POSTGRES_SCHEMA)) {
    logger.error({ schema: POSTGRES_SCHEMA }, "Invalid PostgreSQL schema name");
    process.exit(1);
}

logger.info({ schema: POSTGRES_SCHEMA }, "Using PostgreSQL schema");

const lock = await sql.reserve();

try {
    logger.info("Waiting for the migration lock");
    await lock`SELECT pg_advisory_lock(hashtext(${MIGRATION_LOCK_KEY})::bigint)`;
    logger.info("Migration lock acquired");

    await shift({
        sql,
        path: MIGRATIONS_PATH,
        before: ({ migration_id, name }) => {
            logger.info(
                {
                    migration_id,
                    name,
                },
                "Migrating",
            );
        },
    });
    logger.info("Migrations done");

    logger.info("Loading SQL functions");
    await sql.begin(async (tx) => {
        await tx.file(FUNCTIONS_PATH);
    });
    logger.info("SQL functions loaded");

    logger.info("Ensuring MCP read-only role");
    await ensureMcpReaderRole();
} catch (err) {
    logger.error(
        {
            err,
        },
        "Migration failed",
    );
    process.exitCode = 1;
} finally {
    try {
        await lock`SELECT pg_advisory_unlock(hashtext(${MIGRATION_LOCK_KEY})::bigint)`;
    } finally {
        lock.release();
    }
}

process.exit(process.exitCode ?? 0);
