import { Readable } from "node:stream";
import { GetObjectCommand } from "@aws-sdk/client-s3";

import { requireUser } from "#lib/server/auth/require-user.js";
import { bookImageObjectKey, validateBookImagePath } from "#lib/server/book-images.js";
import { logger } from "#lib/server/logger.js";
import { problem } from "#lib/server/problem.js";
import { sql } from "#lib/server/pg.js";
import { getS3Client, getStorageConfig, isImportsStorageConfigured } from "#lib/server/storage.js";

export const trailingSlash = "never";

function isNotFound(error) {
    return error?.name === "NotFound" || error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404;
}

export async function GET(event) {
    const authError = requireUser(event);
    if (authError) return authError;

    const relativePath = event.params.path;

    if (!validateBookImagePath(relativePath)) {
        return problem(404, "Image not found", event.request.url);
    }

    if (!isImportsStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const [root] = await sql`
        WITH RECURSIVE ancestors AS (
            SELECT id, slug, parent_id
              FROM hierarchical_content_nodes
             WHERE nanoid = ${event.params.nanoid}
            UNION ALL
            SELECT n.id, n.slug, n.parent_id
              FROM hierarchical_content_nodes n
              JOIN ancestors child ON child.parent_id = n.id
        )
        SELECT slug
          FROM ancestors
         WHERE parent_id IS NULL
         LIMIT 1
    `;

    if (!root) {
        return problem(404, "Image not found", event.request.url);
    }

    const key = bookImageObjectKey(root.slug, relativePath);
    const valid = validateBookImagePath(relativePath);

    if (!key || !valid) {
        return problem(404, "Image not found", event.request.url);
    }

    let object;

    try {
        object = await getS3Client().send(
            new GetObjectCommand({
                Bucket: getStorageConfig().importsBucket,
                Key: key,
            }),
        );
    } catch (error) {
        if (isNotFound(error)) {
            return problem(404, "Image not found", event.request.url);
        }

        logger.error({ err: error, objectKey: key }, "Book image read failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    if (!object.Body) {
        return problem(502, "Object storage returned an empty response", event.request.url);
    }

    return new Response(Readable.toWeb(object.Body), {
        headers: {
            "Content-Type": valid.contentType,
            "Content-Length": String(object.ContentLength),
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    });
}
