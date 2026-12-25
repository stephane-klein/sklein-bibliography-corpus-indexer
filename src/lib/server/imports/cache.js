import { createHash } from "node:crypto";
import {
    CopyObjectCommand,
    DeleteObjectCommand,
    DeleteObjectsCommand,
    GetObjectCommand,
    HeadObjectCommand,
    ListObjectsV2Command,
    PutObjectCommand,
} from "@aws-sdk/client-s3";
import { ensureBucket, getS3Client, getStorageConfig, isImportsStorageConfigured } from "#lib/server/storage.js";

export const PIPELINE_CACHE_VERSION = "1";

export function stableStringify(value) {
    if (value === null || typeof value !== "object") {
        return JSON.stringify(value);
    }

    if (Array.isArray(value)) {
        return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
    }

    return `{${Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
        .join(",")}}`;
}

export function buildImportStageCache({ sourceSha256, stage, options = {}, codeVersion = PIPELINE_CACHE_VERSION }) {
    if (typeof sourceSha256 !== "string" || !/^sha256:[0-9a-f]{64}$/.test(sourceSha256)) {
        throw new Error("sourceSha256 must use the sha256:<hex> format");
    }

    if (typeof stage !== "string" || stage.length === 0) {
        throw new Error("stage is required");
    }

    const sourceHash = sourceSha256.slice("sha256:".length);
    const hash = createHash("sha256")
        .update(stableStringify({ code_version: codeVersion, options, source: sourceSha256, stage }))
        .digest("hex");

    return {
        cacheKey: `sha256:${hash}`,
        artifactPrefix: `cache/${sourceHash}/${stage}/${hash}/`,
    };
}

function importsBucket() {
    if (!isImportsStorageConfigured()) {
        throw new Error("Import object storage is not configured");
    }

    return getStorageConfig().importsBucket;
}

export async function importObjectExists(key) {
    const bucket = importsBucket();

    try {
        await getS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
    } catch (error) {
        if (isNotFound(error)) return false;

        throw error;
    }
}

export async function readImportObjectBytes(key) {
    const bucket = importsBucket();
    const response = await getS3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));

    if (!response.Body) {
        throw new Error(`Import object is empty: ${key}`);
    }

    const bytes = await response.Body.transformToByteArray();

    return Buffer.from(bytes);
}

export async function readImportObjectText(key) {
    return (await readImportObjectBytes(key)).toString("utf8");
}

export async function writeImportObjectBytes(key, bytes, { contentType = "application/octet-stream" } = {}) {
    const bucket = importsBucket();

    await ensureBucket({ bucket });
    await getS3Client().send(
        new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: bytes,
            ContentType: contentType,
        }),
    );
}

export async function writeImportObjectText(key, text, { contentType = "application/yaml; charset=utf-8" } = {}) {
    await writeImportObjectBytes(key, text, { contentType });
}

export async function listImportObjectKeys({ prefix }) {
    const bucket = importsBucket();
    const keys = [];
    let continuationToken;

    do {
        const response = await getS3Client().send(
            new ListObjectsV2Command({
                Bucket: bucket,
                Prefix: prefix,
                ContinuationToken: continuationToken,
            }),
        );

        for (const item of response.Contents ?? []) {
            if (typeof item.Key === "string") {
                keys.push(item.Key);
            }
        }

        continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (continuationToken);

    return keys.sort();
}

export async function deleteImportObject(key) {
    const bucket = importsBucket();

    await getS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

function isNotFound(error) {
    return error?.name === "NotFound" || error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404;
}

function encodeCopySource(bucket, key) {
    return `${bucket}/${key
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/")}`;
}

export async function copyImportObject(fromKey, toKey) {
    const bucket = importsBucket();

    await ensureBucket({ bucket });
    await getS3Client().send(
        new CopyObjectCommand({
            Bucket: bucket,
            Key: toKey,
            CopySource: encodeCopySource(bucket, fromKey),
        }),
    );
}

export async function deleteImportObjectKeys(keys) {
    if (keys.length === 0) {
        return 0;
    }

    const bucket = importsBucket();

    for (let offset = 0; offset < keys.length; offset += 1000) {
        const batch = keys.slice(offset, offset + 1000);

        await getS3Client().send(
            new DeleteObjectsCommand({
                Bucket: bucket,
                Delete: {
                    Objects: batch.map((key) => ({ Key: key })),
                    Quiet: true,
                },
            }),
        );
    }

    return keys.length;
}

export async function deleteImportObjects({ prefix }) {
    return await deleteImportObjectKeys(await listImportObjectKeys({ prefix }));
}
