#!/usr/bin/env node
// Runs the database tests against a local database named after the development
// database with a _test suffix. The runner recreates that database and loads
// the migrations before the tests, so the development database and its worker
// stay out of the test run.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

import { assertTestDatabaseName, resolveTestDatabase } from "./test-database.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const POSTGRES_URL_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL";

const DB_TEST_FILES = [
    "test/invitations/db.js",
    "test/consent/db.js",
    "test/oauth/db.js",
    "test/activity/db.js",
    "test/jobs/db.js",
    "test/model-prices/db.js",
    "test/costs/db.js",
    "test/imports/db.js",
    "test/stats/db.js",
    "test/documents/db.js",
];

function runNode(step, args, env) {
    const result = spawnSync(process.execPath, args, {
        cwd: ROOT,
        env,
        stdio: "inherit",
    });

    if (result.error) {
        throw result.error;
    }

    if (result.signal !== null) {
        throw new Error(`${step} stopped by signal ${result.signal}.`);
    }

    if (result.status !== 0) {
        throw new Error(`${step} failed with exit code ${result.status}.`);
    }
}

async function recreateTestDatabase(plan) {
    assertTestDatabaseName(plan.testDatabase);

    if (plan.testDatabase === plan.mainDatabase) {
        throw new Error("The test database must be different from the main database.");
    }

    console.log(`Recreating test database "${plan.testDatabase}" on ${plan.host}.`);

    const admin = postgres(plan.mainUrl, {
        max: 1,
        onnotice: () => {},
        connection: {
            application_name: "sklein-bibliography-corpus-indexer-test-db",
        },
    });

    try {
        await admin.unsafe(`DROP DATABASE IF EXISTS "${plan.testDatabase}" WITH (FORCE)`);
        await admin.unsafe(`CREATE DATABASE "${plan.testDatabase}"`);
    } finally {
        await admin.end({ timeout: 5 });
    }
}

function runTests(env) {
    runNode("Database tests", ["--test", ...DB_TEST_FILES], env);
}

async function main() {
    const mainUrl = process.env[POSTGRES_URL_ENV];

    if (typeof mainUrl !== "string" || mainUrl.trim() === "") {
        console.warn(`${POSTGRES_URL_ENV} is not set; database test files will skip themselves.`);
        runTests(process.env);
        return;
    }

    const plan = resolveTestDatabase(mainUrl);

    await recreateTestDatabase(plan);

    const testEnv = {
        ...process.env,
        [POSTGRES_URL_ENV]: plan.testUrl,
    };

    runNode("Database migrations", ["src/migrate.js"], testEnv);
    runTests(testEnv);
}

try {
    await main();
} catch (error) {
    console.error(`Database test run failed: ${error.message}`);
    process.exitCode = 1;
}
