import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import {
    MAX_SOURCE_FILE_BYTES,
    bookSourceKey,
    ensureBucket,
    getS3Client,
    getStorageConfig,
    isStorageConfigured,
    validateSourceFileName,
} from "#lib/server/storage.js";
import { requireAdminToken } from "../../../../_helpers.js";

const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;

export async function PUT(event) {
    const authError = requireAdminToken(event);

    if (authError) {
        return authError;
    }

    const { slug, fileName } = event.params;
    const contentType = validateSourceFileName(fileName);

    if (!contentType) {
        return problem(
            422,
            "Source file name must end with .epub or .pdf and be a single path segment",
            event.request.url,
        );
    }

    if (!slug || slug.includes("/") || slug.includes("..")) {
        return problem(422, "Invalid book slug", event.request.url);
    }

    if (!isStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const [node] = await sql`
        SELECT id, slug, parent_id, derivative_kind
          FROM hierarchical_content_nodes
         WHERE slug = ${slug}
    `;

    if (!node) {
        return problem(404, "Book not found", event.request.url);
    }

    if (node.parent_id !== null || node.derivative_kind !== null) {
        return problem(422, "Source files are only accepted on a root book node", event.request.url);
    }

    const contentLength = Number(event.request.headers.get("content-length"));

    if (!Number.isFinite(contentLength) || contentLength <= 0) {
        return problem(411, "A positive Content-Length header is required", event.request.url);
    }

    if (contentLength > MAX_SOURCE_FILE_BYTES) {
        return problem(413, `Source files are limited to ${MAX_SOURCE_FILE_BYTES} bytes`, event.request.url);
    }

    const expectedSha256 = event.request.headers.get("x-content-sha256");

    if (!expectedSha256 || !SHA256_PATTERN.test(expectedSha256)) {
        return problem(422, "X-Content-SHA256 must use the sha256:<hex> format", event.request.url);
    }

    const objectKey = bookSourceKey(slug, fileName);
    const [existing] = await sql`
        SELECT id, object_key, file_name, content_type, byte_size, sha256
          FROM content_node_source_files
         WHERE node_slug = ${slug} AND file_name = ${fileName}
    `;

    if (existing?.sha256 === expectedSha256) {
        let exists;

        try {
            exists = await objectExists(objectKey);
        } catch (error) {
            logger.error({ err: error, objectKey }, "Could not inspect the stored source file");
            return problem(503, "Object storage is unavailable", event.request.url);
        }

        if (exists) {
            return jsonResponse({
                ...existing,
                id: Number(existing.id),
                byte_size: Number(existing.byte_size),
                uploaded: false,
            });
        }
    }

    if (!event.request.body) {
        return problem(400, "A request body is required", event.request.url);
    }

    const config = getStorageConfig();
    const hash = createHash("sha256");
    let byteSize = 0;
    const body = new Transform({
        transform(chunk, _encoding, callback) {
            hash.update(chunk);
            byteSize += chunk.length;
            callback(null, chunk);
        },
    });

    Readable.fromWeb(event.request.body).pipe(body);

    try {
        await ensureBucket();
        await new Upload({
            client: getS3Client(),
            params: {
                Bucket: config.bucket,
                Key: objectKey,
                Body: body,
                ContentType: contentType,
                ContentLength: contentLength,
                CacheControl: "private, max-age=3600",
                Metadata: { sha256: expectedSha256 },
            },
        }).done();
    } catch (error) {
        body.destroy(error);
        logger.error({ err: error, bucket: config.bucket, objectKey }, "Source file upload failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    const actualSha256 = `sha256:${hash.digest("hex")}`;

    if (actualSha256 !== expectedSha256 || byteSize !== contentLength) {
        await deleteObject(objectKey);
        logger.warn(
            { objectKey, expectedSha256, actualSha256, contentLength, byteSize },
            "Source file checksum mismatch",
        );
        return problem(422, "Uploaded content does not match X-Content-SHA256 and Content-Length", event.request.url);
    }

    const [row] = await sql`
        INSERT INTO content_node_source_files (
            node_slug,
            object_key,
            file_name,
            content_type,
            byte_size,
            sha256
        )
        VALUES (
            ${slug},
            ${objectKey},
            ${fileName},
            ${contentType},
            ${byteSize},
            ${actualSha256}
        )
        ON CONFLICT (node_slug, file_name) DO UPDATE
           SET object_key = EXCLUDED.object_key,
               content_type = EXCLUDED.content_type,
               byte_size = EXCLUDED.byte_size,
               sha256 = EXCLUDED.sha256,
               updated_at = NOW()
        RETURNING id, object_key, file_name, content_type, byte_size, sha256, created_at, updated_at
    `;

    logger.info({ slug, fileName, byteSize, objectKey }, "Source file uploaded");

    return jsonResponse({ ...row, id: Number(row.id), byte_size: Number(row.byte_size), uploaded: true });
}

function jsonResponse(file) {
    return Response.json({ data: { file } });
}

async function objectExists(objectKey) {
    try {
        await getS3Client().send(new HeadObjectCommand({ Bucket: getStorageConfig().bucket, Key: objectKey }));
        return true;
    } catch (error) {
        if (error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) {
            return false;
        }

        throw error;
    }
}

async function deleteObject(objectKey) {
    try {
        await getS3Client().send(new DeleteObjectCommand({ Bucket: getStorageConfig().bucket, Key: objectKey }));
    } catch (error) {
        logger.warn({ err: error, objectKey }, "Could not delete a source file after a checksum mismatch");
    }
}
