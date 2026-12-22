import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

import { logger } from "./logger.js";

// S3-compatible object storage settings. The names stay generic so that an
// external S3 service could replace RustFS without changing the application.
const ENDPOINT_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT";
const REGION_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION";
const BUCKET_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET";
const PAGES_BUCKET_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET";
const IMPORTS_BUCKET_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET";
const ACCESS_KEY_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY";
const SECRET_KEY_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY";

export const SOURCE_KEY_PREFIX = "books/";
export const MAX_SOURCE_FILE_BYTES = 256 * 1024 * 1024;

const CONTENT_TYPES = new Map([
    [".epub", "application/epub+zip"],
    [".pdf", "application/pdf"],
]);

let cachedClient = null;
let cachedClientKey = "";
const readyBuckets = new Set();

function readConfig() {
    const endpoint = (process.env[ENDPOINT_ENV] ?? "").trim().replace(/\/+$/, "");
    const bucket = (process.env[BUCKET_ENV] ?? "").trim();
    const pagesBucket = (process.env[PAGES_BUCKET_ENV] ?? "").trim() || null;
    const importsBucket = (process.env[IMPORTS_BUCKET_ENV] ?? "").trim() || null;
    const accessKey = (process.env[ACCESS_KEY_ENV] ?? "").trim();
    const secretKey = process.env[SECRET_KEY_ENV] ?? "";
    const region = (process.env[REGION_ENV] ?? "").trim() || "us-east-1";

    if (!endpoint || !bucket || !accessKey || !secretKey) {
        return null;
    }

    return { endpoint, region, bucket, pagesBucket, importsBucket, accessKey, secretKey };
}

export function getStorageConfig() {
    return readConfig();
}

export function isStorageConfigured() {
    return readConfig() !== null;
}

export function isImportsStorageConfigured() {
    const config = readConfig();

    return config !== null && config.importsBucket !== null;
}

export function getS3Client() {
    const config = readConfig();

    if (!config) {
        throw new Error("Object storage is not configured");
    }

    const clientKey = `${config.endpoint}|${config.region}|${config.accessKey}|${config.bucket}`;

    if (cachedClient && cachedClientKey === clientKey) {
        return cachedClient;
    }

    cachedClient = new S3Client({
        endpoint: config.endpoint,
        region: config.region,
        forcePathStyle: true,
        credentials: {
            accessKeyId: config.accessKey,
            secretAccessKey: config.secretKey,
        },
        // RustFS supports the standard checksum headers but not every optional
        // variant. Let the SDK send them only when an operation requires one.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
    });
    cachedClientKey = clientKey;
    readyBuckets.clear();

    logger.info(
        { endpoint: config.endpoint, region: config.region, bucket: config.bucket },
        "Object storage client configured",
    );

    return cachedClient;
}

export async function ensureBucket({ force = false, bucket = null } = {}) {
    const config = readConfig();

    if (!config) {
        throw new Error("Object storage is not configured");
    }

    const targetBucket = bucket ?? config.bucket;

    if (readyBuckets.has(targetBucket) && !force) {
        return targetBucket;
    }

    const client = getS3Client();

    try {
        await client.send(new HeadBucketCommand({ Bucket: targetBucket }));
    } catch (error) {
        if (!isNotFound(error)) {
            throw error;
        }

        try {
            await client.send(new CreateBucketCommand({ Bucket: targetBucket }));
            logger.info({ bucket: targetBucket }, "Created object storage bucket");
        } catch (createError) {
            if (!isBucketAlreadyOwned(createError)) {
                throw createError;
            }
        }
    }

    readyBuckets.add(targetBucket);

    return targetBucket;
}

export function sourceContentType(fileName) {
    const lower = String(fileName ?? "").toLowerCase();

    for (const [extension, contentType] of CONTENT_TYPES) {
        if (lower.endsWith(extension)) {
            return contentType;
        }
    }

    return null;
}

// Returns the content type when the name is a safe single path segment,
// otherwise null. A source file is always stored directly below its book.
export function validateSourceFileName(fileName) {
    if (typeof fileName !== "string" || fileName.length === 0 || fileName.length > 255) {
        return null;
    }

    if (fileName.includes("/") || fileName.includes("\\") || fileName.includes("\0")) {
        return null;
    }

    if (fileName === "." || fileName === "..") {
        return null;
    }

    return sourceContentType(fileName);
}

export function bookSourceKey(bookSlug, fileName) {
    if (typeof bookSlug !== "string" || bookSlug.length === 0 || bookSlug.includes("/") || bookSlug.includes("..")) {
        throw new Error(`Invalid book slug: ${bookSlug}`);
    }

    if (!validateSourceFileName(fileName)) {
        throw new Error(`Invalid source file name: ${fileName}`);
    }

    return `${SOURCE_KEY_PREFIX}${bookSlug}/${fileName}`;
}

export function importSourceKey(importId, fileName) {
    const id = String(importId ?? "");

    if (!/^[1-9][0-9]*$/.test(id)) {
        throw new Error(`Invalid import id: ${importId}`);
    }

    if (!validateSourceFileName(fileName)) {
        throw new Error(`Invalid source file name: ${fileName}`);
    }

    return `imports/${id}/source/${fileName}`;
}

function isNotFound(error) {
    return error?.name === "NotFound" || error?.name === "NoSuchBucket" || error?.$metadata?.httpStatusCode === 404;
}

function isBucketAlreadyOwned(error) {
    return error?.name === "BucketAlreadyOwnedByYou";
}
