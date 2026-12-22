import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

import { logger } from "#lib/server/logger.js";
import {
    MAX_SOURCE_FILE_BYTES,
    ensureBucket,
    getS3Client,
    getStorageConfig,
    importSourceKey,
    isImportsStorageConfigured,
} from "#lib/server/storage.js";

export async function deleteImportSourceObject(importsBucket, key) {
    try {
        await getS3Client().send(new DeleteObjectCommand({ Bucket: importsBucket, Key: key }));
    } catch (error) {
        logger.warn({ err: error, bucket: importsBucket, key }, "Could not delete import object after failure");
    }
}

// Streams one uploaded file into imports/<id>/source/<name> while computing its
// SHA-256 and byte size. The admin API compares the result with its expected
// header; the web route accepts the computed value and checks duplicates after
// the transfer.
export async function uploadImportSource({ request, importId, fileName, contentType, expectedSha256 = null }) {
    if (!isImportsStorageConfigured()) {
        return {
            ok: false,
            status: 503,
            reason: "storage_unavailable",
            detail: "Import object storage is not configured",
        };
    }

    const contentLength = Number(request.headers.get("content-length"));

    if (!Number.isFinite(contentLength) || contentLength <= 0) {
        return {
            ok: false,
            status: 411,
            reason: "length_required",
            detail: "A positive Content-Length header is required",
        };
    }

    if (contentLength > MAX_SOURCE_FILE_BYTES) {
        return {
            ok: false,
            status: 413,
            reason: "file_too_large",
            detail: `Import files are limited to ${MAX_SOURCE_FILE_BYTES} bytes`,
        };
    }

    if (!request.body) {
        return { ok: false, status: 400, reason: "body_required", detail: "A request body is required" };
    }

    const importsBucket = getStorageConfig().importsBucket;
    const objectKey = importSourceKey(importId, fileName);
    const hash = createHash("sha256");
    let byteSize = 0;
    const body = new Transform({
        transform(chunk, _encoding, callback) {
            hash.update(chunk);
            byteSize += chunk.length;
            callback(null, chunk);
        },
    });

    Readable.fromWeb(request.body).pipe(body);

    try {
        await ensureBucket({ bucket: importsBucket });
        await new Upload({
            client: getS3Client(),
            params: {
                Bucket: importsBucket,
                Key: objectKey,
                Body: body,
                ContentType: contentType,
                ContentLength: contentLength,
                CacheControl: "private, no-store",
                ...(expectedSha256 ? { Metadata: { sha256: expectedSha256 } } : {}),
            },
        }).done();
    } catch (error) {
        body.destroy(error);
        logger.error({ err: error, bucket: importsBucket, objectKey }, "Import source upload failed");
        return {
            ok: false,
            status: 503,
            reason: "storage_unavailable",
            detail: "Object storage is unavailable",
            error,
        };
    }

    const actualSha256 = `sha256:${hash.digest("hex")}`;

    if ((expectedSha256 && actualSha256 !== expectedSha256) || byteSize !== contentLength) {
        await deleteImportSourceObject(importsBucket, objectKey);
        logger.warn(
            { objectKey, expectedSha256, actualSha256, contentLength, byteSize },
            "Import source checksum mismatch",
        );
        return {
            ok: false,
            status: 422,
            reason: "checksum_mismatch",
            detail: "Uploaded content does not match X-Content-SHA256 and Content-Length",
        };
    }

    return { ok: true, importsBucket, objectKey, actualSha256, byteSize };
}
