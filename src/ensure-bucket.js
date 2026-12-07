#!/usr/bin/env node
import { ensureBucket, getStorageConfig } from "./lib/server/storage.js";

// RustFS can start slower than the other compose services. Retry for one
// minute so the same script works for the local oneshot and the Helm hook Job.
const RETRY_DELAY_MS = 2_000;
const MAX_ATTEMPTS = 30;

async function main() {
    const config = getStorageConfig();

    if (!config) {
        console.error(
            "Object storage is not configured: set the SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_* environment variables.",
        );
        process.exitCode = 1;
        return;
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const bucket = await ensureBucket({ force: true });
            console.log(`RustFS bucket ready: ${config.endpoint}/${bucket}`);
            return;
        } catch (error) {
            if (attempt === MAX_ATTEMPTS) {
                console.error(`Could not create the RustFS bucket at ${config.endpoint}: ${error.message}`);
                process.exitCode = 1;
                return;
            }

            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
    }
}

await main();
