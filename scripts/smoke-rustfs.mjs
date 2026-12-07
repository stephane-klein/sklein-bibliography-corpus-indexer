#!/usr/bin/env node
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { ensureBucket, getS3Client, getStorageConfig } from "../src/lib/server/storage.js";

const config = getStorageConfig();

if (!config) {
    console.error("Object storage is not configured: set the SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_* variables.");
    process.exitCode = 1;
} else {
    const client = getS3Client();
    const key = `smoke-test/${Date.now()}.txt`;
    const body = "rustfs smoke test";

    await ensureBucket();
    await client.send(
        new PutObjectCommand({
            Bucket: config.bucket,
            Key: key,
            Body: body,
            ContentType: "text/plain",
        }),
    );

    const object = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const received = await object.Body.transformToString();

    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));

    if (received !== body) {
        console.error(`RustFS smoke test failed: received "${received}"`);
        process.exitCode = 1;
    } else {
        console.log(`RustFS smoke test passed: ${config.endpoint}/${config.bucket}`);
    }
}
