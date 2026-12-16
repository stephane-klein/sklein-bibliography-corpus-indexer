import { Readable } from "node:stream";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { getS3Client, getStorageConfig, isStorageConfigured } from "#lib/server/storage.js";

// Reads one source file row. The web download route keys on the document
// nanoid; the OPDS route only has the file id, because an OPDS entry is a book
// and may carry several files.
export async function findSourceFile({ id, nanoid = null }) {
    if (nanoid) {
        const [file] = await sql`
            SELECT f.object_key, f.file_name, f.content_type, f.byte_size, n.slug AS node_slug
              FROM content_node_source_files f
              JOIN hierarchical_content_nodes n ON n.slug = f.node_slug
             WHERE n.nanoid = ${nanoid} AND f.id = ${id}
        `;

        return file ?? null;
    }

    const [file] = await sql`
        SELECT f.object_key, f.file_name, f.content_type, f.byte_size, n.slug AS node_slug
          FROM content_node_source_files f
          JOIN hierarchical_content_nodes n ON n.slug = f.node_slug
         WHERE f.id = ${id}
           AND n.parent_id IS NULL
           AND n.derivative_kind IS NULL
    `;

    return file ?? null;
}

// Streams the object from RustFS. The caller has already authenticated the
// user. `inline` only changes the disposition of a PDF, because browsers cannot
// display an EPUB.
export async function streamSourceFile(event, file, { inline = false } = {}) {
    if (!isStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    let object;

    try {
        object = await getS3Client().send(
            new GetObjectCommand({
                Bucket: getStorageConfig().bucket,
                Key: file.object_key,
            }),
        );
    } catch (error) {
        if (isNotFound(error)) {
            return problem(404, "Source file not found", event.request.url);
        }

        logger.error({ err: error, objectKey: file.object_key }, "Source file download failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    if (!object.Body) {
        return problem(502, "Object storage returned an empty response", event.request.url);
    }

    const disposition = inline && file.content_type === "application/pdf" ? "inline" : "attachment";

    return new Response(Readable.toWeb(object.Body), {
        headers: {
            "Content-Type": file.content_type,
            "Content-Length": String(file.byte_size),
            "Content-Disposition": contentDisposition(file.file_name, disposition),
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    });
}

export function contentDisposition(fileName, disposition) {
    const fallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

    return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function isNotFound(error) {
    return error?.name === "NoSuchKey" || error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404;
}
