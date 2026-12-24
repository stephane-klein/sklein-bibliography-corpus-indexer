import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CLI_PATH = fileURLToPath(new URL("../src/cli.js", import.meta.url));

async function runCli(args) {
    try {
        const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args]);

        return { code: 0, stdout, stderr };
    } catch (error) {
        return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
    }
}

async function startApiServer(t, responseBody) {
    const requests = [];
    const server = http.createServer((request, response) => {
        requests.push({ method: request.method, url: request.url });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(responseBody));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });

    return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

test("lists the beta subcommands and their help", async () => {
    const betaHelp = await runCli(["beta", "--help"]);

    assert.equal(betaHelp.code, 0);
    for (const command of ["beta import", "beta book", "beta pricing"]) {
        assert.ok(betaHelp.stdout.includes(command), `missing ${command}`);
    }

    const bareBeta = await runCli(["beta"]);
    const bareOutput = bareBeta.stdout + bareBeta.stderr;

    assert.equal(bareBeta.code, 1);
    for (const command of ["beta import", "beta book", "beta pricing"]) {
        assert.ok(bareOutput.includes(command), `missing ${command}`);
    }
    assert.match(bareOutput, /Use a beta command/);

    const importHelp = await runCli(["beta", "import", "--help"]);

    assert.equal(importHelp.code, 0);
    for (const command of [
        "beta import create <file>",
        "beta import list",
        "beta import show <id>",
        "beta import confirm <id>",
        "beta import pause <id>",
        "beta import resume <id>",
        "beta import cancel <id>",
        "beta import rerun <id>",
    ]) {
        assert.ok(importHelp.stdout.includes(command), `missing ${command}`);
    }
    const createHelp = await runCli(["beta", "import", "create", "--help"]);

    assert.equal(createHelp.code, 0);
    for (const option of ["--test-mode", "--max-documents", "--max-chunks-per-document"]) {
        assert.ok(createHelp.stdout.includes(option), `missing ${option}`);
    }

    const pauseHelp = await runCli(["beta", "import", "pause", "--help"]);

    assert.equal(pauseHelp.code, 0);
    assert.ok(pauseHelp.stdout.includes("--at"));
    assert.ok(pauseHelp.stdout.includes("--now"));
});

test("dispatches beta import list to the imports endpoint", async (t) => {
    const server = await startApiServer(t, { data: [], total: 0 });
    const result = await runCli([
        "beta",
        "import",
        "list",
        "--limit",
        "10",
        "--offset",
        "5",
        "--url",
        server.url,
        "--token",
        "test-token",
    ]);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(server.requests, [{ method: "GET", url: "/api/v1/admin/imports?page_size=10&offset=5" }]);
});

test("dispatches beta import pause --now to the pause-now endpoint", async (t) => {
    const server = await startApiServer(t, {
        data: { ok: true, state: "running", pause_now_requested: true },
    });
    const result = await runCli([
        "beta",
        "import",
        "pause",
        "42",
        "--now",
        "--url",
        server.url,
        "--token",
        "test-token",
    ]);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(server.requests, [{ method: "POST", url: "/api/v1/admin/imports/42/pause-now" }]);
});

test("dispatches beta import cancel to the cancel endpoint", async (t) => {
    const server = await startApiServer(t, { data: { ok: true, state: "cancelled" } });
    const result = await runCli(["beta", "import", "cancel", "42", "--url", server.url, "--token", "test-token"]);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(server.requests, [{ method: "POST", url: "/api/v1/admin/imports/42/cancel" }]);
});

test("dispatches beta pricing refresh to the model price endpoint", async (t) => {
    const server = await startApiServer(t, { data: { jobId: "42" } });
    const result = await runCli(["beta", "pricing", "refresh", "--url", server.url, "--token", "test-token"]);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(server.requests, [{ method: "POST", url: "/api/v1/admin/model-prices/refresh" }]);
});
