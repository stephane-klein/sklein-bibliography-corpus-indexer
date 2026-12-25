#!/usr/bin/env node
import { startJobWorker } from "./lib/server/jobs/worker.js";
import { logger } from "./lib/server/logger.js";
import { runTeardowns } from "./lib/server/lifecycle.js";
import { waitForDb } from "./lib/server/pg.js";
import { flushRustrak, initRustrakServer } from "./lib/server/rustrak.js";

initRustrakServer({ service: "worker", runtime: "node" });

await waitForDb();

const worker = await startJobWorker();

logger.info({ workerId: worker.workerId }, "Job worker started");

async function shutdown(signal) {
    logger.info({ signal }, "Stopping job worker");
    await worker.stop({ graceMs: 25_000 });
    await runTeardowns(signal);
    await flushRustrak(2000);
    process.exit(0);
}

process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
});
process.on("SIGINT", () => {
    void shutdown("SIGINT");
});
