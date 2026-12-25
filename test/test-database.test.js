import assert from "node:assert/strict";
import test from "node:test";

import { assertTestDatabaseName, resolveTestDatabase } from "../scripts/test-database.js";

const MAIN_URL = "postgres://postgres:secret@127.0.0.1:54321/postgres";

test("derives a test database name that ends with _test", () => {
    const plan = resolveTestDatabase(MAIN_URL);
    const testUrl = new URL(plan.testUrl);

    assert.equal(plan.mainDatabase, "postgres");
    assert.equal(plan.testDatabase, "postgres_test");
    assert.equal(testUrl.pathname, "/postgres_test");
    assert.equal(testUrl.hostname, "127.0.0.1");
    assert.equal(testUrl.port, "54321");
    assert.equal(testUrl.username, "postgres");
    assert.equal(testUrl.password, "secret");
    assert.equal(new URL(plan.mainUrl).pathname, "/postgres");
});

test("accepts localhost and IPv6 loopback hosts", () => {
    for (const host of ["localhost", "[::1]"]) {
        const plan = resolveTestDatabase(`postgres://postgres:secret@${host}:5432/postgres`);

        assert.equal(plan.testDatabase, "postgres_test");
    }
});

test("refuses a non-local host", () => {
    assert.throws(
        () => resolveTestDatabase("postgres://postgres:secret@db.example.com:5432/postgres"),
        /non-local host/,
    );
});

test("refuses a malformed PostgreSQL URL or database path", () => {
    for (const url of [
        "not a url",
        "https://127.0.0.1:5432/postgres",
        "postgres://postgres:secret@127.0.0.1:5432/",
        "postgres://postgres:secret@127.0.0.1:5432/postgres/",
        "postgres://postgres:secret@127.0.0.1:5432/foo%2Fbar",
        "postgres://postgres:secret@127.0.0.1:5432/Postgres",
    ]) {
        assert.throws(() => resolveTestDatabase(url));
    }
});

test("accepts only lowercase test database names that end with _test", () => {
    assert.doesNotThrow(() => assertTestDatabaseName("postgres_test"));
    assert.doesNotThrow(() => assertTestDatabaseName("foo_bar_test"));
    assert.doesNotThrow(() => assertTestDatabaseName(`${"a".repeat(58)}_test`));

    for (const name of [
        "postgres",
        "foo_test_prod",
        "foo-test",
        "Foo_test",
        "foo_TEST",
        "_test",
        "test",
        "foo_test;DROP",
        `${"a".repeat(59)}_test`,
    ]) {
        assert.throws(() => assertTestDatabaseName(name), /"_test"|63 characters/);
    }
});

test("refuses a derived test database name over the identifier limit", () => {
    assert.throws(
        () => resolveTestDatabase(`postgres://postgres:secret@127.0.0.1:5432/${"a".repeat(59)}`),
        /"_test"|63 characters/,
    );
});
