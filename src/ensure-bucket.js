#!/usr/bin/env node
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ensureBucket, getS3Client, getStorageConfig } from "./lib/server/storage.js";

const CACHE_README_PATH = fileURLToPath(new URL("../cache/README.md", import.meta.url));
const CACHE_README_KEY = "cache/README.md";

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

    const cacheReadme = await readFile(CACHE_README_PATH, "utf8").catch((error) => {
        console.error(`Could not read ${CACHE_README_PATH}: ${error.message}`);
        process.exitCode = 1;
        return null;
    });

    if (cacheReadme === null) return;

    const buckets = [config.bucket, config.pagesBucket, config.importsBucket].filter(Boolean);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            for (const bucket of buckets) {
                await ensureBucket({ bucket, force: true });
            }

            if (config.importsBucket) {
                await getS3Client().send(
                    new PutObjectCommand({
                        Bucket: config.importsBucket,
                        Key: CACHE_README_KEY,
                        Body: cacheReadme,
                        ContentType: "text/markdown; charset=utf-8",
                    }),
                );
            }

            console.log(`RustFS buckets ready: ${config.endpoint}/${buckets.join(", ")}`);
            if (config.importsBucket) {
                console.log(`Synced ${CACHE_README_KEY} to ${config.importsBucket}`);
            }
            return;
        } catch (error) {
            if (attempt === MAX_ATTEMPTS) {
                console.error(`Could not create the RustFS buckets at ${config.endpoint}: ${error.message}`);
                process.exitCode = 1;
                return;
            }

            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
    }
}

await main();
