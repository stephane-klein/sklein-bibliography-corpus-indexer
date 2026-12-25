const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DATABASE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const TEST_DATABASE_NAME_PATTERN = /^[a-z][a-z0-9_]*_test$/;
const MAX_IDENTIFIER_LENGTH = 63;

export function assertTestDatabaseName(name) {
    if (typeof name !== "string" || !TEST_DATABASE_NAME_PATTERN.test(name) || name.length > MAX_IDENTIFIER_LENGTH) {
        throw new Error(
            `Refusing to use database ${JSON.stringify(name)} for tests: the name must contain lowercase letters, digits and underscores, end with "_test" and be at most ${MAX_IDENTIFIER_LENGTH} characters.`,
        );
    }
}

export function resolveTestDatabase(rawUrl) {
    if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL is not set.");
    }

    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error("The PostgreSQL URL is not valid.");
    }

    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
        throw new Error(`The PostgreSQL URL must use the postgres: or postgresql: scheme, not "${url.protocol}".`);
    }

    if (!LOCAL_HOSTS.has(url.hostname)) {
        throw new Error(
            `Refusing to run database tests against non-local host "${url.hostname}". Use 127.0.0.1, localhost or ::1.`,
        );
    }

    const rawPath = url.pathname.startsWith("/") ? url.pathname.slice(1) : url.pathname;
    if (rawPath === "" || rawPath.includes("/")) {
        throw new Error("The PostgreSQL URL must name one database.");
    }

    let mainDatabase;
    try {
        mainDatabase = decodeURIComponent(rawPath);
    } catch {
        throw new Error("The database name in the PostgreSQL URL has invalid percent-encoding.");
    }

    if (!DATABASE_NAME_PATTERN.test(mainDatabase) || mainDatabase.length > MAX_IDENTIFIER_LENGTH) {
        throw new Error(
            `The main database name ${JSON.stringify(mainDatabase)} must contain lowercase letters, digits and underscores, and be at most ${MAX_IDENTIFIER_LENGTH} characters.`,
        );
    }

    const testDatabase = `${mainDatabase}_test`;
    assertTestDatabaseName(testDatabase);

    if (testDatabase === mainDatabase) {
        throw new Error("The test database must be different from the main database.");
    }

    const testUrl = new URL(url);
    testUrl.pathname = `/${testDatabase}`;

    return {
        mainUrl: url.toString(),
        testUrl: testUrl.toString(),
        mainDatabase,
        testDatabase,
        host: url.hostname,
    };
}
